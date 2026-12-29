import Foundation

public struct AccountQuestionIntent: Codable, Sendable {
    public let accountID, id, choice: String
    public init(accountID: String, id: String = UUID().uuidString.lowercased(), choice: String) { self.accountID = accountID; self.id = id; self.choice = choice }
    public func validate(account: String) throws {
        guard accountID == account, UUID(uuidString: id)?.uuidString.lowercased() == id, ["goal", "method", "decision"].contains(choice) else { throw SyncFailure.invalidResponse }
    }
}

/// Existing Service hps-card/1 data. Card actions never imply approval authority.
public struct AccountQuestion: Codable, Sendable {
    public struct Choice: Codable, Identifiable, Sendable { public let id, label: String }
    public struct Segment: Codable, Sendable { public let kind, text: String; public let label: String? }
    public struct Action: Codable, Identifiable, Sendable { public let id, label: String; public let primary, needs_answer: Bool }
    public struct Input: Codable, Sendable { public let label, placeholder: String; public let max: Int; public let value: String? }
    public let schema, key, kind, prompt, select: String
    public let attempt: Int
    public let title, preface, skip, note: String?
    public let expires_at: Double?
    public let choices: [Choice], segments: [Segment], actions: [Action]
    public let text: Input?
    public static func validKey(_ key: String) -> Bool {
        key.range(of: "^[a-z][a-z0-9:.-]{1,63}$", options: .regularExpression) != nil && !key.contains("..") && !key.contains("\n")
    }
    public func validate() throws {
        func safe(_ value: String, _ max: Int = 4000) -> Bool { value.count <= max && !value.contains("\0") }
        guard schema == "hps-card/1", Self.validKey(key), safe(kind, 128), !kind.isEmpty,
              attempt > 0, attempt <= 100, !prompt.isEmpty, safe(prompt), ["tap", "pick"].contains(select),
              choices.count <= 20, actions.count <= 10, segments.count <= 30,
              Set(choices.map(\.id)).count == choices.count, Set(actions.map(\.id)).count == actions.count,
              choices.allSatisfy({ !$0.id.isEmpty && safe($0.id, 128) && !$0.label.isEmpty && safe($0.label) }),
              actions.allSatisfy({ !$0.id.isEmpty && safe($0.id, 128) && !$0.label.isEmpty && safe($0.label) }),
              segments.allSatisfy({ ["own_words", "ai_summary", "text"].contains($0.kind) && safe($0.text) && ($0.label.map { safe($0) } ?? true) }),
              [title, preface, skip, note].allSatisfy({ $0.map { safe($0) } ?? true }),
              expires_at == nil || expires_at!.isFinite,
              select != "tap" || actions.isEmpty else { throw SyncFailure.invalidResponse }
        if let text { guard (1...2000).contains(text.max), safe(text.label), safe(text.placeholder), text.value.map({ safe($0, text.max) }) ?? true else { throw SyncFailure.invalidResponse } }
    }
    public func available(now: Double = Date().timeIntervalSince1970) -> Bool { expires_at.map { $0 > now * 1000 } ?? true }
    /// At the largest text sizes the starter choices scroll with the conversation. They must not stand below a send that
    /// needs attention, nor below a card the person can still answer. An expired card no longer holds them back.
    public static func startersFollowConversation(card: AccountQuestion?, requestStatus: String?, now: Double = Date().timeIntervalSince1970) -> Bool {
        card?.available(now: now) != true && (requestStatus == nil || requestStatus == "completed")
    }
    public func answer(action: String?, choice: String?, words: String) throws -> [String: String] {
        guard available(), choice == nil || choices.contains(where: { $0.id == choice }),
              words.isEmpty || (text != nil && words.count <= text!.max), !words.contains("\0") else { throw SyncFailure.invalidResponse }
        if let action {
            guard let option = actions.first(where: { $0.id == action }), !option.needs_answer || choice != nil || !words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { throw SyncFailure.invalidResponse }
        } else { guard actions.isEmpty, select == "tap", choice != nil else { throw SyncFailure.invalidResponse } }
        var body = ["surface": "mobile"]
        if let action { body["action"] = action }; if let choice { body["choice"] = choice }
        if text != nil { body["text"] = words }
        return body
    }
}

@MainActor public final class AccountQuestionController {
    public struct View {
        public var card: AccountQuestion?
        public var busy = false, message = ""
        public var words = "", choice: String?
        public var canStart = false, answerConfirmed = false
        public var pendingChoice: String?
        public init() {}
    }
    public private(set) var view = View()
    private var generation = UUID(), binding: MemberApprovalIdentity?
    private var emptyLoaded = false
    private var entryRead: (binding: MemberApprovalIdentity, card: AccountQuestion?)?
    private let startingAvailable: (MemberApprovalIdentity) -> Bool
    private var draftKey: String?, shownKey: String?
    private let identity: () async throws -> MemberApprovalIdentity?
    private let load: (MemberApprovalIdentity) async throws -> AccountQuestion?
    private let act: (MemberApprovalIdentity, String, String, [String: String]) async throws -> String
    private let start: (MemberApprovalIdentity, String, String) async throws -> Void
    private let loadIntent: (String) throws -> AccountQuestionIntent?
    private let saveIntent: (String, AccountQuestionIntent?) throws -> Void
    private let changed: (View) -> Void
    private let observed: (ProductExperienceEvent.Kind) -> Void
    public init(identity: @escaping () async throws -> MemberApprovalIdentity?, load: @escaping (MemberApprovalIdentity) async throws -> AccountQuestion?, act: @escaping (MemberApprovalIdentity, String, String, [String: String]) async throws -> String, start: @escaping (MemberApprovalIdentity, String, String) async throws -> Void = { _, _, _ in throw SyncFailure.invalidResponse }, loadIntent: @escaping (String) throws -> AccountQuestionIntent? = { _ in nil }, saveIntent: @escaping (String, AccountQuestionIntent?) throws -> Void = { _, _ in }, observed: @escaping (ProductExperienceEvent.Kind) -> Void = { _ in }, startingAvailable: @escaping (MemberApprovalIdentity) -> Bool = { _ in false }, changed: @escaping (View) -> Void) {
        self.startingAvailable = startingAvailable; self.identity = identity; self.load = load; self.act = act; self.start = start; self.loadIntent = loadIntent; self.saveIntent = saveIntent; self.observed = observed; self.changed = changed
    }
    public func invalidate() { generation = UUID(); binding = nil; entryRead = nil; emptyLoaded = false; draftKey = nil; shownKey = nil; view = View(); changed(view) }
    public func dismiss() { generation = UUID(); entryRead = nil; view.card = nil; view.busy = false; emptyLoaded = false; view.canStart = false; view.answerConfirmed = false; changed(view) }
    public func edit(_ words: String) { guard !view.busy, let card = view.card, let input = card.text, words.count <= input.max else { return }; view.words = words; changed(view) }
    public func pick(_ id: String) { guard !view.busy, view.card?.choices.contains(where: { $0.id == id }) == true else { return }; view.choice = id; changed(view) }
    private func current(_ g: UUID, _ expected: MemberApprovalIdentity) async throws -> Bool { guard g == generation else { return false }; let now = try await identity(); return g == generation && now == expected }
    /// Capture before the entry request starts; a refresh or dismissal ends this handoff window.
    public var entryReadGeneration: UUID { generation }
    /// The entry has already read to choose inline versus sheet. Reuse that result (including nil)
    /// on the sheet's first refresh only, and only for the same account and session.
    public func useEntryRead(_ card: AccountQuestion?, for binding: MemberApprovalIdentity, generation entryGeneration: UUID) {
        guard entryGeneration == generation else { return }
        entryRead = (binding, card)
    }
    public func refresh() async {
        guard !view.busy else { return }; generation = UUID(); let g = generation
        let entry = entryRead; entryRead = nil
        view.busy = true; view.card = nil; view.canStart = false; view.answerConfirmed = false; emptyLoaded = false; view.message = "질문을 불러오고 있어요."; changed(view)
        do {
            guard let account = try await identity() else { invalidate(); return }
            guard g == generation else { return }
            if binding != account { view.words = ""; view.choice = nil; draftKey = nil; shownKey = nil }
            binding = account
            let pending = try loadIntent(account.accountID); try pending?.validate(account: account.accountID)
            view.pendingChoice = pending?.choice
            let card: AccountQuestion?
            if let entry, entry.binding == account { card = entry.card }
            else { card = try await load(account) }
            try card?.validate()
            guard try await current(g, account) else { if g == generation { invalidate() }; return }
            if let card, card.available() {
                if draftKey != card.key { view.words = card.text?.value ?? ""; view.choice = nil; draftKey = card.key }
                view.card = card; view.message = ""
            } else { emptyLoaded = true; startAvailability() }
        } catch { if g == generation { view.message = "질문을 불러오지 못했어요. 작성한 답은 남겨 두었어요." } }
        if g == generation { view.busy = false; changed(view) }
    }
    private func startAvailability() {
        view.canStart = emptyLoaded && view.words.isEmpty && binding.map(startingAvailable) == true
        if emptyLoaded {
            view.message = view.pendingChoice != nil ? (view.canStart ? "아직 결과를 확인하지 못한 선택이 있어요. 같은 선택을 누르면 같은 요청으로 확인해요." : "아직 결과를 확인하지 못한 선택이 남아 있어요. 이용할 수 있을 때 다시 확인해 주세요.") : (view.canStart ? "지금 도착한 질문이 없어요. 어떤 생각부터 정리할까요?" : "지금 도착한 질문이 없어요.")
        }
    }
    public func startAvailabilityChanged() { guard !view.busy, emptyLoaded else { return }; startAvailability(); changed(view) }
    public func begin(_ choice: String) async {
        guard !view.busy, view.canStart, view.words.isEmpty, ["goal", "method", "decision"].contains(choice), view.pendingChoice == nil || view.pendingChoice == choice, let binding, startingAvailable(binding) else { return }
        let g = generation; view.busy = true; view.canStart = false; changed(view)
        do {
            guard try await current(g, binding) else { if g == generation { invalidate() }; return }
            guard startingAvailable(binding) else { view.busy = false; startAvailabilityChanged(); return }
            let intent = try loadIntent(binding.accountID) ?? AccountQuestionIntent(accountID: binding.accountID, choice: choice)
            try intent.validate(account: binding.accountID)
            guard intent.choice == choice else { throw SyncFailure.invalidResponse }
            try saveIntent(binding.accountID, intent) // Never dispatch an unrecorded intent.
            view.pendingChoice = choice
            try await start(binding, intent.id, choice)
            guard try await current(g, binding) else { if g == generation { invalidate() }; return }
            try saveIntent(binding.accountID, nil); view.pendingChoice = nil
            view.busy = false
            await refresh() // Read the existing card; never answer or send a conversation automatically.
        } catch {
            if g == generation { view.busy = false; view.message = "질문을 준비한 결과를 확인하지 못했어요. 새로고침으로 확인해 주세요. 자동으로 다시 요청하지 않아요."; changed(view) }
        }
    }
    public func presented(_ key: String) async {
        guard !view.busy, let card = view.card, card.key == key, let binding else { return }
        let marker = key + ":" + String(card.attempt)
        guard shownKey != marker else { return }
        shownKey = marker; let g = generation
        do { guard try await current(g, binding) else { return }; observed(.questionPresented); _ = try await act(binding, key, "shown", ["surface": "mobile"]) }
        catch { /* A failed exposure receipt is not a successful answer; never retry automatically. */ }
    }
    public func submit(action: String? = nil, choice: String? = nil, skip: Bool = false) async {
        guard !view.busy, let card = view.card, let binding, card.available(), !skip || card.skip != nil else { return }
        let body: [String: String]
        do { body = skip ? ["surface": "mobile"] : try card.answer(action: action, choice: choice ?? view.choice, words: view.words) }
        catch { view.message = "답이나 선택을 먼저 확인해 주세요."; changed(view); return }
        let g = generation; view.busy = true; changed(view)
        do {
            guard try await current(g, binding), card.available() else { if g == generation { invalidate() }; return }
            let message = try await act(binding, card.key, skip ? "skip" : "answer", body)
            guard try await current(g, binding) else { if g == generation { invalidate() }; return }
            observed(skip ? .questionSkipped : .questionAnswered)
            view.card = nil; view.message = message; view.words = ""; view.choice = nil; draftKey = nil
            view.answerConfirmed = !skip // A receipt offers a next read; it never starts one automatically.
        } catch {
            if g == generation { view.card = nil; view.message = "처리 결과를 확인하지 못했어요. 작성한 답은 남겨 두었어요. 자동으로 다시 보내지 않아요." }
        }
        if g == generation { view.busy = false; changed(view) }
    }
}

/// One confirmed answer, kept on this device and drawn as a user bubble after `anchor` in `conversation`.
public struct QuestionAnswerRecord: Codable, Identifiable, Equatable, Sendable {
    public var id: String { key }
    public let key, conversation, anchor, text: String
    public init(key: String, conversation: String, anchor: String, text: String) { self.key = key; self.conversation = conversation; self.anchor = anchor; self.text = text }
}

/// The card that is open, with what the person chose or typed. `accepted` means the Service took the answer.
public struct QuestionAnswerDraft: Codable, Sendable {
    public let card: AccountQuestion
    public let conversation, anchor: String
    public var words: String
    public var choice, action, submittedText: String?
    public var skip = false, attempted = false, accepted = false, failed = false
    public var key: String { card.key }
}

struct QuestionAnswerFile: Codable {
    let accountID: String
    var answers: [QuestionAnswerRecord] = []
    var draft: QuestionAnswerDraft?
}

/// Saving a question card's answer or skip in two steps: the Service accepts, then this device records the confirmed bubble.
/// The bubble shows and the card closes only after both steps succeed; a failure keeps the card with its value.
@MainActor public final class QuestionAnswerSaver {
    public static let saveError = "답변을 저장하지 못했어요. 다시 시도해 주세요."
    public static let cap = 200
    public struct View {
        public var answers: [QuestionAnswerRecord] = []
        public var draft: QuestionAnswerDraft?
        public var saving = false
        public var error: String?
        public init() {}
    }
    public private(set) var view = View()
    private var file: QuestionAnswerFile
    /// True after a relaunch until `reconcile` has seen what the Service offers.
    public private(set) var recovering = false
    private let read: @MainActor () throws -> Data?
    private let write: @MainActor (Data, _ confirming: Bool) throws -> Void
    private let send: @MainActor (String, String, [String: String]) async throws -> Void
    private let changed: @MainActor (View) -> Void
    public init(accountID: String, read: @escaping @MainActor () throws -> Data?, write: @escaping @MainActor (Data, _ confirming: Bool) throws -> Void, send: @escaping @MainActor (_ key: String, _ action: String, _ body: [String: String]) async throws -> Void, changed: @escaping @MainActor (View) -> Void) {
        file = QuestionAnswerFile(accountID: accountID); self.read = read; self.write = write; self.send = send; self.changed = changed
    }
    public func answers(in conversation: String?) -> [QuestionAnswerRecord] { view.answers.filter { $0.conversation == conversation } }
    public func draft(in conversation: String?) -> QuestionAnswerDraft? { view.draft?.conversation == conversation ? view.draft : nil }

    /// Reads the device file. A file over the cap still reads; only the newest 200 are kept. An accepted answer whose bubble was not recorded is finished here.
    public func load() throws {
        guard let data = try read() else { publish(); return }
        var loaded = try JSONDecoder().decode(QuestionAnswerFile.self, from: data)
        guard loaded.accountID == file.accountID else { throw SyncFailure.invalidResponse }
        try loaded.draft?.card.validate()
        if loaded.answers.count > Self.cap { loaded.answers = Array(loaded.answers.suffix(Self.cap)); file = loaded; persist() }
        file = loaded; recovering = loaded.draft != nil
        if file.draft?.accepted == true { finish() } else { publish() }
    }
    /// After a relaunch, `current` is the card the Service offers now. A sent answer whose card is no longer offered was taken; otherwise the card comes back with its value.
    public func reconcile(offered current: AccountQuestion?) {
        guard recovering, var draft = file.draft else { return }
        recovering = false
        if draft.accepted { return }
        if draft.attempted, current?.key != draft.key { draft.accepted = true; file.draft = draft; persist(); finish(); return }
        draft.failed = draft.attempted; file.draft = draft; publish()
    }
    /// Shows `card` as the open card when no other card is open and the Service has not already had it answered.
    @discardableResult public func arrive(_ card: AccountQuestion, conversation: String, anchor: String) -> Bool {
        if let draft = file.draft { return draft.key == card.key }
        guard card.kind == "qe:question", card.available(), !file.answers.contains(where: { $0.key == card.key }), (try? card.validate()) != nil else { return false }
        file.draft = QuestionAnswerDraft(card: card, conversation: conversation, anchor: anchor, words: card.text?.value ?? "")
        persist(); publish(); return true
    }
    public func edit(_ words: String) {
        guard !view.saving, let max = file.draft?.card.text?.max, words.count <= max else { return }
        file.draft?.words = words; persist(); publish()
    }
    public func pick(_ choice: String) {
        guard !view.saving, file.draft?.card.choices.contains(where: { $0.id == choice }) == true else { return }
        file.draft?.choice = choice; persist(); publish()
    }
    public func retry() async { guard let draft = file.draft else { return }; await submit(action: draft.action, skip: draft.skip) }
    public func submit(action: String? = nil, choice: String? = nil, skip: Bool = false) async {
        guard !view.saving, var draft = file.draft else { return }
        if draft.accepted { finish(); return } // The Service already took it: record it, send nothing, ignore later edits.
        let card = draft.card
        guard card.available(), !skip || card.skip != nil else { return }
        let body: [String: String]
        do { body = skip ? ["surface": "mobile"] : try card.answer(action: action, choice: choice ?? draft.choice, words: draft.words) } catch { return }
        draft.choice = choice ?? draft.choice; draft.action = action; draft.skip = skip
        let label = card.choices.first(where: { $0.id == draft.choice })?.label
        var text = skip ? card.skip : [label, draft.words.isEmpty ? nil : draft.words].compactMap { $0 }.joined(separator: "\n")
        if text?.isEmpty == true { text = card.actions.first(where: { $0.id == action })?.label }
        // A 409 on a retry means an earlier send reached the Service; what it took is what that send carried.
        let earlier = draft.attempted ? draft.submittedText : nil
        draft.submittedText = text; draft.attempted = true; draft.failed = false
        file.draft = draft; view.saving = true; view.error = nil; persist(); publish()
        do { try await send(card.key, skip ? "skip" : "answer", body) }
        catch {
            guard let earlier, case SyncFailure.http(409, _) = error, file.draft?.key == card.key else { fail(); return }
            file.draft?.submittedText = earlier
        }
        guard file.draft?.key == card.key else { view.saving = false; publish(); return }
        file.draft?.accepted = true; persist() // Journal the acceptance; a failed write is covered by the in-memory flag and by reconcile.
        finish()
    }
    private func finish() {
        defer { view.saving = false; publish() }
        var next = file
        guard let draft = next.draft, draft.accepted, let text = draft.submittedText else { return fail() }
        next.answers.removeAll { $0.key == draft.key }
        next.answers.append(QuestionAnswerRecord(key: draft.key, conversation: draft.conversation, anchor: draft.anchor, text: text))
        next.answers = Array(next.answers.suffix(Self.cap)); next.draft = nil
        do { try write(try JSONEncoder().encode(next), true) } catch { return fail() }
        file = next; view.error = nil
    }
    private func fail() { file.draft?.failed = true; view.saving = false; view.error = Self.saveError; publish() }
    private func persist() {
        var bounded = file; bounded.answers = Array(file.answers.suffix(Self.cap))
        if let data = try? JSONEncoder().encode(bounded) { try? write(data, false) }
    }
    private func publish() {
        view.answers = file.answers; view.draft = file.draft
        if file.draft == nil { view.error = nil } else if file.draft?.failed == true && view.error == nil && !view.saving { view.error = Self.saveError }
        changed(view)
    }
}

/// After account deletion the device copy is reported deleted only when the file is really gone; a failure stays visible and is retried on each launch.
@MainActor public final class QuestionAnswerErasure {
    public static let failure = "기기에 남은 답변을 지우지 못했어요. 다시 시도해 주세요."
    public struct View { public var deleted = false, error: String?; public init() {} }
    public private(set) var view = View()
    private let pending: @MainActor () -> Bool
    private let setPending: @MainActor (Bool) throws -> Void
    private let remove: @MainActor () throws -> Void
    private let changed: @MainActor (View) -> Void
    public init(pending: @escaping @MainActor () -> Bool, setPending: @escaping @MainActor (Bool) throws -> Void, remove: @escaping @MainActor () throws -> Void, changed: @escaping @MainActor (View) -> Void) {
        self.pending = pending; self.setPending = setPending; self.remove = remove; self.changed = changed
    }
    /// Records the intent before the Service erases the account, so a later failure can still be retried.
    public func prepare() throws { try setPending(true) }
    /// Tries the removal now; only a removed file clears the intent and reports deleted.
    public func run() {
        guard pending() else { return }
        do { try remove(); try setPending(false); view = View(deleted: true, error: nil) } catch { view = View(deleted: false, error: Self.failure) }
        changed(view)
    }
}
extension QuestionAnswerErasure.View { init(deleted: Bool, error: String?) { self.init(); self.deleted = deleted; self.error = error } }

/// One thing Studio remembers: the person's own words and Studio's reading of them, kept apart.
public struct PersonMemoryItem: Decodable, Identifiable, Sendable, Equatable {
    public let id, ownWords, interpretation: String
    enum CodingKeys: String, CodingKey { case id, ownWords = "own_words", interpretation = "ai_summary" }
    public static func validID(_ id: String) -> Bool { id.range(of: "^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$", options: .regularExpression) != nil }
}

/// `GET /v1/me/memory`. Held in memory for the screen only; the app never writes it to disk or a log.
public struct PersonMemory: Decodable, Sendable, Equatable {
    public struct Settings: Decodable, Sendable, Equatable { public let enabled: Bool }
    public let schema: String
    public let settings: Settings
    public let items: [PersonMemoryItem]
    public var enabled: Bool { settings.enabled }
    public func validate() throws {
        func safe(_ value: String) -> Bool { value.count <= 4000 && !value.contains("\0") }
        guard schema == "hps-person-memory/1", items.count <= 500, Set(items.map(\.id)).count == items.count,
              items.allSatisfy({ PersonMemoryItem.validID($0.id) && safe($0.ownWords) && safe($0.interpretation) }) else { throw SyncFailure.invalidResponse }
    }
}

@MainActor public final class PersonMemoryController {
    public static let erased = "지웠어요. 이 내용은 질문에 다시 쓰지 않아요"
    public struct View {
        public var items: [PersonMemoryItem] = []
        public var enabled = true, loaded = false, busy = false
        public var message = "", error = ""
        public init() {}
    }
    public private(set) var view = View()
    private var generation = UUID()
    private let identity: () async throws -> MemberApprovalIdentity?
    private let load: (MemberApprovalIdentity) async throws -> PersonMemory
    private let deleteItem: (MemberApprovalIdentity, String) async throws -> Void
    private let deleteEverything: (MemberApprovalIdentity) async throws -> Void
    private let setEnabled: (MemberApprovalIdentity, Bool) async throws -> Void
    private let changed: (View) -> Void
    public init(identity: @escaping () async throws -> MemberApprovalIdentity?, load: @escaping (MemberApprovalIdentity) async throws -> PersonMemory, deleteItem: @escaping (MemberApprovalIdentity, String) async throws -> Void, deleteAll: @escaping (MemberApprovalIdentity) async throws -> Void, setEnabled: @escaping (MemberApprovalIdentity, Bool) async throws -> Void, changed: @escaping (View) -> Void) {
        self.identity = identity; self.load = load; self.deleteItem = deleteItem; self.deleteEverything = deleteAll; self.setEnabled = setEnabled; self.changed = changed
    }
    /// Leaving the screen or the account drops everything that was read.
    public func invalidate() { generation = UUID(); view = View(); changed(view) }
    public func refresh() async {
        guard !view.busy else { return }
        await run(failure: "기억하는 내용을 불러오지 못했어요. 잠시 뒤 다시 시도해 주세요.", clearsMessage: true) { account in
            let memory = try await self.load(account); try memory.validate()
            return { self.view.items = memory.items; self.view.enabled = memory.enabled; self.view.loaded = true }
        }
    }
    public func delete(_ id: String) async {
        guard !view.busy, view.items.contains(where: { $0.id == id }) else { return }
        await run(failure: "지우지 못했어요. 항목은 그대로 남아 있어요. 다시 시도해 주세요.") { account in
            try await self.deleteItem(account, id) // The row leaves the list only after the Service said yes.
            return { self.view.items.removeAll { $0.id == id }; self.view.message = Self.erased }
        }
    }
    public func deleteAll() async {
        guard !view.busy, !view.items.isEmpty else { return }
        await run(failure: "모두 지우지 못했어요. 항목은 그대로 남아 있어요. 다시 시도해 주세요.") { account in
            try await self.deleteEverything(account)
            return { self.view.items = []; self.view.message = "모두 " + Self.erased }
        }
    }
    public func stopRemembering() async {
        guard !view.busy, view.enabled else { return }
        await run(failure: "기억하기를 멈추지 못했어요. 다시 시도해 주세요.") { account in
            try await self.setEnabled(account, false)
            return { self.view.enabled = false; self.view.message = "기억하기를 멈췄어요. 앞으로 새 내용을 기억하지 않아요." }
        }
    }
    /// Runs one Service call for the current account; the closure it returns changes the view and runs only after the call succeeded.
    private func run(failure: String, clearsMessage: Bool = false, _ call: (MemberApprovalIdentity) async throws -> () -> Void) async {
        let g = generation; view.busy = true; view.error = ""; if clearsMessage { view.message = "" }; changed(view)
        do {
            guard let account = try await identity() else { invalidate(); return }
            let apply = try await call(account)
            guard g == generation, try await identity() == account else { if g == generation { invalidate() }; return }
            apply()
        } catch { if g == generation { view.error = failure } }
        if g == generation { view.busy = false; changed(view) }
    }
}
