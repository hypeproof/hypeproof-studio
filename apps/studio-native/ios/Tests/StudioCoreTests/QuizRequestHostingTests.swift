import XCTest
@testable import StudioCore

private struct StateWriteFailure: Error {}

private final class StateFailingStore: LocalRequestStore {
    var saved: [LocalRequest] = []
    func write(_ request: LocalRequest) throws { saved.append(request) }
    func setState(_ state: LocalRequestState, for id: String) throws { throw StateWriteFailure() }
}

private final class AcceptThenStaleHost: QuizChangeHost {
    var statusQueries: [String] = []
    func requestChange(taskID: String) async throws -> QuizChangeResponse { QuizChangeResponse(taskID: taskID, version: "v2") }
    func changeStatus(requestID: String) async -> LocalHostStatus { statusQueries.append(requestID); return .rejected(reason: "stale") }
}

private final class PlainHost: LocalRequestHost {
    func send(_ request: LocalRequest) async -> LocalHostSendResult { .accepted }
    func status(requestID: String) async -> LocalHostStatus { .applied }
    func observations() async -> LocalHostObservations { LocalHostObservations() }
}

@MainActor
final class QuizRequestHostingTests: XCTestCase {
    // TC-1076
    func test_tc_1076_state_write_failure_gives_failed_with_reason() async {
        let flow = LocalRequestFlow(store: StateFailingStore(), host: PlainHost())
        let outcome = await flow.submit(LocalRequest(id: "R1", hostName: "내 컴퓨터", body: "Q1"))
        guard case .failed(let reason) = outcome.state else { return XCTFail("expected .failed, got \(outcome.state)") }
        XCTAssertFalse(reason.isEmpty)
        XCTAssertNotEqual(outcome.state, .notStored)
    }

    // TC-1077
    func test_tc_1077_default_store_writes_under_application_support_not_temporary() throws {
        let store = QuizRequestFileStore()
        let id = "tc1077-" + UUID().uuidString
        try store.write(LocalRequest(id: id, hostName: "내 컴퓨터", body: "Q1"))
        defer { try? FileManager.default.removeItem(at: store.requestFileURL(for: id)) }
        let path = store.requestFileURL(for: id).resolvingSymlinksInPath().path
        XCTAssertTrue(FileManager.default.fileExists(atPath: path))
        let support = try XCTUnwrap(FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first).resolvingSymlinksInPath().path
        let temp = FileManager.default.temporaryDirectory.resolvingSymlinksInPath().path
        XCTAssertTrue(path.hasPrefix(support))
        XCTAssertFalse(path.hasPrefix(temp))
    }

    // TC-1078
    func test_tc_1078_status_asks_host_again_and_returns_its_rejection() async {
        let host = AcceptThenStaleHost()
        let session = QuizChangeSession(taskID: "Q1", shownVersion: "v1", host: host)
        let requestHost = QuizSessionRequestHost(session: session, observations: LocalHostObservations())
        let sent = await requestHost.send(LocalRequest(id: "R9", hostName: "내 컴퓨터", body: "Q1"))
        XCTAssertEqual(sent, .accepted)
        let status = await requestHost.status(requestID: "R9")
        XCTAssertEqual(status, .rejected(reason: "stale"))
        XCTAssertEqual(host.statusQueries, ["R9"])
        XCTAssertEqual(session.shownVersion, "v2")
    }
}
