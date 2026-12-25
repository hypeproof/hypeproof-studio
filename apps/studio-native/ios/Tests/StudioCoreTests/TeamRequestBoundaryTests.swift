import XCTest
@testable import StudioCore

final class TeamRequestBoundaryTests: XCTestCase {
    private func id(_ n: Int = 0) -> String { "trq_" + String(format: "%032x", n) }
    private func record(id: String? = nil, body: String = "synthetic", created: Double = 100, updated: Double = 100) -> TeamRequestRecord {
        TeamRequestRecord(id: id ?? self.id(), account_id: "A", client_request_id: "client-1", product: "studio", category: "bug",
                          body: body, notice_version: "synthetic/1", status: "submitted", revision: 1, created_at: created, updated_at: updated)
    }
    private func assertRejected(_ block: () throws -> Void, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertThrowsError(try block(), file: file, line: line) {
            guard case SyncFailure.invalidResponse = $0 else { return XCTFail("unexpected error \($0)", file: file, line: line) }
        }
    }

    func test_tc_0188_body_5000_utf16_units_accepted_and_5001_rejected() throws {
        try record(body: String(repeating: "a", count: 5000)).validate()
        assertRejected { try self.record(body: String(repeating: "a", count: 5001)).validate() }
    }

    func test_tc_0189_updated_at_equal_to_created_at_accepted_and_earlier_rejected() throws {
        try record(created: 100, updated: 100).validate()
        assertRejected { try self.record(created: 100, updated: 99).validate() }
    }

    func test_tc_0190_valid_id_requires_32_lowercase_hex() {
        XCTAssertTrue(TeamRequestRecord.validID("trq_" + String(repeating: "a", count: 32)))
        XCTAssertFalse(TeamRequestRecord.validID("trq_" + String(repeating: "a", count: 31)))
        XCTAssertFalse(TeamRequestRecord.validID("trq_" + String(repeating: "a", count: 33)))
        XCTAssertFalse(TeamRequestRecord.validID("trq_" + String(repeating: "A", count: 32)))
    }

    func test_tc_0191_page_accepts_50_rejects_51_and_duplicate_ids() throws {
        func page(_ rows: [TeamRequestRecord]) -> TeamRequestPage { TeamRequestPage(requests: rows, next_cursor: nil) }
        try page((0..<50).map { record(id: id($0)) }).validate(product: "studio")
        assertRejected { try page((0..<51).map { self.record(id: self.id($0)) }).validate(product: "studio") }
        assertRejected { try page([self.record(id: self.id(1)), self.record(id: self.id(1))]).validate(product: "studio") }
    }

    func test_tc_0192_cursor_accepts_16_digits_rejects_17_digits_and_newline() {
        let tail = ":trq_" + String(repeating: "a", count: 32)
        let ok = String(repeating: "1", count: 16) + tail
        XCTAssertTrue(TeamRequestPage.validCursor(ok, prefix: "trq_"))
        XCTAssertFalse(TeamRequestPage.validCursor(String(repeating: "1", count: 17) + tail, prefix: "trq_"))
        XCTAssertFalse(TeamRequestPage.validCursor(ok + "\n", prefix: "trq_"))
        XCTAssertFalse(TeamRequestPage.validCursor("1\n" + tail, prefix: "trq_"))
    }
}
