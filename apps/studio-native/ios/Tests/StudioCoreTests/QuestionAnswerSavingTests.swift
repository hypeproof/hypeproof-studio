import XCTest
@testable import StudioCore

private final class Device: @unchecked Sendable {
    var data: Data?
    var failAll = false, failConfirming = 0, removeFails = false, pending = false
    var removed = 0
    func read() throws -> Data? { data }
    func write(_ bytes: Data, _ confirming: Bool) throws {
        if failAll { throw CocoaError(.fileWriteOutOfSpace) }
        if confirming, failConfirming > 0 { failConfirming -= 1; throw CocoaError(.fileWriteOutOfSpace) }
        data = bytes
    }
    func remove() throws { if removeFails { throw CocoaError(.fileWriteNoPermission) }; data = nil; removed += 1 }
}

/// On the main actor, like the tests that read it. Off it, `send` stored `waiting` on another thread while
/// test_tc_0575 polled it, and that data race crashed the test process about once in 200 runs.
@MainActor private final class Server {
    enum Mode { case ok, refuse, offline, conflict }
    var mode = Mode.ok
    var sent: [[String: String]] = [], actions: [String] = []
    var waiting: CheckedContinuation<Void, Never>?
    var hold = false
    func send(_ key: String, _ action: String, _ body: [String: String]) async throws {
        sent.append(body); actions.append(action)
        if hold {
            await withCheckedContinuation {
                XCTAssertTrue(Thread.isMainThread, "the stand-in must run on the main thread")
                waiting = $0
            }
        }
        switch mode { case .ok: return; case .refuse: throw SyncFailure.invalidResponse; case .offline: throw URLError(.notConnectedToInternet); case .conflict: throw SyncFailure.http(409, "already_answered") }
    }
    func release() { waiting?.resume(); waiting = nil }
}

@MainActor final class QuestionAnswerSavingTests: XCTestCase {
    static func card(_ key: String = "q1", kind: String = "qe:question") throws -> AccountQuestion {
        let object: [String: Any] = ["schema": "hps-card/1", "key": key, "kind": kind, "attempt": 1, "prompt": "다음에는 무엇을 해 볼까요?",
            "segments": [["kind": "own_words", "text": "작게 시작하고 싶어요"]], "select": "pick",
            "choices": [["id": "small", "label": "작게 해 보기"]],
            "actions": [["id": "save", "label": "답변 남기기", "primary": true, "needs_answer": true]], "skip": "이번에는 넘기기",
            "text": ["label": "내 답변", "placeholder": "답을 적어 주세요", "max": 100]]
        return try JSONDecoder().decode(AccountQuestion.self, from: JSONSerialization.data(withJSONObject: object))
    }
    private func saver(_ device: Device, _ server: Server, account: String = "a1") -> QuestionAnswerSaver {
        QuestionAnswerSaver(accountID: account, read: { try device.read() }, write: { try device.write($0, $1) }, send: { try await server.send($0, $1, $2) }, changed: { _ in })
    }
    private func open(_ s: QuestionAnswerSaver, conversation: String = "A", words: String = "A") throws {
        try s.load(); XCTAssertTrue(s.arrive(try Self.card(), conversation: conversation, anchor: "m2"))
        s.pick("small"); s.edit(words)
    }
    private func assertFailedKeepsCard(_ s: QuestionAnswerSaver, words: String, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertEqual(s.view.error, "답변을 저장하지 못했어요. 다시 시도해 주세요.", file: file, line: line)
        XCTAssertEqual(s.view.draft?.words, words, file: file, line: line)
        XCTAssertEqual(s.view.draft?.choice, "small", file: file, line: line)
        XCTAssertTrue(s.view.answers.isEmpty, file: file, line: line)
        XCTAssertFalse(s.view.saving, file: file, line: line)
    }

    func test_tc_0572_server_refusal_and_no_network_keep_the_card_and_retry_sends_the_edited_value() async throws {
        for mode in [Server.Mode.refuse, .offline] {
            let device = Device(), server = Server(); server.mode = mode
            let s = saver(device, server); try open(s)
            await s.submit(action: "save")
            assertFailedKeepsCard(s, words: "A")
            s.edit("B"); server.mode = .ok
            await s.retry()
            XCTAssertEqual(server.sent.map { $0["text"] }, ["A", "B"])
            XCTAssertEqual(s.view.answers.map(\.text), ["작게 해 보기\nB"])
            XCTAssertNil(s.view.draft); XCTAssertNil(s.view.error)
        }
    }

    // TC-0791
    func test_tc_0573_server_took_it_and_only_the_device_failed_retry_sends_nothing_and_records_once() async throws {
        let device = Device(), server = Server(); device.failConfirming = 1
        let s = saver(device, server); try open(s)
        await s.submit(action: "save")
        assertFailedKeepsCard(s, words: "A")
        XCTAssertEqual(server.sent.count, 1)
        s.edit("B")
        await s.retry()
        XCTAssertEqual(server.sent.count, 1, "the accepted answer is not sent again")
        XCTAssertEqual(s.view.answers.map(\.text), ["작게 해 보기\nA"], "a later edit is not sent or recorded")
        XCTAssertNil(s.view.draft); XCTAssertNil(s.view.error)
        await s.retry()
        XCTAssertEqual(s.view.answers.count, 1)
    }

    // TC-0792
    func test_tc_0574_relaunch_after_each_failure() async throws {
        // The Service did not take it: the card returns with the person's value.
        do {
            let device = Device(), server = Server(); server.mode = .refuse
            let first = saver(device, server); try open(first, words: "답변 가"); await first.submit(action: "save")
            let again = saver(device, server); try again.load(); again.reconcile(offered: try Self.card())
            XCTAssertEqual(again.view.draft?.words, "답변 가"); XCTAssertEqual(again.view.draft?.choice, "small")
            XCTAssertEqual(again.view.error, "답변을 저장하지 못했어요. 다시 시도해 주세요."); XCTAssertTrue(again.view.answers.isEmpty)
        }
        // The Service took it and only the confirming write failed: the bubble is recorded on launch.
        do {
            let device = Device(), server = Server(); device.failConfirming = 1
            let first = saver(device, server); try open(first, words: "답변 가"); await first.submit(action: "save")
            let again = saver(device, server); try again.load(); again.reconcile(offered: nil)
            XCTAssertEqual(again.view.answers.map(\.text), ["작게 해 보기\n답변 가"]); XCTAssertNil(again.view.draft)
            XCTAssertEqual(server.sent.count, 1)
        }
        // Every device write fails: the value may be lost, but a card the Service answered is not asked again.
        do {
            let device = Device(), server = Server(); device.failAll = true
            let first = saver(device, server); try open(first, words: "답변 가"); await first.submit(action: "save")
            assertFailedKeepsCard(first, words: "답변 가")
            device.failAll = false
            let again = saver(device, server); try again.load(); again.reconcile(offered: nil)
            XCTAssertNil(again.view.draft); XCTAssertNil(again.view.error)
            XCTAssertEqual(server.sent.count, 1, "nothing asks or sends it again")
        }
        // The retry's confirming write fails again: the error stays, nothing is sent again, the third try records once.
        do {
            let device = Device(), server = Server(); device.failConfirming = 2
            let s = saver(device, server); try open(s, words: "답변 가"); await s.submit(action: "save")
            await s.retry()
            assertFailedKeepsCard(s, words: "답변 가")
            XCTAssertEqual(server.sent.count, 1)
            await s.retry()
            XCTAssertEqual(server.sent.count, 1); XCTAssertEqual(s.view.answers.map(\.text), ["작게 해 보기\n답변 가"])
            XCTAssertNil(s.view.draft); XCTAssertNil(s.view.error)
            let again = saver(device, server); try again.load(); again.reconcile(offered: nil)
            XCTAssertEqual(again.view.answers.count, 1); XCTAssertNil(again.view.draft)
        }
    }

    // TC-0788
    func test_tc_0788_a_409_on_retry_after_a_lost_response_means_the_service_has_it() async throws {
        // The first send's response is lost; the retry gets 409: no error, one bubble, no relaunch, nothing sent again.
        do {
            let device = Device(), server = Server(); server.mode = .offline
            let s = saver(device, server); try open(s)
            await s.submit(action: "save")
            assertFailedKeepsCard(s, words: "A")
            server.mode = .conflict
            await s.retry()
            XCTAssertNil(s.view.error); XCTAssertNil(s.view.draft); XCTAssertFalse(s.view.saving)
            XCTAssertEqual(s.view.answers.map(\.text), ["작게 해 보기\nA"])
            let sentAfter = server.sent.count
            await s.retry()
            XCTAssertEqual(server.sent.count, sentAfter); XCTAssertEqual(s.view.answers.count, 1)
            let again = saver(device, server); try again.load(); again.reconcile(offered: nil)
            XCTAssertEqual(again.view.answers.count, 1); XCTAssertNil(again.view.draft); XCTAssertNil(again.view.error)
        }
        // The person corrected the answer before the retry: still one bubble, no duplicate.
        do {
            let device = Device(), server = Server(); server.mode = .offline
            let s = saver(device, server); try open(s)
            await s.submit(action: "save")
            s.edit("B"); server.mode = .conflict
            await s.retry()
            XCTAssertNil(s.view.error); XCTAssertNil(s.view.draft)
            XCTAssertEqual(s.view.answers.count, 1)
            XCTAssertEqual(server.sent.count, 2)
        }
        // A 409 on the very first send has no earlier send behind it: the error stays and the card is kept.
        do {
            let device = Device(), server = Server(); server.mode = .conflict
            let s = saver(device, server); try open(s)
            await s.submit(action: "save")
            assertFailedKeepsCard(s, words: "A")
        }
    }

    // TC-0789
    func test_tc_0789_a_rejected_answer_whose_card_is_no_longer_offered_is_drawn_after_relaunch() async throws {
        for offered in [nil, try Self.card("q2")] {
            let device = Device(), server = Server(); server.mode = .refuse
            let first = saver(device, server); try open(first, words: "답변 가"); await first.submit(action: "save")
            XCTAssertNotNil(first.view.draft); XCTAssertNotNil(first.view.error)
            let again = saver(device, server); try again.load(); again.reconcile(offered: offered)
            XCTAssertEqual(again.view.answers.map(\.text), ["작게 해 보기\n답변 가"])
            XCTAssertNil(again.view.draft); XCTAssertNil(again.view.error)
            XCTAssertEqual(server.sent.count, 1)
            let third = saver(device, server); try third.load(); third.reconcile(offered: nil)
            XCTAssertEqual(third.view.answers.count, 1); XCTAssertNil(third.view.draft)
            XCTAssertFalse(third.arrive(try Self.card(), conversation: "A", anchor: "m2"))
        }
    }

    func test_an_answered_card_is_not_drawn_again_after_its_bubble_was_recorded() async throws {
        let device = Device(), server = Server()
        let first = saver(device, server); try open(first); await first.submit(skip: true)
        let again = saver(device, server); try again.load()
        XCTAssertFalse(again.arrive(try Self.card(), conversation: "A", anchor: "m2"))
        XCTAssertEqual(again.view.answers.map(\.text), ["이번에는 넘기기"])
    }

    func test_tc_0575_a_save_pending_while_switching_conversation_ends_in_the_original_conversation() async throws {
        for refuse in [false, true] {
            let device = Device(), server = Server(); server.hold = true; server.mode = refuse ? .refuse : .ok
            let s = saver(device, server); try open(s, conversation: "A")
            let task = Task { await s.submit(action: "save") }
            while server.waiting == nil { await Task.yield() }
            XCTAssertNotNil(s.draft(in: "A")); XCTAssertNil(s.draft(in: "B"))
            server.release(); await task.value
            XCTAssertTrue(s.answers(in: "B").isEmpty); XCTAssertEqual(server.sent.count, 1)
            if refuse { XCTAssertNotNil(s.draft(in: "A")); XCTAssertNil(s.draft(in: "B")); XCTAssertEqual(s.view.error, QuestionAnswerSaver.saveError) }
            else { XCTAssertEqual(s.answers(in: "A").map(\.text), ["작게 해 보기\nA"]); XCTAssertNil(s.view.draft) }
        }
    }

    private func records(_ count: Int, account: String = "a1") throws -> Data {
        let answers = (1...count).map { QuestionAnswerRecord(key: String(format: "a%03d", $0), conversation: "A", anchor: "m2", text: "기록") }
        return try JSONEncoder().encode(QuestionAnswerFile(accountID: account, answers: answers))
    }

    func test_tc_0576_the_store_keeps_the_newest_200_and_stays_readable_at_199_200_201_and_250() async throws {
        for count in [199, 200, 201, 250] {
            let kept = (max(1, count - 199)...count).map { String(format: "a%03d", $0) }
            // Relaunch: readable, newest 200, bubbles restored.
            let device = Device(); device.data = try records(count)
            let server = Server(); let s = saver(device, server); try s.load()
            XCTAssertEqual(s.view.answers.map(\.key), kept)
            let rewritten = saver(device, server); try rewritten.load()
            XCTAssertEqual(rewritten.view.answers.map(\.key), kept)
            // A new card arrives and is shown; answering it keeps the cap and the file readable.
            XCTAssertTrue(s.arrive(try Self.card(), conversation: "A", anchor: "m2"))
            await s.submit(skip: true)
            XCTAssertEqual(s.view.answers.map(\.key), Array((kept + ["q1"]).suffix(200)))
            let relaunched = saver(device, server); try relaunched.load()
            XCTAssertEqual(relaunched.view.answers.map(\.key), Array((kept + ["q1"]).suffix(200)))
            XCTAssertEqual(relaunched.view.answers.last?.text, "이번에는 넘기기")
        }
    }

    func test_tc_0577_a_failed_device_deletion_shows_the_error_never_success_and_the_next_launch_removes_it() throws {
        let device = Device(); device.data = try records(3); device.removeFails = true
        var views: [QuestionAnswerErasure.View] = []
        func erasure() -> QuestionAnswerErasure {
            QuestionAnswerErasure(pending: { device.pending }, setPending: { device.pending = $0 }, remove: { try device.remove() }, changed: { views.append($0) })
        }
        let first = erasure(); try first.prepare(); first.run()
        XCTAssertEqual(first.view.error, "기기에 남은 답변을 지우지 못했어요. 다시 시도해 주세요.")
        XCTAssertFalse(first.view.deleted); XCTAssertFalse(views.contains { $0.deleted }); XCTAssertNotNil(device.data)
        first.run(); XCTAssertFalse(first.view.deleted)
        device.removeFails = false
        let launch = erasure(); launch.run()
        XCTAssertNil(device.data); XCTAssertTrue(launch.view.deleted); XCTAssertNil(launch.view.error); XCTAssertFalse(device.pending)
        launch.run(); XCTAssertEqual(device.removed, 1)
    }
}
