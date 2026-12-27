import XCTest
@testable import StudioCore

private struct WriteFailure: Error {}

private final class RecordingStore: LocalRequestStore, @unchecked Sendable {
    var failWrites: Bool
    var saved: [LocalRequest] = []
    var states: [String: LocalRequestState] = [:]
    init(failWrites: Bool = false) { self.failWrites = failWrites }
    func write(_ request: LocalRequest) throws {
        if failWrites { throw WriteFailure() }
        saved.append(request)
    }
    func setState(_ state: LocalRequestState, for id: String) { states[id] = state }
}

private final class ScriptedHost: LocalRequestHost, @unchecked Sendable {
    var sendResult: LocalHostSendResult
    var statusReply: LocalHostStatus
    var seen = LocalHostObservations()
    var sends = 0
    var statusQueries: [String] = []
    init(sendResult: LocalHostSendResult = .accepted, statusReply: LocalHostStatus = .applied) {
        self.sendResult = sendResult; self.statusReply = statusReply
    }
    func send(_ request: LocalRequest) async -> LocalHostSendResult { sends += 1; return sendResult }
    func status(requestID: String) async -> LocalHostStatus { statusQueries.append(requestID); return statusReply }
    func observations() async -> LocalHostObservations { seen }
}

final class LocalHostRequestTests: XCTestCase {
    private let request = LocalRequest(id: "R1", hostName: "내 컴퓨터", body: "Q1 변경 요청")

    // TC-1066
    func test_tc_1066_rejected_request_goes_saved_checking_failed_offline() async {
        let store = RecordingStore()
        let host = ScriptedHost(sendResult: .rejected(reason: "offline"), statusReply: .rejected(reason: "offline"))
        let flow = LocalRequestFlow(store: store, host: host)
        var shown: [String] = []
        let outcome = await flow.submit(request) { shown.append(LocalRequestText.status($0)) }
        XCTAssertEqual(shown, ["저장됨", "확인 중", "실패: offline"])
        XCTAssertEqual(outcome.state, .failed(reason: "offline"))
        XCTAssertEqual(store.saved.map(\.id), ["R1"])
        XCTAssertEqual(store.states["R1"], .failed(reason: "offline"))
    }

    // TC-1066
    func test_tc_1066_accepted_request_goes_saved_checking_done() async {
        let flow = LocalRequestFlow(store: RecordingStore(), host: ScriptedHost())
        var shown: [String] = []
        let outcome = await flow.submit(request) { shown.append(LocalRequestText.status($0)) }
        XCTAssertEqual(shown, ["저장됨", "확인 중", "완료"])
        XCTAssertEqual(outcome.state, .done)
    }

    // TC-1067
    func test_tc_1067_failed_write_gives_no_receipt_and_no_send() async {
        let host = ScriptedHost()
        let flow = LocalRequestFlow(store: RecordingStore(failWrites: true), host: host)
        var shown: [LocalRequestState] = []
        let outcome = await flow.submit(request) { shown.append($0) }
        XCTAssertEqual(outcome.receipts.count, 0)
        XCTAssertEqual(outcome.state, .notStored)
        XCTAssertEqual(shown, [.notStored])
        XCTAssertEqual(host.sends, 0)
        XCTAssertTrue(host.statusQueries.isEmpty)
    }

    // TC-1067
    func test_tc_1067_unknown_outcome_is_checked_once_and_never_resent() async {
        let store = RecordingStore()
        let host = ScriptedHost(sendResult: .unknown, statusReply: .applied)
        let flow = LocalRequestFlow(store: store, host: host)
        let outcome = await flow.submit(request)
        XCTAssertEqual(outcome.receipts.map(\.requestID), ["R1"])
        XCTAssertEqual(outcome.state, .done)
        XCTAssertEqual(host.sends, 1)
        XCTAssertEqual(host.statusQueries, ["R1"])
        // Reopened later: only the same id is checked, nothing is sent again.
        let again = await LocalRequestFlow(store: store, host: host).recover(request)
        XCTAssertEqual(again, .done)
        XCTAssertEqual(host.sends, 1)
        XCTAssertEqual(host.statusQueries, ["R1", "R1"])
    }

    // TC-1067
    func test_tc_1067_still_unknown_status_stays_checking_without_resend() async {
        let host = ScriptedHost(sendResult: .unknown, statusReply: .unknown)
        let flow = LocalRequestFlow(store: RecordingStore(), host: host)
        let outcome = await flow.submit(request)
        XCTAssertEqual(outcome.state, .checking)
        XCTAssertEqual(host.sends, 1)
        XCTAssertEqual(host.statusQueries.count, 1)
    }

    func test_unreachable_host_fails_with_reason_and_the_three_lines_stay_separate() async {
        let host = ScriptedHost(sendResult: .unreachable(reason: "컴퓨터에 닿지 않아요"))
        host.seen = LocalHostObservations(source: "통과")
        let outcome = await LocalRequestFlow(store: RecordingStore(), host: host).submit(request)
        XCTAssertEqual(outcome.state, .failed(reason: "컴퓨터에 닿지 않아요"))
        XCTAssertEqual(host.statusQueries.count, 0)
        XCTAssertEqual(outcome.report.lines, ["소스: 통과", "로컬 Service-host 통합: 관찰 없음", "설치 호스트/모바일: 관찰 없음"])
    }

    // TC-1070
    @MainActor func test_tc_1070_quiz_request_leaves_conversation_send_retry_and_outbox_as_before() async throws {
        var cache = ConversationCache()
        let conversation = SharedConversationModel(load: { cache }, save: { cache = $0 })
        conversation.editDraft("노션을 설명해 줘")
        let queued = try XCTUnwrap(conversation.send())
        // A quiz change request runs through LocalRequestFlow while the conversation request waits.
        let host = ScriptedHost(sendResult: .rejected(reason: "offline"), statusReply: .rejected(reason: "offline"))
        let outcome = await LocalRequestFlow(store: RecordingStore(), host: host).submit(request)
        XCTAssertEqual(outcome.state, .failed(reason: "offline"))
        // The conversation outbox still holds the same local request with its words.
        XCTAssertEqual(cache.request?.id, queued.id)
        XCTAssertEqual(cache.request?.status, "local")
        XCTAssertEqual(cache.request?.text, "노션을 설명해 줘")
        // A failed retry keeps it; the next retry sends that same request once.
        var sent: [String] = []
        do {
            try await conversation.retryFromUser { sent.append($0.id); throw URLError(.notConnectedToInternet) }
            XCTFail("The connection fails")
        } catch { XCTAssertEqual((error as? URLError)?.code, .notConnectedToInternet) }
        XCTAssertEqual(cache.request?.id, queued.id)
        XCTAssertEqual(cache.request?.status, "local")
        try await conversation.retryFromUser { sent.append($0.id) }
        XCTAssertEqual(sent, [queued.id, queued.id])
        XCTAssertEqual(host.sends, 1)
    }

    // TC-1068
    func test_tc_1068_only_source_observed_gives_three_separate_lines() {
        let report = EvidenceReport.make(source: "value", integration: nil, installedHost: nil)
        XCTAssertEqual(report.entries.map(\.name), ["소스", "로컬 Service-host 통합", "설치 호스트/모바일"])
        XCTAssertEqual(report.entries.map(\.text), ["value", "관찰 없음", "관찰 없음"])
        XCTAssertEqual(report.lines, ["소스: value", "로컬 Service-host 통합: 관찰 없음", "설치 호스트/모바일: 관찰 없음"])
    }
}
