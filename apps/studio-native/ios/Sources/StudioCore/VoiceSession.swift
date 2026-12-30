import Foundation

/// Source is evidence supplied by the input adapter, never inferred from loudness.
/// Speech.framework does not identify the speaker: that adapter uses unknown.
public enum VoiceInputDecision {
    public enum Source: Sendable { case silence, noise, background, echo, user, unknown }
    public enum Decision: Equatable, Sendable { case ignore, confirm, send }
    public static func decide(text: String, source: Source, output: String) -> Decision {
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines.union(.punctuationCharacters))
        guard !words.isEmpty, !["음", "어", "아", "응", "네", "예", "으음", "아하", "어어"].contains(words) else { return .ignore }
        switch source {
        case .silence, .noise, .background, .echo: return .ignore
        case .user: return .send
        case .unknown:
            // Exact output overlap is additional echo evidence, not speaker identification.
            if !output.isEmpty, output.contains(words) { return .ignore }
            return .confirm
        }
    }
}

/// Conversation-local context, never a person-memory fact store. Only an explicit
/// user correction establishes spelling; all model interpretations stay uncertain.
public struct VoiceConversationContext: Sendable {
    /// What the device confirmed was played. Cancelled or queued parts never appear.
    public struct Heard: Equatable, Sendable {
        public var segments: [String] = []
        public var positionKnown = true
        public init() {}
    }
    public private(set) var target: String?
    public private(set) var uncertainties: [String] = []
    public var confirmedFacts: [String] { target.map { ["대상 표기: " + $0] } ?? [] }
    public init() {}
    public mutating func observeInterpretation(_ value: String) {
        guard !value.isEmpty, !uncertainties.contains(value) else { return }
        uncertainties = Array((uncertainties + [value]).suffix(8))
    }
    /// Rehydrate only explicit spelling corrections written in durable user turns.
    public mutating func restore(userMessages: [String]) {
        let prefix = "사용자가 정정한 대상 표기: "
        for message in userMessages {
            for line in message.split(separator: "\n") where line.hasPrefix(prefix) {
                let value = String(line.dropFirst(prefix.count))
                if !value.isEmpty { target = value }
            }
        }
    }
    public mutating func request(for transcript: String, heard: Heard = Heard()) -> String {
        var words = transcript
        // Only the explicit Korean correction form establishes spelling.
        let pattern = #"^\s*[^\n]+(?:이|가) 아니라 (.+?)(?:입니다|이에요|예요|이야|야)[.!?]?\s*$"#
        if let expression = try? NSRegularExpression(pattern: pattern),
           let match = expression.firstMatch(in: transcript, range: NSRange(transcript.startIndex..., in: transcript)),
           let range = Range(match.range(at: 1), in: transcript) {
            let name = String(transcript[range]).trimmingCharacters(in: .whitespaces)
            if !name.isEmpty {
                target = name
                observeInterpretation("대상 종류 미확정")
                words = "대상 표기를 " + name + "(으)로 정정했어요."
            }
        }
        var lines = [words]
        if let target { lines.append("사용자가 정정한 대상 표기: " + target) }
        if !uncertainties.isEmpty { lines.append("미확정 해석 (사실로 저장하지 않음): " + uncertainties.joined(separator: "; ")) }
        if !heard.segments.isEmpty {
            lines.append("출력 완료가 확인된 내용: " + heard.segments.joined(separator: " "))
            lines.append("취소된 나머지는 듣지 않은 것으로 처리하세요.")
        }
        if !heard.positionKnown { lines.append("부분 출력의 텍스트 위치 미확정. 전체 답변을 들었다고 가정하지 마세요.") }
        return lines.joined(separator: "\n")
    }
}

/// Permission, transport and audio adapters report events here. Only commands
/// returned for the active generation may reach capture, playback or submission.
public struct VoiceSession: Sendable {
    public enum End: CaseIterable, Sendable { case stop, screenExit, background, failure }
    /// Exactly one of these is reported at any time.
    public enum State: String, Equatable, Sendable { case idle, connecting, listening, preparing, speaking, muted, ended, error }
    public enum Heard: Equatable, Sendable { case known([String]), unknown }
    public struct Request: Equatable, Sendable {
        public let id: UUID
        public let text: String
        public let heard: [UUID: Heard]
    }
    public enum Command: Equatable, Sendable {
        case authorize, connect, capture, stopCapture, disconnect, release
        case submit(Request), cancelOutput(UUID), play(UUID, Int)
    }
    public enum Event: Sendable {
        case start(UUID), permission(UUID), connected(UUID), disconnected(UUID)
        /// A partial recognition is never submitted; only the final `recognized` of the utterance is.
        case partial(UUID, String)
        case recognized(UUID, String, VoiceInputDecision.Source), confirm(UUID)
        case interpretation(UUID, String), response(UUID, UUID, [String])
        case synthesized(UUID, UUID, Int), playbackStarted(UUID, UUID), played(UUID, UUID, Int)
        case interrupt, mute, end(End)
    }
    private struct Output: Sendable {
        let id: UUID
        let segments: [String]
        var scheduled: Set<Int> = []
        var completed = 0
        var started = false
    }
    public private(set) var token: UUID?
    public private(set) var capturing = false
    public private(set) var connected = false
    public private(set) var ownsSession = false
    public private(set) var pendingConfirmation = ""
    public private(set) var context = VoiceConversationContext()
    public private(set) var lastRequest: Request?
    public private(set) var heard: [UUID: Heard] = [:]
    private var heardOrder: [UUID] = []
    private var permissionGranted = false
    private var muted = false
    private var finished: End?
    private var awaitingResponse = false
    private var output: Output?
    public var activeSessions: Int { ownsSession ? 1 : 0 }
    public var queuedSegments: [String] { output.map { Array($0.segments.dropFirst($0.completed)) } ?? [] }
    public var responseID: UUID? { output?.id }
    public var state: State {
        if let finished { return finished == .failure ? .error : .ended }
        guard ownsSession else { return .idle }
        if muted { return .muted }
        if !connected { return .connecting }
        // A question held for confirmation has closed the microphone and is being prepared.
        if !pendingConfirmation.isEmpty || awaitingResponse || (output.map { !$0.started } ?? false) { return .preparing }
        guard let output, output.completed < output.segments.count else { return .listening }
        return .speaking
    }
    public init() {}
    public mutating func restore(userMessages: [String]) {
        guard context.target == nil else { return }
        context.restore(userMessages: userMessages)
    }
    private func active(_ token: UUID) -> Bool { self.token == token && ownsSession && !muted }
    private mutating func interrupt() -> [Command] {
        awaitingResponse = false
        guard let old = output else { return [] }
        // A played segment boundary establishes the exact contiguous prefix.
        // Starting output without any boundary must remain unknown.
        heard[old.id] = old.started && old.completed == 0 ? .unknown : .known(Array(old.segments.prefix(old.completed)))
        output = nil
        // An answer heard to its end needs no note in the next request; only a cut one does.
        guard old.completed < old.segments.count else { return [] }
        heardOrder.append(old.id)
        if heardOrder.count > 32 { heard.removeValue(forKey: heardOrder.removeFirst()) }
        return [.cancelOutput(old.id)]
    }
    private mutating func submit(_ text: String) -> [Command] {
        let cancelled = interrupt()
        pendingConfirmation = ""
        var evidence = VoiceConversationContext.Heard()
        for id in heardOrder {
            switch heard[id] {
            case .known(let segments): evidence.segments += segments
            case .unknown: evidence.positionKnown = false
            case nil: break
            }
        }
        let request = Request(id: UUID(), text: context.request(for: text, heard: evidence), heard: heard)
        lastRequest = request; awaitingResponse = true
        return cancelled + [.submit(request)]
    }
    @discardableResult public mutating func handle(_ event: Event) -> [Command] {
        switch event {
        case .start(let token):
            guard !ownsSession else { return [] }
            self.token = token; ownsSession = true; muted = false; permissionGranted = false; finished = nil
            connected = false; capturing = false; pendingConfirmation = ""; awaitingResponse = false
            return [.authorize]
        case .permission(let token):
            guard active(token), !permissionGranted else { return [] }
            permissionGranted = true
            return [.connect]
        case .connected(let token):
            guard active(token), permissionGranted, !connected else { return [] }
            connected = true; capturing = true
            return [.capture]
        case .disconnected(let token):
            guard self.token == token, ownsSession else { return [] }
            connected = false; capturing = false
            return [.stopCapture] + interrupt()
        case .partial: return []
        case .recognized(let token, let text, let source):
            guard active(token), capturing else { return [] }
            switch VoiceInputDecision.decide(text: text, source: source, output: output?.segments.joined(separator: " ") ?? "") {
            case .ignore: return []
            case .confirm:
                let commands = interrupt()
                pendingConfirmation = text
                return commands
            case .send: return submit(text)
            }
        case .confirm(let token):
            guard active(token), !pendingConfirmation.isEmpty else { return [] }
            return submit(pendingConfirmation)
        case .interpretation(let token, let value):
            guard active(token) else { return [] }
            context.observeInterpretation(value)
            return []
        case .response(let token, let id, let segments):
            guard active(token), awaitingResponse, lastRequest?.id == id else { return [] }
            awaitingResponse = false
            output = Output(id: id, segments: segments)
            return []
        case .synthesized(let token, let id, let segment):
            guard active(token), var current = output, current.id == id,
                  current.segments.indices.contains(segment), current.scheduled.insert(segment).inserted else { return [] }
            output = current
            return [.play(id, segment)]
        case .playbackStarted(let token, let id):
            guard active(token), output?.id == id else { return [] }
            output?.started = true
            return []
        case .played(let token, let id, let segment):
            guard active(token), var current = output, current.id == id,
                  current.started, current.scheduled.contains(segment), current.completed == segment else { return [] }
            current.completed += 1; output = current
            return []
        case .interrupt: return interrupt()
        case .mute:
            guard ownsSession, !muted else { return [] }
            muted = true; capturing = false; pendingConfirmation = ""
            return [.stopCapture] + interrupt()
        case .end(let reason):
            let commands = interrupt()
            let owned = ownsSession
            token = nil; ownsSession = false; capturing = false; connected = false
            permissionGranted = false; pendingConfirmation = ""; muted = false
            if owned { finished = reason }
            return commands + (owned ? [.stopCapture, .disconnect, .release] : [])
        }
    }
}
