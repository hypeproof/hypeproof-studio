import XCTest
@testable import StudioCore

final class TeamSubscriptionBoundaryTests: XCTestCase {
    private let requestID = "trq_" + String(repeating: "a", count: 32)
    private func sub(scope: String = "p:studio", product: String = "studio", requestID: String? = nil,
                     revision: Int = 1, enabled: Bool = true) -> TeamSubscription {
        TeamSubscription(scope_key: scope, product: product, request_id: requestID, revision: revision,
                         start_after_sequence: 0, enabled: enabled, created_at: 100)
    }
    private func mutation(expected: Int = 0, enabled: Bool = true) -> TeamSubscriptionMutation {
        TeamSubscriptionMutation(accountID: "A", product: "studio", requestID: nil, expectedRevision: expected, enabled: enabled)
    }
    private func assertRejected(_ block: () throws -> Void, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertThrowsError(try block(), file: file, line: line) {
            guard case SyncFailure.invalidResponse = $0 else { return XCTFail("unexpected error \($0)", file: file, line: line) }
        }
    }

    func test_tc_0257_subscription_revision_accepts_1_and_1000000001_rejects_0_and_1000000002() throws {
        try sub(revision: 1).validate()
        try sub(revision: 1_000_000_001).validate()
        assertRejected { try self.sub(revision: 0).validate() }
        assertRejected { try self.sub(revision: 1_000_000_002).validate() }
    }

    func test_tc_0258_subscription_scope_key_must_match_request_or_product() throws {
        try sub(scope: "p:studio").validate()
        assertRejected { try self.sub(scope: "p:other").validate() }
        try sub(scope: "r:" + requestID, requestID: requestID).validate()
        assertRejected { try self.sub(scope: "p:studio", requestID: self.requestID).validate() }
        assertRejected { try self.sub(scope: "r:" + String(repeating: "b", count: 5), requestID: self.requestID).validate() }
    }

    func test_tc_0259_page_accepts_100_rejects_101_and_duplicate_scope_keys() throws {
        func page(_ rows: [TeamSubscription]) -> TeamSubscriptionPage {
            TeamSubscriptionPage(schema: "hps-team-subscriptions/1", default_enabled: false, subscriptions: rows)
        }
        func rows(_ n: Int) -> [TeamSubscription] {
            (0..<n).map {
                let id = "trq_" + String(format: "%032x", $0)
                return sub(scope: "r:" + id, requestID: id)
            }
        }
        try page(rows(100)).validate()
        assertRejected { try page(rows(101)).validate() }
        assertRejected { try page([self.sub(), self.sub()]).validate() }
    }

    func test_tc_0260_mutation_expected_revision_accepts_0_and_1000000000_rejects_outside() throws {
        try mutation(expected: 0).validate(account: "A")
        try mutation(expected: 1_000_000_000).validate(account: "A")
        assertRejected { try self.mutation(expected: -1).validate(account: "A") }
        assertRejected { try self.mutation(expected: 1_000_000_001).validate(account: "A") }
    }

    func test_tc_0261_mutation_received_without_receipt_is_rejected() throws {
        var m = mutation()
        m.phase = .received
        assertRejected { try m.validate(account: "A") }
        m.receipt = sub(revision: 1)
        try m.validate(account: "A")
    }

    func test_tc_0262_matches_requires_next_revision_and_same_enabled() {
        let m = mutation(expected: 3, enabled: true)
        XCTAssertTrue(m.matches(sub(revision: 4, enabled: true)))
        XCTAssertFalse(m.matches(sub(revision: 5, enabled: true)))
        XCTAssertFalse(m.matches(sub(revision: 3, enabled: true)))
        XCTAssertFalse(m.matches(sub(revision: 4, enabled: false)))
    }
}
