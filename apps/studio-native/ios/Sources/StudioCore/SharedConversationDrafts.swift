import Foundation

/// An edit and its displaced composer draft are saved in the same account file.
public struct SharedMessageEdit: Codable, Sendable {
    public let messageID: String
    public let savedDraft: String
}

/// Save before publishing any transition, including replacement of a visible turn.
public struct SharedConversationDrafts {
    public private(set) var cache: ConversationCache
    public init(cache: ConversationCache) { self.cache = cache }

    private mutating func commit(_ change: (inout ConversationCache) throws -> Void,
                                 save: (ConversationCache) throws -> Void) throws {
        var next = cache
        try change(&next)
        try save(next)
        cache = next
    }

    public mutating func editDraft(_ text: String, save: (ConversationCache) throws -> Void) throws {
        try commit({ $0.draft = text }, save: save)
    }

    public mutating func startEdit(_ id: String, save: (ConversationCache) throws -> Void) throws {
        guard cache.messageEdit == nil, cache.request?.outstanding != true,
              let message = cache.messages.last(where: { $0.role == "user" }), message.id == id else {
            throw StudioError.message("마지막으로 보낸 메시지만 수정할 수 있어요. 진행 중인 답변을 먼저 확인해 주세요.")
        }
        try commit({ next in
            next.messageEdit = SharedMessageEdit(messageID: id, savedDraft: next.draft)
            next.draft = message.content
            next.requestFailure = nil
        }, save: save)
    }

    public mutating func cancelEdit(save: (ConversationCache) throws -> Void) throws {
        guard let edit = cache.messageEdit else { return }
        try commit({ next in
            next.draft = edit.savedDraft
            next.messageEdit = nil
        }, save: save)
    }

    public mutating func send(reflection: Bool, save: (ConversationCache) throws -> Void) throws {
        try commit({ next in
            let edit = next.messageEdit
            // Enqueue the edited words before restoring the displaced draft.
            try next.enqueue(reflection: reflection)
            if let edit {
                guard let index = next.messages.firstIndex(where: { $0.id == edit.messageID && $0.role == "user" }),
                      next.messages.last(where: { $0.role == "user" })?.id == edit.messageID else {
                    throw StudioError.message("대화가 바뀌었어요. 수정을 취소한 뒤 마지막 메시지를 다시 확인해 주세요.")
                }
                next.replacedMessageIDs = Array(Set(next.replacedMessageIDs ?? []).union(next.messages[index...].map(\.id))).sorted()
                next.messages.removeSubrange(index...)
                next.draft = edit.savedDraft
                next.messageEdit = nil
            }
        }, save: save)
    }

    /// A request the server never accepted cannot be cancelled there. Stopping returns
    /// its words to the draft so that nothing local blocks retry or a new send.
    public mutating func releaseLocal(save: (ConversationCache) throws -> Void) throws {
        guard let request = cache.request, request.status == "local" else { return }
        try commit({ next in
            next.draft = next.draft.isEmpty ? request.text : next.draft + "\n" + request.text
            next.request = nil; next.requestFailure = nil
        }, save: save)
    }

    public mutating func succeeded(_ request: SharedRequest, save: (ConversationCache) throws -> Void) throws {
        guard cache.request?.id == request.id, cache.request?.status != "failed", cache.requestFailure != nil else { return }
        try commit({ $0.requestFailure = nil }, save: save)
    }

    public mutating func failed(_ request: SharedRequest, error: Error, reflection: Bool,
                                save: (ConversationCache) throws -> Void) throws {
        guard cache.request?.id == request.id, cache.request?.text == request.text else { return }
        try commit({ next in
            next.requestFailure = error.localizedDescription
            if case SyncFailure.http(let status, _) = error, status == 400 || (reflection && status == 409) {
                next.draft = next.draft.isEmpty ? request.text : next.draft + "\n" + request.text
                next.request = nil
            }
        }, save: save)
    }
}

/// Transient context validation survives reads, but belongs to the current
/// writing action, never to a later question or retry. It is not persisted.
/// How an account deletion ended is kept in the same way: the reads that go on
/// every few seconds must not wipe it before the person has read it.
@MainActor public final class ConversationContextFeedback {
    public private(set) var error: String?
    private var deletion = false
    public init() {}

    public func rejectEmptyShare() {
        error = "공유하고 싶은 내용 한 가지만 적어도 괜찮아요."; deletion = false
    }
    public func deletionFailed(_ message: String) { error = message; deletion = true }
    public func clear() { error = nil; deletion = false }
    /// The person asked for a new check, so its result replaces the words about the deletion.
    public func checkedByHand() { if deletion { clear() } }
    public func afterSynchronization(guestFailure: String?, requestFailure: String?) -> String? {
        error ?? guestFailure ?? requestFailure
    }
    /// A read that fails after a deletion must not replace the words about the deletion either.
    public func afterFailedSynchronization(_ message: String) -> String {
        deletion ? error ?? message : message
    }
}

/// The conversation's composer/outbox model. The screen supplies account-scoped
/// storage and transport; tests drive these same entry points without SwiftUI.
@MainActor public final class SharedConversationModel {
    public private(set) var drafts = SharedConversationDrafts(cache: ConversationCache())
    public var cache: ConversationCache { drafts.cache }
    public var draftText: String { cache.draft }
    public private(set) var error: String?
    private let load: () throws -> ConversationCache
    private let save: (ConversationCache) throws -> Void
    private let reportError: (String?) -> Void
    private let contextFeedback: ConversationContextFeedback?

    public init(load: @escaping () throws -> ConversationCache,
                save: @escaping (ConversationCache) throws -> Void,
                contextFeedback: ConversationContextFeedback? = nil,
                reportError: @escaping (String?) -> Void = { _ in }) {
        self.load = load; self.save = save; self.reportError = reportError
        self.contextFeedback = contextFeedback
        restoreAccount()
    }

    private func reload() throws { drafts = SharedConversationDrafts(cache: try load()) }
    private func show(_ error: String?) { self.error = error; reportError(error) }
    public func restoreAccount() {
        do { try reload(); show(cache.requestFailure) }
        catch { show(error.localizedDescription) }
    }
    public func choose() { restoreAccount() }

    private func transition(_ action: (inout SharedConversationDrafts) throws -> Void) -> Bool {
        do { try reload(); try action(&drafts); show(nil); return true }
        catch { show(error.localizedDescription); return false }
    }
    public func editDraft(_ text: String) {
        contextFeedback?.clear()
        _ = transition { try $0.editDraft(text, save: save) }
    }
    public func startEdit(_ id: String) {
        _ = transition { try $0.startEdit(id, save: save) }
    }
    public func cancelEdit() {
        _ = transition { try $0.cancelEdit(save: save) }
    }
    @discardableResult public func send(reflection: Bool = true) -> SharedRequest? {
        contextFeedback?.clear()
        return transition { try $0.send(reflection: reflection, save: save) } ? cache.request : nil
    }

    public func releaseLocalRequest() {
        _ = transition { try $0.releaseLocal(save: save) }
    }

    /// Never manufactures a request. Reload after suspension so typing while a
    /// request is in flight cannot be overwritten by its failure or rejection.
    public func retryFromUser(reflection: Bool = true,
                              isCurrent: @MainActor () -> Bool = { true },
                              transmit: @MainActor (SharedRequest) async throws -> Void) async throws {
        try reload()
        guard let request = cache.request, request.status == "local" else { return }
        contextFeedback?.clear()
        show(nil)
        do {
            try await transmit(request)
            guard isCurrent() else { return }
            try reload()
            try drafts.succeeded(request, save: save)
            show(cache.requestFailure)
        } catch {
            guard isCurrent() else { throw error }
            let transportError = error
            do {
                try reload()
                try drafts.failed(request, error: transportError, reflection: reflection, save: save)
            } catch {
                show(error.localizedDescription)
                throw error
            }
            show(transportError.localizedDescription)
            throw transportError
        }
    }
}
