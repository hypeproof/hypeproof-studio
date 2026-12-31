#if DEBUG
import Foundation
import CryptoKit
import UserNotifications

/// Simulator journeys replace external transports, never the app's account,
/// outbox, persistence or voice state machines. This file has no Release code.
@MainActor enum NativeJourneyFixture {
    /// The observation-import journey: a synthetic library of three photos, never the real photo library.
    nonisolated static var observationImport: Bool { enabled && JourneyConfiguration.scenario == "observation-import" }
    nonisolated static var inlineQuestions: Bool { enabled && ["inline-question", "quiz-change", "observation-import"].contains(JourneyConfiguration.scenario) }
    /// The quiz-change journey: the phone's quiz task screen talks to a fake host, never a real one.
    nonisolated static var quizChange: Bool { enabled && JourneyConfiguration.scenario == "quiz-change" }
    /// The fake host answers the first change request and rejects every later one with the reason offline.
    static func makeQuizChangeHost() -> QuizChangeHost { QuizChangeFixtureHost() }
    /// Only the source line has an observation in the fake host; the other two have none.
    static var quizObservations: LocalHostObservations { LocalHostObservations(source: "통과") }
    static var questionTrace: [String: Any] { JourneyTransport.store.questionTrace() }
    static func questionEvent(_ event: String) { JourneyTransport.store.questionEvent(event) }
    static var feedbackRequests = 0
    static var feedbackLastRequest: URLRequest?
    /// Evidence from the request delivered to the feedback transport, before a synthetic response.
    static var feedbackRequestTrace: String {
        guard let request = feedbackLastRequest,
              let data = request.httpBody,
              let body = try? JSONSerialization.jsonObject(with: data),
              let trace = try? JSONSerialization.data(withJSONObject: [
                "method": request.httpMethod ?? "", "url": request.url?.absoluteString ?? "", "body": body
              ]) else { return "{}" }
        return String(decoding: trace, as: UTF8.self)
    }
    nonisolated static var enabled: Bool { JourneyConfiguration.enabled }
    nonisolated static var dictationFailure: Bool {
        enabled && JourneyConfiguration.scenario == "dictation-failure"
    }
    nonisolated static var namespace: String { JourneyConfiguration.namespace }
    /// Synthetic class input enters the same view initializer as a host-supplied class.
    static var classQuestions: [String]? {
        guard enabled, let input = ProcessInfo.processInfo.environment["HP_NATIVE_JOURNEY_CLASS_QUESTIONS"] else { return nil }
        return try? JSONDecoder().decode([String].self, from: Data(input.utf8))
    }
    nonisolated static var approvalPushEnabled: Bool {
        JourneyConfiguration.enabled && JourneyConfiguration.scenario == "approval-push-test"
    }
    static var trace: String {
        let value = JourneyTransport.store.trace()
        guard !emptyStopBoundary.isEmpty || !requestedPlaybackVoice.isEmpty || !retryStages.isEmpty || !signInTiming.isEmpty
                || !draftSend.isEmpty || !focusTiming.isEmpty || !priorRequestSameTurn.isEmpty,
              var fields = (try? JSONSerialization.jsonObject(with: Data(value.utf8))) as? [String: Any] else { return value }
        if !emptyStopBoundary.isEmpty { fields["empty_stop_boundary"] = emptyStopBoundary }
        if !priorRequestSameTurn.isEmpty { fields["prior_request_same_turn"] = priorRequestSameTurn }
        if !retryStages.isEmpty { fields["retry_stages"] = retryStages }
        if !signInTiming.isEmpty { fields["sign_in_timing"] = signInTiming.fields }
        if !draftSend.isEmpty { fields["draft_send"] = draftSend.fields }
        if !focusTiming.isEmpty { fields["focus"] = focusTiming.fields }
        if !requestedPlaybackVoice.isEmpty { fields["requested_playback_voice"] = requestedPlaybackVoice }
        return String(data: (try? JSONSerialization.data(withJSONObject: fields, options: [.sortedKeys])) ?? Data(), encoding: .utf8) ?? value
    }
    /// Sign-in tap to signed-in marks (#4432 F23). Diagnostics only: the trace gets them as
    /// "sign_in_timing" and each finished attempt logs one "HPStudio sign-in timing" line.
    private static var signInTiming = SignInTiming()
    private static func uptimeMs() -> Int { Int(ProcessInfo.processInfo.systemUptime * 1000) }
    static func signInTap() { guard enabled else { return }; signInTiming.tap(at: uptimeMs()) }
    static func signInAudio(_ result: String) { guard enabled else { return }; signInTiming.audio(result) }
    static func signInVoiceStopped() { guard enabled else { return }; signInTiming.voiceStopped(at: uptimeMs()) }
    static func signInMark(_ name: String) { guard enabled else { return }; signInTiming.mark(name, at: uptimeMs()) }
    static func signInFinished(_ outcome: String) {
        guard enabled, !signInTiming.isEmpty else { return }
        signInTiming.mark(outcome, at: uptimeMs()); teamRuntimeIssue(signInTiming.summary)
    }
    /// Draft applied and Send action marks (#4432 F25). The trace gets "draft_send"; each Send action logs one
    /// "HPStudio draft send" line through the runtime-issue channel.
    private static var draftSend = DraftSendTiming()
    static func draftApplied(length: Int) { guard enabled else { return }; draftSend.edited(length: length, at: uptimeMs()) }
    static func sendAction(length: Int, canSend: Bool) {
        guard enabled else { return }
        draftSend.sent(length: length, canSend: canSend, at: uptimeMs()); teamRuntimeIssue(draftSend.summary)
    }
    /// Composer focus and keyboard marks (#4432 F28). The trace gets "focus"; each focus loss logs one
    /// "HPStudio focus" line through the runtime-issue channel, so a failing test keeps the sequence.
    private static var focusTiming = FocusTiming()
    private static var keyboardObserved = false
    static func focusChanged(_ focused: Bool) {
        guard enabled else { return }
        observeKeyboard()
        focusTiming.record(focused ? "focus" : "blur", at: uptimeMs())
        if !focused { teamRuntimeIssue(focusTiming.summary) }
    }
    /// The keyboard notifications by name, so this file needs no UIKit import
    /// (UIResponder.keyboardWillShowNotification and keyboardWillHideNotification).
    private static func observeKeyboard() {
        guard !keyboardObserved else { return }
        keyboardObserved = true
        for (name, kind) in [("UIKeyboardWillShowNotification", "kb.show"), ("UIKeyboardWillHideNotification", "kb.hide")] {
            NotificationCenter.default.addObserver(forName: Notification.Name(name), object: nil, queue: .main) { _ in
                let now = Int(ProcessInfo.processInfo.systemUptime * 1000)
                Task { @MainActor in focusTiming.record(kind, at: now) }
            }
        }
    }
    private static var retryStages: [String] = []
    static func recordRetry(_ stage: String) {
        guard enabled, JourneyConfiguration.scenario == "retry-once" else { return }
        retryStages.append(stage)
    }
    private static var requestedPlaybackVoice: [String: Any] = [:]
    static func recordRequestedPlaybackVoice(inventory: [[String: String]], requested: [String: String]?,
                                            prefersAssistiveTechnologySettings: Bool) {
        guard realPlayback else { return }
        requestedPlaybackVoice = ["inventory": inventory, "requested": requested ?? [:],
                                  "prefers_assistive_technology_settings": prefersAssistiveTechnologySettings,
                                  "effective_voice": "unobserved"]
    }
    static var responseStop: Bool { enabled && JourneyConfiguration.scenario.hasPrefix("response-stop") }
    static var queuedVoice: Bool { enabled && JourneyConfiguration.scenario == "queued-voice" }
    static var realPlayback: Bool { enabled && JourneyConfiguration.scenario == "voice-playback-real" }
    static var heldPlayback: Bool { enabled && JourneyConfiguration.scenario == "voice-playback-held" }
    /// The Voice V1 lifecycle journey: permission, connection, recognition and playback are
    /// delivered as ports; the session, controller, screen model and sender are the real ones.
    static var voiceV1: Bool { enabled && JourneyConfiguration.scenario == "voice-v1" }
    /// The next reflection POST is refused with 409 reflection_changed (read on the transport's queue).
    nonisolated(unsafe) static var voiceRejectNext = false
    static func rejectNextVoiceSubmit() { if voiceV1 { voiceRejectNext = true } }
    /// Journeys that may deliver a late final from the earlier recognition request.
    static var staleFinalEvents: Bool { heldPlayback || (enabled && JourneyConfiguration.scenario == "voice-answer") }
    /// Real-synthesis path whose voice list returns only after the playback deadline (#4432).
    nonisolated static var slowVoiceInventory: Bool { enabled && JourneyConfiguration.scenario == "voice-inventory-slow" }
    static var periodicVoice: Bool { enabled && JourneyConfiguration.scenario == "voice-periodic-poll" }
    static var pendingPush: Bool { enabled && JourneyConfiguration.scenario == "push-registration-held" }
    private static var pendingPushStarted = false
    static func requestApprovalPushAuthorization() async {
        guard approvalPushEnabled else { return }
        do {
            let granted = try await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])
            NSLog("Approval push fixture authorization granted: %@", String(granted))
        } catch {
            NSLog("Approval push fixture authorization error: %@", error.localizedDescription)
        }
    }
    static func startApprovalPushRegistration(_ controller: AccountPushController?) async {
        guard approvalPushEnabled, let controller else { return }
        if controller.enable() { await controller.register(String(repeating: "d", count: 64)) }
    }
    static func startPendingPushRegistration(_ controller: AccountPushController?) {
        guard pendingPush, !pendingPushStarted, let controller else { return }
        pendingPushStarted = true
        // Synthetic permission/token only: retain the actual controller, private
        // preference file, authenticated HTTP adapter and published-state path.
        guard controller.enable() else { return }
        Task { await controller.register(String(repeating: "d", count: 64)) }
    }
    static func pendingPushObserved(busy: Bool) {
        if pendingPush { JourneyTransport.store.observePendingPush(busy: busy) }
    }
    static var longHistory: Bool { enabled && JourneyConfiguration.scenario == "long-history" }
    static var pendingAnswer: Bool { enabled && JourneyConfiguration.scenario == "pending-answer" }
    static var accessDenied: Bool { enabled && JourneyConfiguration.scenario == "access-denied" }
    static var retryHistory: Bool { enabled && JourneyConfiguration.scenario == "retry-once" && ProcessInfo.processInfo.arguments.contains("--hold-retry-history") }
    static var guestHistory: Bool { enabled && JourneyConfiguration.scenario == "draft-collision" && ProcessInfo.processInfo.arguments.contains("--hold-guest-history") }
    static var logoutSync: Bool { enabled && JourneyConfiguration.scenario == "logout-sync" }
    /// The copy journey orders each synchronization start with the requests, so a read is attributed to the sync that sent it.
    static var copyReply: Bool { enabled && JourneyConfiguration.scenario == "copy-reply" }
    static var syncRecovery: Bool { enabled && ["desktop-list-held", "history-timeout", "history-cancelled"].contains(JourneyConfiguration.scenario) }
    /// For each delivery of earlier-request callbacks: whether that request belonged to the current turn.
    private(set) static var priorRequestSameTurn: [Bool] = []
    static func recordPriorRequestTurn(same: Bool) { if staleFinalEvents { priorRequestSameTurn.append(same) } }
    private(set) static var emptyStopBoundary: [String: Any] = [:]
    static func recordEmptyStopBoundary(active: Bool, phase: String) {
        guard enabled, JourneyConfiguration.scenario == "voice-empty-results" else { return }
        emptyStopBoundary = ["active": active, "phase": phase]
    }
    static func advanceHistory() { if longHistory { JourneyTransport.store.advanceHistory() } }
    static func holdNextHistory() { if logoutSync || accessDenied || retryHistory || guestHistory || pendingAnswer { JourneyTransport.store.armHistory() } }
    static func releaseHistory() { if logoutSync || retryHistory || guestHistory || pendingAnswer { JourneyTransport.store.releaseHistory() } }
    static func releaseResponse() { if pendingAnswer { JourneyTransport.store.releasePendingAnswer() } }
    static func failedDraftRestoreAttempt(eligible: Bool) { if accessDenied { JourneyTransport.store.failedDraftRestoreAttempt(eligible: eligible) } }
    static func failedDraftHistoryApplied() { if accessDenied { JourneyTransport.store.failedDraftHistoryApplied() } }
    static func failedDraftRestored() { if accessDenied { JourneyTransport.store.failedDraftRestored() } }
    static func synchronizationStarted(automatic: Bool) {
        if periodicVoice || queuedVoice || accessDenied || retryHistory || guestHistory || copyReply {
            JourneyTransport.store.synchronizationStarted(automatic: automatic)
        }
    }
    static func finishSecondSpeech() { if periodicVoice { JourneyTransport.store.finishSecondSpeech() } }
    /// Counts the real controller's endpoint and finalize-timeout paths (fixture runs only).
    static func voiceEndpointFinished() { if enabled { JourneyTransport.store.voiceEndpointFinished() } }
    static func voiceFinalizeTimedOut() { if enabled { JourneyTransport.store.voiceFinalizeTimedOut() } }
    static func voiceStartAttempt(mode: String, hasSelection: Bool, canSend: Bool, draftEmpty: Bool) {
        guard enabled else { return }
        JourneyTransport.store.voiceStartAttempt(mode: mode, hasSelection: hasSelection, canSend: canSend, draftEmpty: draftEmpty)
    }
    // The only scenario that leaves the synthetic transport: Service start and the
    // system browser are real, so nothing here can exchange or store credentials.
    static var liveBoundary: Bool { enabled && JourneyConfiguration.scenario == "sign-in-live-boundary" }
    static var service: ConversationService? {
        guard enabled else { return nil }
        if liveBoundary { return ConversationService(session: URLSession(configuration: .ephemeral)) }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [JourneyTransport.self]
        return ConversationService(session: URLSession(configuration: configuration), base: URL(string: "https://native-journey.invalid")!)
    }
    static func authenticate(url: URL) async throws -> URL? {
        guard enabled, !liveBoundary else { return nil }  // live boundary uses the real ASWebAuthenticationSession
        if JourneyConfiguration.scenario == "sign-in-cancel" {
            // The UI cancels the real model operation while this owned transport
            // is suspended. Bound a missing Cancel action rather than hang CI.
            try await Task.sleep(nanoseconds: 15_000_000_000)
            throw CancellationError()
        }
        try await Task.sleep(nanoseconds: 150_000_000)
        try Task.checkCancellation()
        return try JourneyTransport.store.callback(url)
    }
    static func seedAccountDraftIfNeeded(at url: URL, accountID: String) throws {
        guard enabled, accountID == "journey-account", !FileManager.default.fileExists(atPath: url.path) else { return }
        // Simulate an existing local account draft. Do not rewrite it on relaunch
        // or mint a credential; account lookup and file decoding remain real.
        // retry-once with --seed-retry-draft starts the failed-send journey from an
        // unsent draft instead of keyboard input (#4432): run 45842954516 showed the
        // first keyboard on a fresh simulator delivering typed characters after typeText
        // returned. Other gate cases still type into the composer.
        let draft: String
        switch JourneyConfiguration.scenario {
        case "draft-collision": draft = "Existing account draft"
        case "retry-once" where ProcessInfo.processInfo.arguments.contains("--seed-retry-draft"): draft = "Keep my unfinished question"
        case "retry-once" where ProcessInfo.processInfo.arguments.contains("--seed-long-draft"): draft = String(repeating: "a", count: 4001)
        default: return
        }
        var cache = ConversationCache(); cache.draft = draft
        let entry = try JSONSerialization.jsonObject(with: JSONEncoder().encode(cache))
        let snapshot: [String: Any] = ["accountID": accountID, "conversations": [],
                                       "entries": ["personal-reflection": entry]]
        try JSONSerialization.data(withJSONObject: snapshot).write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
    static func speech(deliver: @escaping @MainActor (String, Bool) -> Void,
                       prepareEndpoint: @MainActor (Bool) -> Void = { _ in },
                       stopAfterEmpty: @escaping @MainActor () -> Void = {}) -> Task<Void, Never>? {
        guard enabled else { return nil }
        let capture = JourneyTransport.store.nextSpeech()
        if voiceV1 {
            // Recognition arrives only from the journey's explicit events; the endpoint clock is held.
            prepareEndpoint(true); return nil
        }
        let heldPlaybackContinuation = realPlayback && capture == 2
        // The periodic-poll second capture ends only by its synthetic final after
        // the test's finish tap. Hold its endpoint clock as well: a host stall
        // longer than the 1.6 s endpoint gap must not end it with a partial.
        prepareEndpoint(heldPlaybackContinuation || (periodicVoice && capture == 2))
        if periodicVoice && capture == 2 {
            return Task { @MainActor in
                let text = "I can send a second spoken thought"
                do {
                    // Keep recognition active until a genuine periodic GET is
                    // held and the test delivers this external speech event.
                    // No revision budget: like the hold path below, a fixed
                    // 50-revision (20 s) budget can run out on hosted runners
                    // before the finish tap lands (#4432). Revise until the
                    // finish tap or Stop/background cancels this producer.
                    deliver(text, false)
                    var revision = 0
                    while true {
                        try await Task.sleep(nanoseconds: 400_000_000)
                        try Task.checkCancellation()
                        if JourneyTransport.store.secondSpeechMayFinish() {
                            JourneyTransport.store.finishedSpeech()
                            deliver(text, true)
                            JourneyTransport.store.deliveredSpeech()
                            return
                        }
                        revision = revision % 50 + 1
                        deliver(text + String(repeating: ".", count: revision), false)
                    }
                } catch { /* Real Stop/background cancels this producer. */ }
            }
        }
        if JourneyConfiguration.scenario == "voice-empty-results" {
            return Task { @MainActor in
                do {
                    try await Task.sleep(nanoseconds: 200_000_000)
                    try Task.checkCancellation()
                    // Real controller sees partial -> empty final, an empty
                    // post-playback capture, then useful speech and exhaustion.
                    if capture == 1 || capture == 3 {
                        deliver(capture == 1 ? "들리니" : "다음 생각도 이어갈게요", false)
                        try await Task.sleep(nanoseconds: 300_000_000)
                        try Task.checkCancellation()
                    }
                    JourneyTransport.store.finishedSpeech(); deliver("", true)
                    JourneyTransport.store.deliveredSpeech()
                    if capture == 7 {
                        // After the real empty-result handler schedules its350ms
                        // retry, invoke the actual controller Stop synchronously.
                        // This is timer cancellation evidence, not a user tap.
                        stopAfterEmpty()
                    }
                } catch { /* Stop/background cancels the recognizer producer. */ }
            }
        }
        let hold = JourneyConfiguration.scenario == "voice-hold" || capture > 1
        let text = hold ? "Keep this spoken draft without sending" : "I want to understand my next step"
        return Task { @MainActor in
            do {
                try await Task.sleep(nanoseconds: 200_000_000)
                try Task.checkCancellation(); deliver(text, false)
                if heldPlaybackContinuation {
                    // No synthetic final or wall-clock expiry. The real UI Stop,
                    // app background or test teardown cancels this capture.
                    while !Task.isCancelled { try await Task.sleep(nanoseconds: 400_000_000) }
                } else if !hold {
                    try await Task.sleep(nanoseconds: 300_000_000)
                    try Task.checkCancellation(); JourneyTransport.store.finishedSpeech(); deliver(text, true)
                    JourneyTransport.store.deliveredSpeech()
                } else {
                    // Continue revising partial recognition like ongoing speech.
                    // Stop/background must cancel this producer; a delayed test
                    // must not accidentally let silence submit the held draft.
                    // A fixed 50-revision (20s) budget ran out on hosted runners
                    // before the UI Stop landed; silence then sent a second turn
                    // (#4432). Keep revising until Stop/background cancels.
                    var revision = 0
                    while true {
                        try await Task.sleep(nanoseconds: 400_000_000)
                        try Task.checkCancellation(); revision = revision % 50 + 1
                        deliver(text + String(repeating: ".", count: revision), false)
                    }
                }
            } catch { /* Stopping/backgrounding invalidates this capture. */ }
        }
    }
}

/// Synthetic host for the quiz-change journey: answers task Q1 with version v2 the first time,
/// rejects the second send as offline, and accepts the third send but rejects its re-check as stale.
private final class QuizChangeFixtureHost: QuizChangeHost {
    private var requests = 0
    func requestChange(taskID: String) async throws -> QuizChangeResponse {
        requests += 1
        if requests == 2 { throw QuizChangeRejected(reason: "offline") }
        return QuizChangeResponse(taskID: taskID, version: "v2")
    }
    func changeStatus(requestID: String) async -> LocalHostStatus {
        switch requests {
        case 2: return .rejected(reason: "offline")
        case 3: return .rejected(reason: "stale")
        default: return .applied
        }
    }
}

private enum JourneyConfiguration {
    static let scenario = ProcessInfo.processInfo.environment["HP_NATIVE_JOURNEY"] ?? ""
    static let namespace = ProcessInfo.processInfo.environment["HP_NATIVE_JOURNEY_ID"] ?? ""
    static let enabled = ProcessInfo.processInfo.arguments.contains("--native-journey")
        && ["dictation-failure", "first-answer", "pending-answer", "retry-once", "pending-text-mismatch", "response-stop", "response-stop-denied", "voice-answer", "voice-v1", "voice-hold", "voice-playback-real", "voice-playback-held", "voice-inventory-slow", "voice-empty-results", "voice-periodic-poll", "sign-in-expired", "sign-in-network-failure", "desktop-list-held", "history-timeout", "history-cancelled", "sign-in-cancel", "sign-in-live-boundary", "draft-collision", "access-denied", "queued-voice", "recorded-failure", "long-history", "logout-sync", "member-inbox", "push-registration-held", "approval-push-test", "copy-reply", "markdown-reply", "edit-message", "inline-question", "quiz-change", "observation-import", "service-answer"].contains(scenario)
        && !namespace.isEmpty && namespace.utf8.count <= 64
        && namespace.utf8.allSatisfy { (48...57).contains($0) || (65...90).contains($0) || (97...122).contains($0) || $0 == 45 }
}

private final class JourneyTransport: URLProtocol, @unchecked Sendable {
    static let store = JourneyStore()
    private let stopLock = NSLock()
    private var stopped = false
    private var delayed: DispatchWorkItem?
    private let historyID = UUID()
    private var heldResponse = false
    private var delayedResponse: (Int, [String: Any])?
    // This protocol is installed only in the fixture's private session. Accept
    // every request so an unexpected URL fails locally instead of reaching DNS.
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        do {
            if let response = try Self.store.beginHeldPushRegistration(request) {
                delayedResponse = response
                Task { @MainActor in
                    NativePushCenter.shared.received(["hps": ["schema": "hps-push/1",
                        "delivery_id": JourneyStore.pushDeliveryID, "kind": "question",
                        "id": "fixture-question", "revision": 1]])
                }
                waitForPushObservation(deadline: ProcessInfo.processInfo.systemUptime + 8)
                return
            }
            // Hold only the desktop discovery response, after validating and
            // recording its actual authenticated request. The production HTTP
            // deadline or app teardown owns cancellation; no fixture retry.
            if try holdDesktopListIfNeeded() { return }
            if try Self.store.beginHeldResponse(request) {
                heldResponse = true
                waitForResponse(deadline: ProcessInfo.processInfo.systemUptime + (JourneyConfiguration.scenario == "pending-answer" ? 90 : 20))
                return
            }
            if JourneyConfiguration.scenario == "response-stop", request.url?.path.hasSuffix("/cancel") == true {
                // Commit cancel, then deliver the original POST's terminal error
                // before this acknowledgement. Exercise the real model race.
                delayedResponse = try Self.store.respond(request)
                waitForCancelAcknowledgement(deadline: ProcessInfo.processInfo.systemUptime + 5)
                return
            }
        } catch { client?.urlProtocol(self, didFailWithError: error); return }
        guard Self.store.holdHistory(request, id: historyID) else { complete(); return }
        // UI-driven logout has several real controls before explicit release.
        // A 60s fixture clock expired on hosted runners (10-14s per AX query)
        // and let logout proceed (#4432). Hold until the explicit release; the
        // app's DEBUG-only 90s read budget, stopLoading or app teardown still
        // end it. The progress, retry and draft-collision journeys also need deliberate UI release (90s);
        // all other scenarios keep the 20s fixture clock.
        let fixtureBudget: TimeInterval = JourneyConfiguration.scenario == "logout-sync" ? .infinity : (["pending-answer", "retry-once", "draft-collision"].contains(JourneyConfiguration.scenario) ? 90 : 20)
        waitForSpeech(deadline: ProcessInfo.processInfo.systemUptime + fixtureBudget)
    }
    private func holdDesktopListIfNeeded() throws -> Bool {
        stopLock.lock(); defer { stopLock.unlock() }
        guard !stopped else { return true }
        return try Self.store.beginHeldDesktopList(request, id: historyID)
    }
    private func waitForPushObservation(deadline: TimeInterval) {
        stopLock.lock(); let cancelled = stopped; stopLock.unlock()
        guard !cancelled else { return }
        if Self.store.releaseObservedPush() { complete(); return }
        if ProcessInfo.processInfo.systemUptime >= deadline {
            delayedResponse = (599, ["error": "fixture_push_observation_timeout"]); complete(); return
        }
        let work = DispatchWorkItem { [weak self] in self?.waitForPushObservation(deadline: deadline) }
        stopLock.lock(); delayed = work; let stoppedBeforeSchedule = stopped; stopLock.unlock()
        if stoppedBeforeSchedule { work.cancel(); return }
        DispatchQueue.global().asyncAfter(deadline: .now() + 0.05, execute: work)
    }
    private func waitForCancelAcknowledgement(deadline: TimeInterval) {
        stopLock.lock(); let cancelled = stopped; stopLock.unlock()
        guard !cancelled else { return }
        if Self.store.originalResponseReturned() { complete(); return }
        if ProcessInfo.processInfo.systemUptime >= deadline {
            delayedResponse = (599, ["error": "fixture_response_barrier_timeout"]); complete(); return
        }
        let work = DispatchWorkItem { [weak self] in self?.waitForCancelAcknowledgement(deadline: deadline) }
        stopLock.lock(); delayed = work; let stoppedBeforeSchedule = stopped; stopLock.unlock()
        if stoppedBeforeSchedule { work.cancel(); return }
        DispatchQueue.global().asyncAfter(deadline: .now() + 0.05, execute: work)
    }
    private func waitForResponse(deadline: TimeInterval) {
        stopLock.lock(); let cancelled = stopped; stopLock.unlock()
        guard !cancelled else { return }
        if Self.store.responseMayFinish() || ProcessInfo.processInfo.systemUptime >= deadline { complete(); return }
        let work = DispatchWorkItem { [weak self] in self?.waitForResponse(deadline: deadline) }
        stopLock.lock(); delayed = work; let stoppedBeforeSchedule = stopped; stopLock.unlock()
        if stoppedBeforeSchedule { work.cancel(); return }
        DispatchQueue.global().asyncAfter(deadline: .now() + 0.05, execute: work)
    }
    private func waitForSpeech(deadline: TimeInterval) {
        stopLock.lock(); let cancelled = stopped; stopLock.unlock()
        guard !cancelled else { Self.store.cancelHistory(historyID); return }
        if Self.store.historyMayFinish() { complete(historyOutcome: ["logout-sync", "access-denied", "draft-collision", "pending-answer"].contains(JourneyConfiguration.scenario) ? .explicitRelease : .speech); return }
        if ProcessInfo.processInfo.systemUptime >= deadline {
            complete(historyOutcome: .timeout); return
        }
        let work = DispatchWorkItem { [weak self] in self?.waitForSpeech(deadline: deadline) }
        stopLock.lock(); delayed = work; let stoppedBeforeSchedule = stopped; stopLock.unlock()
        if stoppedBeforeSchedule { work.cancel(); Self.store.cancelHistory(historyID); return }
        DispatchQueue.global().asyncAfter(deadline: .now() + 0.1, execute: work)
    }
    private func complete(historyOutcome: JourneyHistoryOutcome? = nil) {
        stopLock.lock()
        if stopped { stopLock.unlock(); Self.store.cancelHistory(historyID); return }
        // Resolve under the same lock as stopLoading, but never hold that lock
        // across client callbacks (URLSession may synchronously stop loading).
        if let historyOutcome { Self.store.finishHistory(historyID, outcome: historyOutcome) }
        stopLock.unlock()
        do {
            let result: (Int, [String: Any])
            if let delayedResponse { result = delayedResponse }
            else if heldResponse { result = Self.store.finishHeldResponse() }
            else { result = try Self.store.respond(request) }
            let (status, object) = result
            guard let url = request.url, let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"]) else { throw URLError(.badServerResponse) }
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: try JSONSerialization.data(withJSONObject: object))
            client?.urlProtocolDidFinishLoading(self)
            if heldResponse { Self.store.markOriginalResponseDelivered() }
        } catch { client?.urlProtocol(self, didFailWithError: error) }
    }
    override func stopLoading() {
        stopLock.lock(); stopped = true; delayed?.cancel(); delayed = nil
        Self.store.cancelHistory(historyID)
        Self.store.cancelDesktopList(historyID)
        stopLock.unlock()
    }
}

private enum JourneyHistoryOutcome { case speech, explicitRelease, timeout }

private struct JourneyAcceptedTurn: Codable {
    let id: String
    let text: String
}
private struct JourneySnapshot: Codable {
    var paths: [String] = []
    var submittedIDs: [String] = []
    var submittedTexts: [String] = []
    var accepted: [JourneyAcceptedTurn] = []
    var failed: JourneyAcceptedTurn?
    var additionalFailures: [JourneyAcceptedTurn]?
    var historyAccount: Int?
    var historyAdvances: Int?
    var heldTurn: JourneyAcceptedTurn?
    var responseCancelled: Bool?
    var cancelledRequests: [String]?
    var heldResponseReturns: Int?
    var stopHistoryRead: Bool?
    var state = ""
    var challenge = ""
    var callbacks = 0
    var speechCaptures = 0
    var voiceStartAttempts: [String] = []
    var desktopRequests = 0
    var retryFailures = 0
    var historyReads = 0
    var historyTimeoutFailures: Int?
    var historyCancellationFailures: Int?
    var submittedWhileDesktopListHeld: Int?
    var delayedHistoryReads = 0
    var speechEndedDuringHistory = 0
    var approvalDecisionID: String?
    var approvalDecisionChoice: String?
    var questionReads: Int?
    var questionNumber: Int?
    var questionAnswered: [String]?
    var questionSentActions: [String]?
}
private final class JourneyStore: @unchecked Sendable {
    static let pushDeliveryID = "11111111-1111-4111-8111-111111111111"
    private let lock = NSLock()
    private let defaults = UserDefaults.standard
    private let key = "native-journey-server-" + JourneyConfiguration.namespace
    private let code = String(repeating: "a", count: 64)
    private let requestID = String(repeating: "b", count: 64)
    private var value: JourneySnapshot
    func questionTrace() -> [String: Any] {
        lock.lock(); defer { lock.unlock() }
        return ["sent_actions": value.questionSentActions ?? [], "reads": value.questionReads ?? 0, "accepted_keys": value.questionAnswered ?? []]
    }
    func questionEvent(_ event: String) {
        lock.lock(); defer { save(); lock.unlock() }
        if event == "arrive" { value.questionNumber = (value.questionNumber ?? 0) + 1 }
    }
    /// The first card is answered by one tap on a choice; the second has an action and a skip link.
    private func questionCard() -> [String: Any]? {
        guard let number = value.questionNumber, number > 0 else { return nil }
        let key = "q\(number)"
        guard !(value.questionAnswered ?? []).contains(key) else { return nil }
        let tap = number == 1
        return ["schema": "hps-card/1", "key": key, "kind": "qe:question", "attempt": 1, "prompt": "다음에는 무엇을 해 볼까요?",
            "select": tap ? "tap" : "pick", "segments": [["kind": "own_words", "text": "작게 시작하고 싶어요"]],
            "choices": [["id": "small", "label": "작게 해 보기"]],
            "actions": tap ? [] : [["id": "save", "label": "답변 남기기", "primary": true, "needs_answer": true],
                ["id": "revise", "label": "수정하기", "primary": false, "needs_answer": true], ["id": "example", "label": "예시 보기", "primary": false, "needs_answer": true]],
            "skip": "이번에는 넘기기"]
    }
    private func questionResponse(path: String, method: String, body: [String: Any]) -> (Int, [String: Any])? {
        guard NativeJourneyFixture.inlineQuestions else { return nil }
        if path == "/v1/me/cards", method == "GET" {
            value.questionReads = (value.questionReads ?? 0) + 1
            return (200, ["card": questionCard() as Any? ?? NSNull()])
        }
        if path.hasPrefix("/v1/me/cards/"), method == "POST" {
            let pieces = path.split(separator: "/"), action = String(pieces.last ?? "")
            guard pieces.count == 5, body["surface"] as? String == "mobile" else { return (400, ["error": "invalid_request"]) }
            if action == "shown" { return (200, ["ok": true]) }
            guard ["answer", "skip"].contains(action), let card = questionCard(), card["key"] as? String == String(pieces[3]) else { return (409, ["error": "already_answered"]) }
            // An answer records the button's own id from the request body; a skip has none.
            value.questionSentActions = (value.questionSentActions ?? []) + [action == "answer" ? (body["action"] as? String ?? "answer") : action]
            value.questionAnswered = (value.questionAnswered ?? []) + [String(pieces[3])]
            return (200, ["ok": true, "thanks": "서버가 저장했어요", "message": "서버가 넘겼어요"])
        }
        if path.hasPrefix("/v1/me/push-devices/") { return (200, ["recorded": true, "evidence_kind": "client_observed"]) }
        return nil
    }
    private var activeHistoryReads: Set<UUID> = []
    private var activeDesktopLists: Set<UUID> = []
    private var desktopListStarts = 0
    private var desktopListCancellations = 0
    private var speechDelivered = false
    private var pendingAnswerReleases = 0
    private var historyArmed = false
    private var historyReleased = false
    private var logoutDuringHistory = 0
    private var historyBarrierTimeouts = 0
    private var historyBarrierCompletions = 0
    private var historyBarrierCancellations = 0
    private var automaticSynchronization = false
    /// copy-reply only: synchronization starts and requests in the order this store saw them.
    private var syncRequestLog: [String] = []
    private var failedDraftRestoreAttempts: [Bool] = []
    private var restoredFailedDrafts = 0
    private var failedDraftHistoryApplications = 0
    private var periodicHistoryHolds = 0
    private var secondSpeechReleaseRequests = 0
    private var secondSpeechDelivered = false
    private var voiceEndpointFinishes = 0
    private var voiceFinalizeTimeouts = 0
    private var pushEvents: [String] = []
    private var pushInstallation: String?
    init() {
        let key = "native-journey-server-" + JourneyConfiguration.namespace
        value = UserDefaults.standard.data(forKey: key).flatMap { try? JSONDecoder().decode(JourneySnapshot.self, from: $0) } ?? JourneySnapshot()
        if JourneyConfiguration.scenario == "long-history", value.historyAccount == nil {
            value.historyAccount = 1; seedHistory(); save()
        }
    }
    private var failedTurns: [JourneyAcceptedTurn] { (value.failed.map { [$0] } ?? []) + (value.additionalFailures ?? []) }
    private var historyAccount: Int { value.historyAccount ?? 1 }
    private var switchesAccounts: Bool { ["long-history", "logout-sync"].contains(JourneyConfiguration.scenario) }
    /// `HP_TEAM_ACCOUNT_SWITCH=1`: each logout toggles between the team journey account and a second synthetic
    /// account, so a team screen can be reopened by another account after a real logout and sign-in.
    private var teamSecondAccount: Bool { ProcessInfo.processInfo.environment["HP_TEAM_ACCOUNT_SWITCH"] == "1" && historyAccount == 2 }
    private var sessionID: String { switchesAccounts ? "journey-session-\(historyAccount)" : teamSecondAccount ? "journey-session-2" : "journey-session" }
    private var accessToken: String { switchesAccounts ? "journey-access-\(historyAccount)" : teamSecondAccount ? "journey-access-2" : "journey-access" }
    private var accountID: String { switchesAccounts ? "journey-account-\(historyAccount)" : teamSecondAccount ? "journey-account-2" : "journey-account" }
    private func seedHistory() {
        value.accepted = (1...40).map { number in
            JourneyAcceptedTurn(id: "history-\(historyAccount)-\(number)", text: "Account \(historyAccount) thought \(number). I am saving this question to continue later.")
        }
    }
    func advanceHistory() {
        lock.lock(); defer { save(); lock.unlock() }
        guard JourneyConfiguration.scenario == "long-history" else { return }
        let number = value.accepted.count + 1
        value.accepted.append(JourneyAcceptedTurn(id: "history-\(historyAccount)-\(number)", text: "Account \(historyAccount) thought \(number). A new question from another device."))
        value.historyAdvances = (value.historyAdvances ?? 0) + 1
    }
    private func save() { if let bytes = try? JSONEncoder().encode(value) { defaults.set(bytes, forKey: key) } }
    func trace() -> String {
        lock.lock(); defer { lock.unlock() }
        var trace: [String: Any] = ["schema": "hps-native-journey-trace/1", "scenario": JourneyConfiguration.scenario,
            "paths": value.paths, "submitted_ids": value.submittedIDs, "submitted_texts": value.submittedTexts,
            "edit_reply_pending": JourneyConfiguration.scenario == "edit-message" && value.heldTurn != nil,
            "cancelled_requests": value.cancelledRequests ?? [], "held_response_returns": value.heldResponseReturns ?? 0,
            "accepted_turns": value.accepted.count, "failed_turns": failedTurns.count, "browser_callbacks": value.callbacks,
            "speech_captures": value.speechCaptures,
            "held_second_capture_endpoint_clock": JourneyConfiguration.scenario == "voice-playback-real" && value.speechCaptures >= 2,
            "desktop_requests": value.desktopRequests,
            "history_account": historyAccount, "history_advances": value.historyAdvances ?? 0,
            "history_window_messages": min(80, value.accepted.count * 2 + failedTurns.count), "history_revision": value.accepted.count * 2 + failedTurns.count,
            "voice_start_attempts": value.voiceStartAttempts,
            "history_reads": value.historyReads, "delayed_history_reads": value.delayedHistoryReads,
            "history_timeout_failures": value.historyTimeoutFailures ?? 0,
            "history_cancellation_failures": value.historyCancellationFailures ?? 0,
            "desktop_list_starts": desktopListStarts, "held_desktop_lists": activeDesktopLists.count,
            "desktop_list_cancellations": desktopListCancellations,
            "submitted_while_desktop_list_held": value.submittedWhileDesktopListHeld ?? 0,
            "speech_ended_during_history": value.speechEndedDuringHistory,
            "pending_answer_posts": JourneyConfiguration.scenario == "pending-answer" ? value.submittedIDs.count : 0,
            "pending_answer_releases": pendingAnswerReleases,
            "history_barrier_timeouts": historyBarrierTimeouts,
            "history_barrier_completions": historyBarrierCompletions,
            "history_barrier_cancellations": historyBarrierCancellations,
            "history_sync_automatic": automaticSynchronization,
            "sync_request_log": syncRequestLog,
            "periodic_history_holds": periodicHistoryHolds,
            "restored_failed_drafts": restoredFailedDrafts,
            "failed_draft_restore_attempts": failedDraftRestoreAttempts,
            "failed_draft_history_applications": failedDraftHistoryApplications,
            "active_history_reads": activeHistoryReads.count,
            "second_speech_release_requests": secondSpeechReleaseRequests,
            "logout_requests": value.paths.filter { $0 == "POST /v1/auth/logout" }.count,
            "logout_during_history": logoutDuringHistory,
            "push_events": pushEvents,
            "physical_device": "NOT_RUN", "live_authentication": "NOT_RUN", "live_asr": "NOT_RUN"]
        if JourneyConfiguration.scenario == "voice-periodic-poll" {
            // Only this journey asserts them; other traces keep their keys.
            trace["voice_endpoint_finishes"] = voiceEndpointFinishes
            trace["voice_finalize_timeouts"] = voiceFinalizeTimeouts
        }
        return String(data: (try? JSONSerialization.data(withJSONObject: trace, options: [.sortedKeys])) ?? Data(), encoding: .utf8) ?? "{}"
    }
    func beginHeldPushRegistration(_ request: URLRequest) throws -> (Int, [String: Any])? {
        guard JourneyConfiguration.scenario == "push-registration-held", request.httpMethod == "PUT",
              request.url?.path.hasPrefix("/v1/me/push-devices/") == true else { return nil }
        let response = try respond(request)
        guard response.0 == 200 else { throw URLError(.badServerResponse) }
        lock.lock(); defer { lock.unlock() }
        pushEvents.append("registration-held")
        return response
    }
    func observePendingPush(busy: Bool) {
        lock.lock(); defer { lock.unlock() }
        guard pushEvents == ["registration-held"], busy else { return }
        pushEvents.append("notification-observed-busy")
    }
    func releaseObservedPush() -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard pushEvents == ["registration-held", "notification-observed-busy"] else { return false }
        pushEvents.append("registration-released")
        return true
    }
    func beginHeldResponse(_ request: URLRequest) throws -> Bool {
        guard (JourneyConfiguration.scenario.hasPrefix("response-stop") || JourneyConfiguration.scenario == "pending-answer"), request.httpMethod == "POST",
              request.url?.path == "/v1/me/reflection/turns" else { return false }
        let (status, _) = try respond(request)
        guard status == 202 else { throw URLError(.badServerResponse) }
        return true
    }
    func beginHeldDesktopList(_ request: URLRequest, id: UUID) throws -> Bool {
        guard JourneyConfiguration.scenario == "desktop-list-held", request.httpMethod == "GET",
              request.url?.path == "/v1/me/conversations" else { return false }
        let (status, _) = try respond(request)
        guard status == 200 else { throw URLError(.badServerResponse) }
        lock.lock(); defer { lock.unlock() }
        desktopListStarts += 1; activeDesktopLists.insert(id)
        return true
    }
    func cancelDesktopList(_ id: UUID) {
        lock.lock(); defer { lock.unlock() }
        if activeDesktopLists.remove(id) != nil { desktopListCancellations += 1 }
    }
    func responseMayFinish() -> Bool {
        lock.lock(); defer { lock.unlock() }
        return (JourneyConfiguration.scenario == "pending-answer" && pendingAnswerReleases == 1) || value.responseCancelled == true || (JourneyConfiguration.scenario == "response-stop-denied" && value.stopHistoryRead == true)
    }
    func releasePendingAnswer() {
        lock.lock(); defer { lock.unlock() }
        guard JourneyConfiguration.scenario == "pending-answer", value.heldTurn != nil,
              pendingAnswerReleases == 0 else { return }
        pendingAnswerReleases = 1
    }
    func originalResponseReturned() -> Bool {
        lock.lock(); defer { lock.unlock() }; return (value.heldResponseReturns ?? 0) > 0
    }
    func markOriginalResponseDelivered() {
        lock.lock(); defer { save(); lock.unlock() }
        value.heldResponseReturns = (value.heldResponseReturns ?? 0) + 1
    }
    func finishHeldResponse() -> (Int, [String: Any]) {
        lock.lock(); defer { save(); lock.unlock() }
        if JourneyConfiguration.scenario == "pending-answer" {
            // A timeout must fail, never manufacture the successful release.
            guard pendingAnswerReleases == 1, let turn = value.heldTurn else {
                return (599, ["error": "fixture_response_barrier_timeout"])
            }
            value.accepted.append(turn); value.heldTurn = nil
            return (200, reflection(acknowledged: turn.id))
        }
        if JourneyConfiguration.scenario == "response-stop-denied" { return (403, ["error": "reflection_access_required"]) }
        // Service refuses the late answer because the row is no longer running.
        return (404, ["error": "reflection_unavailable"])
    }
    func holdHistory(_ request: URLRequest, id: UUID) -> Bool {
        lock.lock(); defer { save(); lock.unlock() }
        guard request.httpMethod == "GET", request.url?.path == "/v1/me/reflection" else { return false }
        value.historyReads += 1
        // The queued-voice journey deliberately refreshes from Settings. A quiet
        // periodic read may arrive first, but must not consume its held request.
        let queuedVoice = JourneyConfiguration.scenario == "queued-voice"
            && !automaticSynchronization && value.historyReads >= 2 && value.delayedHistoryReads == 0
        let pendingAnswer = JourneyConfiguration.scenario == "pending-answer" && historyArmed
        let logout = JourneyConfiguration.scenario == "logout-sync" && historyArmed
        let failedDraft = JourneyConfiguration.scenario == "access-denied" && historyArmed && automaticSynchronization
        let periodicVoice = JourneyConfiguration.scenario == "voice-periodic-poll"
            && automaticSynchronization && value.accepted.count == 1
            && value.speechCaptures == 2 && periodicHistoryHolds == 0
        let retry = JourneyConfiguration.scenario == "retry-once"
            && ProcessInfo.processInfo.arguments.contains("--hold-retry-history")
            && historyArmed && automaticSynchronization
        let guestRestore = JourneyConfiguration.scenario == "draft-collision"
            && ProcessInfo.processInfo.arguments.contains("--hold-guest-history")
            && historyArmed && automaticSynchronization
        guard queuedVoice || logout || periodicVoice || failedDraft || retry || guestRestore || pendingAnswer else { return false }
        if logout || failedDraft || retry || guestRestore || pendingAnswer { historyArmed = false; historyReleased = false }
        if periodicVoice { periodicHistoryHolds += 1 }
        activeHistoryReads.insert(id); value.delayedHistoryReads += 1
        return true
    }
    func historyMayFinish() -> Bool {
        lock.lock(); defer { lock.unlock() }
        if JourneyConfiguration.scenario == "voice-periodic-poll" { return secondSpeechDelivered }
        return ["logout-sync", "access-denied", "retry-once", "draft-collision", "pending-answer"].contains(JourneyConfiguration.scenario) ? historyReleased : speechDelivered
    }
    func failedDraftRestoreAttempt(eligible: Bool) {
        lock.lock(); defer { lock.unlock() }
        if failedDraftRestoreAttempts.count < 8 { failedDraftRestoreAttempts.append(eligible) }
    }
    func failedDraftHistoryApplied() {
        lock.lock(); defer { lock.unlock() }
        if restoredFailedDrafts > 0 { failedDraftHistoryApplications += 1 }
    }
    func failedDraftRestored() {
        lock.lock(); defer { lock.unlock() }
        guard JourneyConfiguration.scenario == "access-denied" else { return }
        restoredFailedDrafts += 1
        // Observe the completed disk write; release only the synthetic GET.
        historyReleased = true
    }
    func synchronizationStarted(automatic: Bool) {
        lock.lock(); defer { lock.unlock() }; automaticSynchronization = automatic
        if JourneyConfiguration.scenario == "copy-reply" { syncRequestLog.append(automatic ? "SYNC automatic" : "SYNC manual") }
    }
    func finishSecondSpeech() {
        lock.lock(); defer { lock.unlock() }
        guard JourneyConfiguration.scenario == "voice-periodic-poll", automaticSynchronization,
              !activeHistoryReads.isEmpty, value.speechCaptures == 2, value.accepted.count == 1 else { return }
        secondSpeechReleaseRequests += 1
    }
    func voiceEndpointFinished() {
        lock.lock(); defer { lock.unlock() }; voiceEndpointFinishes += 1
    }
    func voiceFinalizeTimedOut() {
        lock.lock(); defer { lock.unlock() }; voiceFinalizeTimeouts += 1
    }
    func secondSpeechMayFinish() -> Bool {
        lock.lock(); defer { lock.unlock() }; return secondSpeechReleaseRequests == 1
    }
    func armHistory() {
        lock.lock(); defer { lock.unlock() }; historyArmed = true
    }
    func releaseHistory() {
        lock.lock(); defer { lock.unlock() }; historyReleased = true
    }
    func finishHistory(_ id: UUID, outcome: JourneyHistoryOutcome) {
        lock.lock(); defer { lock.unlock() }
        guard activeHistoryReads.remove(id) != nil else { return }
        switch outcome {
        case .speech, .explicitRelease: historyBarrierCompletions += 1
        case .timeout: historyBarrierTimeouts += 1
        }
    }
    func cancelHistory(_ id: UUID) {
        lock.lock(); defer { lock.unlock() }
        if activeHistoryReads.remove(id) != nil { historyBarrierCancellations += 1 }
    }
    func finishedSpeech() {
        lock.lock(); defer { save(); lock.unlock() }
        if !activeHistoryReads.isEmpty { value.speechEndedDuringHistory += 1 }
    }
    func deliveredSpeech() {
        // Release only after the real voice callback has synchronously queued
        // its durable send. UI automation latency cannot outrun a fixed delay.
        lock.lock(); defer { lock.unlock() }; speechDelivered = true
        if JourneyConfiguration.scenario == "voice-periodic-poll", value.speechCaptures == 2 {
            secondSpeechDelivered = true
        }
    }
    func callback(_ url: URL) throws -> URL {
        lock.lock(); defer { save(); lock.unlock() }
        guard JourneyConfiguration.enabled, !value.state.isEmpty,
              url.scheme == "https", url.host == "hypeproof-ai.xyz", url.path == "/api/studio-native",
              URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "request" })?.value == requestID else { throw URLError(.badServerResponse) }
        if JourneyConfiguration.scenario == "sign-in-network-failure" { throw URLError(.timedOut) }
        value.callbacks += 1
        if JourneyConfiguration.scenario == "sign-in-expired" {
            return URL(string: "hypeproof-studio-mobile://account-return?error=login_expired&state=" + value.state)!
        }
        return URL(string: "hypeproof-studio-mobile://account-return?code=" + code + "&state=" + value.state)!
    }
    func nextSpeech() -> Int {
        lock.lock(); defer { save(); lock.unlock() }
        value.speechCaptures += 1; return value.speechCaptures
    }
    func voiceStartAttempt(mode: String, hasSelection: Bool, canSend: Bool, draftEmpty: Bool) {
        lock.lock(); defer { save(); lock.unlock() }
        // Only synthetic journey state, never account IDs or dictated words.
        // Keep this bounded even when a future UI test repeatedly starts voice.
        if value.voiceStartAttempts.count < 12 {
            value.voiceStartAttempts.append("mode=\(mode);selected=\(hasSelection);can_send=\(canSend);draft_empty=\(draftEmpty)")
        }
    }
    private func requestBody(_ request: URLRequest) throws -> [String: Any] {
        var data = request.httpBody ?? Data()
        if data.isEmpty, let stream = request.httpBodyStream {
            stream.open(); defer { stream.close() }
            var buffer = [UInt8](repeating: 0, count: 2048)
            while stream.hasBytesAvailable {
                let count = stream.read(&buffer, maxLength: buffer.count)
                guard count >= 0, data.count + count <= 16384 else { throw URLError(.dataLengthExceedsMaximum) }
                if count == 0 { break }; data.append(contentsOf: buffer.prefix(count))
            }
        }
        guard !data.isEmpty else { return [:] }
        guard let result = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw URLError(.cannotParseResponse) }
        return result
    }
    /// The Service's own answer, word for word (hypeproof-service worker/src/lib/reflection-stop.ts).
    private static let serviceAnswer = """
    이 내용은 AI에 보내지 않았어요. 다른 뜻이었다면 표현을 바꿔 다시 보내 주세요. 걱정되는 일이 있으면 믿을 수 있는 사람에게 이야기해 주세요.

    혼자 고민하지 않아도 돼요. 언제든 전화로 이야기할 수 있어요.
    자살예방상담전화 109
    청소년상담 1388 (휴대전화는 지역번호+1388, 문자는 1388)
    """
    private func reflection(acknowledged: String? = nil) -> [String: Any] {
        if NativeJourneyFixture.inlineQuestions {
            // A person's first question card can arrive before the first message.
            if ProcessInfo.processInfo.arguments.contains("--journey-without-messages") {
                return ["state": ["id": "personal-reflection", "revision": 0, "messages": [[String: Any]](), "has_earlier": false, "turn": NSNull()],
                        "opening": "무엇이 궁금한가요?", "hint": "", "acknowledged_id": NSNull()]
            }
            return ["state": ["id": "personal-reflection", "revision": 2, "messages": [
                ["id": "m1", "role": "user", "content": "첫 번째 말", "created_at": 1000],
                ["id": "m2", "role": "assistant", "content": "두 번째 말", "created_at": 2000]], "has_earlier": false, "turn": NSNull()],
                "opening": "무엇이 궁금한가요?", "hint": "", "acknowledged_id": NSNull()]
        }
        if JourneyConfiguration.scenario == "edit-message" {
            // The simulated Service retains old turns; local replacement belongs to the app.
            var messages: [[String: Any]] = [
                ["id": "edit-question-1", "role": "user", "content": "질문1", "created_at": 1],
                ["id": "edit-answer-1", "role": "assistant", "content": "답변1", "created_at": 2],
                ["id": "edit-question-2", "role": "user", "content": "질문2", "created_at": 3],
                ["id": "edit-answer-2", "role": "assistant", "content": "답변2", "created_at": 4]
            ]
            var turn: Any = NSNull()
            if let held = value.heldTurn {
                messages.append(["id": held.id, "role": "user", "content": held.text, "created_at": 5])
                turn = ["id": held.id, "text": held.text, "status": "running", "created_at": 5, "updated_at": 5]
            }
            return ["state": ["id": "personal-reflection", "revision": messages.count, "messages": messages,
                               "has_earlier": false, "turn": turn], "opening": "질문", "hint": "힌트"]
        }
        if JourneyConfiguration.scenario == "pending-text-mismatch", let id = value.submittedIDs.first {
            // An unacknowledged send followed by an inconsistent history read.
            // Keep the real decoder/outbox responsible for retaining local words.
            return ["state": ["id": "personal-reflection", "revision": 1,
                              "messages": [["id": id, "role": "user", "content": "Different words from history", "created_at": 1000]],
                              "has_earlier": false, "turn": NSNull()],
                    "opening": "What would you like to understand about yourself?", "hint": "One unfinished thought is enough.",
                    "acknowledged_id": NSNull()]
        }
        if let held = value.heldTurn {
            return ["state": ["id": "personal-reflection", "revision": 1,
                    "messages": [["id": held.id, "role": "user", "content": held.text, "created_at": 1000]],
                    "has_earlier": false, "turn": ["id": held.id, "text": held.text,
                        "status": JourneyConfiguration.scenario == "response-stop-denied" ? "failed" : (value.responseCancelled == true ? "cancelled" : "running"), "created_at": 1000, "updated_at": 1000]],
                    "opening": "What would you like to understand about yourself?", "hint": "One unfinished thought is enough."]
        }
        var messages: [[String: Any]] = []
        let failureOffset = failedTurns.count
        for (index, failed) in failedTurns.enumerated() {
            messages.append(["id": failed.id, "role": "user", "content": failed.text, "created_at": (index + 1) * 1000])
        }
        for (index, turn) in value.accepted.enumerated() {
            let userMessage: [String: Any] = [
                "id": turn.id, "role": "user", "content": turn.text,
                "created_at": (index * 2 + 1 + failureOffset) * 1000,
            ]
            let assistantMessage: [String: Any] = [
                "id": "answer-" + turn.id, "role": "assistant",
                "content": JourneyConfiguration.scenario == "long-history" ? "Account \(historyAccount) answer \(index + 1). What would you like to try next? This saved reply stays with its own conversation." : (JourneyConfiguration.scenario == "voice-playback-real" ? "내일은 어떤 작은 일을 해 보고 싶나요?" : JourneyConfiguration.scenario == "copy-reply" ? "첫 줄\n둘째 줄" : JourneyConfiguration.scenario == "markdown-reply" ? "- **아이디어 정리:** 생각을 적어요\n**중요**와 `코드`\n- 사과\n\n1. 배\n2. 마무리\n# 제목\n" : "What small change would make tomorrow better?"),
                "created_at": (index * 2 + 2 + failureOffset) * 1000,
            ]
            messages.append(userMessage)
            messages.append(assistantMessage)
        }
        var state: [String: Any] = ["id": "personal-reflection", "revision": value.accepted.count * 2 + failureOffset,
                                   "messages": JourneyConfiguration.scenario == "long-history" ? Array(messages.suffix(80)) : messages,
                                   "has_earlier": JourneyConfiguration.scenario == "long-history" && messages.count > 80, "turn": NSNull()]
        if let failed = failedTurns.last {
            state["turn"] = ["id": failed.id, "text": failed.text, "status": "failed", "created_at": 1000, "updated_at": 1000]
        }
        // service-answer: the Service answers the latest message itself. The answer is made for each read and
        // is not kept, so the revision does not count it and it is gone once a later message exists.
        if JourneyConfiguration.scenario == "service-answer", value.accepted.isEmpty, let own = failedTurns.last {
            state["messages"] = messages + [["id": own.id + "-answer", "role": "assistant", "content": Self.serviceAnswer, "created_at": 1000]]
            state["turn"] = ["id": own.id, "text": own.text, "status": "completed", "created_at": 1000, "updated_at": 1000]
        }
        if let last = value.accepted.last {
            state["turn"] = ["id": last.id, "text": last.text, "status": "completed", "created_at": 1000, "updated_at": 2000]
        }
        return ["state": state, "opening": "What would you like to understand about yourself?", "hint": "One unfinished thought is enough.",
                "acknowledged_id": acknowledged as Any? ?? NSNull()]
    }
    private func approvalCard() -> [String: Any] {
        let now = Date().timeIntervalSince1970
        var decision: Any = NSNull()
        if let id = value.approvalDecisionID, let choice = value.approvalDecisionChoice {
            decision = ["id": id, "choice": choice, "status": "awaiting_processing", "created_at": now]
        }
        return ["id": "member-card", "request_digest": String(repeating: "d", count: 64),
                "source": ["repo": "hypeproof/hypeproof-studio", "pr": 3788, "head": String(repeating: "a", count: 40), "base": String(repeating: "b", count: 40), "policy_digest": String(repeating: "b", count: 64), "evidence_digest": String(repeating: "c", count: 64), "context_digest": String(repeating: "e", count: 64)],
                "reviewer": "synthetic-reviewer", "brief": ["authored": ["Small synthetic change"], "verified": ["Fixture evidence only"]],
                "state": value.approvalDecisionID == nil ? "pending" : "submitting", "created_at": now - 60,
                "expires_at": now + 3600, "lease_expires_at": now + 50, "can_decide": value.approvalDecisionID == nil,
                "unavailable_reason": NSNull(), "decision": decision, "review": NSNull()]
    }
    private func approvalPushTestCard() -> [String: Any] {
        let now = Date().timeIntervalSince1970
        let sha = String(repeating: "a", count: 40)
        let digest = String(repeating: "a", count: 64)
        return ["id": "SMK-11111111-1111-4111-8111-111111111111", "request_digest": digest,
                "source": ["repo": "hypeproof/approval-push-test", "pr": 1, "head": sha, "base": sha,
                           "policy_digest": digest, "evidence_digest": digest, "context_digest": digest],
                "reviewer": "synthetic-reviewer", "brief": ["authored": ["summary: 테스트 · 승인 푸시"], "verified": ["Fixture evidence only"]],
                "state": "pending", "created_at": now - 1, "expires_at": now + 1200,
                "lease_expires_at": 0, "can_decide": false, "decision": NSNull(), "review": NSNull()]
    }
    func respond(_ request: URLRequest) throws -> (Int, [String: Any]) {
        lock.lock(); defer { save(); lock.unlock() }
        guard JourneyConfiguration.enabled, request.url?.host == "native-journey.invalid", request.url?.scheme == "https" else { throw URLError(.unsupportedURL) }
        let path = request.url!.path, method = request.httpMethod ?? "GET"
        value.paths.append(method + " " + path)
        if JourneyConfiguration.scenario == "copy-reply" { syncRequestLog.append(method + " " + path) }
        let body = try requestBody(request)
        switch (method, path) {
        case ("POST", "/v1/auth/native/start"):
            guard let state = body["state"] as? String, state.utf8.count == 64,
                  let challenge = body["code_challenge"] as? String, challenge.utf8.count == 43,
                  body["code_challenge_method"] as? String == "S256",
                  body["redirect_uri"] as? String == "hypeproof-studio-mobile://account-return" else { return (400, ["error": "invalid_request"]) }
            value.state = state; value.challenge = challenge
            return (200, ["authorization_uri": "https://hypeproof-ai.xyz/api/studio-native?request=" + requestID, "expires_in": 600])
        case ("POST", "/v1/auth/native/exchange"):
            guard body["code"] as? String == code, let verifier = body["code_verifier"] as? String,
                  body["redirect_uri"] as? String == "hypeproof-studio-mobile://account-return", value.callbacks > 0 else { return (400, ["error": "invalid_request"]) }
            let actual = Data(SHA256.hash(data: Data(verifier.utf8))).base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
            guard actual == value.challenge else { return (400, ["error": "invalid_grant"]) }
            return (200, ["access_token": accessToken, "refresh_token": String(repeating: "c", count: 64), "expires_in": 3600, "session_id": sessionID])
        case ("POST", "/v1/auth/logout"):
            if JourneyConfiguration.scenario == "logout-sync" {
                guard request.value(forHTTPHeaderField: "Authorization") == "Bearer " + accessToken else { return (401, ["error": "account_required"]) }
                if !activeHistoryReads.isEmpty { logoutDuringHistory += 1 }
                value.historyAccount = historyAccount == 1 ? 2 : 1
            }
            if JourneyConfiguration.scenario == "long-history" {
                value.historyAccount = historyAccount + 1; seedHistory()
            }
            if !switchesAccounts, ProcessInfo.processInfo.environment["HP_TEAM_ACCOUNT_SWITCH"] == "1" {
                value.historyAccount = historyAccount == 2 ? 1 : 2
            }
            return (200, ["ok": true])
        default: break
        }
        guard request.value(forHTTPHeaderField: "Authorization") == "Bearer " + accessToken else { return (401, ["error": "account_required"]) }
        if let response = questionResponse(path: path, method: method, body: body) { return response }
        if NativeJourneyFixture.approvalPushEnabled, method == "GET", path == "/v1/me/team-requests/access" {
            return (404, ["error": "not_found"])
        }
        if NativeJourneyFixture.approvalPushEnabled, path.hasPrefix("/v1/me/push-devices/") {
            let parts = path.split(separator: "/")
            if method == "PUT", parts.count == 4, body["token"] as? String == String(repeating: "d", count: 64) {
                pushInstallation = String(parts[3])
                return (200, ["schema": "hps-push-device/1", "id": String(parts[3]), "active": true, "generation": 1])
            }
            if method == "POST", parts.count == 5, parts[4] == "opened", pushInstallation == String(parts[3]),
               body["delivery_id"] as? String == "22222222-2222-4222-8222-222222222222" {
                return (200, ["recorded": true, "evidence_kind": "client_observed"])
            }
            return (409, ["error": "unexpected_fixture_push_request"])
        }
        if JourneyConfiguration.scenario == "push-registration-held", path.hasPrefix("/v1/me/push-devices/") {
            let parts = path.split(separator: "/")
            guard parts.count >= 4, UUID(uuidString: String(parts[3]))?.uuidString.lowercased() == String(parts[3]) else { return (400, ["error": "invalid_fixture_installation"]) }
            let installation = String(parts[3])
            if method == "PUT", parts.count == 4, pushInstallation == nil,
               Set(body.keys) == Set(["schema", "platform", "token", "permission"]),
               body["schema"] as? String == "hps-push-device/1", body["platform"] as? String == "ios",
               body["token"] as? String == String(repeating: "d", count: 64), body["permission"] as? String == "granted" {
                pushInstallation = installation
                return (200, ["schema": "hps-push-device/1", "id": installation, "active": true, "generation": 1])
            }
            if method == "POST", parts.count == 5, parts[4] == "opened", pushInstallation == installation,
               Set(body.keys) == Set(["schema", "delivery_id"]), body["schema"] as? String == "hps-push-open/1",
               body["delivery_id"] as? String == Self.pushDeliveryID,
               pushEvents == ["registration-held", "notification-observed-busy", "registration-released"] {
                pushEvents.append("opened")
                return (200, ["recorded": true, "evidence_kind": "client_observed"])
            }
            return (409, ["error": "unexpected_fixture_push_request"])
        }
        switch (method, path) {
        case ("GET", "/v1/me"):
            return (200, ["account": ["id": accountID, "status": "active"], "session_id": sessionID])
        case ("GET", "/v1/me/approval-inbox"):
            if NativeJourneyFixture.approvalPushEnabled {
                return (200, ["schema": "hps-member-approval-inbox/1", "availability": "ready",
                              "cards": [approvalCard(), approvalPushTestCard()]])
            }
            return (200, ["schema": "hps-member-approval-inbox/1", "availability": JourneyConfiguration.scenario == "member-inbox" ? "ready" : "not_enrolled", "cards": JourneyConfiguration.scenario == "member-inbox" ? [approvalCard()] : []])
        case ("GET", "/v1/me/approval-inbox/member-card"): return (200, approvalCard())
        case ("POST", "/v1/me/approval-inbox/member-card/decisions"):
            guard Set(body.keys) == Set(["id", "request_digest", "choice"]), let id = body["id"] as? String, UUID(uuidString: id) != nil,
                  body["request_digest"] as? String == String(repeating: "d", count: 64), let choice = body["choice"] as? String, ["approve", "reject", "question"].contains(choice), value.approvalDecisionID == nil else { return (409, ["error": "approval_conflict"]) }
            value.approvalDecisionID = id; value.approvalDecisionChoice = choice
            // The durable server decision exists, but the first response is uncertain.
            return (503, ["error": "synthetic_response_lost"])
        case ("GET", "/v1/me/conversations"):
            if JourneyConfiguration.scenario == "long-history" {
                return (200, ["conversations": [["id": "history-peer", "title": "Saved desktop conversation", "host_session_id": "synthetic-host", "revision": 80, "updated_at": 80000]]])
            }
            return (200, ["conversations": []])
        case ("GET", "/v1/me/conversations/history-peer/requests") where JourneyConfiguration.scenario == "long-history":
            return (200, ["requests": []])
        case ("GET", "/v1/me/conversations/history-peer/events") where JourneyConfiguration.scenario == "long-history":
            let after = Int(URLComponents(url: request.url!, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "after" })?.value ?? "0") ?? 0
            var events: [[String: Any]] = []
            for number in 1...80 where number > after {
                let message: [String: Any] = ["id": "peer-\(number)", "role": number % 2 == 0 ? "assistant" : "user", "content": "Desktop message \(number). A saved conversation with the same number of messages, but its own reading position.", "created_at": number * 1000]
                events.append(["seq": number, "client_event_id": "peer-event-\(number)", "message": message])
            }
            return (200, ["events": events, "cursor": 80, "has_more": false])
        case ("GET", "/v1/me/reflection"):
            if JourneyConfiguration.scenario == "history-cancelled", (value.historyCancellationFailures ?? 0) == 0 {
                value.historyCancellationFailures = 1
                throw URLError(.cancelled)
            }
            if JourneyConfiguration.scenario == "history-timeout", (value.historyTimeoutFailures ?? 0) == 0 {
                value.historyTimeoutFailures = 1
                throw URLError(.timedOut)
            }
            if JourneyConfiguration.scenario == "response-stop-denied", value.heldTurn != nil { value.stopHistoryRead = true }
            return (200, reflection())
        case ("POST", "/v1/me/reflection/turns"):
            guard let id = body["id"] as? String, let text = body["text"] as? String,
                  let revision = body["revision"] as? Int else { return (400, ["error": "invalid_request"]) }
            value.submittedIDs.append(id); value.submittedTexts.append(text)
            if JourneyConfiguration.scenario == "voice-v1", NativeJourneyFixture.voiceRejectNext {
                NativeJourneyFixture.voiceRejectNext = false
                return (409, ["error": "reflection_changed"])
            }
            if JourneyConfiguration.scenario == "edit-message" {
                guard revision == 4, value.heldTurn == nil else { return (409, ["error": "reflection_changed"]) }
                value.heldTurn = JourneyAcceptedTurn(id: id, text: text)
                return (202, reflection())
            }
            if !activeDesktopLists.isEmpty { value.submittedWhileDesktopListHeld = (value.submittedWhileDesktopListHeld ?? 0) + 1 }
            if JourneyConfiguration.scenario.hasPrefix("response-stop") || JourneyConfiguration.scenario == "pending-answer" {
                guard revision == 0, value.heldTurn == nil else { return (409, ["error": "reflection_changed"]) }
                value.heldTurn = JourneyAcceptedTurn(id: id, text: text)
                return (202, reflection())
            }
            if JourneyConfiguration.scenario == "pending-text-mismatch" {
                return (503, ["error": "fixture_unavailable"])
            }
            if ["retry-once", "markdown-reply"].contains(JourneyConfiguration.scenario), value.retryFailures == 0 {
                value.retryFailures += 1; return (503, ["error": "fixture_unavailable"])
            }
            if let old = value.accepted.first(where: { $0.id == id }) {
                return old.text == text ? (200, reflection(acknowledged: id)) : (409, ["error": "reflection_changed"])
            }
            // Match Service's persisted failure: the user event and terminal ID
            // survive a failed response. Replaying that ID cannot run a new turn.
            if let failed = failedTurns.first(where: { $0.id == id }) {
                return failed.text == text ? (200, reflection(acknowledged: id)) : (409, ["error": "reflection_changed"])
            }
            guard revision == value.accepted.count * 2 + failedTurns.count else { return (409, ["error": "reflection_changed"]) }
            if JourneyConfiguration.scenario == "access-denied" || (JourneyConfiguration.scenario == "recorded-failure" && failedTurns.isEmpty) {
                let failed = JourneyAcceptedTurn(id: id, text: text)
                if value.failed == nil { value.failed = failed }
                else { value.additionalFailures = (value.additionalFailures ?? []) + [failed] }
                return JourneyConfiguration.scenario == "access-denied"
                    ? (403, ["error": "reflection_access_required"])
                    : (503, ["error": "reflection_ai_unavailable"])
            }
            if JourneyConfiguration.scenario == "service-answer", failedTurns.isEmpty {
                value.failed = JourneyAcceptedTurn(id: id, text: text)
                return (200, reflection(acknowledged: id))
            }
            value.accepted.append(JourneyAcceptedTurn(id: id, text: text))
            return (200, reflection(acknowledged: id))
        default:
            if JourneyConfiguration.scenario == "response-stop", method == "POST", let held = value.heldTurn,
               path == "/v1/me/reflection/turns/" + held.id + "/cancel", body.isEmpty {
                value.responseCancelled = true
                value.cancelledRequests = (value.cancelledRequests ?? []) + [held.id]
                return (200, reflection())
            }
            if path.hasPrefix("/v1/me/conversations/") { value.desktopRequests += 1 }
            return (599, ["error": "unexpected_fixture_route"])
        }
    }
}
#endif
