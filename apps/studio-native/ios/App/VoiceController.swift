import SwiftUI
import UIKit
@preconcurrency import Speech
@preconcurrency import AVFoundation

/// Optional, bounded review audio stays in memory and is never sent to Service.
private final class VoiceReviewCapture: @unchecked Sendable {
    private let lock = NSLock()
    private var clip: VoiceReviewPCM
    init?(format: AVAudioFormat) {
        guard let clip = VoiceReviewPCM(sampleRate: Int(format.sampleRate), channels: Int(format.channelCount)) else { return nil }
        self.clip = clip
    }
    func append(_ buffer: AVAudioPCMBuffer) {
        guard let channels = buffer.floatChannelData else { return }
        let count = Int(buffer.frameLength), width = Int(buffer.format.channelCount)
        var samples = [Int16](); samples.reserveCapacity(count * width)
        for frame in 0..<count {
            for channel in 0..<width {
                let value = buffer.format.isInterleaved ? channels[0][frame * width + channel] : channels[channel][frame]
                samples.append(value.isFinite ? Int16(max(-32768, min(32767, value * 32767))) : 0)
            }
        }
        lock.lock(); clip.append(samples); lock.unlock()
    }
    func finish() -> Data? { lock.lock(); defer { lock.unlock() }; return clip.wav }
}

/// Installed voices and the preferred Korean voice, read off the main thread.
private struct VoiceInventory: @unchecked Sendable {
    let voices: [AVSpeechSynthesisVoice]
    let preferred: Int?
}

/// One synthesis buffer handed from the synthesizer's thread to the controller.
private struct SynthesisBuffer: @unchecked Sendable { let buffer: AVAudioBuffer }

@MainActor final class VoiceController: NSObject, ObservableObject, AVSpeechSynthesizerDelegate, AVAudioPlayerDelegate {
    @Published private(set) var turn = VoiceTurn()
    @Published private(set) var status = ""
    /// The reply text a reading is speaking now; empty when no reading is active. Shown only to UI tests.
    @Published private(set) var readingText = ""
    @Published private(set) var canReplayOwnVoice = false
    @Published private(set) var timeline = VoiceTimeline()
    /// The one session that owns capture, connection and queued playback of a voice conversation.
    @Published private(set) var session = VoiceSession()
    /// A question whose speaker was not confirmed. It is sent only after the person confirms it.
    @Published private(set) var pendingConfirmation = ""
#if DEBUG
    static let fixtureSentences = ["첫 번째 문장이에요.", "두 번째 문장이에요.", "세 번째 문장이에요.", "네 번째 문장이에요.", "다섯 번째 문장이에요."]
    private var fixtureSource: VoiceInputDecision.Source?
    private var fixtureChunk = 0
    private var fixtureMaxCapture = 0
    /// Parts still queued right after the latest cancel; a later answer's own queue does not count.
    private var fixtureCutQueued = -1
#endif
    private var recognitionDraft = VoiceRecognitionDraft(existingText: "")
    private var captureObserved = false
    private var reviewEnabled = false
    private var reviewCapture: VoiceReviewCapture?
    private var reviewData: Data?
    private var reviewPlayer: AVAudioPlayer?
    private let engine = AVAudioEngine()
    private let speaker = AVSpeechSynthesizer()
    /// Owned PCM output of the installed Korean voice, on the same graph as the microphone.
    private let player = AVAudioPlayerNode()
    private var playerFormat: AVAudioFormat?
    private var scheduledPCM = 0
    private var pendingPCM = 0
    private var synthesisEOF = false
    private var outputPaused = false
    private var playbackStartRecorded = false
    private var candidateResume: Task<Void, Never>?
    /// Input level that counts as an acoustic candidate while the answer plays.
    nonisolated static let candidateLevel = 0.024
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var recognition: SFSpeechRecognitionTask?
    /// The current recognition request. Every request has its own generation, so late callbacks of an
    /// earlier request in the same turn (the question before the answer, or an ended interruption) are refused.
    private var inputToken: UUID?
    /// Recognition errors while this answer plays; one restart, then interruption is reported unavailable.
    private var interruptionFailures = 0
    private var timeout: Task<Void, Never>?
    private var endpointTask: Task<Void, Never>?
    private var endpoint: VoiceEndpoint?
    private var emptyCaptureRetries = 0
    private var automaticContinuation = false
    private var nextTurn: (() -> Void)?
    /// The state of the reply being read aloud; it never listens.
    private var reading = ReadAloud()
    /// The one voice inventory read in flight; cleared when it returns.
    private var voiceInventoryRead: Task<VoiceInventory, Never>?
    private var playbackSetup: Task<Void, Never>?
    /// Ends this reply's playback if the voice inventory has not returned in time.
    private var playbackDeadline: Task<Void, Never>?
    /// How long a reply waits for the voice inventory before it gives up on speech.
    nonisolated static let voiceInventoryLimit: Duration = .seconds(10)
#if DEBUG
    private var fixtureDictationAttempt = 0
    private var fixtureSpeech: Task<Void, Never>?
    private var fixtureEndpointTime: Double?
    private var fixtureUtterance: AVSpeechUtterance?
    /// The token of the request that was current before the latest start.
    private var fixturePriorToken: UUID?
    /// The earlier recognition request of the current turn and the turn it belonged to.
    private var fixturePriorInput: (turn: UUID, input: UUID)?
    private var fixtureLatestInput: (turn: UUID, input: UUID)?
#endif
    private var tapInstalled = false
    /// One claim for the process: the audio session is shared by every controller.
    private static var audioClaim = AudioSessionClaim()
    private var utteranceID: ObjectIdentifier?
    private var authorizedToken: UUID?
    private var transcript: (String) -> Void = { _ in }
    private var final: (String, VoiceTurn.Mode) -> Bool = { _, _ in false }
    var isCapturing: Bool { [.authorizing, .listening, .finalizing].contains(turn.phase) }
    var isActive: Bool { ![.idle, .ready].contains(turn.phase) }
    var activityLabel: String {
        switch turn.phase {
        case .authorizing: return "마이크 준비 중"
        case .listening: return "듣고 있어요"
        case .finalizing: return "말씀 정리 중"
        case .waiting: return "답변 기다리는 중"
        case .speaking: return "답변 읽는 중"
        case .ready: return "다음 말 준비 중"
        case .idle: return "음성 대화"
        }
    }
    /// Exactly one of connecting, listening, preparing, speaking, muted, ended or error while a session exists.
    var sessionLabel: String? {
        switch session.state {
        case .idle: return nil
        case .connecting: return "연결 중"
        case .listening: return "듣는 중"
        case .preparing: return "응답 준비"
        case .speaking: return "말하는 중"
        case .muted: return "음소거"
        case .ended: return "종료"
        case .error: return "오류"
        }
    }
    /// A second tap on start, or a reconnect that overlaps a live turn, must not open another listener.
    private var startIsDuplicate: Bool {
        !automaticContinuation && session.ownsSession && turn.mode == .conversation
            && [.authorizing, .listening, .finalizing, .waiting, .speaking].contains(turn.phase)
    }
    override init() { super.init(); speaker.delegate = self; engine.attach(player) }

    /// Transcript updates contain the complete draft; final receives only this capture's words.
    func start(projectID: String, mode: VoiceTurn.Mode, existingDraft: String = "", reviewRecording: Bool = false,
               nextTurn: (() -> Void)? = nil,
               transcript: @escaping (String) -> Void,
               final: @escaping (String, VoiceTurn.Mode) -> Bool) {
        if mode == .conversation, startIsDuplicate, turn.projectID == projectID { return }
        let retries = automaticContinuation ? emptyCaptureRetries : 0
#if DEBUG
        fixturePriorToken = turn.token
#endif
        stop(reason: .restart); self.transcript = transcript; self.final = final; reviewEnabled = reviewRecording
        recognitionDraft = VoiceRecognitionDraft(existingText: existingDraft)
        emptyCaptureRetries = retries
        self.nextTurn = mode == .conversation ? nextTurn : nil
        let token = turn.start(projectID: projectID, mode: mode)
        if mode == .conversation { session.handle(.start(token)) }
        record(.start)
        authorizeSpeech(token)
    }
    private func authorizeSpeech(_ token: UUID) {
        guard turn.token == token, turn.phase == .authorizing else { return }
        status = "마이크와 음성 인식 권한을 확인하고 있어요."
        // Already granted permissions do not need another asynchronous request
        // between natural playback completion and the next microphone capture.
        let authorization: SFSpeechRecognizerAuthorizationStatus
#if DEBUG
        authorization = NativeJourneyFixture.enabled ? .authorized : SFSpeechRecognizer.authorizationStatus()
#else
        authorization = SFSpeechRecognizer.authorizationStatus()
#endif
        switch authorization {
        case .authorized:
            record(.speechPermissionGranted)
            authorizeMicrophone(token)
        case .notDetermined:
            record(.speechPermissionRequested)
            SFSpeechRecognizer.requestAuthorization { [weak self] authorization in
                Task { @MainActor in
                    guard let self, self.turn.token == token, self.turn.phase == .authorizing else { return }
                    guard authorization == .authorized else {
                        self.fail("음성 인식 권한이 없어요. 설정에서 허용하거나 글로 계속할 수 있어요."); return
                    }
                    self.record(.speechPermissionGranted)
                    self.authorizeMicrophone(token)
                }
            }
        default: fail("음성 인식 권한이 없어요. 설정에서 허용하거나 글로 계속할 수 있어요.")
        }
    }
    private func authorizeMicrophone(_ token: UUID) {
        guard turn.token == token, turn.phase == .authorizing else { return }
        let permission: AVAudioSession.RecordPermission
#if DEBUG
        permission = NativeJourneyFixture.enabled ? .granted : AVAudioSession.sharedInstance().recordPermission
#else
        permission = AVAudioSession.sharedInstance().recordPermission
#endif
        switch permission {
        case .granted: microphoneAuthorized(token)
        case .undetermined:
            record(.microphonePermissionRequested)
            AVAudioSession.sharedInstance().requestRecordPermission { [weak self] allowed in
                Task { @MainActor in
                    guard let self, self.turn.token == token, self.turn.phase == .authorizing else { return }
                    guard allowed else { self.fail("마이크 권한이 없어요. 글로 계속 적을 수 있어요."); return }
                    self.microphoneAuthorized(token)
                }
            }
        default: fail("마이크 권한이 없어요. 글로 계속 적을 수 있어요.")
        }
    }
    private func microphoneAuthorized(_ token: UUID) {
        guard turn.token == token, turn.phase == .authorizing else { return }
        record(.microphonePermissionGranted)
        authorizedToken = token
        if turn.mode == .conversation { session.handle(.permission(token)) }
#if DEBUG
        if NativeJourneyFixture.voiceV1 {
            // The connection is a port: the journey observes "연결 중" until it delivers the connect event.
            status = "마이크 연결을 준비하고 있어요."
            return
        }
#endif
        resumeIfActive()
    }
    func resumeIfActive() {
        guard UIApplication.shared.applicationState == .active,
              let token = authorizedToken, turn.token == token, turn.phase == .authorizing else { return }
        authorizedToken = nil
        status = "마이크 연결을 확인하고 있어요."
        record(.captureStarting)
        listen(token)
    }
    private func listen(_ token: UUID) {
        guard turn.token == token, turn.phase == .authorizing else { return }
#if DEBUG
        if NativeJourneyFixture.enabled {
            guard turn.advance(token, from: [.authorizing], to: .listening) else { return }
            record(.syntheticCaptureStarted)
            let input = newInput()
            if NativeJourneyFixture.dictationFailure {
                fixtureDictationAttempt += 1
                fixtureEndpointTime = ProcessInfo.processInfo.systemUptime
                endpoint = VoiceEndpoint(now: endpointNow)
                watchEndpoint(token)
                if fixtureDictationAttempt == 3 {
                    receiveRecognition("분수가 궁금해요", isFinal: false, failed: false, token: token, input: input)
                }
                if let prior = fixturePriorInput {
                    // Both fences matter: old turn with current request, and old
                    // request with current turn. Neither may end or edit this retry.
                    receiveRecognition("이전 시도의 늦은 결과", isFinal: true, failed: false, token: prior.turn, input: input)
                    receiveRecognition(nil, isFinal: false, failed: true, token: prior.turn, input: input)
                    receiveRecognition("이전 요청의 늦은 결과", isFinal: true, failed: false, token: token, input: prior.input)
                    receiveRecognition(nil, isFinal: false, failed: true, token: token, input: prior.input)
                }
                return
            }
            fixtureSpeech = NativeJourneyFixture.speech(deliver: { [weak self] text, isFinal in
                self?.receiveTranscript(text, isFinal: isFinal, token: token, input: input)
            }, prepareEndpoint: { [weak self] held in
                guard let self, self.turn.token == token else { return }
                // Held only for the real-playback journey's second capture (ended
                // by the actual UI Stop) and the periodic-poll journey's second
                // capture (ended by its synthetic final). Production endpoint time is real.
                self.fixtureEndpointTime = held ? ProcessInfo.processInfo.systemUptime : nil
                self.endpoint = VoiceEndpoint(now: self.endpointNow)
                self.watchEndpoint(token)
            }, stopAfterEmpty: { [weak self] in
                guard let self, self.turn.token == token else { return }
                // Deterministic controller cancellation at the actual scheduled
                // retry boundary; the separate UI Stop journey remains required.
                NativeJourneyFixture.recordEmptyStopBoundary(active: self.isActive, phase: self.turn.phase.rawValue)
                self.stop()
            })
            return
        }
#endif
        guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: "ko-KR")),
              recognizer.supportsOnDeviceRecognition, recognizer.isAvailable else {
            if isMacRecognitionEnvironment { failRecognition() }
            else { fail("이 기기에서 한국어 음성 인식을 사용할 수 없어요. 글로 계속할 수 있어요.") }
            return
        }
        do {
            let audio = AVAudioSession.sharedInstance()
            // Keep system-selected built-in/wired input and admit HFP microphones.
            // A conversation shares one voice-processing graph with the spoken answer.
            if turn.mode == .conversation {
                try audio.setCategory(.playAndRecord, mode: .voiceChat, options: [.defaultToSpeaker, .allowBluetoothHFP])
            } else {
                try audio.setCategory(.record, mode: .measurement, options: [.allowBluetoothHFP])
            }
            Self.audioClaim.activating(); try audio.setActive(true)
            guard let route = audio.currentRoute.inputs.first else {
                record(.inputUnavailable)
                fail("사용할 수 있는 마이크가 없어요. 연결을 확인하거나 글로 계속할 수 있어요."); return
            }
            switch route.portType {
            case .builtInMic: record(.inputBuiltIn)
            case .headsetMic: record(.inputWired)
            case .bluetoothHFP: record(.inputBluetoothHFP)
            default: record(.inputOther)
            }
            guard try startRecognition(token, recognizer: recognizer, review: reviewEnabled) else {
                record(.captureFailed)
                fail("사용할 수 있는 마이크가 없어요. 글로 계속할 수 있어요."); return
            }
            // This setup is synchronous on MainActor. Do not show listening
            // before the selected input and engine have actually started.
            guard engine.isRunning else {
                record(.captureFailed)
                fail("마이크를 시작하지 못했어요. 입력한 글은 그대로 남아 있어요."); return
            }
            guard turn.advance(token, from: [.authorizing], to: .listening) else { stop(); return }
            record(.captureStarted)
            watchEndpoint(token)
        } catch { record(.captureFailed); fail("마이크를 시작하지 못했어요. 입력한 글은 그대로 남아 있어요.") }
    }
    /// Microphone tap and on-device recognition for this token. While the answer plays the same
    /// request keeps the speaker's onset, and loud input is only an acoustic candidate.
    private func startRecognition(_ token: UUID, recognizer: SFSpeechRecognizer, review: Bool) throws -> Bool {
        let input = engine.inputNode
        let processed = turn.mode == .conversation
        if input.isVoiceProcessingEnabled != processed { engine.stop(); try input.setVoiceProcessingEnabled(processed) }
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate.isFinite, format.sampleRate > 0, format.channelCount > 0 else { return false }
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.requiresOnDeviceRecognition = true
        request.shouldReportPartialResults = true
        self.request = request
        let review = review ? VoiceReviewCapture(format: format) : nil
        reviewCapture = review
        endpoint = turn.phase == .speaking ? nil : VoiceEndpoint(now: ProcessInfo.processInfo.systemUptime); captureObserved = false
        let generation = newInput()
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self] buffer, _ in
            request.append(buffer); review?.append(buffer)
            guard let samples = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return }
            let stride = buffer.format.isInterleaved ? Int(buffer.format.channelCount) : 1
            var energy = 0.0
            for index in 0..<Int(buffer.frameLength) { let sample = Double(samples[index * stride]); energy += sample * sample }
            let rms = sqrt(energy / Double(buffer.frameLength)), now = ProcessInfo.processInfo.systemUptime
            Task { @MainActor [weak self] in
                guard let self, self.turn.token == token else { return }
                if self.turn.phase == .speaking {
                    if rms.isFinite, rms >= VoiceController.candidateLevel { self.acousticCandidate(token, input: generation) }
                    return
                }
                guard self.turn.phase == .listening, self.inputToken == generation else { return }
                if !self.captureObserved { self.captureObserved = true; self.record(.captureAudioObserved) }
                self.endpoint?.audio(rms: rms, now: now)
            }
        }
        tapInstalled = true
        recognition = recognizer.recognitionTask(with: request) { [weak self] result, error in
            let text = result?.bestTranscription.formattedString
            let ended = result?.isFinal == true
            let failed = error != nil
            Task { @MainActor in
                self?.receiveRecognition(text, isFinal: ended, failed: failed, token: token, input: generation)
            }
        }
        // While the answer plays the engine already runs its output; the new request only adds the tap.
        if !engine.isRunning { engine.prepare(); try engine.start() }
        return true
    }
    /// Starts a new recognition generation; the previous one, if any, becomes stale.
    private func newInput() -> UUID {
        let input = UUID(); inputToken = input
        // A microphone request exists only after the connection: capture follows the session.
        if turn.mode == .conversation { session.handle(.connected(turn.token)) }
#if DEBUG
        fixtureMaxCapture = max(fixtureMaxCapture, session.capturing ? 1 : 0)
        fixturePriorInput = fixtureLatestInput; fixtureLatestInput = (turn.token, input)
#endif
        return input
    }
    /// One recognition task callback. Only the current request of the current turn is heard.
    func receiveRecognition(_ text: String?, isFinal: Bool, failed: Bool, token: UUID, input: UUID) {
        // An error may accompany an empty final. Keep useful words, but do not
        // complete/send a failed result before applying its failure guidance.
        if let text { receiveTranscript(text, isFinal: isFinal && !failed, token: token, input: input) }
        guard failed, turn.token == token, inputToken == input,
              [.listening, .finalizing, .speaking].contains(turn.phase) else { return }
        if turn.phase == .speaking { interruptionInputFailed(token); return }
        failRecognition()
    }
    private var isMacRecognitionEnvironment: Bool {
#if DEBUG
        if NativeJourneyFixture.dictationFailure { return true }
#endif
#if targetEnvironment(macCatalyst)
        return true
#else
        return ProcessInfo.processInfo.isiOSAppOnMac
#endif
    }
    private func failRecognition() {
        // Evaluate before stop clears the attempt and invalidates its callbacks.
        let message = recognitionDraft.failureMessage(isMac: isMacRecognitionEnvironment)
        fail(message)
    }
    private var endpointNow: Double {
#if DEBUG
        if let fixtureEndpointTime { return fixtureEndpointTime }
#endif
        return ProcessInfo.processInfo.systemUptime
    }
    /// Short acknowledgements that are never a message of their own.
    nonisolated static func isBackchannel(_ text: String) -> Bool {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines.union(.punctuationCharacters))
        return ["음", "어", "아", "응", "네", "예", "으음", "아하", "어어"].contains(trimmed)
    }
    func receiveTranscript(_ text: String, isFinal: Bool, token: UUID, input: UUID) {
        guard turn.token == token, inputToken == input, [.listening, .finalizing, .speaking].contains(turn.phase) else {
            record(.staleTranscriptRefused); return
        }
        if turn.phase == .speaking { hearDuringReply(text, isFinal: isFinal, token: token, input: input); return }
        if Self.isBackchannel(text) {
            record(.backchannelIgnored)
            if isFinal { finish(endpoint?.transcript ?? "", token: token) }
            return
        }
        endpoint?.recognized(text, now: endpointNow)
        let words = endpoint?.transcript ?? ""
        if !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            emptyCaptureRetries = 0
            recognitionDraft.recognized(words)
            transcript(recognitionDraft.text)
        } else {
            record(words.isEmpty ? .emptyRecognition : .partialRetained)
        }
        if isFinal { finish(words, token: token) }
    }
    /// Recognition of the current request while the answer plays. Empty and backchannel results never
    /// become a message and let the answer continue; useful speech cancels the answer and keeps its onset.
    private func hearDuringReply(_ text: String, isFinal: Bool, token: UUID, input: UUID) {
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if words.isEmpty || Self.isBackchannel(words) {
            record(words.isEmpty ? .emptyRecognition : .backchannelIgnored)
            resumeOutput(token)
            // A final ends this recognition task; a new request keeps the answer interruptible.
            if isFinal { restartInterruptionInput(token) }
            return
        }
        guard turn.advance(token, from: [.speaking], to: .listening) else { return }
        cancelOutput()
        record(.playbackInterrupted)
        endpoint = VoiceEndpoint(now: endpointNow)
        watchEndpoint(token)
        receiveTranscript(text, isFinal: isFinal, token: token, input: input)
    }
    /// Loud input while the answer plays pauses it until recognition decides.
    func acousticCandidate(_ token: UUID, input: UUID) {
        guard turn.token == token, inputToken == input else { record(.staleCandidateRefused); return }
        guard turn.phase == .speaking, utteranceID != nil else { return }
        candidateResume?.cancel()
        candidateResume = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 1_500_000_000)
            guard !Task.isCancelled else { return }
            self?.resumeOutput(token)
        }
        guard !outputPaused else { return }
        outputPaused = true
        if engine.isRunning { player.pause() }
        record(.playbackPausedForCandidate)
        status = "듣고 있어요. 이어서 말하면 답변을 멈출게요."
    }
    private func resumeOutput(_ token: UUID) {
        guard turn.token == token, turn.phase == .speaking, outputPaused else { return }
        candidateResume?.cancel(); candidateResume = nil
        outputPaused = false
        if engine.isRunning { player.play() }
        record(.playbackResumed)
        status = playingStatus
    }
    /// Ends this answer's output; its later synthesis and playback callbacks are stale.
    private func cancelOutput() {
        // Playing and queued parts are cancelled together; nothing of them can be replayed or counted as heard.
        session.handle(.interrupt)
#if DEBUG
        fixtureCutQueued = session.queuedSegments.count
#endif
        utteranceID = nil; candidateResume?.cancel(); candidateResume = nil; outputPaused = false
        scheduledPCM = 0; pendingPCM = 0; synthesisEOF = false
        player.stop(); speaker.stopSpeaking(at: .immediate)
    }
    private func watchEndpoint(_ token: UUID) {
        status = turn.mode == .conversation ? "듣고 있어요. 말을 마치면 자동으로 보내요." : "듣고 있어요. 말을 마치면 입력창에 담아요."
        endpointTask = Task { [weak self] in
                while !Task.isCancelled {
                    try? await Task.sleep(nanoseconds: 200_000_000)
                    guard !Task.isCancelled, let self, self.turn.token == token, self.turn.phase == .listening else { return }
                    switch self.endpoint?.decision(now: self.endpointNow) {
                    case .finish:
#if DEBUG
                        NativeJourneyFixture.voiceEndpointFinished()
#endif
                        self.endSpeech(); return
                    case .noSpeech: self.finish("", token: token); return
                    default: break
                    }
                }
        }
    }
    func endSpeech() {
        let token = turn.token
        guard turn.advance(token, from: [.listening], to: .finalizing) else { return }
        timeout?.cancel(); endpointTask?.cancel(); stopInput(); request?.endAudio()
        status = "인식한 말을 정리하고 있어요."
        timeout = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 4_000_000_000)
            guard !Task.isCancelled, let self, self.turn.token == token, self.turn.phase == .finalizing else { return }
            // Some on-device recognizers never emit a final result after endAudio.
            // The stable partial is already visible; use it once after endpoint detection.
#if DEBUG
            NativeJourneyFixture.voiceFinalizeTimedOut()
#endif
            self.finish(self.endpoint?.transcript ?? "", token: token)
        }
    }
    private func finish(_ text: String, token: UUID) {
        let mode = turn.mode
        guard turn.token == token, [.listening, .finalizing].contains(turn.phase) else { return }
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            recoverEmptyCapture(token); return
        }
        // Noise, silence and the speaker's own echo are never a command, and a question whose
        // speaker is unknown waits for the person's confirmation before anything is sent.
        var sendText = text
        var held = false
        if mode == .conversation {
            let commands = session.handle(.recognized(token, text, recognitionSource))
            if case .submit(let accepted)? = commands.last { sendText = accepted.text }
            else if !session.pendingConfirmation.isEmpty { held = true }
            else { recoverEmptyCapture(token); return }
        }
        guard turn.advance(token, from: [.listening, .finalizing], to: mode == .conversation ? .waiting : .ready) else { return }
        timeout?.cancel(); endpointTask?.cancel(); stopInput(); request?.endAudio(); recognition?.cancel()
        recognition = nil; request = nil; inputToken = nil
        reviewData = reviewCapture?.finish(); canReplayOwnVoice = reviewData != nil
        deactivateAudio()
        if mode == .dictation { status = "입력창에 담았어요. 확인하고 직접 기록하거나 보내 주세요." }
        else { status = "답변을 기다리고 있어요." }
        if held {
            pendingConfirmation = session.pendingConfirmation
            status = "내가 한 말이 맞나요? 확인하면 보내요. 멈춤을 누르면 글로 고칠 수 있어요."
            return
        }
        if !final(sendText, mode) { fail("인식한 글을 입력창에 남겼어요. 연결 상태를 확인하고 직접 보내 주세요.") }
    }
    /// The speaker of Speech.framework results is not identified, so they are unknown and need confirmation.
    /// Existing journeys deliver their synthetic speech as the person's own; only the Voice V1 journey does not.
    private var recognitionSource: VoiceInputDecision.Source {
#if DEBUG
        if let fixtureSource { return fixtureSource }
        if NativeJourneyFixture.enabled && !NativeJourneyFixture.voiceV1 { return .user }
#endif
        return .unknown
    }
    /// Confirms the held question: the one explicit action that lets it be sent.
    func confirmPendingSpeech() {
        guard turn.mode == .conversation, turn.phase == .waiting, !pendingConfirmation.isEmpty else { return }
        guard case .submit(let accepted)? = session.handle(.confirm(turn.token)).last else { return }
        pendingConfirmation = ""
        status = "답변을 기다리고 있어요."
        if !final(accepted.text, .conversation) { fail("인식한 글을 입력창에 남겼어요. 연결 상태를 확인하고 직접 보내 주세요.") }
    }
    /// Mute releases the microphone and the queued answer but keeps the conversation's session.
    func mute() {
        guard turn.mode == .conversation, isActive else { return }
        session.handle(.mute)
        stop(reason: .stopped, endsSession: false)
        status = "음소거했어요. 마이크와 재생을 껐어요. 음성 대화를 누르면 다시 들어요."
    }
    private func recoverEmptyCapture(_ token: UUID) {
        guard turn.token == token, [.listening, .finalizing].contains(turn.phase) else { return }
        guard turn.mode == .conversation, nextTurn != nil, emptyCaptureRetries < 2 else {
            stop(reason: .noSpeechPaused)
            status = "말씀이 없어 잠시 쉬고 있어요. 준비되면 다시 말하거나 글로 이어가세요."
            return
        }
        guard turn.advance(token, from: [.listening, .finalizing], to: .authorizing) else { return }
        emptyCaptureRetries += 1
        timeout?.cancel(); endpointTask?.cancel(); endpointTask = nil
#if DEBUG
        fixtureSpeech?.cancel(); fixtureSpeech = nil; fixtureEndpointTime = nil
#endif
        stopInput(); request?.endAudio(); recognition?.cancel(); recognition = nil; request = nil; inputToken = nil
        reviewCapture = nil; reviewData = nil; canReplayOwnVoice = false
        endpoint = nil; authorizedToken = nil; deactivateAudio()
        status = "말씀을 기다리고 있어요. 준비되면 편하게 말해 주세요."
        record(.noSpeechRetryScheduled)
        // Bound empty-result recovery and let the screen recheck its current
        // account, foreground, request and draft before starting another capture.
        // The authorizing phase keeps Stop reachable during this short backoff.
        timeout = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 350_000_000)
            guard !Task.isCancelled, let self, self.turn.token == token, self.turn.phase == .authorizing else { return }
            guard UIApplication.shared.applicationState == .active else { self.stop(reason: .background); return }
            self.record(.noSpeechRetry)
            self.requestNextTurn()
        }
    }
    private func requestNextTurn() {
        automaticContinuation = true
        defer { automaticContinuation = false }
        nextTurn?()
    }
    /// Reads one reply that is already on screen. It ends any earlier voice turn, opens no microphone
    /// and sends nothing; its end, Stop, background and a scope change all end it without listening.
    func readAloud(_ text: String, projectID: String) {
        stop(reason: .restart)
        turn.startReading(projectID: projectID)
        record(.start)
        reply(text, projectID: projectID)
    }
    private var playingStatus: String {
        turn.mode == .readAloud ? ReadAloud.readingNotice : "답변을 읽고 있어요. 말하면 답변을 멈추고 들을게요."
    }
    func reply(_ text: String, projectID: String) {
        guard turn.projectID == projectID, turn.advance(turn.token, from: [.waiting], to: .speaking) else { return }
        if turn.mode == .conversation, let id = session.lastRequest?.id {
            var segments = [text]
#if DEBUG
            if NativeJourneyFixture.voiceV1 { segments = Self.fixtureSentences }
#endif
            session.handle(.response(turn.token, id, segments))
#if DEBUG
            if NativeJourneyFixture.voiceV1 {
                // Device callbacks arrive from the journey; until the first one the answer is only being prepared.
                fixtureChunk = 0
                status = "답변 재생 준비 중이에요. 말하면 답변을 멈출게요."
                startInterruptionInput(turn.token)
                return
            }
#endif
            // The device plays the whole answer as one segment; a cut answer is then never claimed as heard.
            session.handle(.synthesized(turn.token, id, 0)); session.handle(.playbackStarted(turn.token, id))
        }
#if DEBUG
        if NativeJourneyFixture.heldPlayback {
            // A condition-driven external playback port delivers the actual
            // delegate entry, so tests cannot bypass its utterance/token fences.
            let utterance = AVSpeechUtterance(string: text)
            fixtureUtterance = utterance; beginOutput(utterance)
            record(.syntheticPlaybackQueued)
            status = playingStatus
            startInterruptionInput(turn.token)
            speechSynthesizer(speaker, didStart: utterance)
            return
        }
        if NativeJourneyFixture.enabled && !NativeJourneyFixture.realPlayback && !NativeJourneyFixture.slowVoiceInventory {
            let token = turn.token
            status = ReadAloud.readingNotice
            // A reading of one chosen reply has no listening turn to hand over to: the synthetic
            // reading stays until 멈춤, so a journey can read the notice and tap it.
            if turn.mode == .readAloud {
                // The synthetic voice inventory is Korean; the text is the one ReadAloud selected.
                if reading.start(answers: [text], selected: 0, voiceLanguages: ["ko-KR"]) { readingText = reading.utterance ?? "" }
                return
            }
            timeout = Task { [weak self] in
                try? await Task.sleep(nanoseconds: 400_000_000)
                guard !Task.isCancelled, let self, self.turn.token == token else { return }
                self.completeReply()
            }
            return
        }
#endif
        // Run 44913710488 (#4432): TextToSpeech blocked the main thread here
        // for 163 s, inside SwiftUI's onChange dispatch, so the reply text was
        // never drawn. Playback setup now starts after this update returns and
        // reads the voice inventory off the main thread. Each step is a
        // separate non-inlined function, so a hang spindump names the step.
        // Run 44930704524: speechVoices() itself blocked for over 160 s on a
        // background thread too. Only this real-synthesis path reads it, one
        // read at a time, on a dedicated queue rather than the Swift pool.
        let token = turn.token
        let read = voiceInventoryRead ?? Self.loadVoiceInventory()
        voiceInventoryRead = read
        playbackSetup = Task { [weak self] in
            let loaded = await read.value
            guard let self else { return }
            if self.voiceInventoryRead == read { self.voiceInventoryRead = nil }
            guard !Task.isCancelled, self.turn.token == token, self.turn.phase == .speaking else {
                // A result after the deadline or Stop never starts speech for
                // this reply. The next reply reads the inventory again.
                if self.turn.token != token { self.record(.voiceInventoryLate) }
                return
            }
            self.playbackDeadline?.cancel(); self.playbackDeadline = nil
            self.startPlayback(text, inventory: loaded)
        }
        // On hosted simulators speechVoices() has blocked for minutes (#4432).
        // After the limit, this reply ends its voice turn with the existing
        // message; the reply text is already in the conversation.
        playbackDeadline = Task { [weak self] in
            try? await Task.sleep(for: VoiceController.voiceInventoryLimit)
            guard !Task.isCancelled, let self, self.turn.token == token, self.turn.phase == .speaking,
                  self.utteranceID == nil else { return }
            self.record(.voiceInventoryTimedOut)
            self.fail("한국어 읽기 음성을 사용할 수 없어요. 답변을 화면에서 확인해 주세요.")
        }
    }
    @inline(never) private func startPlayback(_ text: String, inventory: VoiceInventory) {
        if turn.mode == .readAloud,
           !reading.start(answers: [text], selected: 0, voiceLanguages: inventory.voices.map(\.language)) {
            fail(reading.notice ?? ReadAloud.missingVoiceNotice); return
        }
        if turn.mode == .readAloud { readingText = reading.utterance ?? "" }
        guard let index = inventory.preferred else {
            fail(ReadAloud.missingVoiceNotice); return
        }
        do {
            try activatePlaybackSession()
            let utterance = makeUtterance(text, voice: inventory.voices[index])
#if DEBUG
            if NativeJourneyFixture.realPlayback { recordRequestedVoice(inventory.voices, utterance: utterance) }
#endif
            beginOutput(utterance)
            status = playingStatus
            record(.playbackQueued)
            startInterruptionInput(turn.token)
            speak(utterance)
        } catch { fail("답변을 읽지 못했어요. 화면에서 확인해 주세요.") }
    }
    private func beginOutput(_ utterance: AVSpeechUtterance) {
        utteranceID = ObjectIdentifier(utterance)
        scheduledPCM = 0; pendingPCM = 0; synthesisEOF = false; outputPaused = false; playbackStartRecorded = false
        interruptionFailures = 0
    }
    /// The microphone stays on the shared graph while the answer plays, so a person can correct it.
    /// Each call is a new recognition request with its own generation.
    private func startInterruptionInput(_ token: UUID) {
        guard turn.token == token, turn.mode == .conversation, turn.listens, turn.phase == .speaking else { return }
#if DEBUG
        // Journeys deliver their synthetic recognition through receiveTranscript and acousticCandidate
        // with this request's generation.
        if NativeJourneyFixture.enabled { _ = newInput(); return }
#endif
        guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: "ko-KR")),
              recognizer.supportsOnDeviceRecognition, recognizer.isAvailable else { interruptionUnavailable(); return }
        // Without the microphone the answer still plays; the person is told interruption is unavailable.
        do {
            guard try startRecognition(token, recognizer: recognizer, review: false) else { interruptionUnavailable(); return }
        } catch { interruptionUnavailable() }
    }
    /// Ends this answer's recognition request without touching its output.
    private func endInterruptionInput() {
        if tapInstalled { engine.inputNode.removeTap(onBus: 0); tapInstalled = false }
        request?.endAudio(); recognition?.cancel(); request = nil; recognition = nil; inputToken = nil
    }
    private func restartInterruptionInput(_ token: UUID) {
        guard turn.token == token, turn.phase == .speaking else { return }
        endInterruptionInput()
        record(.interruptionInputRestarted)
        startInterruptionInput(token)
    }
    /// Recognition stopped with an error while the answer plays: it is shown, tried once more, then
    /// reported unavailable. The answer continues and Stop still ends it.
    private func interruptionInputFailed(_ token: UUID) {
        guard turn.token == token, turn.phase == .speaking else { return }
        record(.interruptionInputFailed)
        interruptionFailures += 1
        guard interruptionFailures <= 1 else { interruptionUnavailable(); return }
        status = "음성 인식이 잠시 멈춰 다시 듣고 있어요. 멈춤 버튼으로도 답변을 멈출 수 있어요."
        restartInterruptionInput(token)
    }
    private func interruptionUnavailable() {
        endInterruptionInput()
        record(.captureFailed)
        status = "말로 답변을 멈출 수 없게 됐어요. 멈춤 버튼을 누르거나 글로 이어갈 수 있어요."
    }
    /// The synthesizer's PCM callback. Each buffer goes to the controller on the main actor.
    nonisolated private static func synthesisCallback(_ controller: VoiceController, utterance id: ObjectIdentifier) -> @Sendable (AVAudioBuffer) -> Void {
        { [weak controller] buffer in
            let box = SynthesisBuffer(buffer: buffer), target = controller
            Task { @MainActor in target?.receiveSynthesis(box.buffer, utterance: id) }
        }
    }
    nonisolated private static func playedBackCallback(_ controller: VoiceController, utterance id: ObjectIdentifier) -> @Sendable (AVAudioPlayerNodeCompletionCallbackType) -> Void {
        { [weak controller] _ in
            let target = controller
            Task { @MainActor in target?.playedBack(utterance: id) }
        }
    }
    /// Synthesis EOF is a zero-length buffer. It is never playback completion by itself: with no PCM
    /// scheduled the answer stays speaking, and completion waits until the scheduled PCM has played.
    private func receiveSynthesis(_ buffer: AVAudioBuffer, utterance id: ObjectIdentifier) {
        guard utteranceID == id, turn.phase == .speaking else { record(.stalePlaybackCallback); return }
        guard let pcm = buffer as? AVAudioPCMBuffer, pcm.frameLength > 0 else {
            synthesisEOF = true
            guard scheduledPCM > 0 else { record(.synthesisEOFWithoutPCM); return }
            if pendingPCM == 0 { finishOutput() }
            return
        }
        guard let output = Self.playable(pcm) else { fail("답변을 읽지 못했어요. 화면에서 확인해 주세요."); return }
        do {
            if playerFormat != output.format {
                guard pendingPCM == 0 else { fail("답변을 읽지 못했어요. 화면에서 확인해 주세요."); return }
                if playerFormat != nil { player.stop(); engine.disconnectNodeOutput(player) }
                engine.connect(player, to: engine.mainMixerNode, format: output.format); playerFormat = output.format
            }
            if !engine.isRunning { engine.prepare(); try engine.start() }
        } catch { fail("답변을 읽지 못했어요. 화면에서 확인해 주세요."); return }
        scheduledPCM += 1; pendingPCM += 1
        player.scheduleBuffer(output, completionCallbackType: .dataPlayedBack,
                              completionHandler: Self.playedBackCallback(self, utterance: id))
        if !outputPaused, !player.isPlaying { player.play() }
        if !playbackStartRecorded { playbackStartRecorded = true; record(.playbackStarted) }
    }
    private func playedBack(utterance id: ObjectIdentifier) {
        guard utteranceID == id, turn.phase == .speaking, pendingPCM > 0 else { return }
        pendingPCM -= 1
        if synthesisEOF, pendingPCM == 0 { finishOutput() }
    }
    private func finishOutput() {
        record(.playbackFinished)
        completeReply()
    }
    /// The player node takes deinterleaved Float32; synthesis may hand over other PCM layouts.
    nonisolated private static func playable(_ buffer: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
        if buffer.format.commonFormat == .pcmFormatFloat32, !buffer.format.isInterleaved { return buffer }
        guard let format = AVAudioFormat(standardFormatWithSampleRate: buffer.format.sampleRate, channels: buffer.format.channelCount),
              let converter = AVAudioConverter(from: buffer.format, to: format),
              let output = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: buffer.frameLength) else { return nil }
        do { try converter.convert(to: output, from: buffer) } catch { return nil }
        return output.frameLength > 0 ? output : nil
    }
    /// Reads installed voices and picks the Korean voice on a dedicated serial
    /// queue. A blocked read holds that queue's thread, not a Swift pool thread.
    nonisolated private static let voiceInventoryQueue = DispatchQueue(label: "ai.hypeproof.studio.voice-inventory", qos: .userInitiated)
    @inline(never) nonisolated private static func loadVoiceInventory() -> Task<VoiceInventory, Never> {
        Task {
            await withCheckedContinuation { continuation in
                VoiceController.voiceInventoryQueue.async {
#if DEBUG
                    if NativeJourneyFixture.slowVoiceInventory {
                        // Stands in for a blocked speechVoices(): return no voices
                        // only after the playback deadline has passed.
                        Thread.sleep(forTimeInterval: 13)
                        continuation.resume(returning: VoiceInventory(voices: [], preferred: nil)); return
                    }
#endif
                    continuation.resume(returning: VoiceController.readVoiceInventory())
                }
            }
        }
    }
    @inline(never) nonisolated private static func readVoiceInventory() -> VoiceInventory {
        let installed = AVSpeechSynthesisVoice.speechVoices()
        let catalog = installed.map {
            KoreanVoiceSelection.Candidate(language: $0.language, quality: quality($0),
                                           isNovelty: $0.voiceTraits.contains(.isNoveltyVoice),
                                           isPersonal: $0.voiceTraits.contains(.isPersonalVoice))
        }
        return VoiceInventory(voices: installed, preferred: KoreanVoiceSelection.preferredIndex(in: catalog))
    }
    @inline(never) private func activatePlaybackSession() throws {
#if DEBUG
        if NativeJourneyFixture.enabled {
            // Journeys have no microphone during the answer; output alone is real.
            try AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)
            Self.audioClaim.activating(); try AVAudioSession.sharedInstance().setActive(true)
            return
        }
#endif
        if turn.mode == .readAloud {
            // Output only: the session never asks for the microphone.
            try AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)
        } else {
            try AVAudioSession.sharedInstance().setCategory(.playAndRecord, mode: .voiceChat, options: [.defaultToSpeaker, .allowBluetoothHFP])
        }
        Self.audioClaim.activating(); try AVAudioSession.sharedInstance().setActive(true)
    }
    @inline(never) private func makeUtterance(_ text: String, voice: AVSpeechSynthesisVoice) -> AVSpeechUtterance {
        let utterance = AVSpeechUtterance(string: text)
        utterance.voice = voice; utterance.rate = AVSpeechUtteranceDefaultSpeechRate
        utterance.prefersAssistiveTechnologySettings = true
        return utterance
    }
    @inline(never) private func speak(_ utterance: AVSpeechUtterance) {
        speaker.write(utterance, toBufferCallback: Self.synthesisCallback(self, utterance: ObjectIdentifier(utterance)))
    }
#if DEBUG
    @inline(never) private func recordRequestedVoice(_ installed: [AVSpeechSynthesisVoice], utterance: AVSpeechUtterance) {
        // This is the requested utterance voice, not proof of the
        // effective accessibility output or what a person heard.
        NativeJourneyFixture.recordRequestedPlaybackVoice(
            inventory: installed.filter { $0.language == "ko-KR" }.map { ["identifier": $0.identifier, "language": $0.language, "platform_quality_raw": String($0.quality.rawValue), "platform_traits_raw": String($0.voiceTraits.rawValue)] },
            requested: utterance.voice.map { ["identifier": $0.identifier, "language": $0.language, "platform_quality_raw": String($0.quality.rawValue), "platform_traits_raw": String($0.voiceTraits.rawValue)] },
            prefersAssistiveTechnologySettings: utterance.prefersAssistiveTechnologySettings)
    }
#endif
    nonisolated private static func quality(_ voice: AVSpeechSynthesisVoice) -> KoreanVoiceSelection.Quality {
        switch voice.quality {
        case .premium: return .premium
        case .enhanced: return .enhanced
        case .default: return .standard
        @unknown default: return .unknown
        }
    }
#if DEBUG
    /// The held journey's synthesis: 0.1 s of silent PCM and then EOF, through the synthesizer's own
    /// PCM callback. Completion comes only from the player node after that PCM has played.
    func finishFixturePlayback() {
        guard NativeJourneyFixture.heldPlayback, let fixtureUtterance,
              let format = AVAudioFormat(standardFormatWithSampleRate: 22_050, channels: 1),
              let pcm = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 2_205),
              let eof = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 1) else { return }
        record(.syntheticPlaybackFinished)
        pcm.frameLength = 2_205; eof.frameLength = 0
        let deliver = Self.synthesisCallback(self, utterance: ObjectIdentifier(fixtureUtterance))
        deliver(pcm); deliver(eof)
    }
#endif
#if DEBUG
    /// What the journey may read: device-facing counts that must match the state the screen shows.
    var fixtureV1Diagnostics: String {
        let heard = session.heard.values.flatMap { value -> [String] in
            if case .known(let segments) = value { return segments }
            return []
        }
        let value: [String: Any] = [
            "state": session.state.rawValue, "capture": inputToken == nil ? 0 : 1,
            "capturing": session.capturing, "sessions": session.activeSessions, "maxCapture": fixtureMaxCapture,
            "queued": session.queuedSegments.count + pendingPCM, "heard": heard.joined(separator: " "),
            "pending": pendingConfirmation, "cutQueued": fixtureCutQueued
        ]
        return (try? JSONSerialization.data(withJSONObject: value)).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
    }
    /// Port events of the Voice V1 journey. Controls (start, confirm, mute, stop) come from the screen's buttons.
    func deliverVoiceV1(_ event: String) {
        guard NativeJourneyFixture.voiceV1 else { return }
        switch event {
        case "connect": resumeIfActive()
        case "question":
            guard let input = inputToken else { return }
            // Silence, noise, background talk and the speaker's own output are not commands.
            for (words, source) in [("", VoiceInputDecision.Source.silence), ("웅웅", .noise), ("옆 사람 대화", .background), ("스피커 출력", .echo)] {
                session.handle(.recognized(turn.token, words, source))
            }
            fixtureSource = .unknown; defer { fixtureSource = nil }
            receiveTranscript("노션을 설명해 줘", isFinal: true, token: turn.token, input: input)
        case "chunk":
            guard let id = session.responseID else { return }
            let index = fixtureChunk; fixtureChunk += 1
            if index < Self.fixtureSentences.count { session.handle(.synthesized(turn.token, id, index)) }
            if index == 0 { session.handle(.playbackStarted(turn.token, id)) }
            // The device reports each sentence played when the next one starts.
            if index > 0 { session.handle(.played(turn.token, id, index - 1)) }
        case "correction":
            guard let input = inputToken else { return }
            fixtureSource = .user; defer { fixtureSource = nil }
            receiveTranscript("Norton이 아니라 Notion이야", isFinal: true, token: turn.token, input: input)
        default: break
        }
    }
#endif
    func record(_ event: VoiceTimeline.Event) {
        timeline.record(event, phase: turn.phase, now: ProcessInfo.processInfo.systemUptime)
    }
    func stop(reason: VoiceTimeline.Event = .stopped, endsSession: Bool = true) {
        record(reason)
        if endsSession {
            let ending: VoiceSession.End = reason == .background ? .background : reason == .scopeChanged ? .screenExit : reason == .failed ? .failure : .stop
            session.handle(.end(ending))
        }
        pendingConfirmation = ""
        reading.handle(reason == .background ? .background : reason == .scopeChanged ? .conversationChanged : .stopPressed)
        readingText = ""
        turn.stop(); timeout?.cancel(); timeout = nil; endpointTask?.cancel(); endpointTask = nil
        endpoint = nil; recognitionDraft = VoiceRecognitionDraft(existingText: ""); emptyCaptureRetries = 0; nextTurn = nil; authorizedToken = nil
#if DEBUG
        fixtureSpeech?.cancel(); fixtureSpeech = nil; fixtureEndpointTime = nil
#endif
        playbackSetup?.cancel(); playbackSetup = nil; playbackDeadline?.cancel(); playbackDeadline = nil
        cancelOutput()
        stopInput(); request?.endAudio(); recognition?.cancel(); request = nil; recognition = nil; inputToken = nil
        reviewPlayer?.stop(); reviewPlayer = nil; reviewData = nil; reviewCapture = nil; canReplayOwnVoice = false; reviewEnabled = false
        transcript = { _ in }; final = { _, _ in false }; deactivateAudio(); status = ""
    }
    func replayOwnVoice() {
        guard !isCapturing, turn.phase != .waiting, turn.phase != .speaking, let reviewData else { return }
        do {
            try AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)
            Self.audioClaim.activating(); try AVAudioSession.sharedInstance().setActive(true)
            let player = try AVAudioPlayer(data: reviewData); player.delegate = self; reviewPlayer = player
            guard player.play() else { throw StudioError.message("녹음을 재생하지 못했어요.") }
            status = "내 목소리를 다시 듣고 있어요. 다른 화면으로 이동하거나 다음 녹음을 시작하면 원음을 지워요."
        } catch {
            reviewPlayer?.stop(); reviewPlayer = nil; deactivateAudio()
            status = "녹음을 재생하지 못했어요. 인식한 글은 그대로 남아 있어요."
        }
    }
    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        let id = ObjectIdentifier(player)
        Task { @MainActor [weak self] in
            guard let self, let current = self.reviewPlayer, ObjectIdentifier(current) == id else { return }
            self.reviewPlayer = nil; self.deactivateAudio()
            self.status = flag ? "내 말을 들었어요. 고치고 싶은 생각을 글로 이어가도 좋아요." : "재생을 마치지 못했어요. 인식한 글을 확인해 주세요."
        }
    }
    nonisolated func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
        let id = ObjectIdentifier(player)
        Task { @MainActor [weak self] in
            guard let self, let current = self.reviewPlayer, ObjectIdentifier(current) == id else { return }
            current.stop(); self.reviewPlayer = nil; self.deactivateAudio()
            self.status = "녹음을 재생하지 못했어요. 인식한 글은 그대로 남아 있어요."
        }
    }
    func fail(_ message: String) { stop(reason: .failed); status = message }
    func completeReply() {
        guard turn.advance(turn.token, from: [.waiting, .speaking], to: .ready) else { return }
        record(.ready)
        // The answer was played to its end: it is heard in full, not a cut one.
        if turn.mode == .conversation, let id = session.responseID { session.handle(.played(turn.token, id, 0)) }
        cancelOutput()
        // The interruption microphone of this answer ends with it; the next turn opens its own capture.
        stopInput(); request?.endAudio(); recognition?.cancel(); request = nil; recognition = nil; inputToken = nil
        deactivateAudio()
        if turn.mode == .readAloud { reading.handle(.finished); readingText = "" }
        guard turn.continuesAfterReply, UIApplication.shared.applicationState == .active, nextTurn != nil else {
            status = turn.mode == .readAloud ? "답변 읽기를 마쳤어요." : "답변을 받았어요. 준비되면 다시 말해 주세요."; return
        }
        // The screen checks its current account, request and draft before opening
        // a new capture. Stop/navigation clears this callback and invalidates tokens.
        record(.continuationRequested)
        requestNextTurn()
    }
    private func stopInput() {
        engine.stop()
        if tapInstalled { engine.inputNode.removeTap(onBus: 0); tapInstalled = false }
    }
    /// Deactivates only a session this app activated and has not released yet (#4432 F23). Every stop after an
    /// activation still deactivates, and a failed deactivation is tried again on the next stop. Shared by both
    /// controllers, so one controller's stop still releases a session the other one activated, as before.
    private func deactivateAudio() {
        guard Self.audioClaim.release() else {
#if DEBUG
            NativeJourneyFixture.signInAudio("skipped")
#endif
            return
        }
#if DEBUG
        let started = ProcessInfo.processInfo.systemUptime
#endif
        do {
            try AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
#if DEBUG
            NativeJourneyFixture.signInAudio("\(Int((ProcessInfo.processInfo.systemUptime - started) * 1000)) ms")
#endif
        } catch {
            Self.audioClaim.deactivationFailed(); record(.audioDeactivationFailed)
#if DEBUG
            NativeJourneyFixture.signInAudio("failed \(Int((ProcessInfo.processInfo.systemUptime - started) * 1000)) ms")
#endif
        }
    }
#if DEBUG
    /// External recognition callbacks only: screen updates, failure copy, stop and
    /// retry all run through the same controller path as SFSpeechRecognizer.
    func deliverFixtureDictationResult() {
        guard NativeJourneyFixture.dictationFailure, let input = inputToken,
              turn.phase == .listening else { return }
        let token = turn.token
        if fixtureDictationAttempt != 2 {
            let text = fixtureDictationAttempt == 1 ? "" : " \n "
            receiveRecognition(text, isFinal: fixtureDictationAttempt == 3, failed: true, token: token, input: input)
            // Recognition cancellation can still yield callbacks after failure/stop.
            receiveRecognition("멈춘 뒤의 늦은 결과", isFinal: true, failed: false, token: token, input: input)
            receiveRecognition(nil, isFinal: false, failed: true, token: token, input: input)
        } else {
            receiveRecognition("분수가 궁금해요", isFinal: true, failed: false, token: token, input: input)
        }
    }
    /// External events for the journeys; each goes through the real entry points above.
    /// Synthesis EOF with no PCM scheduled, through the synthesizer's own PCM callback.
    func deliverFixtureSynthesisEOF() {
        guard NativeJourneyFixture.heldPlayback, let fixtureUtterance,
              let format = AVAudioFormat(standardFormatWithSampleRate: 22_050, channels: 1),
              let eof = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 1) else { return }
        eof.frameLength = 0
        Self.synthesisCallback(self, utterance: ObjectIdentifier(fixtureUtterance))(eof)
    }
    /// A final of the previous turn's request, with the current request's generation: only the turn fence refuses it.
    func deliverFixtureStaleFinal() {
        guard NativeJourneyFixture.staleFinalEvents, let prior = fixturePriorToken, let input = inputToken else { return }
        receiveTranscript("Stale final from the earlier request", isFinal: true, token: prior, input: input)
    }
    /// Callbacks of the earlier recognition request (in the held journey, this turn's question capture or an
    /// ended interruption request): loud input and a useful final carrying the current turn token, so only
    /// the request generation fence refuses them.
    func deliverFixturePriorRequestCallbacks() {
        guard NativeJourneyFixture.staleFinalEvents, let prior = fixturePriorInput else { return }
        NativeJourneyFixture.recordPriorRequestTurn(same: prior.turn == turn.token)
        acousticCandidate(turn.token, input: prior.input)
        receiveRecognition("Late final from the earlier request", isFinal: true, failed: false, token: turn.token, input: prior.input)
    }
    /// While the answer plays: loud input, then the candidate's partial and final recognition.
    func deliverFixtureCandidate(_ text: String) {
        guard NativeJourneyFixture.heldPlayback, let input = inputToken else { return }
        let token = turn.token
        acousticCandidate(token, input: input)
        receiveRecognition(text, isFinal: false, failed: false, token: token, input: input)
        receiveRecognition(text, isFinal: true, failed: false, token: token, input: input)
    }
    /// The current recognition request stops with an error while the answer plays.
    func deliverFixtureRecognitionError() {
        guard NativeJourneyFixture.heldPlayback, let input = inputToken else { return }
        receiveRecognition(nil, isFinal: false, failed: true, token: turn.token, input: input)
    }
#endif
    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didStart utterance: AVSpeechUtterance) {
        let id = ObjectIdentifier(utterance)
        Task { @MainActor [weak self] in
            guard let self, self.utteranceID == id, self.turn.phase == .speaking, !self.playbackStartRecorded else { return }
            self.playbackStartRecorded = true
            self.record(.playbackStarted)
        }
    }
    // The synthesizer finishing is not playback completion: the player node reports when the PCM has played.
    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        let id = ObjectIdentifier(utterance)
        Task { @MainActor [weak self] in
            guard let self, self.utteranceID == id else { return }
            self.record(.playbackCancelled)
            self.fail("읽기를 멈췄어요. 글로 계속할 수 있어요.")
        }
    }
}
