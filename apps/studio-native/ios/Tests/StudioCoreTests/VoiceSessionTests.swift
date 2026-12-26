import XCTest
@testable import StudioCore

final class VoiceSessionTests: XCTestCase {
    private let five = ["첫 번째 문장.", "두 번째 문장.", "세 번째 문장.", "네 번째 문장.", "다섯 번째 문장."]

    private func listening() -> (VoiceSession, UUID) {
        var session = VoiceSession(); let token = UUID()
        session.handle(.start(token)); session.handle(.permission(token)); session.handle(.connected(token))
        return (session, token)
    }
    /// Asks, gets a five-sentence answer and plays `played` sentences through the device callbacks.
    private func answering(_ session: inout VoiceSession, _ token: UUID, played: Int, started: Bool = true) throws -> UUID {
        let commands = session.handle(.recognized(token, "설명해 줘", .user))
        guard case .submit(let request)? = commands.last else { XCTFail("The question must be submitted"); throw CancellationError() }
        session.handle(.response(token, request.id, five))
        for index in 0..<played {
            XCTAssertEqual(session.handle(.synthesized(token, request.id, index)), [.play(request.id, index)])
            if index == 0 && started { session.handle(.playbackStarted(token, request.id)) }
            session.handle(.played(token, request.id, index))
        }
        return request.id
    }

    // TC-0827
    func test_tc_0827_double_start_leaves_one_session_and_capture_is_zero_before_start_and_after_end() {
        var session = VoiceSession(); let token = UUID()
        XCTAssertEqual(session.state, .idle)
        XCTAssertFalse(session.capturing); XCTAssertEqual(session.activeSessions, 0)
        XCTAssertEqual(session.handle(.start(token)), [.authorize])
        XCTAssertEqual(session.state, .connecting)
        // The second tap and a competing reconnect create no second listener.
        XCTAssertEqual(session.handle(.start(UUID())), [])
        XCTAssertEqual(session.handle(.permission(token)), [.connect])
        XCTAssertEqual(session.handle(.permission(token)), [])
        XCTAssertFalse(session.capturing, "No capture before the connection is made")
        XCTAssertEqual(session.handle(.connected(token)), [.capture])
        XCTAssertEqual(session.handle(.connected(token)), [])
        XCTAssertEqual(session.handle(.start(UUID())), [])
        XCTAssertEqual(session.state, .listening)
        XCTAssertTrue(session.capturing); XCTAssertEqual(session.activeSessions, 1)
        // Mute stops capture and says so.
        XCTAssertEqual(session.handle(.mute), [.stopCapture])
        XCTAssertEqual(session.state, .muted); XCTAssertFalse(session.capturing)
        XCTAssertEqual(session.handle(.recognized(token, "무시될 말", .user)), [])
        // End releases capture, connection and session; a second end releases nothing twice.
        XCTAssertEqual(session.handle(.end(.stop)), [.stopCapture, .disconnect, .release])
        XCTAssertEqual(session.state, .ended)
        XCTAssertFalse(session.capturing); XCTAssertEqual(session.activeSessions, 0)
        XCTAssertEqual(session.handle(.end(.stop)), [])
        XCTAssertEqual(session.handle(.recognized(token, "끝난 뒤", .user)), [])
        XCTAssertEqual(session.handle(.connected(token)), [])
        // Every way out releases, and a failure reports error, not ended.
        for reason in VoiceSession.End.allCases {
            var other = VoiceSession(); let id = UUID()
            other.handle(.start(id)); other.handle(.permission(id)); other.handle(.connected(id))
            XCTAssertEqual(other.handle(.end(reason)), [.stopCapture, .disconnect, .release])
            XCTAssertEqual(other.state, reason == .failure ? .error : .ended)
            XCTAssertFalse(other.capturing); XCTAssertEqual(other.activeSessions, 0)
        }
        // Connection loss stops capture too, and a late event of an older session does nothing.
        var lost = VoiceSession(); let first = UUID()
        lost.handle(.start(first)); lost.handle(.permission(first)); lost.handle(.connected(first))
        XCTAssertEqual(lost.handle(.disconnected(first)), [.stopCapture])
        XCTAssertFalse(lost.capturing)
        XCTAssertEqual(lost.handle(.connected(UUID())), [])
    }

    // TC-0828
    func test_tc_0828_barge_in_cancels_playing_and_queued_parts_and_context_has_only_the_heard_sentence() throws {
        // During sentence 2: sentence 1 finished, sentence 2 plays.
        var (session, token) = listening()
        let id = try answering(&session, token, played: 1)
        XCTAssertEqual(session.state, .speaking)
        XCTAssertEqual(session.handle(.synthesized(token, id, 1)), [.play(id, 1)])
        let commands = session.handle(.recognized(token, "아니, 잠깐만", .user))
        XCTAssertEqual(commands.first, .cancelOutput(id))
        guard case .submit(let followUp)? = commands.last else { return XCTFail("The interruption is submitted") }
        XCTAssertTrue(followUp.text.contains(five[0]))
        for later in five.dropFirst() { XCTAssertFalse(followUp.text.contains(later), "\(later) was never heard") }
        XCTAssertEqual(session.heard[id], .known([five[0]]))
        XCTAssertEqual(session.queuedSegments, [])
        // The cancelled remainder is never replayed or counted as heard.
        XCTAssertEqual(session.handle(.synthesized(token, id, 2)), [])
        XCTAssertEqual(session.handle(.played(token, id, 1)), [])
        XCTAssertEqual(session.heard[id], .known([five[0]]))

        // Just before playback starts: nothing was heard.
        var (early, earlyToken) = listening()
        guard case .submit(let asked)? = early.handle(.recognized(earlyToken, "설명해 줘", .user)).last else { return XCTFail() }
        early.handle(.response(earlyToken, asked.id, five))
        XCTAssertEqual(early.state, .preparing, "Nothing is audible before the device reports playback")
        let cut = early.handle(.recognized(earlyToken, "잠깐", .user))
        XCTAssertEqual(cut.first, .cancelOutput(asked.id))
        guard case .submit(let correction)? = cut.last else { return XCTFail() }
        for sentence in five { XCTAssertFalse(correction.text.contains(sentence)) }
        XCTAssertEqual(early.heard[asked.id], .known([]))
        XCTAssertEqual(early.handle(.synthesized(earlyToken, asked.id, 0)), [])

        // Consecutive barge-ins: only the first answer's heard sentence stays, nothing new is invented.
        var (repeated, repeatedToken) = listening()
        let firstID = try answering(&repeated, repeatedToken, played: 1)
        guard case .submit(let second)? = repeated.handle(.recognized(repeatedToken, "잠깐", .user)).last else { return XCTFail() }
        repeated.handle(.response(repeatedToken, second.id, five))
        let third = repeated.handle(.recognized(repeatedToken, "다시 말할게", .user))
        XCTAssertEqual(third.first, .cancelOutput(second.id))
        guard case .submit(let last)? = third.last else { return XCTFail() }
        XCTAssertTrue(last.text.contains(five[0]))
        XCTAssertFalse(last.text.contains(five[1]))
        XCTAssertEqual(repeated.heard[firstID], .known([five[0]]))
        XCTAssertEqual(repeated.heard[second.id], .known([]))
        XCTAssertEqual(repeated.handle(.played(repeatedToken, second.id, 0)), [])
        XCTAssertEqual(repeated.queuedSegments, [])
    }

    // TC-0829
    func test_tc_0829_a_pause_inside_an_utterance_submits_once_and_noise_silence_echo_submit_nothing() {
        // 0.4 s pause: the endpoint keeps listening, then finishes once after the full threshold.
        var endpoint = VoiceEndpoint(now: 0)
        endpoint.audio(rms: 0.2, now: 1.0); endpoint.recognized("오늘 날씨가", now: 1.0)
        XCTAssertEqual(endpoint.decision(now: 1.4), .listen)
        endpoint.audio(rms: 0.2, now: 1.4); endpoint.recognized("오늘 날씨가 어때?", now: 1.4)
        XCTAssertEqual(endpoint.decision(now: 2.0), .listen)
        XCTAssertEqual(endpoint.decision(now: 3.2), .finish)
        XCTAssertEqual(endpoint.transcript, "오늘 날씨가 어때?")
        var (session, token) = listening()
        // Partial and final of the same utterance reach the session as one submit.
        var submits = 0
        for text in ["오늘 날씨가 어때?"] {
            if case .submit? = session.handle(.recognized(token, text, .user)).last { submits += 1 }
        }
        XCTAssertEqual(submits, 1)
        // Silence, noise, background talk, speaker echo and filler submit nothing.
        var quiet = VoiceSession(); let id = UUID()
        quiet.handle(.start(id)); quiet.handle(.permission(id)); quiet.handle(.connected(id))
        for (text, source) in [("", VoiceInputDecision.Source.silence), ("웅웅", .noise), ("옆 사람 대화", .background),
                               ("스피커 출력", .echo), ("음", .user), ("   ", .unknown)] {
            XCTAssertEqual(quiet.handle(.recognized(id, text, source)), [], "\(source) must not become a command")
        }
        XCTAssertNil(quiet.lastRequest)
        // The AI's own words picked up by the microphone without a source label are echo.
        guard case .submit(let asked)? = quiet.handle(.recognized(id, "설명해 줘", .user)).last else { return XCTFail() }
        quiet.handle(.response(id, asked.id, ["노션은 문서 도구예요."]))
        let echo = quiet.handle(.recognized(id, "노션은 문서 도구예요", .unknown))
        XCTAssertEqual(echo, [])
        XCTAssertEqual(quiet.pendingConfirmation, "")
        XCTAssertEqual(quiet.lastRequest?.id, asked.id)
    }

    // TC-0964
    func test_tc_0964_partial_then_final_recognition_of_one_utterance_submits_once_with_the_final_text() {
        var (session, token) = listening()
        var submitted: [VoiceSession.Request] = []
        let partial = session.handle(.partial(token, "오늘 날씨가"))
        XCTAssertEqual(partial, [], "A partial recognition is not a question yet")
        XCTAssertNil(session.lastRequest)
        for command in session.handle(.recognized(token, "오늘 날씨가 어때?", .user)) {
            if case .submit(let request) = command { submitted.append(request) }
        }
        XCTAssertEqual(submitted.count, 1)
        XCTAssertTrue(submitted[0].text.contains("오늘 날씨가 어때?"))
        XCTAssertFalse(submitted[0].text.contains("오늘 날씨가\n"))
        XCTAssertEqual(session.lastRequest, submitted[0])
        XCTAssertEqual(session.state, .preparing)
        // A response of an older request that arrives after a second submit is ignored.
        guard case .submit(let second)? = session.handle(.recognized(token, "내일은?", .user)).last else { return XCTFail() }
        XCTAssertEqual(session.handle(.response(token, submitted[0].id, ["늦은 답이에요."])), [])
        XCTAssertNil(session.responseID)
        session.handle(.response(token, second.id, ["내일도 맑아요."]))
        XCTAssertEqual(session.queuedSegments, ["내일도 맑아요."])
    }

    // TC-0965
    func test_tc_0965_endpoint_keeps_listening_at_a_short_pause_and_finishes_after_the_full_silence() {
        var endpoint = VoiceEndpoint(now: 0)
        endpoint.audio(rms: 0.2, now: 1.0); endpoint.recognized("오늘 날씨가 어때?", now: 1.0)
        XCTAssertEqual(endpoint.decision(now: 1.4), .listen)
        XCTAssertEqual(endpoint.decision(now: 3.2), .finish)
        XCTAssertEqual(endpoint.transcript, "오늘 날씨가 어때?")
        // An empty final recognition does not erase what was already heard.
        endpoint.recognized("", now: 3.3)
        XCTAssertEqual(endpoint.transcript, "오늘 날씨가 어때?")
    }

    // TC-0830
    func test_tc_0830_english_name_correction_reaches_follow_up_and_uncertain_or_unconfirmed_is_not_sent() {
        var (session, token) = listening()
        // A question of unknown speaker is held and nothing is sent before the person confirms.
        XCTAssertEqual(session.handle(.recognized(token, "노튼을 설명해 줘", .unknown)), [])
        XCTAssertEqual(session.pendingConfirmation, "노튼을 설명해 줘")
        XCTAssertNil(session.lastRequest)
        XCTAssertEqual(session.handle(.confirm(UUID())), [])
        XCTAssertNil(session.lastRequest)
        // The model's reading is uncertain and never becomes a confirmed fact.
        session.handle(.interpretation(token, "노튼은 보안 제품일 수 있음"))
        XCTAssertFalse(session.context.confirmedFacts.contains { $0.contains("보안") })
        guard case .submit(let held)? = session.handle(.confirm(token)).last else { return XCTFail("Confirming sends") }
        XCTAssertEqual(session.pendingConfirmation, "")
        XCTAssertTrue(held.text.contains("미확정 해석 (사실로 저장하지 않음): 노튼은 보안 제품일 수 있음"))
        XCTAssertNil(session.context.target)
        // A Korean sentence with an English product-name correction replaces the misrecognized name.
        guard case .submit(let correction)? = session.handle(.recognized(token, "Norton이 아니라 Notion이야", .user)).last else { return XCTFail() }
        XCTAssertEqual(session.context.target, "Notion")
        XCTAssertTrue(correction.text.hasPrefix("대상 표기를 Notion(으)로 정정했어요."))
        XCTAssertFalse(correction.text.contains("Norton"))
        // The follow-up request carries the corrected spelling.
        guard case .submit(let followUp)? = session.handle(.recognized(token, "그거 어떻게 써?", .user)).last else { return XCTFail() }
        XCTAssertTrue(followUp.text.contains("사용자가 정정한 대상 표기: Notion"))
        XCTAssertEqual(session.context.confirmedFacts, ["대상 표기: Notion"])
        // A later app run restores only the user's own correction.
        var restored = VoiceSession()
        restored.restore(userMessages: [correction.text])
        XCTAssertEqual(restored.context.target, "Notion")
    }
}
