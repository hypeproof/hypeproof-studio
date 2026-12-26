import Foundation
import XCTest
@testable import StudioCore

final class TeamOutcomeTests: XCTestCase {
    let request = "trq_" + String(repeating: "a", count: 32)
    let account = MemberApprovalIdentity(accountID: "A", sessionID: "S1")
    func delivery() throws -> TeamDeliveryPage {
        let value = TeamDeliveryTests().object()
        return try JSONDecoder().decode(TeamDeliveryPage.self, from: JSONSerialization.data(withJSONObject: value))
    }
    func page(_ events: [TeamOutcomeEvent] = [], allowed: Bool = true, purgeImplemented: Bool = false) throws -> TeamOutcomePage {
        let rows = try JSONSerialization.jsonObject(with: JSONEncoder().encode(events))
        let current = try events.last.map { try JSONSerialization.jsonObject(with: JSONEncoder().encode($0)) }
        return try JSONDecoder().decode(TeamOutcomePage.self, from: JSONSerialization.data(withJSONObject: ["schema":"hps-team-outcomes/1","request_id":request,"can_respond":allowed,"current":current ?? NSNull(),"events":rows,"next_cursor":NSNull(),"retention":["policy":"90_days_after_reporter_confirmation","purge_eligible_at":events.last?.purge_eligible_at as Any? ?? NSNull(),"purge_implemented":purgeImplemented]]))
    }
    func receipt(_ draft: TeamOutcomeDraft) throws -> TeamOutcomeEvent {
        let target = try XCTUnwrap(draft.target), now = 2_000_000.0
        return TeamOutcomeEvent(id: "tor_" + String(repeating: "a", count: 32), request_id: request, actor_account_id: draft.accountID, client_mutation_id: draft.key, delivery_id: target.deliveryID, version: target.version, build: target.build, action: draft.action, revision: draft.expectedRevision + 1, delivery_revision: target.revision, result: draft.resultValue, created_at: now, resolved_at: draft.action == "resolved" ? now : nil, purge_eligible_at: draft.action == "resolved" ? now + 90 * 86_400_000 : nil, evidence_kind: "reporter_self_reported", device_installed: "not_observed", tester_eligibility: "not_observed")
    }
    @MainActor func testExplicitResolutionPersistsUncertainBeforeSendAndBindsExactBuild() async throws {
        let page = try page(), delivery = try delivery(); var disk: TeamOutcomeDraft?, sends = 0
        let controller = TeamOutcomeController(requestID: request, identity: { self.account }, fetch: { _,_ in page }, deliveries: { _ in delivery }, send: { _,draft in
            sends += 1; XCTAssertEqual(disk?.phase, .uncertain); XCTAssertEqual(disk?.key, draft.key); XCTAssertEqual(draft.target?.build,"18.1")
            return try self.receipt(draft)
        }, load: { _ in disk }, save: { disk = $0 }, changed: { _ in })
        await controller.open(); controller.edit(action:"resolved"); XCTAssertEqual(sends,0)
        XCTAssertNil(controller.view.draft?.resultValue)
        await controller.submit(); XCTAssertEqual(sends,1); XCTAssertEqual(disk?.phase,.received)
        XCTAssertEqual(disk?.receipt?.device_installed,"not_observed"); XCTAssertEqual(disk?.receipt?.resolved_at,2_000_000)
        await controller.submit(); XCTAssertEqual(sends,1)
        XCTAssertNil(controller.view.page?.current,"A receipt is not a refreshed current-history snapshot.")
    }
    @MainActor func testExpiredDeliveryStillPermitsReporterResponseAndReopenRequiresWords() async throws {
        let delivery = try delivery(), page = try page(); var disk: TeamOutcomeDraft?, sends = 0
        XCTAssertFalse(try XCTUnwrap(delivery.current?.evidence).groupAvailable(at: Date()))
        let c=TeamOutcomeController(requestID:request,identity:{self.account},fetch:{_,_ in page},deliveries:{_ in delivery},send:{_,d in sends+=1;return try self.receipt(d)},load:{_ in disk},save:{disk=$0},changed:{_ in})
        await c.open();c.edit(action:"reopened");XCTAssertThrowsError(try XCTUnwrap(c.view.draft).payload());XCTAssertEqual(sends,0)
        c.edit(result:"아직 같은 오류가 보여요");await c.submit();XCTAssertEqual(sends,1);XCTAssertNil(disk?.receipt?.resolved_at);XCTAssertNil(disk?.receipt?.purge_eligible_at)
        let prior=try XCTUnwrap(disk?.receipt), priorPage=try self.page([prior]);disk=nil
        let old=TeamOutcomeController(requestID:request,identity:{self.account},fetch:{_,_ in priorPage},deliveries:{_ in throw SyncFailure.http(503,"team_deliveries_unavailable")},send:{_,d in sends+=1;return try self.receipt(d)},load:{_ in disk},save:{disk=$0},changed:{_ in})
        await old.open();old.edit(action:"reopened",result:"이 버전의 문제가 여전히 남았어요");XCTAssertEqual(old.view.draft?.target,prior.target);await old.submit();XCTAssertEqual(sends,2)
    }
    @MainActor func testUnknownRestartDoesNotSendOrRebaseAndExplicitRecoveryKeepsPayload() async throws {
        let delivery=try delivery(); var page=try page(),disk:TeamOutcomeDraft?,sends=0;var sent:TeamOutcomeDraft?
        func make() -> TeamOutcomeController {
            TeamOutcomeController(requestID:request,identity:{self.account},fetch:{_,_ in page},deliveries:{_ in delivery},send:{_,d in sends+=1;if sent == nil {sent=d;throw URLError(.timedOut)};XCTAssertEqual(d.key,sent?.key);XCTAssertEqual(d.expectedRevision,sent?.expectedRevision);XCTAssertEqual(d.target,sent?.target);return try self.receipt(d)},load:{_ in disk},save:{disk=$0},changed:{_ in})
        }
        let first=make();await first.open();first.edit(action:"resolved",result:"직접 확인했어요");await first.submit();XCTAssertEqual(disk?.phase,.uncertain)
        let original=try receipt(XCTUnwrap(sent));var newer=try XCTUnwrap(sent);newer.key=UUID().uuidString.lowercased();newer.expectedRevision=1;newer.action="reopened";newer.result="다시 발생했어요"
        let newerReceipt=try receipt(newer)
        page=try self.page([newerReceipt]);let second=make();await second.open();XCTAssertEqual(sends,1);XCTAssertEqual(disk?.phase,.uncertain)
        second.edit(action:"reopened",result:"변경 금지");XCTAssertEqual(second.view.draft?.result,"직접 확인했어요")
        await second.submit();XCTAssertEqual(sends,2);XCTAssertEqual(disk?.phase,.received)
        XCTAssertEqual(disk?.receipt,original);XCTAssertEqual(second.view.page?.current?.revision,2)
    }
    @MainActor func testLateAccountRepliesCannotPersistReceiptOrExposeOldResult() async throws {
        let delivery=try delivery(),page=try page()
        for fails in [false,true] {
            var identity=account,disk:TeamOutcomeDraft?
            let c=TeamOutcomeController(requestID:request,identity:{identity},fetch:{_,_ in page},deliveries:{_ in delivery},send:{_,d in identity=MemberApprovalIdentity(accountID:"B",sessionID:"S2");if fails {throw URLError(.timedOut)};return try self.receipt(d)},load:{_ in disk},save:{disk=$0},changed:{_ in})
            await c.open();c.edit(action:"resolved");await c.submit()
            XCTAssertNil(c.view.page);XCTAssertNil(c.view.draft);XCTAssertTrue(c.view.message.isEmpty);XCTAssertEqual(disk?.phase,.uncertain)
        }
    }
    @MainActor func testStorageFailurePreservesExportAndPreventsPost() async throws {
        let delivery=try delivery(),page=try page();var disk:TeamOutcomeDraft?,fail=false,sends=0
        let c=TeamOutcomeController(requestID:request,identity:{self.account},fetch:{_,_ in page},deliveries:{_ in delivery},send:{_,d in sends+=1;return try self.receipt(d)},load:{_ in disk},save:{if fail {throw CocoaError(.fileWriteOutOfSpace)};disk=$0},changed:{_ in})
        await c.open();c.edit(action:"reopened");fail=true;c.edit(result:"보존할 문제 설명")
        XCTAssertFalse(c.view.storageReady);XCTAssertTrue(try XCTUnwrap(c.view.draft).exportText.contains("보존할 문제 설명"));await c.submit();XCTAssertEqual(sends,0)
    }
    // TC-0946
    @MainActor func test_tc_0946_can_respond_false_shows_history_only_and_true_exposes_controls() async throws {
        let delivery = try delivery(); var disk: TeamOutcomeDraft?, sends = 0
        let row = try XCTUnwrap(delivery.current), proof = try XCTUnwrap(row.evidence)
        var past = TeamOutcomeDraft(accountID: "A", requestID: request, revision: 0)
        past.target = TeamOutcomeBuild(deliveryID: row.id, revision: row.revision, version: proof.package.version, build: proof.package.build); past.action = "resolved"
        let seed = try receipt(past)
        let history = try page([seed], allowed: false)
        XCTAssertFalse(history.can_respond)
        let readonly = TeamOutcomeController(requestID: request, identity: { self.account }, fetch: { _, _ in history }, deliveries: { _ in delivery }, send: { _, d in sends += 1; return try self.receipt(d) }, load: { _ in disk }, save: { disk = $0 }, changed: { _ in })
        await readonly.open(); readonly.edit(action: "resolved"); await readonly.submit()
        XCTAssertEqual(readonly.view.events.count, 1, "history stays visible")
        XCTAssertNil(readonly.view.draft, "no respond controls without can_respond")
        XCTAssertNil(disk); XCTAssertEqual(sends, 0)
        let allowed = try page(allowed: true); XCTAssertTrue(allowed.can_respond)
        let reporter = TeamOutcomeController(requestID: request, identity: { self.account }, fetch: { _, _ in allowed }, deliveries: { _ in delivery }, send: { _, d in sends += 1; return try self.receipt(d) }, load: { _ in disk }, save: { disk = $0 }, changed: { _ in })
        await reporter.open(); reporter.edit(action: "resolved")
        XCTAssertNotNil(reporter.view.draft); XCTAssertEqual(reporter.view.draft?.action, "resolved")
    }
    // TC-0947
    @MainActor func test_tc_0947_build_validation_and_confirmation_payload() async throws {
        let id = "tdl_" + String(repeating: "b", count: 32)
        XCTAssertNoThrow(try TeamOutcomeBuild(deliveryID: id, revision: 3, version: "2.4.1", build: "87.1").validate())
        XCTAssertThrowsError(try TeamOutcomeBuild(deliveryID: id, revision: 3, version: "2.4.1", build: "87").validate())
        var draft = TeamOutcomeDraft(accountID: "A", requestID: request, revision: 2)
        draft.target = TeamOutcomeBuild(deliveryID: id, revision: 3, version: "2.4.1", build: "87.1"); draft.action = "resolved"
        let payload = try draft.payload()
        XCTAssertEqual(payload["delivery_id"] as? String, id); XCTAssertEqual(payload["delivery_revision"] as? Int, 3)
        XCTAssertEqual(payload["version"] as? String, "2.4.1"); XCTAssertEqual(payload["build"] as? String, "87.1"); XCTAssertEqual(payload["action"] as? String, "resolved")
        draft.action = "reopened"; draft.result = "   "
        XCTAssertThrowsError(try draft.payload())
        draft.result = "여전히 크래시"
        XCTAssertEqual(try draft.payload()["result"] as? String, "여전히 크래시")
        draft.target = TeamOutcomeBuild(deliveryID: id, revision: 3, version: "2.4.1", build: "87")
        XCTAssertThrowsError(try draft.payload())
    }
    // TC-0948
    @MainActor func test_tc_0948_key_and_uncertain_phase_persist_before_post_and_recovery_sends_identical_payload_once() async throws {
        let delivery = try delivery(), page = try page(); var disk: TeamOutcomeDraft?, posts: [TeamOutcomeDraft] = [], diskAtPost: [TeamOutcomeDraft?] = []
        func make() -> TeamOutcomeController {
            TeamOutcomeController(requestID: request, identity: { self.account }, fetch: { _, _ in page }, deliveries: { _ in delivery }, send: { _, d in
                posts.append(d); diskAtPost.append(disk); if posts.count == 1 { throw URLError(.timedOut) }; return try self.receipt(d)
            }, load: { _ in disk }, save: { disk = $0 }, changed: { _ in })
        }
        let first = make(); await first.open(); first.edit(action: "reopened", result: "여전히 크래시"); await first.submit()
        XCTAssertEqual(posts.count, 1); XCTAssertEqual(diskAtPost[0]?.phase, .uncertain); XCTAssertEqual(diskAtPost[0]?.key, posts[0].key)
        let k1 = posts[0].key, p1 = try posts[0].payload() as NSDictionary
        let restarted = make(); await restarted.open()
        XCTAssertEqual(posts.count, 1, "no automatic resend after restart"); XCTAssertEqual(restarted.view.draft?.phase, .uncertain)
        await restarted.submit()
        XCTAssertEqual(posts.count, 2); XCTAssertEqual(posts[1].key, k1); XCTAssertEqual(try posts[1].payload() as NSDictionary, p1)
        XCTAssertEqual(disk?.phase, .received)
    }
    // TC-0949
    @MainActor func test_tc_0949_storage_failure_keeps_edit_and_export_and_late_reply_is_discarded_after_account_change() async throws {
        let delivery = try delivery(), page = try page(); var disk: TeamOutcomeDraft?, fail = false, sends = 0
        let c = TeamOutcomeController(requestID: request, identity: { self.account }, fetch: { _, _ in page }, deliveries: { _ in delivery }, send: { _, d in sends += 1; return try self.receipt(d) }, load: { _ in disk }, save: { if fail { throw CocoaError(.fileWriteOutOfSpace) }; disk = $0 }, changed: { _ in })
        await c.open(); c.edit(action: "reopened"); fail = true; c.edit(result: "보존할 설명")
        XCTAssertFalse(c.view.storageReady); XCTAssertEqual(c.view.draft?.result, "보존할 설명")
        XCTAssertTrue(try XCTUnwrap(c.view.draft).exportText.contains("보존할 설명")); await c.submit(); XCTAssertEqual(sends, 0)
        var identity = account; var disk2: TeamOutcomeDraft?
        let late = TeamOutcomeController(requestID: request, identity: { identity }, fetch: { _, _ in page }, deliveries: { _ in delivery }, send: { _, d in identity = MemberApprovalIdentity(accountID: "B", sessionID: "S2"); return try self.receipt(d) }, load: { _ in disk2 }, save: { disk2 = $0 }, changed: { _ in })
        await late.open(); late.edit(action: "resolved"); await late.submit()
        XCTAssertNil(late.view.page); XCTAssertNil(late.view.draft); XCTAssertTrue(late.view.message.isEmpty)
        XCTAssertNotEqual(disk2?.phase, .received); XCTAssertNil(disk2?.receipt)
    }
    @MainActor func testReadonlyAndConflictDoNotCreateUnauthorizedOrAutomaticWrites() async throws {
        let delivery=try delivery(),readonly=try page(allowed:false),allowed=try page();var disk:TeamOutcomeDraft?,sends=0
        let r=TeamOutcomeController(requestID:request,identity:{self.account},fetch:{_,_ in readonly},deliveries:{_ in delivery},send:{_,d in sends+=1;return try self.receipt(d)},load:{_ in disk},save:{disk=$0},changed:{_ in})
        await r.open();r.edit(action:"resolved");await r.submit();XCTAssertNil(r.view.draft);XCTAssertEqual(sends,0)
        let c=TeamOutcomeController(requestID:request,identity:{self.account},fetch:{_,_ in allowed},deliveries:{_ in delivery},send:{_,_ in sends+=1;throw SyncFailure.http(409,"team_outcome_conflict")},load:{_ in disk},save:{disk=$0},changed:{_ in})
        await c.open();c.edit(action:"resolved");let key=try XCTUnwrap(disk?.key);await c.submit();XCTAssertEqual(disk?.phase,.conflict);XCTAssertNil(c.view.page)
        c.rebase();XCTAssertEqual(disk?.key,key);await c.open();c.rebase();XCTAssertNotEqual(disk?.key,key);XCTAssertEqual(sends,1)
    }
    @MainActor func testNextResponseRequiresFreshHistoryAndRetentionActivationDoesNotBreakRead() async throws {
        let delivery=try delivery();var page=try page(purgeImplemented:true),disk:TeamOutcomeDraft?,sends=0
        try page.validate(request:request)
        let c=TeamOutcomeController(requestID:request,identity:{self.account},fetch:{_,_ in page},deliveries:{_ in delivery},send:{_,d in sends+=1;return try self.receipt(d)},load:{_ in disk},save:{disk=$0},changed:{_ in})
        await c.open();c.edit(action:"resolved");await c.submit();let key=try XCTUnwrap(disk?.key)
        c.newResponse();XCTAssertEqual(disk?.key,key);XCTAssertEqual(disk?.phase,.received);XCTAssertEqual(sends,1)
        page=try self.page([XCTUnwrap(disk?.receipt)],purgeImplemented:true);await c.open();c.newResponse()
        XCTAssertEqual(disk?.expectedRevision,1);c.edit(action:"reopened",result:"새로 확인한 문제예요");await c.submit()
        XCTAssertEqual(sends,2);XCTAssertEqual(disk?.receipt?.revision,2);XCTAssertNil(disk?.receipt?.purge_eligible_at)
    }

    @MainActor func testForeignReceiptOrInflatedInstallClaimNeverMarksOutcomeReceived() async throws {
        let delivery=try delivery(),page=try page()
        for field in ["build","request_id","device_installed","purge_eligible_at"] {
            var disk:TeamOutcomeDraft?
            let c=TeamOutcomeController(requestID:request,identity:{self.account},fetch:{_,_ in page},deliveries:{_ in delivery},send:{_,d in
                var value=try JSONSerialization.jsonObject(with:JSONEncoder().encode(self.receipt(d))) as! [String:Any]
                switch field { case "build":value[field]="99.1";case "request_id":value[field]="trq_"+String(repeating:"b",count:32);case "device_installed":value[field]="verified";default:value[field]=1 }
                return try JSONDecoder().decode(TeamOutcomeEvent.self,from:JSONSerialization.data(withJSONObject:value))
            },load:{_ in disk},save:{disk=$0},changed:{_ in})
            await c.open();c.edit(action:"resolved");await c.submit();XCTAssertEqual(disk?.phase,.uncertain,field);XCTAssertNil(disk?.receipt,field)
        }
    }

    @MainActor func testReopenDefaultsToLatestAndExplicitPriorChoiceSurvivesRefreshButNotUncertainEdit() async throws {
        let delivery = try delivery()
        var priorDraft = TeamOutcomeDraft(accountID: account.accountID, requestID: request, revision: 0)
        priorDraft.target = TeamOutcomeBuild(deliveryID: "tdl_" + String(repeating: "b", count: 32), revision: 1, version: "0.1.0", build: "17.1")
        priorDraft.action = "resolved"
        let prior = try receipt(priorDraft), page = try page([prior])
        var disk: TeamOutcomeDraft?, sent: TeamOutcomeDraft?
        let c = TeamOutcomeController(requestID: request, identity: { self.account }, fetch: { _,_ in page }, deliveries: { _ in delivery }, send: { _,draft in sent = draft; throw URLError(.timedOut) }, load: { _ in disk }, save: { disk = $0 }, changed: { _ in })
        await c.open(); c.edit(action: "reopened", result: "이 버전에 문제가 남았어요")
        XCTAssertEqual(c.view.draft?.target?.build, "18.1")
        XCTAssertEqual(c.eligibleTargets(for: "reopened").count, 2)
        c.chooseBuild(prior.target); await c.open()
        XCTAssertEqual(c.view.draft?.phase, .draft); XCTAssertEqual(c.view.draft?.target, prior.target)
        c.edit(action: "resolved"); XCTAssertEqual(c.view.draft?.target?.build, "18.1")
        c.chooseBuild(prior.target); XCTAssertEqual(c.view.draft?.target?.build, "18.1")
        c.edit(action: "reopened"); await c.submit()
        XCTAssertEqual(sent?.target?.build, "18.1"); XCTAssertEqual(disk?.phase, .uncertain)
        c.chooseBuild(prior.target); await c.open()
        XCTAssertEqual(disk?.key, sent?.key); XCTAssertEqual(disk?.target, sent?.target)
    }

    @MainActor func testReceiptRefreshUpdatesCurrentAndAllowsImmediateNextResponse() async throws {
        let delivery = try delivery(); var page = try page(), disk: TeamOutcomeDraft?, sends = 0
        let c = TeamOutcomeController(requestID: request, identity: { self.account }, fetch: { _,_ in page }, deliveries: { _ in delivery }, send: { _,d in sends += 1; let event = try self.receipt(d); page = try self.page([event]); return event }, load: { _ in disk }, save: { disk = $0 }, changed: { _ in })
        await c.open(); c.edit(action: "resolved"); await c.submit()
        XCTAssertFalse(c.view.historyNeedsRefresh); XCTAssertEqual(c.view.page?.current?.action, "resolved")
        c.newResponse(); c.edit(action: "reopened", result: "Problem returned"); await c.submit()
        XCTAssertEqual(sends, 2); XCTAssertEqual(c.view.page?.current?.action, "reopened"); XCTAssertEqual(c.view.page?.current?.revision, 2)
    }
    @MainActor func testReceiptRefreshFailureLagAndAccountSwitchPreserveAcknowledgementWithoutClaimingFreshness() async throws {
        let delivery = try delivery(), empty = try page()
        for mode in ["failure", "lag", "account"] {
            var identity = account, disk: TeamOutcomeDraft?, sends = 0
            let c = TeamOutcomeController(requestID: request, identity: { identity }, fetch: { _,_ in
                if sends > 0 {
                    if mode == "failure" { throw URLError(.timedOut) }
                    if mode == "account" { identity = MemberApprovalIdentity(accountID: "B", sessionID: "S2") }
                }
                return empty
            }, deliveries: { _ in delivery }, send: { _,d in sends += 1; return try self.receipt(d) }, load: { _ in disk }, save: { disk = $0 }, changed: { _ in })
            await c.open(); c.edit(action: "resolved"); await c.submit()
            XCTAssertEqual(sends, 1); XCTAssertEqual(disk?.phase, .received); XCTAssertNotNil(disk?.receipt)
            if mode == "account" { XCTAssertNil(c.view.page); XCTAssertNil(c.view.draft) }
            else { XCTAssertTrue(c.view.historyNeedsRefresh); c.newResponse(); XCTAssertEqual(c.view.draft?.phase, .received) }
        }
    }

}
