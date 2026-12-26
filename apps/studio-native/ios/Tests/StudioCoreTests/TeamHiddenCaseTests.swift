import Foundation
import XCTest
@testable import StudioCore

/// Cases for the service-retention hidden-content contract. Fixtures are the committed actual Service route/D1 responses
/// (service-retention-route-fixtures.json, provenance recorded beside it); only client-side receipt keys are layered on.
final class TeamHiddenCaseTests: XCTestCase {
    func fixture(_ name: String) throws -> [String: Any] {
        let url = try XCTUnwrap(Bundle.module.url(forResource: "service-retention-route-fixtures", withExtension: "json", subdirectory: "Fixtures"))
        let root = try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as! [String: Any]
        return ((root["fixtures"] as! [String: Any])[name] as! [String: Any])["json"] as! [String: Any]
    }
    func decode<T: Decodable>(_ type: T.Type, _ object: [String: Any]) throws -> T { try JSONDecoder().decode(type, from: JSONSerialization.data(withJSONObject: object)) }
    /// The actual hidden detail with its hidden generation (hidden_outcome_revision) moved to `rev` everywhere it appears.
    func detailJSON(rev: Int, commentID: String? = nil, visible: Bool = false) throws -> [String: Any] {
        var raw = try fixture("detail")
        func bump(_ o: inout [String: Any]) {
            if visible { o.removeValue(forKey: "retention"); return }
            var r = o["retention"] as! [String: Any]; r["hidden_outcome_revision"] = rev; o["retention"] = r
        }
        bump(&raw)
        var request = raw["request"] as! [String: Any]; bump(&request); if visible { request["body"] = "old request" }; raw["request"] = request
        var comments = raw["comments"] as! [[String: Any]]
        for i in comments.indices { bump(&comments[i]); if visible { comments[i]["body"] = "old acknowledged comment" }; if let commentID { comments[i]["id"] = commentID } }
        raw["comments"] = comments
        return raw
    }
    func commentDraft(_ row: TeamRequestComment, received: Bool, body: String) throws -> TeamCommentDraft {
        var d = try decode(TeamCommentDraft.self, ["accountID": row.account_id, "requestID": row.request_id, "key": row.client_comment_id, "body": "", "phase": "draft"])
        d.body = body
        if received { d.phase = .received; d.receipt = row.id }
        return d
    }
    /// Outcome page from the actual route with a synthetic client receipt key, plus the same event as it looked before hiding.
    func outcome() throws -> (hidden: TeamOutcomePage, receipt: TeamOutcomeEvent, original: TeamOutcomeEvent, key: String) {
        var raw = try fixture("outcomes"), event = raw["current"] as! [String: Any]
        let key = UUID().uuidString.lowercased(); event["client_mutation_id"] = key; raw["current"] = event; raw["events"] = [event]
        let hidden = try decode(TeamOutcomePage.self, raw)
        var visible = event; visible.removeValue(forKey: "retention"); visible["result"] = "acknowledged private explanation"
        return (hidden, try XCTUnwrap(hidden.current), try decode(TeamOutcomeEvent.self, visible), key)
    }

    // TC-0909
    func test_tc_0909_hidden_fixture_responses_decode_without_error() throws {
        let raw = try fixture("detail"), request = (raw["request"] as! [String: Any])["id"] as! String
        let detail = try decode(TeamRequestDetail.self, raw); try detail.validate(id: request)
        XCTAssertTrue(detail.retention?.hidden == true); XCTAssertTrue(detail.request.retention?.hidden == true)
        XCTAssertFalse(detail.comments.isEmpty)
        XCTAssertTrue(detail.comments.allSatisfy { $0.retention?.hidden == true && $0.body == TeamContentRetention.hiddenMarker })
        let github = try decode(TeamGitHubPage.self, fixture("github_links")); try github.validate(request: request)
        XCTAssertTrue(github.current?.retention?.hidden == true); XCTAssertNil(github.current?.redacted_at)
        let delivery = try decode(TeamDeliveryPage.self, fixture("deliveries")); try delivery.validate(request: request)
        XCTAssertTrue(delivery.current?.retention?.hidden == true); XCTAssertNil(delivery.current?.redacted_at)
        let outcome = try decode(TeamOutcomePage.self, fixture("outcomes")); try outcome.validate(request: request)
        XCTAssertTrue(outcome.current?.retention?.hidden == true); XCTAssertTrue(outcome.retention.hidden)
    }

    // TC-0910
    func test_tc_0910_null_private_fields_need_hidden_or_purge_metadata() throws {
        let retention = try fixture("detail")["retention"] as! [String: Any]
        // {content_hidden:true, body:null}: explicit hidden metadata is accepted.
        let hidden = try decode(TeamContentRetention.self, retention); try hidden.validate(); XCTAssertTrue(hidden.hidden)
        var raw = try fixture("github_links"); let request = raw["request_id"] as! String
        try decode(TeamGitHubPage.self, raw).validate(request: request)
        // Validated physical redaction is accepted too.
        var purged = retention; purged["purged_outcome_revision"] = retention["hidden_outcome_revision"]; purged["content_purged_at"] = (retention["content_hidden_since"] as! Double) + 1000
        let physical = try decode(TeamContentRetention.self, purged); try physical.validate(); XCTAssertTrue(physical.currentCyclePurged)
        // Hidden metadata that is malformed stays an error.
        var noSince = retention; noSince.removeValue(forKey: "content_hidden_since"); XCTAssertThrowsError(try decode(TeamContentRetention.self, noSince).validate())
        var noRevision = retention; noRevision.removeValue(forKey: "hidden_outcome_revision"); XCTAssertThrowsError(try decode(TeamContentRetention.self, noRevision).validate())
        // {body:null} without content_hidden or purge metadata: error.
        var current = raw["current"] as! [String: Any]; current.removeValue(forKey: "retention"); raw["current"] = current
        XCTAssertThrowsError(try decode(TeamGitHubPage.self, raw).validate(request: request))
    }

    // TC-0911
    @MainActor func test_tc_0911_hidden_and_deleted_labels_differ_and_reopen_stays_explicit() async throws {
        let retention = try fixture("detail")["retention"] as! [String: Any]
        let hidden = try decode(TeamContentRetention.self, retention)
        var purged = retention; purged["purged_outcome_revision"] = retention["hidden_outcome_revision"]; purged["content_purged_at"] = (retention["content_hidden_since"] as! Double) + 1000
        let deleted = try decode(TeamContentRetention.self, purged)
        XCTAssertNotEqual(hidden.marker, deleted.marker); XCTAssertEqual(hidden.marker, TeamContentRetention.hiddenMarker); XCTAssertEqual(deleted.marker, TeamContentRetention.purgedMarker)
        let (page, receipt, _, _) = try outcome()
        let github = try decode(TeamGitHubPage.self, fixture("github_links")); let delivery = try decode(TeamDeliveryPage.self, fixture("deliveries"))
        XCTAssertNil(github.current?.evidence); XCTAssertEqual(delivery.current?.availability, "not_established"); XCTAssertNil(delivery.current?.evidence)
        let identity = MemberApprovalIdentity(accountID: receipt.actor_account_id, sessionID: "hidden-reopen")
        var sends = 0
        let c = TeamOutcomeController(requestID: receipt.request_id, identity: { identity }, fetch: { _, _ in page }, deliveries: { _ in delivery },
                                      send: { _, _ in sends += 1; throw URLError(.timedOut) }, load: { _ in nil }, save: { _ in }, changed: { _ in })
        await c.open()
        XCTAssertNil(c.view.latestDelivery, "A hidden delivery proves no new build")
        c.edit(action: "reopened")
        XCTAssertEqual(c.view.draft?.action, "reopened"); XCTAssertEqual(c.view.draft?.target, receipt.target); XCTAssertEqual(c.view.draft?.target?.build, "18.1")
        XCTAssertEqual(c.view.page?.current?.id, receipt.id); XCTAssertEqual(c.view.events.count, page.events.count); XCTAssertEqual(sends, 0)
    }

    // TC-0912
    func test_tc_0912_generation_change_scrubs_matching_copy_and_loaded_pages_but_not_unsent_draft() throws {
        var history = TeamCommentHistory()
        let first = try decode(TeamRequestDetail.self, detailJSON(rev: 1)), second = try decode(TeamRequestDetail.self, detailJSON(rev: 1, commentID: "tcm_" + String(repeating: "1", count: 32)))
        XCTAssertTrue(try history.accept(first, more: false)); XCTAssertTrue(try history.accept(second, more: true)); XCTAssertEqual(history.comments.count, 2)
        let row = try XCTUnwrap(first.comments.first)
        var acknowledged = try commentDraft(row, received: true, body: "old acknowledged comment")
        var unsent = try commentDraft(row, received: false, body: "unsent words stay")
        let next = try decode(TeamRequestDetail.self, detailJSON(rev: 2))
        XCTAssertFalse(try history.accept(next, more: true), "A new hidden generation asks for a fresh first page")
        XCTAssertTrue(history.comments.isEmpty); XCTAssertNil(history.detail)
        XCTAssertTrue(acknowledged.observeTombstone(next)); XCTAssertEqual(acknowledged.body, ""); XCTAssertEqual(acknowledged.receipt, row.id)
        XCTAssertFalse(unsent.observeTombstone(next)); XCTAssertEqual(unsent.body, "unsent words stay"); XCTAssertTrue(history.canDisplay(unsent))
        var other = try commentDraft(row, received: true, body: "someone else's copy"); other.phase = .received
        var foreign = try decode(TeamCommentDraft.self, ["accountID": "acct_other", "requestID": row.request_id, "key": row.client_comment_id, "body": "", "phase": "draft"])
        foreign.body = "foreign copy"; foreign.phase = .received; foreign.receipt = row.id
        XCTAssertFalse(foreign.observeTombstone(next)); XCTAssertEqual(foreign.body, "foreign copy")
    }

    // TC-0913
    @MainActor func test_tc_0913_no_stale_text_after_pagination_failed_save_or_late_older_response() async throws {
        var history = TeamCommentHistory()
        XCTAssertTrue(try history.accept(decode(TeamRequestDetail.self, detailJSON(rev: 1)), more: false))
        XCTAssertFalse(try history.accept(decode(TeamRequestDetail.self, detailJSON(rev: 2)), more: true)); XCTAssertTrue(history.comments.isEmpty)
        let late = try decode(TeamRequestDetail.self, detailJSON(rev: 1, visible: true))
        XCTAssertThrowsError(try history.accept(late, more: false)); XCTAssertTrue(history.comments.isEmpty)
        XCTAssertFalse(history.comments.contains { $0.body.contains("old acknowledged") }); XCTAssertNotEqual(history.detail?.request.body, "old request")
        // A failed local save while scrubbing still never shows the old words and never resends.
        let (page, receipt, original, key) = try outcome()
        let identity = MemberApprovalIdentity(accountID: receipt.actor_account_id, sessionID: "hidden-save")
        var disk = TeamOutcomeDraft(accountID: identity.accountID, requestID: receipt.request_id, revision: receipt.revision - 1)
        disk.key = key; disk.target = receipt.target; disk.action = receipt.action; disk.result = "acknowledged private explanation"; disk.phase = .received; disk.receipt = original
        var sends = 0
        let c = TeamOutcomeController(requestID: receipt.request_id, identity: { identity }, fetch: { _, _ in page }, deliveries: { _ in throw URLError(.notConnectedToInternet) },
                                      send: { _, _ in sends += 1; throw URLError(.timedOut) }, load: { _ in disk }, save: { _ in throw CocoaError(.fileWriteOutOfSpace) }, changed: { _ in })
        await c.open()
        XCTAssertEqual(c.view.draft?.result, ""); XCTAssertFalse(c.view.storageReady); XCTAssertEqual(c.view.draft?.key, key); XCTAssertEqual(c.view.draft?.receipt?.id, receipt.id); XCTAssertEqual(sends, 0)
        XCTAssertFalse(c.view.events.contains { $0.result == "acknowledged private explanation" }); XCTAssertNotEqual(c.view.page?.current?.result, "acknowledged private explanation")
        await c.submit(); XCTAssertEqual(sends, 0)
    }

    // Scenario review:56905:TC-0914:1
    // TC-0914
    @MainActor func test_tc_0914_boundaries_masked_receipt_and_related_expiry() async throws {
        let (page, receipt, original, key) = try outcome()
        func draft(account: String, key: String) -> TeamOutcomeDraft {
            var d = TeamOutcomeDraft(accountID: account, requestID: receipt.request_id, revision: receipt.revision - 1)
            d.key = key; d.target = receipt.target; d.action = receipt.action; d.result = "acknowledged private explanation"; d.phase = .received; d.receipt = original; return d
        }
        // Session boundary: same account, session A/S1 -> A/S2 while the hidden outcome page is still loading.
        // The late hidden page belongs to S1: it must neither scrub the acknowledged draft nor be displayed.
        let s1 = MemberApprovalIdentity(accountID: receipt.actor_account_id, sessionID: "hidden-session-1")
        let s2 = MemberApprovalIdentity(accountID: receipt.actor_account_id, sessionID: "hidden-session-2")
        var signedIn = s1, disk = draft(account: receipt.actor_account_id, key: key), writes: [TeamOutcomeDraft] = [], fetchedAs: [MemberApprovalIdentity] = [], sends = 0
        let session = TeamOutcomeController(requestID: receipt.request_id, identity: { signedIn },
                                            fetch: { who, _ in fetchedAs.append(who); if who == s1 { signedIn = s2 }; return page },
                                            deliveries: { _ in throw URLError(.notConnectedToInternet) }, send: { _, _ in sends += 1; throw URLError(.timedOut) },
                                            load: { _ in disk }, save: { writes.append($0); disk = $0 }, changed: { _ in })
        await session.open()
        XCTAssertEqual(fetchedAs, [s1])
        XCTAssertNil(session.view.page, "A late S1 page is not shown in S2"); XCTAssertTrue(session.view.events.isEmpty); XCTAssertNil(session.view.draft)
        XCTAssertTrue(writes.isEmpty, "The late S1 hidden page never rewrites the stored draft")
        XCTAssertEqual(disk.result, "acknowledged private explanation"); XCTAssertEqual(disk.key, key); XCTAssertEqual(disk.receipt?.id, receipt.id); XCTAssertEqual(disk.phase, .received)
        // Control: the same hidden page read in the now-current S2 does scrub that matching acknowledged copy, keeping its receipt.
        await session.open()
        XCTAssertEqual(fetchedAs, [s1, s2]); XCTAssertEqual(session.view.page?.current?.id, receipt.id)
        XCTAssertEqual(disk.result, ""); XCTAssertEqual(disk.key, key); XCTAssertEqual(disk.receipt?.id, receipt.id); XCTAssertEqual(disk.phase, .received); XCTAssertEqual(sends, 0)
        var otherAccount = draft(account: "acct_other", key: key), otherKey = draft(account: receipt.actor_account_id, key: UUID().uuidString.lowercased())
        XCTAssertFalse(otherAccount.observeHidden(receipt)); XCTAssertEqual(otherAccount.result, "acknowledged private explanation")
        XCTAssertFalse(otherKey.observeHidden(receipt)); XCTAssertEqual(otherKey.result, "acknowledged private explanation")
        var mine = draft(account: receipt.actor_account_id, key: key)
        XCTAssertTrue(mine.observeHidden(receipt))
        XCTAssertEqual(mine.result, ""); XCTAssertEqual(mine.phase, .received); XCTAssertEqual(mine.key, key); XCTAssertEqual(mine.receipt?.id, receipt.id); XCTAssertEqual(mine.expectedRevision, receipt.revision - 1); XCTAssertEqual(mine.receipt?.revision, receipt.revision)
        // Product boundary of a request receipt.
        let row = try decode(TeamRequestDetail.self, fixture("detail")).request, other = try XCTUnwrap(TeamRequestDraft.products.first { $0 != row.product })
        var wrong = TeamRequestDraft(accountID: row.account_id, product: other, key: row.client_request_id); wrong.phase = .received; wrong.receipt = row.id; wrong.category = row.category; wrong.body = "my request words"
        XCTAssertFalse(wrong.observeHidden(row)); XCTAssertEqual(wrong.body, "my request words")
        var right = wrong; right = TeamRequestDraft(accountID: row.account_id, product: row.product, key: row.client_request_id); right.phase = .received; right.receipt = row.id; right.category = row.category; right.body = "my request words"
        XCTAssertTrue(right.observeHidden(row)); XCTAssertEqual(right.body, ""); XCTAssertEqual(right.phase, .received); XCTAssertEqual(right.receipt, row.id); XCTAssertEqual(right.key, row.client_request_id)
        // Related expiry stays the server's 409 team_content_expired: an error notice, no list, original draft kept.
        XCTAssertEqual(try fixture("related")["error"] as? String, "team_content_expired")
        let identity = MemberApprovalIdentity(accountID: receipt.actor_account_id, sessionID: "hidden-related"), requestID = row.id
        var saved = TeamRelationDraft(accountID: identity.accountID, requestID: requestID, product: row.product); saved.reason = "keep this reason"
        let c = TeamRelationController(requestID: requestID, product: row.product, identity: { identity }, fetch: { _, _, _ in throw SyncFailure.http(409, "team_content_expired") },
                                       targets: { _, _ in throw URLError(.badServerResponse) }, send: { _, _ in throw URLError(.timedOut) }, load: { _ in saved }, save: { _ in }, changed: { _ in })
        await c.open()
        XCTAssertTrue(c.view.items.isEmpty); XCTAssertNil(c.view.list); XCTAssertFalse(c.view.message.isEmpty); XCTAssertEqual(c.view.draft?.reason, "keep this reason"); XCTAssertTrue(c.view.storageReady)
    }
}
