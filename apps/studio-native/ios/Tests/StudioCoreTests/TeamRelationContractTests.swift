import Foundation
import XCTest
@testable import StudioCore

/// Contract cases for the related-request list and the explicit link/unlink flow, driven through the real controller.
final class TeamRelationContractTests: XCTestCase {
    let source = "trq_" + String(repeating: "a", count: 32)
    let account = MemberApprovalIdentity(accountID: "A", sessionID: "S1")
    func tid(_ n: Int) -> String { "trq_b" + String(format: "%031x", n) }

    func event(_ n: Int, created: Double, key: String = "k", reason: String = "Related", action: String = "link", revision: Int = 1, account: String = "A") throws -> TeamRelationEvent {
        try JSONDecoder().decode(TeamRelationEvent.self, from: JSONSerialization.data(withJSONObject: [
            "id": "trl_" + String(format: "%032x", n * 100 + revision), "pair_left": source, "pair_right": tid(n), "client_mutation_id": key,
            "action": action, "actor_account_id": account, "reason": reason, "sequence": revision, "revision": revision,
            "created_at": created, "redacted_at": NSNull(), "target_request_id": tid(n)]))
    }
    func list(_ items: [TeamRelationEvent], next: String? = nil, manage: Bool = true) throws -> TeamRelationPage {
        try JSONDecoder().decode(TeamRelationPage.self, from: JSONSerialization.data(withJSONObject: [
            "schema": "hps-team-related-requests/1", "request_id": source, "target_request_id": NSNull(), "can_manage": manage, "current": NSNull(),
            "items": try items.map { try JSONSerialization.jsonObject(with: JSONEncoder().encode($0)) }, "next_cursor": next as Any? ?? NSNull()]))
    }
    func history(_ n: Int, current: TeamRelationEvent?, manage: Bool = true) throws -> TeamRelationPage {
        let e = try current.map { try JSONSerialization.jsonObject(with: JSONEncoder().encode($0)) } ?? NSNull()
        return try JSONDecoder().decode(TeamRelationPage.self, from: JSONSerialization.data(withJSONObject: [
            "schema": "hps-team-relation-history/1", "request_id": source, "target_request_id": tid(n), "can_manage": manage, "current": e,
            "items": current == nil ? [] : [e], "next_cursor": NSNull()]))
    }
    func choices(_ ns: [Int]) throws -> TeamRequestPage {
        try JSONDecoder().decode(TeamRequestPage.self, from: JSONSerialization.data(withJSONObject: [
            "requests": ns.map { ["id": tid($0), "account_id": "B", "client_request_id": "client\($0)", "product": "studio", "category": "bug", "body": "Original \($0)", "notice_version": "1", "status": "submitted", "revision": 1, "created_at": 1000, "updated_at": 1000] as [String: Any] },
            "next_cursor": NSNull()]))
    }
    func eventFor(_ d: TeamRelationDraft, _ n: Int) throws -> TeamRelationEvent {
        try event(n, created: 2000, key: d.key, reason: d.reason, action: d.action, revision: d.expectedRevision + 1, account: d.accountID)
    }

    // TC-0856
    @MainActor func test_tc_0856_list_is_newest_first_twenty_with_next_marker_and_read_failure_is_visible() async throws {
        // 25 relations; the server answers by ascending target id with an id cursor, 10 per page.
        var all: [TeamRelationEvent] = []
        for n in 1...25 { all.append(try event(n, created: n <= 2 ? 5000 : 1000 + Double(n))) }
        var failing = false
        let c = TeamRelationController(requestID: source, product: "studio", identity: { self.account }, fetch: { _, target, after in
            if failing { throw SyncFailure.http(500, "boom") }
            XCTAssertNil(target)
            let rest = all.filter { after == nil || $0.pair_right > after! }
            let pageItems = Array(rest.prefix(10))
            return try self.list(pageItems, next: rest.count > 10 ? pageItems.last!.pair_right : nil)
        }, targets: { _, _ in try self.choices([]) }, send: { _, _ in throw SyncFailure.invalidResponse }, load: { _ in nil }, save: { _ in }, changed: { _ in })
        await c.open()
        XCTAssertEqual(c.view.items.count, 20)
        XCTAssertTrue(c.view.hasMoreItems)
        XCTAssertEqual(c.view.items.prefix(3).map(\.pair_right), [tid(1), tid(2), tid(25)], "newest first, ties to the lower id")
        await c.more("list")
        XCTAssertEqual(c.view.items.count, 25)
        XCTAssertFalse(c.view.hasMoreItems)
        failing = true
        await c.open()
        XCTAssertNil(c.view.list)
        XCTAssertTrue(c.view.items.isEmpty)
        XCTAssertTrue(c.view.message.contains("불러오지 못했어요"))
    }

    // TC-0857
    @MainActor func test_tc_0857_link_needs_explicit_submit_triangle_is_allowed_and_read_only_cannot_mutate() async throws {
        var posts: [TeamRelationDraft] = []
        let existing = [try event(2, created: 1500)]
        let c = TeamRelationController(requestID: source, product: "studio", identity: { self.account }, fetch: { _, target, _ in
            if let target { return try self.history(target == self.tid(3) ? 3 : 2, current: nil) }
            return try self.list(existing)
        }, targets: { _, _ in try self.choices([2, 3]) }, send: { _, d in posts.append(d); return try self.eventFor(d, 3) }, load: { _ in nil }, save: { _ in }, changed: { _ in })
        await c.open(); await c.select(tid(3)); c.editReason("Triangle member")
        XCTAssertEqual(posts.count, 0, "cancel at preview sends nothing")
        await c.submit()
        XCTAssertEqual(posts.count, 1)
        XCTAssertEqual(posts[0].action, "link")
        XCTAssertEqual(c.view.draft?.phase, .received)
        // Read-only members can inspect but every mutation is denied.
        var readonlyPosts = 0
        let r = TeamRelationController(requestID: source, product: "studio", identity: { self.account }, fetch: { _, target, _ in
            if target != nil { return try self.history(2, current: existing[0], manage: false) }
            return try self.list(existing, manage: false)
        }, targets: { _, _ in XCTFail("read-only must not list operator targets"); return try self.choices([]) }, send: { _, d in readonlyPosts += 1; return try self.eventFor(d, 2) }, load: { _ in nil }, save: { _ in }, changed: { _ in })
        await r.open(); await r.select(tid(3)); r.editReason("Denied"); await r.submit(); r.newChoice()
        XCTAssertEqual(readonlyPosts, 0)
        XCTAssertEqual(r.view.draft?.reason, "")
        XCTAssertEqual(r.view.items.count, 1)
    }

    // TC-0858
    @MainActor func test_tc_0858_unknown_outcome_recovers_with_the_same_key_and_links_once() async throws {
        var stored: TeamRelationDraft?
        var remote: TeamRelationEvent?
        var posts: [TeamRelationDraft] = []
        let c = TeamRelationController(requestID: source, product: "studio", identity: { self.account }, fetch: { _, target, _ in
            if target != nil { return try self.history(2, current: remote) }
            return try self.list(remote.map { [$0] } ?? [])
        }, targets: { _, _ in try self.choices([2]) }, send: { _, d in
            posts.append(d)
            if remote?.client_mutation_id != d.key { remote = try self.eventFor(d, 2) }
            if posts.count == 1 { throw SyncFailure.http(503, "unknown") }
            return remote!
        }, load: { _ in stored }, save: { stored = $0 }, changed: { _ in })
        await c.open(); await c.select(tid(2)); c.editReason("Same problem"); await c.submit()
        let first = try XCTUnwrap(stored)
        XCTAssertEqual(first.phase, .uncertain)
        XCTAssertEqual(first.accountID, "A")
        XCTAssertEqual(first.targetID, tid(2))
        XCTAssertEqual(first.expectedRevision, 0)
        XCTAssertEqual(first.reason, "Same problem")
        XCTAssertEqual(posts.count, 1, "an unknown outcome is not resent on its own")
        await c.open()
        XCTAssertEqual(posts.count, 1)
        await c.submit()
        XCTAssertEqual(posts.count, 2)
        XCTAssertEqual(posts[1].key, first.key)
        XCTAssertEqual(c.view.items.count, 1)
        XCTAssertEqual(remote?.revision, 1)
    }

    // TC-0859
    @MainActor func test_tc_0859_revision_conflict_does_not_resend_and_keeps_the_typed_reason() async throws {
        var posts = 0
        var stored: TeamRelationDraft?
        let c = TeamRelationController(requestID: source, product: "studio", identity: { self.account }, fetch: { _, target, _ in
            target != nil ? try self.history(2, current: nil) : try self.list([])
        }, targets: { _, _ in try self.choices([2]) }, send: { _, _ in posts += 1; throw SyncFailure.http(409, "team_relation_conflict") }, load: { _ in stored }, save: { stored = $0 }, changed: { _ in })
        await c.open(); await c.select(tid(2)); c.editReason("같은 문제"); await c.submit()
        XCTAssertEqual(posts, 1)
        XCTAssertEqual(c.view.draft?.phase, .conflict)
        XCTAssertEqual(c.view.draft?.reason, "같은 문제")
        await c.open()
        XCTAssertEqual(posts, 1, "no automatic resend")
        XCTAssertEqual(c.view.draft?.reason, "같은 문제")
    }

    // TC-0860
    @MainActor func test_tc_0860_late_response_after_account_switch_is_discarded_and_missing_target_is_unavailable() async throws {
        var identity = account
        var switchDuringSend = false
        var posts = 0
        var stored: TeamRelationDraft?
        var missing = false
        let c = TeamRelationController(requestID: source, product: "studio", identity: { identity }, fetch: { _, target, _ in
            if target != nil {
                if missing { throw SyncFailure.http(404, "team_request_not_found") }
                return try self.history(2, current: nil)
            }
            return try self.list([])
        }, targets: { _, _ in try self.choices([2]) }, send: { _, d in
            posts += 1
            if switchDuringSend { identity = MemberApprovalIdentity(accountID: "B", sessionID: "S2") }
            return try self.eventFor(d, 2)
        }, load: { _ in stored }, save: { stored = $0 }, changed: { _ in })
        await c.open(); await c.select(tid(2)); c.editReason("Late reply"); switchDuringSend = true; await c.submit()
        XCTAssertEqual(posts, 1)
        XCTAssertNil(c.view.list)
        XCTAssertTrue(c.view.items.isEmpty)
        XCTAssertNil(c.view.draft, "the late result of the earlier account is not shown")
        // The same account returns; the stored target has expired. Its old reason must not be shown.
        identity = account; switchDuringSend = false; missing = true
        await c.open()
        XCTAssertEqual(c.view.unavailableTarget, tid(2))
        XCTAssertNil(c.view.history)
        XCTAssertTrue(c.view.events.isEmpty)
        XCTAssertFalse(c.view.items.contains { $0.reason == "Late reply" })
        XCTAssertEqual(posts, 1)
    }

    // TC-0861
    func test_tc_0861_reason_accepts_1_to_500_trimmed_characters() throws {
        XCTAssertTrue(TeamRelationDraft.validReason(String(repeating: "가", count: 500)))
        XCTAssertFalse(TeamRelationDraft.validReason(String(repeating: "가", count: 501)))
        XCTAssertFalse(TeamRelationDraft.validReason("   "))
        XCTAssertFalse(TeamRelationDraft.validReason(""))
        XCTAssertTrue(TeamRelationDraft.validReason("  " + String(repeating: "a", count: 500) + "  "))
        var d = TeamRelationDraft(accountID: "A", requestID: source, product: "studio"); d.targetID = tid(2)
        d.reason = String(repeating: "a", count: 500); XCTAssertNoThrow(try d.payload())
        d.reason = String(repeating: "a", count: 501); XCTAssertThrowsError(try d.payload())
        d.reason = "   "; XCTAssertThrowsError(try d.payload())
    }

    @MainActor func testLegacyLongReasonDraftIsKeptButNeverSent() async throws {
        var stored: TeamRelationDraft? = TeamRelationDraft(accountID: "A", requestID: source, product: "studio")
        stored?.targetID = tid(2); stored?.reason = String(repeating: "a", count: 1200)
        var posts = 0
        let c = TeamRelationController(requestID: source, product: "studio", identity: { self.account }, fetch: { _, target, _ in
            target != nil ? try self.history(2, current: nil) : try self.list([])
        }, targets: { _, _ in try self.choices([2]) }, send: { _, d in posts += 1; return try self.eventFor(d, 2) }, load: { _ in stored }, save: { stored = $0 }, changed: { _ in })
        await c.open(); await c.submit()
        XCTAssertEqual(posts, 0)
        XCTAssertEqual(c.view.draft?.reason.count, 1200)
        XCTAssertTrue(c.view.storageReady)
        c.editReason("짧은 사유"); await c.submit()
        XCTAssertEqual(posts, 1)
    }
}
