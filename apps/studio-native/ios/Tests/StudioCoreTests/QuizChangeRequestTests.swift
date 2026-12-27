import XCTest
@testable import StudioCore

@MainActor
final class QuizChangeRequestTests: XCTestCase {
    private final class FakeHost: QuizChangeHost {
        var results: [Result<QuizChangeResponse, Error>]
        var requestedTaskIDs: [String] = []
        var gate: CheckedContinuation<Void, Never>?
        var hold = false
        var statusReply: LocalHostStatus = .applied
        var statusQueries: [String] = []
        init(_ results: [Result<QuizChangeResponse, Error>]) { self.results = results }
        func changeStatus(requestID: String) async -> LocalHostStatus { statusQueries.append(requestID); return statusReply }
        func requestChange(taskID: String) async throws -> QuizChangeResponse {
            requestedTaskIDs.append(taskID)
            if hold { await withCheckedContinuation { gate = $0 } }
            return try results.removeFirst().get()
        }
    }
    private struct HostFailure: Error {}

    func test_tc_1054_host_v2_replaces_shown_version_and_keeps_q1() async {
        let host = FakeHost([.success(QuizChangeResponse(taskID: "Q1", version: "v2"))])
        let session = QuizChangeSession(taskID: "Q1", shownVersion: "v1", host: host)
        await session.requestChange()
        XCTAssertEqual(host.requestedTaskIDs, ["Q1"])
        XCTAssertEqual(session.currentTaskID, "Q1")
        XCTAssertEqual(session.shownVersion, "v2")
        XCTAssertFalse(session.failed)
    }

    func test_tc_1055_host_error_keeps_q1_and_v1_and_sets_error_state() async {
        let host = FakeHost([.failure(HostFailure())])
        let session = QuizChangeSession(taskID: "Q1", shownVersion: "v1", host: host)
        await session.requestChange()
        XCTAssertEqual(session.currentTaskID, "Q1")
        XCTAssertEqual(session.shownVersion, "v1")
        XCTAssertTrue(session.failed)
    }

    func test_retry_after_error_clears_error_and_shows_v2() async {
        let host = FakeHost([.failure(HostFailure()), .success(QuizChangeResponse(taskID: "Q1", version: "v2"))])
        let session = QuizChangeSession(taskID: "Q1", shownVersion: "v1", host: host)
        await session.requestChange()
        await session.requestChange()
        XCTAssertEqual(host.requestedTaskIDs, ["Q1", "Q1"])
        XCTAssertEqual(session.currentTaskID, "Q1")
        XCTAssertEqual(session.shownVersion, "v2")
        XCTAssertFalse(session.failed)
    }

    func test_response_naming_another_task_keeps_q1_and_v1_with_error() async {
        let host = FakeHost([.success(QuizChangeResponse(taskID: "Q9", version: "v2"))])
        let session = QuizChangeSession(taskID: "Q1", shownVersion: "v1", host: host)
        await session.requestChange()
        XCTAssertEqual(session.currentTaskID, "Q1")
        XCTAssertEqual(session.shownVersion, "v1")
        XCTAssertTrue(session.failed)
    }

    func test_second_tap_while_in_flight_sends_one_request() async {
        let host = FakeHost([.success(QuizChangeResponse(taskID: "Q1", version: "v2"))])
        host.hold = true
        let session = QuizChangeSession(taskID: "Q1", shownVersion: "v1", host: host)
        let first = Task { await session.requestChange() }
        while host.gate == nil { await Task.yield() }
        XCTAssertTrue(session.requesting)
        await session.requestChange()
        host.gate?.resume()
        await first.value
        XCTAssertEqual(host.requestedTaskIDs, ["Q1"])
        XCTAssertEqual(session.shownVersion, "v2")
        XCTAssertFalse(session.requesting)
    }
}
