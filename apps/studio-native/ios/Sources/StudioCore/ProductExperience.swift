import Foundation

/// Closed, content-free client observations. These never authorize a question or approval.
public struct ProductExperienceEvent: Codable, Sendable {
    public enum Kind: String, Codable, Sendable {
        case questionPresented = "question.presented", questionAnswered = "question.answered", questionSkipped = "question.skipped"
        case voiceFinished = "voice.tts_finished", voiceResumed = "voice.listening_resumed", voiceFinal = "voice.final", voiceFailed = "journey.failed"
        case reflectionStarted = "reflection.send_started", reflectionAnswered = "reflection.answer_received"
        var journey: String { rawValue.hasPrefix("question.") ? "question" : rawValue.hasPrefix("reflection.") ? "reflection" : "voice" }
    }
    public let id, journey_id, journey, type, platform, app_version: String
    public let failure_class: String?
    public init(_ kind: Kind, journeyID: String, version: String) {
        id = UUID().uuidString.lowercased(); journey_id = journeyID; journey = kind.journey; type = kind.rawValue; platform = "ios"; app_version = version
        failure_class = kind == .voiceFailed ? "unexpected_state" : nil
    }
    public func validate() throws {
        guard UUID(uuidString: id)?.uuidString.lowercased() == id, UUID(uuidString: journey_id)?.uuidString.lowercased() == journey_id,
              let kind = Kind(rawValue: type), kind.journey == journey, platform == "ios",
              app_version.range(of: "^[0-9]{1,4}\\.[0-9]{1,6}\\.[0-9]{1,6}([-+][a-z0-9.]{1,32})?$", options: .regularExpression) != nil,
              failure_class == (kind == .voiceFailed ? "unexpected_state" : nil) else { throw SyncFailure.invalidResponse }
    }
}
public struct ProductExperienceConsent: Sendable { public let title, notice: String; public let granted: Bool }
public struct ProductExperienceQueue: Codable, Sendable {
    public var expiresAt: Date = .distantPast
    public var denied = false
    public var events: [ProductExperienceEvent] = []
    public init() {}
    public func validate() throws { guard expiresAt.timeIntervalSince1970.isFinite, events.count <= 40, Set(events.map(\.id)).count == events.count else { throw SyncFailure.invalidResponse }; try events.forEach { try $0.validate() } }
}

@MainActor public final class ProductExperienceController {
    public struct View { public var available = false, busy = false, granted = false; public var title = "사용 경험 공유", notice = "", status = ""; public init() {} }
    public private(set) var view = View()
    private let identity: () -> MemberApprovalIdentity?
    private let consent: (MemberApprovalIdentity, Bool?) async throws -> ProductExperienceConsent
    private let send: (MemberApprovalIdentity, [ProductExperienceEvent]) async throws -> Set<String>
    private let load: (String) throws -> ProductExperienceQueue
    private let save: (String, ProductExperienceQueue) throws -> Void
    private let changed: (View) -> Void
    private let version: String
    private var binding: MemberApprovalIdentity?, generation = UUID(), journeys: [String: String] = [:]
    private var queue = ProductExperienceQueue(), lastAttempt = Date.distantPast, sending = false
    private var flushTask: Task<Void, Never>?
    public init(identity: @escaping () -> MemberApprovalIdentity?, version: String,
                consent: @escaping (MemberApprovalIdentity, Bool?) async throws -> ProductExperienceConsent,
                send: @escaping (MemberApprovalIdentity, [ProductExperienceEvent]) async throws -> Set<String>,
                load: @escaping (String) throws -> ProductExperienceQueue, save: @escaping (String, ProductExperienceQueue) throws -> Void,
                changed: @escaping (View) -> Void) {
        self.identity = identity; self.version = version; self.consent = consent; self.send = send; self.load = load; self.save = save; self.changed = changed
    }
    public func invalidate() { generation = UUID(); flushTask?.cancel(); flushTask = nil; binding = nil; queue = .init(); view = .init(); sending = false; journeys = [:]; changed(view) }
    public func available(for account: MemberApprovalIdentity) -> Bool { view.available && binding == account && identity() == account }
    private func current(_ g: UUID, _ account: MemberApprovalIdentity) -> Bool { generation == g && identity() == account && binding == account }
    public func refresh() async {
        guard !view.busy, !sending, let account = identity() else { return }
        if binding != account { invalidate(); binding = account }
        let g = generation; view.busy = true; view.granted = false; changed(view)
        do {
            var saved = try load(account.accountID); try saved.validate()
            if saved.expiresAt <= Date() { saved.events = []; try save(account.accountID, saved) }
            let result = try await consent(account, nil); guard current(g, account) else { return }
            queue = saved; view.available = true; view.title = result.title; view.notice = result.notice; view.granted = result.granted && !saved.denied; view.status = ""
        } catch { if current(g, account) { view.available = false; view.granted = false; view.status = "공유 설정을 확인하지 못했어요. 대화와 질문은 그대로 사용할 수 있어요." } }
        if current(g, account) { view.busy = false; changed(view); await flush() }
    }
    public func choose(_ granted: Bool) async {
        guard view.available, !view.busy, let account = binding, identity() == account else { return }
        generation = UUID(); flushTask?.cancel(); sending = false; let g = generation
        view.busy = true; view.granted = false; changed(view)
        do {
            // Declining stops new collection immediately and survives restart, even if the POST fails.
            if !granted { var next = queue; next.denied = true; next.events = []; try save(account.accountID, next); queue = next }
            let result = try await consent(account, granted); guard current(g, account) else { return }
            var next = queue; next.denied = !granted; if !granted { next.events = [] }; try save(account.accountID, next); queue = next
            view.granted = granted && result.granted; view.title = result.title; view.notice = result.notice
            view.status = view.granted ? "사용 경험 공유를 켰어요." : "사용 경험을 공유하지 않아요."
        } catch { if current(g, account) { view.status = "공유 설정을 저장하지 못했어요. 이 화면에서는 수집을 멈췄어요." } }
        if current(g, account) { view.busy = false; changed(view) }
    }
    public func record(_ kind: ProductExperienceEvent.Kind) {
        guard view.granted, !queue.denied, let account = binding, identity() == account else { return }
        do {
            if journeys[kind.journey] == nil || [.questionPresented, .reflectionStarted, .voiceFinal].contains(kind) { journeys[kind.journey] = UUID().uuidString.lowercased() }
            let event = ProductExperienceEvent(kind, journeyID: journeys[kind.journey]!, version: version); try event.validate()
            var next = queue; if next.expiresAt <= Date() { next.events = [] }; guard next.events.count < 40 else { return }; if next.events.isEmpty { next.expiresAt = Date().addingTimeInterval(30 * 86400) }; next.events.append(event); try save(account.accountID, next); queue = next
            if Date().timeIntervalSince(lastAttempt) >= 30 { flushTask = Task { await self.flush() } }
        } catch { /* Observability can never block conversation or manufacture durable success. */ }
    }
    public func flush() async {
        guard view.granted, !queue.denied, !sending, !queue.events.isEmpty, let account = binding, identity() == account else { return }
        let g = generation, batch = Array(queue.events.prefix(20)); sending = true; lastAttempt = Date()
        do {
            let accepted = try await send(account, batch); guard current(g, account) else { return }
            guard accepted.isSubset(of: Set(batch.map(\.id))) else { throw SyncFailure.invalidResponse }
            var next = queue; next.events.removeAll { accepted.contains($0.id) }; try save(account.accountID, next); queue = next
        } catch { /* Retry only these persisted immutable events on a later explicit refresh/new event. */ }
        if current(g, account) { sending = false }
    }
}

/// One learned response tendency, already in Korean. Only closed codes and numbers become items;
/// the Service never sends, and the app never keeps, a person's own words here.
public struct TendencyItem: Equatable, Identifiable, Sendable {
    public let id, title, value: String
    /// The closed code behind `value` for an item a person can correct (length, tone); empty otherwise.
    public let code: String
    public init(id: String, title: String, value: String, code: String = "") { self.id = id; self.title = title; self.value = value; self.code = code }
}

public struct TendencyProfile: Equatable, Sendable {
    public var items: [TendencyItem], learning: Bool, notReady: Bool
    public init(items: [TendencyItem], learning: Bool, notReady: Bool = false) { self.items = items; self.learning = learning; self.notReady = notReady }
    private static let lengths = ["short": "짧게", "medium": "보통", "long": "길게"]
    private static let tones = ["casual": "편하게", "polite": "정중하게", "warm": "따뜻하게"]
    /// The codes a person may pick when correcting an item, in display order; empty for items that cannot be corrected.
    public static func choices(for id: String) -> [(code: String, text: String)] {
        switch id {
        case "length": return ["short", "medium", "long"].map { ($0, lengths[$0]!) }
        case "tone": return ["casual", "polite", "warm"].map { ($0, tones[$0]!) }
        default: return []
        }
    }
    static func item(_ id: String, code: String) -> TendencyItem? {
        switch id {
        case "length": return lengths[code].map { .init(id: "length", title: "답 길이", value: $0, code: code) }
        case "tone": return tones[code].map { .init(id: "tone", title: "말투", value: $0, code: code) }
        default: return nil
        }
    }
    /// Unknown codes, unknown axes and out-of-range numbers are hidden rather than shown raw.
    public init(response object: [String: Any]) {
        let axes = object["tendencies"] as? [String: Any] ?? object
        var items: [TendencyItem] = []
        if let code = axes["length"] as? String, let item = Self.item("length", code: code) { items.append(item) }
        if let code = axes["tone"] as? String, let item = Self.item("tone", code: code) { items.append(item) }
        if let number = axes["question_ratio"] as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(), number.doubleValue.isFinite, (0...1).contains(number.doubleValue) {
            items.append(.init(id: "question_ratio", title: "질문 비율", value: "\(Int((number.doubleValue * 100).rounded()))%"))
        }
        self.init(items: items, learning: (object["learning"] as? String) != "off")
    }
}

/// PATCH /v1/me/tendencies carries only these four fields.
public struct TendencyPatch: Sendable {
    public var length, tone, sharing, learning: String?
    public init(length: String? = nil, tone: String? = nil, sharing: String? = nil, learning: String? = nil) {
        self.length = length; self.tone = tone; self.sharing = sharing; self.learning = learning
    }
    public var body: [String: String] {
        var body: [String: String] = [:]
        if let length { body["length"] = length }; if let tone { body["tone"] = tone }
        if let sharing { body["sharing"] = sharing }; if let learning { body["learning"] = learning }
        return body
    }
}

@MainActor public final class TendenciesController {
    public struct View {
        public var items: [TendencyItem] = [], loaded = false, learning = true, busy = false
        public var status = "", error = ""
        public var emptyMessage: String { loaded && items.isEmpty ? "아직 배운 것이 없어요" : "" }
        public init() {}
    }
    public private(set) var view = View()
    private let load: () async throws -> TendencyProfile
    private let update: (TendencyPatch) async throws -> Void
    private let erase: () async throws -> Void
    private let changed: (View) -> Void
    private var generation = UUID()
    public init(load: @escaping () async throws -> TendencyProfile, update: @escaping (TendencyPatch) async throws -> Void,
                erase: @escaping () async throws -> Void, changed: @escaping (View) -> Void) {
        self.load = load; self.update = update; self.erase = erase; self.changed = changed
    }
    /// Corrections chosen while another request is in flight, one per item, oldest item first. The picker is disabled
    /// while busy, but a tap can be accepted just before a reload starts and reach `correct()` after it did. Each is
    /// applied when that request ends, never dropped without a word. Per item, the newest choice wins.
    private var pendingCorrections: [(id: String, code: String)] = []
    /// The stop-learning choice made while another request was in flight (the newest wins). Learning is a privacy
    /// control, so a flip is never dropped: it is applied first when that request ends.
    private var pendingLearning: Bool?
    /// The error of the member's last action: a failed change, a refused delete, or held choices not saved. It says
    /// only what failed, never the current state, because the switch and the rows show the last loaded state and a
    /// request can fail after the Service applied it. It stays until the member acts again; a reload never replaces it.
    private var actionError = ""
    /// The last reload's error, on its own line after `actionError`. The next reload or member action clears it.
    private var reloadError = ""
    private func showErrors() { view.error = [actionError, reloadError].filter { !$0.isEmpty }.joined(separator: "\n") }
    public func invalidate() {
        generation = UUID(); pendingCorrections = []; pendingLearning = nil; actionError = ""; reloadError = ""; applyingHeld = false; errorWhenHeld = ""
        view = View(); changed(view)
    }
    private func holdStarts() { if pendingLearning == nil && pendingCorrections.isEmpty { errorWhenHeld = actionError } }
    /// After a failure nothing more is sent: held choices are dropped with a word, kept with the action error.
    private func stopHeld() {
        guard pendingLearning != nil || !pendingCorrections.isEmpty else { return }
        let dropped = "나머지 변경은 저장하지 않았어요. 다시 골라 주세요."
        actionError = actionError.isEmpty ? dropped : actionError + " " + dropped
        pendingLearning = nil; pendingCorrections = []
    }
    /// A member action starts: earlier errors give way to this one's result.
    /// While held choices are applied after a request, an error shown since they were queued (a delete refusal) stays.
    private var applyingHeld = false
    /// The action error shown when the first held choice was queued. Applying held choices clears it, but an error that
    /// replaced it since (a delete refusal) stays.
    private var errorWhenHeld = ""
    private func memberActs() { if !applyingHeld || actionError == errorWhenHeld { actionError = "" }; reloadError = "" }
    /// Ends a request of generation `g`. If it failed, the held choices are not applied (`stopHeld`). Otherwise what
    /// arrived while it was in flight is applied: the learning choice first, then the corrections. A request that
    /// completes drains the rest itself; one that sends nothing (same code) leaves them to this loop.
    private func finish(_ g: UUID, failed: Bool) async {
        guard g == generation else { return }
        view.busy = false
        if failed { stopHeld() }
        showErrors(); changed(view)
        while !view.busy {
            applyingHeld = true
            if let on = pendingLearning { pendingLearning = nil; await setLearning(on); continue }
            guard !pendingCorrections.isEmpty else { break }
            let next = pendingCorrections.removeFirst(); await correct(next.id, to: next.code)
        }
        applyingHeld = false
    }
    public func refresh() async {
        guard !view.busy else { return }
        let g = generation; view.busy = true; reloadError = ""; showErrors(); changed(view)
        var failed = false
        do {
            let profile = try await load(); guard g == generation else { return }
            view.items = profile.items; view.learning = profile.learning; view.loaded = true; view.status = ""
        } catch { failed = true; if g == generation { reloadError = "배운 것을 불러오지 못했어요. 잠시 뒤 다시 시도해 주세요." } }
        await finish(g, failed: failed)
    }
    public func setLearning(_ on: Bool) async {
        if view.busy { holdStarts(); pendingLearning = on; return }
        memberActs()
        let g = generation; view.busy = true; view.status = ""; showErrors(); changed(view)
        var failed = false
        do {
            try await update(.init(learning: on ? "on" : "off")); guard g == generation else { return }
            view.learning = on; view.status = on ? "다시 배우고 있어요" : "배우기를 멈췄어요"
        } catch {
            failed = true
            if g == generation {
                actionError = on ? "배우기 다시 켜기가 저장됐는지 확인하지 못했어요. 지금 상태를 확인하고 다시 시도해 주세요."
                                 : "배우기 멈춤이 저장됐는지 확인하지 못했어요. 지금 상태를 확인하고 다시 시도해 주세요."
            }
        }
        await finish(g, failed: failed)
    }
    /// Corrects a learned length or tone. Only the chosen code is sent, and the item shows it only after the Service accepted it.
    /// While another request is in flight the choice waits for it to end; it is never dropped silently.
    public func correct(_ id: String, to code: String) async {
        guard let corrected = TendencyProfile.item(id, code: code) else { return }
        if view.busy {
            holdStarts()
            if let held = pendingCorrections.firstIndex(where: { $0.id == id }) { pendingCorrections[held].code = code }
            else { pendingCorrections.append((id, code)) }
            return
        }
        guard let index = view.items.firstIndex(where: { $0.id == id }) else {
            memberActs(); view.status = ""
            actionError = "\(corrected.title) 항목이 없어요. 다시 불러온 뒤 골라 주세요."; stopHeld(); showErrors(); changed(view); return
        }
        guard view.items[index].code != code else { return }
        memberActs()
        let g = generation; view.busy = true; view.status = ""; showErrors(); changed(view)
        var failed = false
        do {
            try await update(id == "length" ? .init(length: code) : .init(tone: code)); guard g == generation else { return }
            if let current = view.items.firstIndex(where: { $0.id == id }) { view.items[current] = corrected }
            view.status = "\(corrected.title)를 고쳤어요: \(corrected.value)"
        } catch {
            failed = true
            if g == generation { actionError = "\(corrected.title) 수정이 저장됐는지 확인하지 못했어요. 지금 상태를 확인하고 다시 시도해 주세요." }
        }
        await finish(g, failed: failed)
    }
    /// Items look empty only after the Service confirmed the delete; an earlier success message never outlives a new attempt.
    /// Never held for later: deleting after a reload the member did not see would surprise them. While another request
    /// is in flight nothing is sent and the screen says so.
    public func deleteAll() async {
        guard !view.busy else {
            memberActs(); errorWhenHeld = ""; actionError = "아직 이전 작업 중이라 지우지 않았어요. 잠시 뒤 다시 눌러 주세요."; showErrors(); changed(view); return
        }
        memberActs()
        let g = generation; view.busy = true; view.status = ""; showErrors(); changed(view)
        var failed = false
        do {
            try await erase(); guard g == generation else { return }
            view.items = []; view.loaded = true; view.status = "모두 지웠어요"
        } catch { failed = true; if g == generation { actionError = "모두 지웠는지 확인하지 못했어요. 지금 상태를 확인하고 다시 시도해 주세요." } }
        await finish(g, failed: failed)
    }
}
