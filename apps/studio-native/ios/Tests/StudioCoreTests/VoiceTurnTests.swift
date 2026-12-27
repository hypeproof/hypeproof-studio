import XCTest
@testable import StudioCore

final class VoiceTurnTests: XCTestCase {
    // TC-0674
    func testMacRecognitionFailureSuggestsDictationWithoutDiagnosingTheCause() {
        let draft = VoiceRecognitionDraft(existingText: "")
        let message = draft.failureMessage(isMac: true)
        XCTAssertEqual(message, "음성 인식이 멈췄어요. 시스템 설정 > 키보드 > 받아쓰기에서 받아쓰기가 켜져 있는지 확인하고, 꺼져 있다면 켠 뒤 다시 시도해 주세요.")
        XCTAssertFalse(message.contains("입력창에 남겨 두었어요"))
    }
    // TC-0675
    func testExistingDraftIsNotPreservedRecognitionWhenThisAttemptIsEmpty() {
        var draft = VoiceRecognitionDraft(existingText: "내 질문")
        draft.recognized("")
        let message = draft.failureMessage(isMac: true)
        XCTAssertEqual(draft.text, "내 질문")
        XCTAssertFalse(message.contains("인식한 글은 입력창에 남겨 두었어요."))
        XCTAssertTrue(message.contains("시스템 설정 > 키보드 > 받아쓰기"))
    }
    // TC-0676
    func testWhitespaceRecognitionDoesNotClaimToHavePreservedWords() {
        for isMac in [true, false] {
            var draft = VoiceRecognitionDraft(existingText: "")
            draft.recognized(" \n ")
            XCTAssertEqual(draft.text, "")
            XCTAssertFalse(draft.failureMessage(isMac: isMac).contains("인식한 글은 입력창에 남겨 두었어요."))
            XCTAssertEqual(draft.failureMessage(isMac: isMac), VoiceRecognitionDraft(existingText: "").failureMessage(isMac: isMac))
        }
    }
    // TC-0677
    func testEmptyUpdatesAfterUsefulRecognitionKeepWordsAndPreservationGuidance() {
        for isMac in [true, false] {
            var draft = VoiceRecognitionDraft(existingText: "")
            draft.recognized("분수가 궁금해요")
            draft.recognized("")
            draft.recognized(" \n ")
            let message = draft.failureMessage(isMac: isMac)
            XCTAssertEqual(draft.text, "분수가 궁금해요")
            XCTAssertTrue(message.contains("인식한 글은 입력창에 남겨 두었어요."))
            XCTAssertEqual(message.contains("시스템 설정 > 키보드 > 받아쓰기"), isMac)
        }
    }
    func testPhoneRecognitionFailureOffersRetryWithoutMacSettings() {
        XCTAssertEqual(VoiceRecognitionDraft(existingText: "").failureMessage(isMac: false),
                       "음성 인식이 멈췄어요. 다시 시도하거나 글로 계속해 주세요.")
    }
    func testRecognitionRevisionsReplaceOnlyThisAttemptsWordsAndRetryStartsFresh() {
        var draft = VoiceRecognitionDraft(existingText: "내 질문")
        draft.recognized("분수가")
        draft.recognized("분수가 궁금해요")
        XCTAssertEqual(draft.text, "내 질문\n분수가 궁금해요")
        draft = VoiceRecognitionDraft(existingText: draft.text)
        XCTAssertEqual(draft.text, "내 질문\n분수가 궁금해요")
        XCTAssertFalse(draft.failureMessage(isMac: true).contains("인식한 글은 입력창에 남겨 두었어요."))
    }
    func testInstalledKoreanVoiceQualityBeatsCatalogOrderWithoutUsingAnotherLanguage() {
        typealias Voice = KoreanVoiceSelection.Candidate
        let installed = [Voice(language: "ko-KR", quality: .standard),
                         Voice(language: "en-US", quality: .premium),
                         Voice(language: "ko-KR", quality: .enhanced),
                         Voice(language: "ko-KR", quality: .enhanced)]
        XCTAssertEqual(KoreanVoiceSelection.preferredIndex(in: installed), 2,
                       "The first basic Korean voice cannot hide an installed enhanced Korean voice.")
        let premium = installed + [Voice(language: "ko-KR", quality: .premium), Voice(language: "ko-KR", quality: .premium)]
        XCTAssertEqual(KoreanVoiceSelection.preferredIndex(in: premium), 4,
                       "Installed premium wins; equal-quality candidates keep their order.")
    }
    func testKoreanVoiceKeepsDefaultAndUnknownFallbacksAndRefusesMissingLanguage() {
        typealias Voice = KoreanVoiceSelection.Candidate
        XCTAssertNil(KoreanVoiceSelection.preferredIndex(in: []))
        XCTAssertNil(KoreanVoiceSelection.preferredIndex(in: [Voice(language: "en-US", quality: .premium)]))
        XCTAssertNil(KoreanVoiceSelection.preferredIndex(in: [Voice(language: "ko", quality: .enhanced)]))
        XCTAssertEqual(KoreanVoiceSelection.preferredIndex(in: [Voice(language: "ko-KR", quality: .standard)]), 0)
        let unknown = Voice(language: "ko-KR", quality: .unknown)
        XCTAssertEqual(KoreanVoiceSelection.preferredIndex(in: [unknown, Voice(language: "ko-KR", quality: .standard)]), 1,
                       "An unrecognized quality must not outrank a known usable quality.")
        XCTAssertEqual(KoreanVoiceSelection.preferredIndex(in: [unknown, unknown]), 0,
                       "An installed Korean voice remains the local fallback when no known tier exists.")
    }
    func testNoveltyAndPersonalVoicesCannotBecomeTheAssistantDefault() {
        typealias Voice = KoreanVoiceSelection.Candidate
        let excluded = [Voice(language: "ko-KR", quality: .premium, isNovelty: true),
                        Voice(language: "ko-KR", quality: .premium, isPersonal: true),
                        Voice(language: "ko-KR", quality: .unknown, isNovelty: true, isPersonal: true)]
        XCTAssertNil(KoreanVoiceSelection.preferredIndex(in: excluded),
                     "An excluded voice cannot become the fallback when it is the only installed kind.")
        XCTAssertEqual(KoreanVoiceSelection.preferredIndex(in: excluded + [Voice(language: "ko-KR", quality: .standard)]), 3,
                       "An ordinary default voice beats premium novelty and personal voices.")
    }
    func testStoppedPermissionAndSpeechCallbacksCannotResumeOrSend() {
        var session = VoiceTurn()
        let old = session.start(projectID: "first", mode: .conversation)
        session.stop()
        XCTAssertFalse(session.advance(old, from: [.authorizing], to: .listening))
        let new = session.start(projectID: "second", mode: .dictation)
        XCTAssertFalse(session.advance(old, from: [.authorizing], to: .listening))
        XCTAssertTrue(session.advance(new, from: [.authorizing], to: .listening))
        XCTAssertEqual(session.projectID, "second")
    }
    func testARecognizedTurnCanOnlySendOnceAndPlaybackNeverStartsRecording() {
        var session = VoiceTurn()
        let token = session.start(projectID: "one", mode: .conversation)
        XCTAssertTrue(session.advance(token, from: [.authorizing], to: .listening))
        XCTAssertTrue(session.advance(token, from: [.listening], to: .finalizing))
        XCTAssertTrue(session.advance(token, from: [.listening, .finalizing], to: .waiting))
        XCTAssertFalse(session.advance(token, from: [.listening, .finalizing], to: .waiting))
        XCTAssertTrue(session.advance(token, from: [.waiting], to: .speaking))
        XCTAssertTrue(session.advance(token, from: [.speaking], to: .ready))
        XCTAssertFalse(session.advance(token, from: [.authorizing], to: .listening))
        XCTAssertEqual(session.phase, .ready)
    }
    func test_tc_0758_reading_ends_idle_without_capture_after_finish_stop_background_and_conversation_change() {
        let voices = ["ko-KR", "en-US"]
        for event in [ReadAloud.Event.finished, .stopPressed, .background, .conversationChanged] {
            var reading = ReadAloud()
            XCTAssertTrue(reading.start(answers: ["A"], selected: 0, voiceLanguages: voices))
            XCTAssertEqual(reading.state, .reading)
            XCTAssertEqual(reading.notice, "답변을 읽고 있어요. 마이크는 꺼져 있어요.")
            XCTAssertFalse(reading.listens)
            reading.handle(event)
            XCTAssertEqual(reading.state, .idle, "\(event) must end the reading")
            XCTAssertNil(reading.notice)
            XCTAssertFalse(reading.listens, "\(event) must not start capture")
            // The turn that carries the reading never listens, never continues, and a late completion is refused.
            var turn = VoiceTurn()
            let token = turn.startReading(projectID: "one")
            XCTAssertFalse(turn.listens)
            XCTAssertFalse(turn.continuesAfterReply)
            XCTAssertFalse(turn.advance(token, from: [.authorizing, .listening, .finalizing], to: .listening))
            XCTAssertTrue(turn.advance(token, from: [.waiting], to: .speaking))
            if event == .finished {
                XCTAssertTrue(turn.advance(token, from: [.speaking], to: .ready))
            } else {
                turn.stop()
                XCTAssertEqual(turn.phase, .idle)
                XCTAssertFalse(turn.advance(token, from: [.speaking], to: .ready), "A late completion changes nothing.")
                XCTAssertEqual(turn.phase, .idle)
            }
        }
        var talking = VoiceTurn()
        talking.start(projectID: "one", mode: .conversation)
        XCTAssertTrue(talking.listens)
        XCTAssertTrue(talking.continuesAfterReply)
        var turn = VoiceTurn()
        let first = turn.startReading(projectID: "one")
        let second = turn.startReading(projectID: "two")
        XCTAssertFalse(turn.advance(first, from: [.waiting], to: .speaking), "The earlier conversation's reading is refused.")
        XCTAssertTrue(turn.advance(second, from: [.waiting], to: .speaking))
    }
    func test_tc_0759_reading_without_a_korean_voice_stays_idle_and_says_why() {
        var reading = ReadAloud()
        XCTAssertFalse(reading.start(answers: ["A"], selected: 0, voiceLanguages: ["en-US"]))
        XCTAssertEqual(reading.state, .idle)
        XCTAssertEqual(reading.notice, "한국어 읽기 음성을 사용할 수 없어요. 답변을 화면에서 확인해 주세요.")
        XCTAssertNil(reading.utterance)
        // A later start with a Korean voice reads, so the refusal left nothing behind.
        XCTAssertTrue(reading.start(answers: ["A"], selected: 0, voiceLanguages: ["ko-KR"]))
        XCTAssertEqual(reading.utterance, "A")
    }
    func test_tc_0760_reading_one_answer_speaks_only_its_text() {
        var reading = ReadAloud()
        XCTAssertTrue(reading.start(answers: ["A 답변", "B 답변"], selected: 1, voiceLanguages: ["ko-KR"]))
        XCTAssertEqual(reading.utterance, "B 답변")
        XCTAssertFalse(reading.start(answers: ["A 답변"], selected: 3, voiceLanguages: ["ko-KR"]), "A missing answer reads nothing.")
        XCTAssertNil(reading.utterance)
        XCTAssertEqual(reading.state, .idle)
        XCTAssertNil(reading.notice, "A missing answer is not a missing voice.")
    }
    func test_tc_0837_read_aloud_start_rule_refuses_a_missing_voice_or_answer_and_selects_the_chosen_one() {
        var reading = ReadAloud()
        XCTAssertFalse(reading.start(answers: ["A"], selected: 0, voiceLanguages: ["en-US"]))
        XCTAssertEqual(reading.state, .idle)
        XCTAssertEqual(reading.notice, "한국어 읽기 음성을 사용할 수 없어요. 답변을 화면에서 확인해 주세요.")
        XCTAssertTrue(reading.start(answers: ["A 답변", "B 답변"], selected: 1, voiceLanguages: ["ko-KR"]))
        XCTAssertEqual(reading.utterance, "B 답변")
        XCTAssertFalse(reading.start(answers: ["A 답변"], selected: 3, voiceLanguages: ["ko-KR"]))
        XCTAssertNil(reading.utterance)
    }
    func testVoiceTimelineKeepsOnlyBoundedEnumEventsAndRelativeMonotonicTimes() {
        var timeline = VoiceTimeline()
        timeline.record(.playbackFinished, phase: .speaking, now: 10_000)
        timeline.record(.continuationRequested, phase: .ready, now: 10_000.25)
        timeline.record(.captureStarted, phase: .listening, now: 10_000.5)
        XCTAssertEqual(timeline.entries.map(\.milliseconds), [0, 250, 500])
        XCTAssertTrue(timeline.export.contains("250 continuationRequested ready"))
        timeline.record(.stopped, phase: .idle, now: .nan)
        XCTAssertEqual(timeline.entries.count, 3, "Invalid time cannot produce an unexportable record.")
        timeline.record(.stopped, phase: .idle, now: 9_999)
        XCTAssertEqual(timeline.entries.last?.milliseconds, 500, "A clock anomaly cannot reverse the exported order.")
        for step in 1...300 { timeline.record(.start, phase: .authorizing, now: 10_001 + Double(step)) }
        XCTAssertLessThanOrEqual(timeline.entries.count, 96)
        XCTAssertFalse(timeline.export.contains("playbackFinished"), "Old events are evicted, not persisted indefinitely.")
    }

}
