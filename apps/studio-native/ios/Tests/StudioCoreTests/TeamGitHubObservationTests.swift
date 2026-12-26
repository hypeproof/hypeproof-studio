import Foundation
import XCTest
@testable import StudioCore
final class TeamGitHubObservationTests: XCTestCase {
    let request = "trq_" + String(repeating:"a",count:32), link = "tgl_" + String(repeating:"b",count:32)
    func object(_ revision: Int = 1) -> [String:Any] {
        let metadata: [String:Any] = ["schema":"hps-team-github-observation/1","repo":"hypeproof/hypeproof-studio","issue":["number":42,"state":"open"],"historical":NSNull(),"pull":NSNull(),"ci":NSNull(),"testflight":"not_observed","reporter_confirmation":"not_observed"]
        return ["schema":"hps-team-github-observations/1","request_id":request,"association_id":link,"association_revision":1,"current":metadata,"observed_at":1000,"valid_until":1801000,"fresh":true,"last_checked_at":1000,"last_error":NSNull(),"events":[["revision":revision,"observed_at":1000,"metadata":metadata]],"next_cursor":NSNull()]
    }
    func page(_ object: [String:Any]) throws -> TeamGitHubObservationPage { try JSONDecoder().decode(TeamGitHubObservationPage.self,from:JSONSerialization.data(withJSONObject:object)) }
    func testFreshnessAndProviderFailureRemainSeparateFromHistoricalEvidence() throws {
        let p=try page(object());try p.validate(request:request,after:nil)
        XCTAssertFalse(p.isFresh(at:999));XCTAssertTrue(p.isFresh(at:1000));XCTAssertFalse(p.isFresh(at:1801000))
        var old=object();old["fresh"]=false;old["valid_until"]=NSNull();old["last_error"]="provider_timeout"
        let failed=try page(old);try failed.validate(request:request,after:nil);XCTAssertFalse(failed.isFresh(at:1100));XCTAssertEqual(failed.current?.issue.number,42)
        for key in ["request_id","association_id","valid_until","last_error"] {
            var bad=object();bad[key] = key == "valid_until" ? 1801001 : "invalid"
            XCTAssertThrowsError(try page(bad).validate(request:request,after:nil))
        }
    }
    func testRecordedRunLineageRejectsClaimsForDifferentSource() throws {
        var o=object(),m=o["current"] as! [String:Any];let a=String(repeating:"a",count:40),b=String(repeating:"b",count:40)
        m["historical"]=["source_sha":a,"run_id":99,"attempt":1]
        m["pull"]=["number":43,"state":"open","merged":false,"head_sha":b,"merge_sha":NSNull(),"source_matches_historical":false]
        var ci:[String:Any] = ["run_id":99,"attempt":2,"source_sha":a,"status":"completed","conclusion":"success","source_matches_historical":true,"source_matches_current_pull":false]
        m["ci"]=ci;o["current"]=m;o["events"]=[];try page(o).validate(request:request,after:nil)
        ci["source_matches_current_pull"]=true;m["ci"]=ci;o["current"]=m;XCTAssertThrowsError(try page(o).validate(request:request,after:nil))
        ci["source_matches_current_pull"]=false;ci["run_id"]=100;m["ci"]=ci;o["current"]=m;XCTAssertThrowsError(try page(o).validate(request:request,after:nil))
    }
    @MainActor func testChangedAssociationDiscardsOldPagesBeforeReloadAndFailureClears() async throws {
        var first=object();first["next_cursor"]=link+":1";let p1=try page(first)
        var next=object();next["association_id"]="tgl_"+String(repeating:"c",count:32);next["association_revision"]=2;let p2=try page(next)
        let account=MemberApprovalIdentity(accountID:"a",sessionID:"s");var calls:[String?]=[],fail=false,cleared=false
        let c=TeamGitHubObservationController(requestID:request,identity:{account},fetch:{_,after in
            calls.append(after);if fail { throw SyncFailure.http(503,"unavailable") }
            if calls.count == 2 { throw SyncFailure.http(409,"team_github_observation_cursor_changed") }
            return calls.count == 1 ? p1:p2
        },changed:{ if calls.count == 2 && $0.events.isEmpty {cleared=true} })
        await c.open();await c.more();XCTAssertEqual(calls.count,3);XCTAssertNil(calls[2]);XCTAssertTrue(cleared);XCTAssertEqual(c.view.page?.association_revision,2);XCTAssertEqual(c.view.events.count,1)
        fail=true;await c.open();XCTAssertNil(c.view.page);XCTAssertTrue(c.view.events.isEmpty);XCTAssertFalse(c.view.message.isEmpty)
    }
    @MainActor func testAccountSwitchCannotMergeCursorOrLateResponseAndRegistrySurvivesReopen() async throws {
        var o=object();o["next_cursor"]=link+":1";let p=try page(o)
        let a=MemberApprovalIdentity(accountID:"a",sessionID:"s1"),b=MemberApprovalIdentity(accountID:"b",sessionID:"s2")
        var identity=a,afterValues:[String?]=[],switchDuringFetch=false
        let c=TeamGitHubObservationController(requestID:request,identity:{identity},fetch:{_,after in afterValues.append(after);if switchDuringFetch {identity=a};return p},changed:{_ in})
        let registry=TeamGitHubObservationControllers();registry.register(c)
        await c.open();identity=b;await c.more();XCTAssertNil(afterValues.last!);XCTAssertEqual(c.view.events.count,1)
        switchDuringFetch=true;await c.open();XCTAssertNil(c.view.page)
        switchDuringFetch=false;await c.open();registry.invalidate();XCTAssertNil(c.view.page)
        await c.open();XCTAssertNotNil(c.view.page);registry.invalidate();XCTAssertNil(c.view.page)
    }
    func events(_ range: ClosedRange<Int>) -> [[String:Any]] {
        let metadata=(object()["current"] as! [String:Any])
        return range.map { ["revision":$0,"observed_at":1000,"metadata":metadata] as [String:Any] }
    }
    func pageWith(_ range: ClosedRange<Int>, next: String? = "auto") -> [String:Any] {
        var o=object();o["events"]=events(range)
        o["next_cursor"]=next == "auto" ? link+":\(range.upperBound)" : (next.map { $0 as Any } ?? NSNull());return o
    }
    func test_tc_0891_freshness_is_current_only_strictly_before_valid_until() throws {
        let t=1_800_000_000_000.0
        var o=object();o["observed_at"]=t;o["last_checked_at"]=t;o["valid_until"]=t+300_000;o["events"]=[]
        let p=try page(o);try p.validate(request:request,after:nil)
        XCTAssertEqual(p.freshness(at:t+299_000),.current)
        XCTAssertEqual(p.freshness(at:t+300_000),.expired)
        XCTAssertEqual(p.freshness(at:t+301_000),.expired)
        o["fresh"]=false;o["valid_until"]=NSNull();let stale=try page(o);try stale.validate(request:request,after:nil)
        XCTAssertEqual(stale.freshness(at:t),.expired)
        XCTAssertEqual(TeamGitHubObservationFreshness.evaluate(fresh:true,validUntil:t+300_000,at:t+299_999),.current)
        XCTAssertEqual(TeamGitHubObservationFreshness.evaluate(fresh:false,validUntil:t+300_000,at:t),.expired)
    }
    func test_tc_0892_run_label_requires_run_sha_equal_to_pr_head() throws {
        let a=String(repeating:"a",count:40),b=String(repeating:"b",count:40)
        func observation(run: String) throws -> TeamGitHubObservation {
            var o=object(),m=o["current"] as! [String:Any]
            m["historical"]=["source_sha":a,"run_id":99,"attempt":1]
            m["pull"]=["number":43,"state":"open","merged":false,"head_sha":a,"merge_sha":NSNull(),"source_matches_historical":true]
            m["ci"]=["run_id":99,"attempt":2,"source_sha":run,"status":"completed","conclusion":"success","source_matches_historical":run==a,"source_matches_current_pull":run==a] as [String:Any]
            o["current"]=m;o["events"]=[];let p=try page(o);try p.validate(request:request,after:nil);return p.current!
        }
        let differs=TeamGitHubObservationRunPresentation.make(from:try observation(run:b),current:true)!
        XCTAssertFalse(differs.isLatestPRCheck);XCTAssertEqual(differs.prHeadSHA,a);XCTAssertEqual(differs.runSHA,b)
        XCTAssertEqual(differs.label,"기록된 실행 · PR head와 달라요")
        let same=TeamGitHubObservationRunPresentation.make(from:try observation(run:a),current:true)!
        XCTAssertTrue(same.isLatestPRCheck);XCTAssertEqual(same.label,"최신 PR 체크")
        XCTAssertNil(TeamGitHubObservationRunPresentation.make(from:try page(object()).current!,current:true))
    }
    // Scenario review:56639:REQ-0874:1
    func testRunLabelIsNeverLatestForExpiredCurrentOrHistoryRowEvenWhenShasMatched() throws {
        let a=String(repeating:"a",count:40),t=1_800_000_000_000.0
        var o=object(),m=o["current"] as! [String:Any]
        m["historical"]=["source_sha":a,"run_id":99,"attempt":1]
        m["pull"]=["number":43,"state":"open","merged":false,"head_sha":a,"merge_sha":NSNull(),"source_matches_historical":true]
        m["ci"]=["run_id":99,"attempt":2,"source_sha":a,"status":"completed","conclusion":"success","source_matches_historical":true,"source_matches_current_pull":true] as [String:Any]
        o["current"]=m;o["observed_at"]=t;o["last_checked_at"]=t;o["valid_until"]=t+300_000
        o["events"]=[["revision":1,"observed_at":t,"metadata":m]]
        let p=try page(o);try p.validate(request:request,after:nil)
        // Fresh and before valid_until: the current record is the latest PR check.
        XCTAssertTrue(TeamGitHubObservationRunPresentation.make(from:p.current!,current:p.isFresh(at:t+299_999))!.isLatestPRCheck)
        // At valid_until the same record is expired: both SHAs are shown and the head is the head at observation time.
        let expired=TeamGitHubObservationRunPresentation.make(from:p.current!,current:p.isFresh(at:t+300_000))!
        XCTAssertFalse(expired.isLatestPRCheck);XCTAssertFalse(expired.headIsCurrent)
        XCTAssertEqual(expired.label,"기록된 실행 · 지금 PR의 최신 체크인지는 확인되지 않았어요")
        XCTAssertEqual(expired.prHeadSHA,a);XCTAssertEqual(expired.runSHA,a)
        // fresh=false: never latest.
        o["fresh"]=false;o["valid_until"]=NSNull();let stale=try page(o);try stale.validate(request:request,after:nil)
        XCTAssertFalse(TeamGitHubObservationRunPresentation.make(from:stale.current!,current:stale.isFresh(at:t))!.isLatestPRCheck)
        // A history row is never presented as current, even with matching SHAs.
        let row=TeamGitHubObservationRunPresentation.make(from:p.events[0].metadata,current:false)!
        XCTAssertFalse(row.isLatestPRCheck);XCTAssertNotEqual(row.label,"최신 PR 체크")
    }
    @MainActor func test_tc_0893_cursor_409_clears_accumulated_pages_and_loads_fresh_first_page() async throws {
        let p1=try page(pageWith(1...1)),p2=try page(pageWith(2...2)),fresh=try page(pageWith(7...7,next:nil))
        let account=MemberApprovalIdentity(accountID:"a",sessionID:"s");var calls:[String?]=[],sawEmptyAfter409=false
        let c=TeamGitHubObservationController(requestID:request,identity:{account},fetch:{_,after in
            calls.append(after)
            switch calls.count { case 1:return p1; case 2:return p2; case 3:throw SyncFailure.http(409,"team_github_observation_cursor_changed"); default:return fresh }
        },changed:{ if calls.count == 3 && $0.events.isEmpty && $0.page == nil { sawEmptyAfter409=true } })
        await c.open();await c.more();XCTAssertEqual(c.view.events.map(\.revision),[1,2])
        await c.more()
        XCTAssertEqual(calls,[nil,link+":1",link+":2",nil]);XCTAssertTrue(sawEmptyAfter409)
        XCTAssertEqual(c.view.events.map(\.revision),[7]);XCTAssertTrue(c.view.message.isEmpty)
    }
    @MainActor func test_tc_0894_late_response_of_previous_account_is_not_shown_and_logout_empties() async throws {
        let p=try page(object())
        let a=MemberApprovalIdentity(accountID:"a",sessionID:"s1"),b=MemberApprovalIdentity(accountID:"b",sessionID:"s2")
        var identity:MemberApprovalIdentity?=a,painted:[Bool]=[]
        let c=TeamGitHubObservationController(requestID:request,identity:{identity},fetch:{_,_ in identity=b;return p},changed:{ painted.append($0.page != nil) })
        await c.open()
        XCTAssertNil(c.view.page);XCTAssertTrue(c.view.events.isEmpty);XCTAssertFalse(painted.contains(true))
        let loader=TeamGitHubObservationController(requestID:request,identity:{identity},fetch:{_,_ in p},changed:{_ in})
        identity=a;await loader.open();XCTAssertNotNil(loader.view.page)
        identity=nil;await loader.open();XCTAssertNil(loader.view.page);XCTAssertTrue(loader.view.events.isEmpty)
        identity=a;await loader.open();XCTAssertNotNil(loader.view.page);loader.invalidate();XCTAssertNil(loader.view.page);XCTAssertTrue(loader.view.events.isEmpty)
    }
    @MainActor func test_tc_0895_refresh_issues_exactly_one_get_and_no_other_request() async throws {
        let config=URLSessionConfiguration.ephemeral;config.protocolClasses=[ObservationRecordingProtocol.self]
        let session=URLSession(configuration:config);defer { session.invalidateAndCancel();ObservationRecordingProtocol.body=nil;ObservationRecordingProtocol.methods=[] }
        let service=ConversationService(session:session,base:URL(string:"https://fixture.invalid")!),id=request
        ObservationRecordingProtocol.methods=[];ObservationRecordingProtocol.body=try JSONSerialization.data(withJSONObject:object())
        let account=MemberApprovalIdentity(accountID:"a",sessionID:"s")
        let c=TeamGitHubObservationController(requestID:id,identity:{account},fetch:{ _,after in try await service.teamGitHubObservations(id:id,after:after,token:"synthetic-access") },changed:{_ in})
        await c.open();XCTAssertNotNil(c.view.page)
        XCTAssertEqual(ObservationRecordingProtocol.methods,["GET"])
        XCTAssertEqual(ObservationRecordingProtocol.methods.filter { $0 != "GET" }.count,0)
    }
    @MainActor func test_tc_0896_validator_bounds_records_cursors_and_accumulation() async throws {
        try page(pageWith(1...100)).validate(request:request,after:nil)
        XCTAssertThrowsError(try page(pageWith(1...101)).validate(request:request,after:nil))
        let long=link+":1"+String(repeating:"0",count:513-(link.count+2));XCTAssertEqual(long.count,513)
        XCTAssertThrowsError(try page(pageWith(1...1,next:long)).validate(request:request,after:nil))
        XCTAssertThrowsError(try page(pageWith(1...1,next:"")).validate(request:request,after:nil))
        let account=MemberApprovalIdentity(accountID:"a",sessionID:"s");var calls=0
        let c=TeamGitHubObservationController(requestID:request,identity:{account},fetch:{_,_ in calls+=1;return try self.page(self.pageWith(((calls-1)*100+1)...(calls*100)))},changed:{_ in})
        await c.open();for _ in 0..<6 { await c.more() }
        XCTAssertEqual(calls,5);XCTAssertEqual(c.view.events.count,500)
    }
}
private final class ObservationRecordingProtocol: URLProtocol {
    static var methods:[String]=[]
    static var body:Data?
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        Self.methods.append(request.httpMethod ?? "")
        client?.urlProtocol(self,didReceive:HTTPURLResponse(url:request.url!,statusCode:200,httpVersion:nil,headerFields:["Content-Type":"application/json"])!,cacheStoragePolicy:.notAllowed)
        client?.urlProtocol(self,didLoad:Self.body ?? Data());client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}
