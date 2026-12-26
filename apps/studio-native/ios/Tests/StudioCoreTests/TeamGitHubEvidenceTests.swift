import XCTest
@testable import StudioCore

/// Synthetic data only. These tests drive the real TeamGitHubController and the real decoders.
@MainActor
final class TeamGitHubEvidenceTests: XCTestCase {
    let request = "trq_" + String(repeating: "a", count: 32)
    let repo = "hypeproof/hypeproof-studio"
    let sha = String(repeating: "c", count: 40)

    private func eventJSON(_ revision: Int, issue: Int = 123, request id: String? = nil, repo repoName: String? = nil, lineage: Bool = false, key: String? = nil, testflight: String = "not_observed", urlRepo: String? = nil) -> [String: Any] {
        let name = repoName ?? repo, linked = urlRepo ?? name
        var proof: [String: Any] = ["schema": "hps-team-issue-evidence/1", "repo": name, "issue": ["number": issue, "node_id": "I_fixture", "url": "https://github.com/\(linked)/issues/\(issue)", "state": "open"], "relationship": "provider_record_verified"]
        if lineage {
            proof["schema"] = "hps-team-request-lineage/1"; proof["relationship"] = "provider_records_verified"
            proof["pull"] = ["number": 5, "url": "https://github.com/\(linked)/pull/5", "merged": true]
            proof["source_sha"] = sha
            proof["ci"] = ["run_id": 42, "attempt": 2, "url": "https://github.com/\(linked)/actions/runs/42", "conclusion": "success"]
            proof["testflight"] = "not_observed"; proof["reporter_confirmation"] = "not_observed"
        }
        return ["id": "tgl_" + String(repeating: "b", count: 32), "request_id": id ?? request, "client_mutation_id": key ?? "k\(revision)", "repo": name, "association": "operator_asserted",
                "testflight": testflight, "reporter_confirmation": "not_observed", "actor_account_id": "A", "reason": "관련 구현 확인 \(revision)", "revision": revision, "issue_number": issue,
                "verified_at": 1000 + revision, "evidence": proof]
    }
    private func decode<T: Decodable>(_ type: T.Type, _ value: [String: Any]) throws -> T { try JSONDecoder().decode(type, from: JSONSerialization.data(withJSONObject: value)) }
    private func pageJSON(_ revisions: [Int], current: Int? = nil, manage: Bool = true, repository: String? = nil, requestID: String? = nil, eventRepo: String? = nil, urlRepo: String? = nil) -> [String: Any] {
        var page: [String: Any] = ["schema": "hps-team-github-links/1", "request_id": requestID ?? request, "can_manage": manage, "next_cursor": NSNull(),
                                   "events": revisions.map { eventJSON($0, repo: eventRepo, lineage: $0 == revisions.last, urlRepo: urlRepo) }]
        if let last = current ?? revisions.last { page["current"] = eventJSON(last, repo: eventRepo, lineage: last == revisions.last, urlRepo: urlRepo) } else { page["current"] = NSNull() }
        if let repository { page["configured_repository"] = repository }
        return page
    }
    private func page(_ revisions: [Int] = [], manage: Bool = true, repository: String? = nil) throws -> TeamGitHubPage { try decode(TeamGitHubPage.self, pageJSON(revisions, manage: manage, repository: repository)) }
    private func receipt(_ draft: TeamGitHubDraft, request id: String? = nil, issue: Int? = nil, repo repoName: String? = nil) throws -> TeamGitHubEvent {
        var json = eventJSON(draft.expectedRevision + 1, issue: issue ?? Int(draft.issue)!, request: id, repo: repoName, key: draft.key)
        json["actor_account_id"] = draft.accountID; json["reason"] = draft.reason
        return try decode(TeamGitHubEvent.self, json)
    }
    private func controller(_ account: @escaping () -> String = { "A" }, fetch: @escaping () throws -> TeamGitHubPage, send: @escaping (TeamGitHubDraft) async throws -> TeamGitHubEvent,
                            disks: @escaping () -> [String: TeamGitHubDraft], store: @escaping (TeamGitHubDraft) throws -> Void) -> TeamGitHubController {
        TeamGitHubController(requestID: request, identity: { MemberApprovalIdentity(accountID: account(), sessionID: "s" + account()) }, fetch: { _, _ in try fetch() },
                             send: { _, draft in try await send(draft) }, load: { disks()[$0] }, save: store, changed: { _ in })
    }

    // TC-0972
    func test_tc_0972_response_validation_keeps_last_verified_state() async throws {
        let ordered = try page([1, 2], repository: repo)
        XCTAssertNoThrow(try ordered.validate(request: request)); XCTAssertEqual(ordered.events.map(\.revision), [1, 2])
        XCTAssertThrowsError(try decode(TeamGitHubPage.self, pageJSON([2, 1], current: 2)).validate(request: request))
        XCTAssertThrowsError(try decode(TeamGitHubPage.self, pageJSON([1], requestID: "trq_" + String(repeating: "f", count: 32))).validate(request: request))
        XCTAssertThrowsError(try decode(TeamGitHubPage.self, pageJSON([1], repository: repo, eventRepo: "hypeproof/other")).validate(request: request))
        XCTAssertThrowsError(try decode(TeamGitHubPage.self, pageJSON([1], repository: repo, urlRepo: "hypeproof/other")).validate(request: request))
        // The same rejections through the real controller keep what was verified before.
        var fetches = 0, mode = "good"
        let c = controller(fetch: {
            fetches += 1
            switch mode {
            case "reversed": return try self.decode(TeamGitHubPage.self, self.pageJSON([2, 1], current: 2, repository: self.repo))
            case "other-request": return try self.decode(TeamGitHubPage.self, self.pageJSON([1, 2], repository: self.repo, requestID: "trq_" + String(repeating: "f", count: 32)))
            case "other-url": return try self.decode(TeamGitHubPage.self, self.pageJSON([1, 2], repository: self.repo, urlRepo: "hypeproof/other"))
            default: return try self.page([1, 2], repository: self.repo)
            }
        }, send: { try self.receipt($0) }, disks: { [:] }, store: { _ in })
        await c.open(); XCTAssertEqual(c.view.events.map(\.revision), [1, 2])
        for bad in ["reversed", "other-request", "other-url"] {
            mode = bad; await c.open()
            XCTAssertEqual(c.view.events.map(\.revision), [1, 2], bad); XCTAssertEqual(c.view.page?.current?.revision, 2, bad)
        }
        XCTAssertEqual(fetches, 4)
    }

    // Scenario review:58912:TC-0973:1
    // TC-0973
    func test_tc_0973_permission_revocation_and_account_boundary() async throws {
        var sends = 0, disk: TeamGitHubDraft?, account = "A"
        let readOnly = controller({ account }, fetch: { try self.page([1], manage: false) }, send: { sends += 1; return try self.receipt($0) }, disks: { [:] }, store: { _ in })
        await readOnly.open(); XCTAssertEqual(readOnly.view.page?.can_manage, false); XCTAssertNil(readOnly.view.draft)
        await readOnly.submit(); XCTAssertEqual(sends, 0)
        let c = controller({ account }, fetch: { try self.page([1], repository: self.repo) }, send: { _ in sends += 1; throw SyncFailure.http(403, "team_workflow_denied") },
                           disks: { disk.map { d in [d.accountID: d] } ?? [:] }, store: { disk = $0 })
        await c.open(); XCTAssertEqual(c.view.page?.can_manage, true); c.edit { $0.issue = "123"; $0.reason = "검증할 사유" }
        XCTAssertEqual(c.view.draft?.reason, "검증할 사유")   // the draft section and its submit control are on screen before the call
        await c.submit(); XCTAssertEqual(sends, 1)
        XCTAssertNil(c.view.page); XCTAssertTrue(c.view.events.isEmpty); XCTAssertNotEqual(c.view.page?.can_manage, true)
        // The screen draws the draft section and its '연결 확인·저장' / '같은 번호로 다시 확인·저장' button only from view.draft:
        // after the 403 there is no draft view, so neither the draft nor a submit control is shown.
        XCTAssertNil(c.view.draft)
        XCTAssertEqual(c.view.message, "연결 권한이 없어졌어요. 증거와 연결 기능을 숨겼어요. 다시 확인해 주세요.")
        XCTAssertFalse(c.view.busy)
        // Nothing left on screen can send: a further submit or edit does nothing.
        await c.submit(); XCTAssertEqual(sends, 1)
        c.edit { $0.reason = "바뀐 사유" }; XCTAssertNil(c.view.draft)
        XCTAssertEqual(disk?.reason, "검증할 사유")   // the words stay on the device
        XCTAssertEqual(disk?.phase, .uncertain)
        // After an account switch the new account sees nothing of the previous account.
        account = "B"; c.invalidate()
        XCTAssertNil(c.view.page); XCTAssertNil(c.view.draft); XCTAssertTrue(c.view.events.isEmpty)
        let other = controller({ account }, fetch: { try self.page([1], repository: self.repo) }, send: { draft in sends += 1; return try self.receipt(draft) }, disks: { disk.map { d in [d.accountID: d] } ?? [:] }, store: { disk = $0 })
        await other.open(); XCTAssertEqual(other.view.draft?.accountID, "B"); XCTAssertEqual(other.view.draft?.reason, ""); XCTAssertEqual(sends, 1)
    }

    // TC-0974
    func test_tc_0974_labels_separate_asserted_and_provider_records() throws {
        let ordered = try page([1, 2], repository: repo)
        for event in ordered.events {
            XCTAssertNotEqual(event.assertedLabel, event.providerLabel)
            XCTAssertTrue(event.assertedLabel.contains("운영자")); XCTAssertTrue(event.providerLabel.contains("공급자"))
            XCTAssertGreaterThan(event.verified_at, 0)
            for text in [event.assertedLabel, event.providerLabel] { XCTAssertFalse(text.contains("TestFlight")); XCTAssertFalse(text.contains("신고자")); XCTAssertFalse(text.contains("요청자")); XCTAssertFalse(text.contains("배포")) }
        }
        let last = try XCTUnwrap(ordered.current); XCTAssertEqual(last.evidence?.ci?.conclusion, "success"); XCTAssertEqual(last.evidence?.ci?.attempt, 2)
        XCTAssertThrowsError(try decode(TeamGitHubEvent.self, eventJSON(1, testflight: "available")).validate(request: request))
    }

    // TC-0975
    // TC-0998
    func test_tc_0975_submission_request_carries_only_allowed_fields() async throws {
        var d = TeamGitHubDraft(accountID: "A", requestID: request, revision: 0); d.issue = "123"; d.reason = "관련 구현 확인"
        let plain = try d.payload(); XCTAssertEqual(plain["client_mutation_id"] as? String, d.key)
        d.lineage = true; d.pull = "5"; d.sourceSHA = ""; d.run = "42"; d.attempt = "2"
        XCTAssertThrowsError(try d.payload())   // PR without SHA is refused before any request
        // The exact example input: lineage on with a PR and a source SHA but no run and no attempt is refused.
        d.pull = "4349"; d.sourceSHA = sha; d.run = ""; d.attempt = ""; XCTAssertThrowsError(try d.payload())
        d.pull = "5"; d.run = "42"
        d.sourceSHA = sha; d.attempt = ""; XCTAssertThrowsError(try d.payload()); d.attempt = "2"
        let body = try d.payload()
        XCTAssertEqual(Set(body.keys), ["schema", "client_mutation_id", "expected_revision", "issue", "reason", "pull", "source_sha", "run", "attempt"])
        XCTAssertEqual(body["client_mutation_id"] as? String, d.key)
        let text = String(decoding: try JSONSerialization.data(withJSONObject: body), as: UTF8.self)
        XCTAssertFalse(text.contains("repo")); XCTAssertFalse(text.lowercased().contains("token")); XCTAssertFalse(text.lowercased().contains("authorization"))
        // Through the controller a partial tuple sends nothing.
        var sends = 0
        let c = controller(fetch: { try self.page() }, send: { sends += 1; return try self.receipt($0) }, disks: { [:] }, store: { _ in })
        await c.open(); c.edit { $0.issue = "123"; $0.reason = "관련 구현 확인"; $0.lineage = true; $0.pull = "5" }
        await c.submit(); XCTAssertEqual(sends, 0)
    }

    // Extra Core coverage of the store behind the real screen journeys (no case marker).
    func test_unknown_restart_cancel_and_account_boundary_keeps_one_association() async throws {
        var disks: [String: TeamGitHubDraft] = [:], account = "A", unknown = true, keys: [String] = [], recorded: [String: TeamGitHubEvent] = [:]
        func make() -> TeamGitHubController {
            controller({ account }, fetch: { try self.page() }, send: { draft in
                keys.append(draft.key)
                if recorded[draft.key] == nil { recorded[draft.key] = try self.receipt(draft) }
                if unknown { unknown = false; throw URLError(.timedOut) }
                return try XCTUnwrap(recorded[draft.key])
            }, disks: { disks }, store: { disks[$0.accountID] = $0 })
        }
        let first = make(); await first.open(); first.edit { $0.issue = "123"; $0.reason = "A 사유" }; await first.submit()
        let key = try XCTUnwrap(disks["A"]?.key); XCTAssertEqual(disks["A"]?.phase, .uncertain); XCTAssertEqual(keys, [key])
        account = "B"; let other = make(); await other.open()
        XCTAssertEqual(other.view.draft?.accountID, "B"); XCTAssertEqual(other.view.draft?.reason, ""); XCTAssertEqual(keys.count, 1)
        account = "A"; let restarted = make(); await restarted.open()
        XCTAssertEqual(keys.count, 1); XCTAssertEqual(restarted.view.draft?.key, key); XCTAssertEqual(restarted.view.draft?.phase, .uncertain)
        await restarted.submit(); XCTAssertEqual(keys, [key, key]); XCTAssertEqual(recorded.count, 1); XCTAssertEqual(disks["A"]?.phase, .received)
        await restarted.submit(); XCTAssertEqual(keys.count, 2)
    }

    func test_conflict_requires_fresh_state_then_rebase() async throws {
        var disk: TeamGitHubDraft?, latest: [Int] = [], conflict = true, sends = 0
        let c = controller(fetch: { try self.page(latest) }, send: { sends += 1; if conflict { throw SyncFailure.http(409, "team_github_conflict") }; return try self.receipt($0) }, disks: { disk.map { ["A": $0] } ?? [:] }, store: { disk = $0 })
        await c.open(); c.edit { $0.issue = "123"; $0.reason = "충돌할 제안" }; await c.submit()
        XCTAssertEqual(sends, 1); XCTAssertEqual(disk?.phase, .conflict); XCTAssertEqual(c.view.draft?.reason, "충돌할 제안")
        conflict = false; await c.submit(); XCTAssertEqual(sends, 1)
        c.rebase(); XCTAssertEqual(disk?.phase, .conflict); await c.submit(); XCTAssertEqual(sends, 1)
        latest = [1]; await c.open(); await c.submit(); XCTAssertEqual(sends, 1)
        c.rebase(); XCTAssertEqual(disk?.phase, .draft); XCTAssertEqual(disk?.expectedRevision, 1); XCTAssertEqual(disk?.reason, "충돌할 제안")
        await c.submit(); XCTAssertEqual(sends, 2); XCTAssertEqual(disk?.phase, .received)
    }

    func test_storage_failure_keeps_text_and_guards_leaving() async throws {
        var disk: TeamGitHubDraft?, fail = false, sends = 0
        let c = controller(fetch: { try self.page() }, send: { sends += 1; return try self.receipt($0) }, disks: { disk.map { ["A": $0] } ?? [:] }, store: { if fail { throw CocoaError(.fileWriteOutOfSpace) }; disk = $0 })
        await c.open(); XCTAssertTrue(c.view.canLeave); c.edit { $0.issue = "123" }; fail = true; c.edit { $0.reason = "내보낼 글" }
        XCTAssertFalse(c.view.storageReady); XCTAssertTrue(c.view.exportText.contains("내보낼 글")); XCTAssertTrue(c.view.exportText.contains("123"))
        XCTAssertFalse(c.view.canLeave); await c.submit(); XCTAssertEqual(sends, 0)
        c.markExported(); XCTAssertTrue(c.view.canLeave); XCTAssertTrue(c.view.exportText.contains("내보낼 글"))
        var failLater = false
        let d = controller(fetch: { try self.page() }, send: { sends += 1; return try self.receipt($0) }, disks: { [:] }, store: { _ in if failLater { throw CocoaError(.fileWriteOutOfSpace) } })
        await d.open(); failLater = true; d.edit { $0.reason = "버릴 글" }; XCTAssertFalse(d.view.storageReady); XCTAssertFalse(d.view.canLeave)
        d.discardDraft(); XCTAssertTrue(d.view.canLeave); XCTAssertNil(d.view.draft); XCTAssertEqual(d.view.exportText, "")
    }

    func test_share_sheet_cancel_is_not_an_export_and_completion_records_once() async throws {
        var fail = false
        let c = controller(fetch: { try self.page() }, send: { try self.receipt($0) }, disks: { [:] }, store: { _ in if fail { throw CocoaError(.fileWriteOutOfSpace) } })
        await c.open(); fail = true; c.edit { $0.reason = "공유할 글" }
        XCTAssertFalse(c.view.storageReady); XCTAssertFalse(c.view.canLeave)
        c.shareFinished(completed: false)
        XCTAssertFalse(c.view.canLeave); XCTAssertEqual(c.view.exportsRecorded, 0); XCTAssertFalse(c.view.leaveApproved)
        c.shareFinished(completed: true)
        XCTAssertTrue(c.view.canLeave); XCTAssertEqual(c.view.exportsRecorded, 1)
        c.shareFinished(completed: true); c.shareFinished(completed: false)
        XCTAssertEqual(c.view.exportsRecorded, 1); XCTAssertTrue(c.view.leaveApproved)
        XCTAssertTrue(c.view.exportText.contains("공유할 글"))
        // When the save worked, a finished share records nothing new.
        let e = controller(fetch: { try self.page() }, send: { try self.receipt($0) }, disks: { [:] }, store: { _ in })
        await e.open(); e.edit { $0.reason = "저장된 글" }
        XCTAssertTrue(e.view.storageReady); e.shareFinished(completed: true)
        XCTAssertEqual(e.view.exportsRecorded, 0); XCTAssertFalse(e.view.leaveApproved)
        // A late completion after the draft was discarded must not bring the text back.
        var failD = false
        let d = controller(fetch: { try self.page() }, send: { try self.receipt($0) }, disks: { [:] }, store: { _ in if failD { throw CocoaError(.fileWriteOutOfSpace) } })
        await d.open(); failD = true; d.edit { $0.reason = "버릴 글" }
        d.discardDraft(); d.shareFinished(completed: true)
        XCTAssertNil(d.view.draft); XCTAssertEqual(d.view.exportText, ""); XCTAssertEqual(d.view.exportsRecorded, 0); XCTAssertTrue(d.view.canLeave)
    }

    func test_foreign_receipts_are_rejected_and_keep_the_attempt_uncertain() async throws {
        var disk: TeamGitHubDraft?, mode = "other-request"
        let c = controller(fetch: { try self.page([1], repository: self.repo) }, send: { draft in
            switch mode {
            case "other-request": return try self.receipt(draft, request: "trq_" + String(repeating: "f", count: 32))
            case "other-issue": return try self.receipt(draft, issue: 999)
            default: return try self.receipt(draft, repo: "hypeproof/other")
            }
        }, disks: { disk.map { ["A": $0] } ?? [:] }, store: { disk = $0 })
        await c.open(); c.edit { $0.issue = "123"; $0.reason = "검증할 사유" }
        for bad in ["other-request", "other-issue", "other-repo"] {
            mode = bad; await c.submit()
            XCTAssertEqual(disk?.phase, .uncertain, bad); XCTAssertEqual(c.view.page?.current?.revision, 1, bad)
        }
    }
}
