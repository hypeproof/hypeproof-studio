import Foundation
import XCTest
@testable import StudioCore

final class TeamInboxTests: XCTestCase {
    let account = MemberApprovalIdentity(accountID: "A", sessionID: "S1")
    let request = "trq_" + String(repeating: "a", count: 32)
    func access() -> TeamRequestAccess { .init(schema: "hps-team-request-access/1", account_id: "A", notice_version: "test", products: ["studio"]) }
    func preferences(_ rows: [TeamSubscription] = []) -> TeamSubscriptionPage { .init(schema: "hps-team-subscriptions/1", default_enabled: false, subscriptions: rows) }
    func receipt(_ value: TeamSubscriptionMutation) -> TeamSubscription { .init(scope_key: value.scope, product: value.product, request_id: value.requestID, revision: value.expectedRevision + 1, start_after_sequence: 12, enabled: value.enabled, created_at: 1000) }
    func item(_ sequence: Int = 1) -> TeamInboxItem { .init(sequence: sequence, source_revision: 1, product: "studio", request_id: request, kind: "delivery", source_id: "tdl_" + String(repeating: "a", count: 32), label: "build_linked", created_at: 1000, read_at: nil, version: "0.2.0", build: "18.1", availability: "group_available", action: nil, evidence_kind: nil, device_installed: "not_observed", valid_until: 2000) }
    func page(_ rows: [TeamInboxItem] = [], cursor: String? = nil, catchup: Bool = false) -> TeamInboxPage { .init(schema: "hps-team-inbox/1", items: rows, next_cursor: cursor, catchup_pending: catchup, scan_limit: 100) }
    func detail() -> TeamRequestDetail {
        .init(request: .init(id: request, account_id: "A", client_request_id: UUID().uuidString.lowercased(), product: "studio", category: "bug", body: "Test", notice_version: "test", status: "submitted", revision: 1, created_at: 1000, updated_at: 1000), comments: [], next_comments_cursor: nil)
    }
    @MainActor func testExplicitSubscriptionUnknownRecoveryPreservesKeyAndRequestMuteOverridesProduct() async throws {
        var disk: TeamSubscriptionMutation?, rows: [TeamSubscription] = [], sends = 0, sent: TeamSubscriptionMutation?
        func make() -> TeamInboxController {
            TeamInboxController(identity: { self.account }, access: { _ in self.access() }, subscriptions: { _ in self.preferences(rows) }, inbox: { _,_ in self.page() }, mutate: { _,d in
                sends += 1
                XCTAssertEqual(disk?.key, d.key); XCTAssertEqual(disk?.phase, .uncertain)
                if sent == nil { sent = d; throw URLError(.timedOut) }
                if sends == 2 { XCTAssertEqual(d.key, sent?.key) }
                let row = self.receipt(d); rows.removeAll { $0.scope_key == row.scope_key }; rows.append(row); return row
            }, detail: { _,_ in self.detail() }, read: { _,_ in 2000 }, load: { _ in disk }, save: { disk = $0 }, changed: { _ in })
        }
        let c = make(); await c.open(); XCTAssertEqual(sends, 0)
        await c.change(product: "studio", request: nil, enabled: true); XCTAssertEqual(disk?.phase, .uncertain)
        let reopened = make(); await reopened.open(); XCTAssertEqual(sends, 1)
        await reopened.change(product: "studio", request: request, enabled: false); XCTAssertEqual(sends, 1)
        await reopened.recover(); XCTAssertEqual(sends, 2); XCTAssertTrue(reopened.effectiveEnabled(product: "studio", request: request))
        await reopened.change(product: "studio", request: request, enabled: false)
        XCTAssertFalse(reopened.effectiveEnabled(product: "studio", request: request)); XCTAssertTrue(reopened.effectiveEnabled(product: "studio", request: nil))
    }
    @MainActor func testUncommittedRecoveryConflictRequiresFreshExplicitChoiceAndUnknownConflictStaysUncertain() async throws {
        var disk: TeamSubscriptionMutation?, rows: [TeamSubscription] = [], sends: [TeamSubscriptionMutation] = []
        let c = TeamInboxController(identity: { self.account }, access: { _ in self.access() }, subscriptions: { _ in self.preferences(rows) }, inbox: { _,_ in self.page() }, mutate: { _,d in
            sends.append(d)
            switch sends.count {
            case 1: throw URLError(.timedOut) // Transport failed before server commit.
            case 2: throw SyncFailure.http(409, "unknown_conflict")
            case 3: throw SyncFailure.http(409, "team_subscription_conflict")
            default: let row = self.receipt(d); rows = [row]; return row
            }
        }, detail: { _,_ in self.detail() }, read: { _,_ in 2000 }, load: { _ in disk }, save: { disk = $0 }, changed: { _ in })
        await c.open(); await c.change(product: "studio", request: nil, enabled: true)
        let original = try XCTUnwrap(disk)
        rows = [receipt(.init(accountID: "A", product: "studio", requestID: nil, expectedRevision: 0, enabled: false))]
        await c.recover(); XCTAssertEqual(disk?.phase, .uncertain)
        await c.recover(); XCTAssertEqual(disk?.phase, .conflict); XCTAssertFalse(c.view.subscriptionsCurrent)
        XCTAssertTrue(sends.allSatisfy { $0.key == original.key && $0.expectedRevision == 0 && $0.enabled })
        await c.change(product: "studio", request: nil, enabled: true); XCTAssertEqual(sends.count, 3)
        await c.open(); XCTAssertEqual(sends.count, 3); XCTAssertTrue(c.view.subscriptionsCurrent)
        await c.change(product: "studio", request: nil, enabled: true)
        XCTAssertEqual(sends.count, 4); XCTAssertNotEqual(sends.last?.key, original.key)
        XCTAssertEqual(sends.last?.expectedRevision, 1); XCTAssertEqual(disk?.phase, .received)
    }
    @MainActor func testValidFilteredPagesReachDisplayCapWithoutDiscardingReadItems() async throws {
        var reads = 0
        let c = TeamInboxController(identity: { self.account }, access: { _ in self.access() }, subscriptions: { _ in self.preferences() }, inbox: { _,after in
            reads += 1; let start = Int(after ?? "0")! + 1, count = start <= 480 ? 40 : 50
            return self.page((start..<(start + count)).map { self.item($0) }, cursor: String(start + count - 1))
        }, mutate: { _,d in self.receipt(d) }, detail: { _,_ in self.detail() }, read: { _,_ in 2000 }, load: { _ in nil }, save: { _ in }, changed: { _ in })
        await c.open(); _ = await c.openItem(item())
        for _ in 0..<11 { await c.more() }
        XCTAssertEqual(c.view.items.count, 480)
        await c.more(); XCTAssertEqual(c.view.items.map(\.sequence), Array(1...500))
        XCTAssertEqual(c.view.items.first?.read_at, 2000); XCTAssertTrue(c.view.message.contains("500"))
        let cappedReads = reads; await c.more(); XCTAssertEqual(reads, cappedReads)
    }
    @MainActor func testAccountSwitchWhileMutationReturnsClearsVisibleStateWithoutStaleReceipt() async throws {
        for fail in [false, true] {
            var identity = account, disk: TeamSubscriptionMutation?
            let c = TeamInboxController(identity: { identity }, access: { _ in self.access() }, subscriptions: { _ in self.preferences() }, inbox: { _,_ in self.page() }, mutate: { _,d in
                identity = .init(accountID: "B", sessionID: "S2"); if fail { throw URLError(.timedOut) }; return self.receipt(d)
            }, detail: { _,_ in self.detail() }, read: { _,_ in 2000 }, load: { _ in disk }, save: { disk = $0 }, changed: { _ in })
            await c.open(); await c.change(product: "studio", request: nil, enabled: true)
            XCTAssertTrue(c.view.products.isEmpty); XCTAssertNil(c.view.pending); XCTAssertEqual(disk?.phase, .uncertain)
        }
    }
    @MainActor func testReadRequiresCurrentDetailAndAcknowledgementBeforeNavigation() async throws {
        var deny = true, acknowledgements = 0
        let c = TeamInboxController(identity: { self.account }, access: { _ in self.access() }, subscriptions: { _ in self.preferences() }, inbox: { _,_ in self.page([self.item()]) }, mutate: { _,d in self.receipt(d) }, detail: { _,_ in if deny { throw SyncFailure.http(403, "denied") }; return self.detail() }, read: { _,_ in acknowledgements += 1; return 2000 }, load: { _ in nil }, save: { _ in }, changed: { _ in })
        await c.open(); let denied = await c.openItem(item()); XCTAssertNil(denied); XCTAssertEqual(acknowledgements, 0); XCTAssertNil(c.view.items.first?.read_at)
        deny = false; let destination = await c.openItem(item()); XCTAssertEqual(destination, request); XCTAssertEqual(acknowledgements, 1); XCTAssertEqual(c.view.items.first?.read_at, 2000)
    }
    func testInboxRejectsDuplicateOrBackwardPagesAndExpiresAvailabilityWithoutReload() throws {
        XCTAssertThrowsError(try page([item(), item()]).validate(after: nil))
        XCTAssertThrowsError(try page([item()]).validate(after: "2"))
        XCTAssertThrowsError(try page([item(3)], cursor: "2").validate(after: nil))
        XCTAssertTrue(item().groupAvailable(at: Date(timeIntervalSince1970: 1)))
        XCTAssertFalse(item().groupAvailable(at: Date(timeIntervalSince1970: 2)))
        var invalid = try JSONSerialization.jsonObject(with: JSONEncoder().encode(item())) as! [String: Any]
        invalid["source_revision"] = 9_007_199_254_740_992 as Int
        let malformed = try JSONDecoder().decode(TeamInboxItem.self, from: JSONSerialization.data(withJSONObject: invalid))
        XCTAssertThrowsError(try malformed.validate())
        invalid = ["sequence":1, "source_revision":2, "product":"studio", "request_id":request, "source_id":request,
                   "kind":"request_question", "label":"question_posted", "intent":"question", "created_at":1000]
        let question = try JSONDecoder().decode(TeamInboxItem.self, from: JSONSerialization.data(withJSONObject: invalid))
        XCTAssertThrowsError(try question.validate())
    }
    @MainActor func testLegacyRegistrationSurvivesMissingCapabilityButTransientDiscoveryNeverFallsThrough() async throws {
        for transient in [false, true] {
            var calls = 0, teamCalls = 0
            var preference = AccountPushPreference(); preference.accountID = "A"; preference.sessionID = "S1"; preference.enabled = true
            let controller = AccountPushController(identity: { self.account }, load: { preference }, save: { preference = $0 }, call: { _,_,_,_ in calls += 1 }, changed: { _ in }, teamCapabilities: { _ in if transient { throw URLError(.timedOut) }; return try TeamPushCapabilities.supported(nil) }, registerTeam: { _,_,_,_ in teamCalls += 1 })
            await controller.register(String(repeating: "a", count: 64))
            XCTAssertEqual(calls, transient ? 0 : 1); XCTAssertEqual(teamCalls, 0); XCTAssertTrue(controller.enabled)
        }
    }
    func testTeamPushDestinationMustMatchAuthenticatedEnvelopeAndDiscoveryIsConservative() throws {
        let envelope: [String:Any] = ["schema":"hps-push/1", "delivery_id":UUID().uuidString.lowercased(), "kind":"team_request", "id":request, "revision":12]
        let reference = try AccountPushReference(envelope)
        let response: [String:Any] = ["recorded":true, "evidence_kind":"client_observed", "destination":["kind":"team_request", "request_id":request, "event_sequence":12]]
        XCTAssertEqual(try TeamPushDestination(response, reference: reference).requestID, request)
        for change in ["request_id", "event_sequence"] {
            var altered = response, destination = response["destination"] as! [String:Any]
            destination[change] = change == "request_id" ? "trq_" + String(repeating: "b", count: 32) : 13
            altered["destination"] = destination
            XCTAssertThrowsError(try TeamPushDestination(altered, reference: reference))
        }
        XCTAssertEqual(try TeamPushCapabilities.supported(["team_request/1", "team_discussion/1"]), ["team_request/1", "team_discussion/1"])
        XCTAssertThrowsError(try TeamPushCapabilities.supported(["team_discussion/1"]))
        XCTAssertEqual(try TeamPushCapabilities.supported(["future/1"]), [])
        XCTAssertEqual(try TeamPushCapabilities.supported(["team_request/1", "team_discussion/1", "future/1"]), ["team_request/1", "team_discussion/1"])
        XCTAssertThrowsError(try TeamPushCapabilities.supported(["team_request/1", "team_request/1"]))
    }

    @MainActor func testTypedPushResultsStayAtomicAndLateAccountCallbacksAreDiscarded() async throws {
        func reference(_ id: String, _ sequence: Int) throws -> AccountPushReference {
            try AccountPushReference(["schema":"hps-push/1", "delivery_id":UUID().uuidString.lowercased(), "kind":"team_request", "id":id, "revision":sequence])
        }
        func destination(_ reference: AccountPushReference) throws -> TeamPushDestination {
            try TeamPushDestination(["recorded":true, "evidence_kind":"client_observed", "destination":["kind":"team_request", "request_id":reference.id, "event_sequence":reference.revision]], reference: reference)
        }
        var identity = account, preference = AccountPushPreference(), switchAccount = false, fail = false
        preference.enabled = true; preference.accountID = "A"; preference.sessionID = "S1"
        let c = AccountPushController(identity: { identity }, load: { preference }, save: { preference = $0 }, call: { _,_,_,_ in XCTFail("Team open must use authenticated typed destination") }, changed: { _ in }, openTeam: { _,_,reference in
            if switchAccount { identity = .init(accountID: "B", sessionID: "S2") }
            if fail { throw URLError(.timedOut) }; return try destination(reference)
        })
        let firstRef = try reference(request, 12), secondRef = try reference("trq_" + String(repeating:"b",count:32), 13)
        let first = await c.openDestination(firstRef), second = await c.openDestination(secondRef)
        XCTAssertEqual(first?.team?.requestID, request); XCTAssertEqual(second?.team?.requestID, secondRef.id)
        for fails in [false, true] {
            identity = account; switchAccount = true; fail = fails; c.invalidate()
            let oldStatus = c.view.status, result = await c.openDestination(firstRef)
            XCTAssertNil(result); XCTAssertEqual(c.view.status, oldStatus)
        }
    }

    // TC-0957
    // TC-0958
    @MainActor func testRejectsMalformedAndCrossRequestPushDestinations() async throws {
        let a = "trq_" + String(repeating: "a", count: 32), b = "trq_" + String(repeating: "b", count: 32)
        func envelope(_ id: String) -> [String: Any] {
            ["schema": "hps-push/1", "delivery_id": UUID().uuidString.lowercased(), "kind": "team_request", "id": id, "revision": 12]
        }
        // Malformed id (uppercase hex) is rejected while parsing, so openDestination is never reached.
        XCTAssertThrowsError(try AccountPushReference(envelope("trq_" + String(repeating: "A", count: 32))))

        var preference = AccountPushPreference()
        preference.enabled = true; preference.accountID = "A"; preference.sessionID = "S1"
        var opened = 0
        let c = AccountPushController(identity: { self.account }, load: { preference }, save: { preference = $0 }, call: { _,_,_,_ in XCTFail("Team open must use typed destination") }, changed: { _ in }, openTeam: { _,_,reference in
            opened += 1
            // The server answers with another well-formed request's destination.
            let other = try AccountPushReference(envelope(reference.id == a ? b : a))
            return try TeamPushDestination(["recorded": true, "evidence_kind": "client_observed", "destination": ["kind": "team_request", "request_id": other.id, "event_sequence": other.revision]], reference: other)
        })
        XCTAssertTrue(c.enabled)
        let crossed = await c.openDestination(try AccountPushReference(envelope(a)))
        XCTAssertNil(crossed); XCTAssertEqual(opened, 1)
        XCTAssertFalse(c.view.busy)
        XCTAssertEqual(c.view.status, "이 알림을 확인하지 못했어요. 현재 질문과 확인 요청에서 직접 확인해 주세요.")
    }

    // TC-0199
    func testInboxIntegerPrecisionBoundaries() throws {
        // Vary each integer independently on a valid delivery; discussion revisions have a stricter rule.
        for field in ["sequence", "source_revision"] {
            let maximum = try inboxItem(replacing: [field: 9_007_199_254_740_991 as Int])
            XCTAssertEqual(field == "sequence" ? maximum.sequence : maximum.source_revision, 9_007_199_254_740_991)
            XCTAssertNoThrow(try maximum.validate(), "TC-0199: \(field) maximum")
            for value in [0, 9_007_199_254_740_992] {
                let invalid = try inboxItem(replacing: [field: value])
                XCTAssertEqual(field == "sequence" ? invalid.sequence : invalid.source_revision, value)
                assertInboxInvalidResponse(try invalid.validate(), "TC-0199: \(field)=\(value)")
            }
        }
    }

    // TC-0200
    func testInboxReplyTargetBoundaries() throws {
        for target in [request, "tcm_" + String(repeating: "a1", count: 16)] {
            let reply = discussionItem(kind: "comment", replyTo: target)
            XCTAssertNoThrow(try reply.validate(), "TC-0200: \(target)")
        }
        let short = discussionItem(kind: "comment", replyTo: "tcm_" + String(repeating: "a", count: 31))
        assertInboxInvalidResponse(try short.validate(), "TC-0200: 31 hex characters")
        let missing = discussionItem(kind: "comment", replyTo: nil)
        assertInboxInvalidResponse(try missing.validate(), "TC-0200: nil reply_to")
        let uppercase = discussionItem(kind: "comment", replyTo: "tcm_" + String(repeating: "A", count: 32))
        assertInboxInvalidResponse(try uppercase.validate(), "Lowercase hex is required")
    }

    // TC-0201
    func testInboxDeliveryVersionAndBuildBoundaries() throws {
        let valid = try inboxItem(replacing: ["version": "1.2.3", "build": "12.3"])
        XCTAssertNoThrow(try valid.validate(), "TC-0201: three version and two build components")
        let invalidVersion = try inboxItem(replacing: ["version": "1.2.3.4", "build": "12.3"])
        assertInboxInvalidResponse(try invalidVersion.validate(), "TC-0201: four version components")
        let invalidBuild = try inboxItem(replacing: ["version": "1.2.3", "build": "12"])
        assertInboxInvalidResponse(try invalidBuild.validate(), "TC-0201: one build component")
    }

    // TC-0202
    func testInboxGroupAvailabilityAtExactMillisecondBoundary() throws {
        let now = Date(timeIntervalSince1970: 1_700_000_000)
        let equal = try inboxItem(replacing: ["valid_until": 1_700_000_000_000 as Double])
        let later = try inboxItem(replacing: ["valid_until": 1_700_000_000_001 as Double])
        XCTAssertNoThrow(try equal.validate())
        XCTAssertNoThrow(try later.validate())
        XCTAssertEqual(equal.valid_until, now.timeIntervalSince1970 * 1000)
        XCTAssertFalse(equal.groupAvailable(at: now), "TC-0202: expires exactly now")
        XCTAssertTrue(later.groupAvailable(at: now), "TC-0202: expires one millisecond later")
    }

    // TC-0203
    func testInboxPageItemCountBoundaryAndScanLimit() throws {
        let fifty = (1...50).map { item($0) }
        XCTAssertNoThrow(try page(fifty, cursor: "50").validate(after: nil), "TC-0203: 50 items")
        assertInboxInvalidResponse(try page(fifty + [item(51)], cursor: "51").validate(after: nil), "TC-0203: 51 items")
        for limit in [0, 99, 101] {
            let invalid = TeamInboxPage(schema: "hps-team-inbox/1", items: fifty, next_cursor: "50", catchup_pending: false, scan_limit: limit)
            assertInboxInvalidResponse(try invalid.validate(after: nil), "scan_limit=\(limit)")
        }
    }

    // TC-0204
    func testInboxPageSequencesAndCursorMustAdvance() throws {
        XCTAssertNoThrow(try page([item(5), item(6)], cursor: "6").validate(after: nil))
        assertInboxInvalidResponse(try page([item(5), item(5)], cursor: "5").validate(after: nil), "TC-0204: duplicate [5, 5]")
        assertInboxInvalidResponse(try page([item(6), item(5)], cursor: "6").validate(after: nil), "Decreasing sequences")
        // Empty filtered pages isolate cursor progression from the item-sequence checks.
        assertInboxInvalidResponse(try page(cursor: "5").validate(after: "5"), "TC-0204: cursor did not advance")
        XCTAssertNoThrow(try page(cursor: "6").validate(after: "5"), "TC-0204: cursor advanced")
        XCTAssertNoThrow(try page([item(6)], cursor: "6").validate(after: "5"))
    }

    func testInboxDiscussionRevisionsRemainExactlyOne() throws {
        for kind in ["request_question", "comment"] {
            let valid = discussionItem(kind: kind, revision: 1, replyTo: kind == "comment" ? request : nil)
            XCTAssertNoThrow(try valid.validate(), kind)
            for revision in [0, 2, 9_007_199_254_740_991, 9_007_199_254_740_992] {
                let invalid = discussionItem(kind: kind, revision: revision, replyTo: kind == "comment" ? request : nil)
                assertInboxInvalidResponse(try invalid.validate(), "\(kind) revision=\(revision)")
            }
        }
    }

    @MainActor func testInboxInvalidPagesNeverPublishItemsAndRefreshRecovers() async throws {
        let malformedItem = try inboxItem(replacing: ["sequence": 9_007_199_254_740_992 as Int])
        let invalidPages = [
            page([malformedItem]),
            page([discussionItem(kind: "comment", sequence: 6, replyTo: nil)]),
            page([try inboxItem(replacing: ["sequence": 6, "version": "1.2.3.4"])]),
            page((6...56).map { item($0) }, cursor: "56"),
            TeamInboxPage(schema: "hps-team-inbox/1", items: [item(6)], next_cursor: "6", catchup_pending: false, scan_limit: 99),
            page([item(6), item(6)], cursor: "6"),
            page(cursor: "5")
        ]
        for (index, invalid) in invalidPages.enumerated() {
            var failInitial = true
            var cursors: [String?] = []
            var published: [TeamInboxController.View] = []
            let controller = TeamInboxController(
                identity: { self.account }, access: { _ in self.access() },
                subscriptions: { _ in self.preferences() },
                inbox: { _, after in
                    cursors.append(after)
                    if after != nil { return invalid }
                    if failInitial { return self.page([malformedItem]) }
                    return self.page([self.item(5)], cursor: "5")
                },
                mutate: { _, draft in self.receipt(draft) }, detail: { _, _ in self.detail() },
                read: { _, _ in 2000 }, load: { _ in nil }, save: { _ in },
                changed: { published.append($0) }
            )
            await controller.open()
            XCTAssertTrue(controller.view.items.isEmpty)
            XCTAssertNil(controller.view.page)
            XCTAssertFalse(controller.view.message.isEmpty)
            XCTAssertTrue(published.allSatisfy { $0.items.isEmpty })

            failInitial = false
            await controller.open()
            XCTAssertEqual(controller.view.items.map(\.sequence), [5])
            XCTAssertTrue(controller.view.message.isEmpty)
            published.removeAll()
            await controller.more()
            XCTAssertTrue(controller.view.items.isEmpty, "Invalid page \(index)")
            XCTAssertNil(controller.view.page)
            XCTAssertEqual(controller.view.message, "알림을 더 불러오지 못했어요. 새로고침해 주세요.")
            XCTAssertTrue(published.allSatisfy { $0.items.isEmpty || $0.items == [self.item(5)] })
            XCTAssertFalse(controller.view.busy)

            await controller.open()
            XCTAssertEqual(controller.view.items.map(\.sequence), [5])
            XCTAssertNotNil(controller.view.page)
            XCTAssertTrue(controller.view.message.isEmpty)
            XCTAssertEqual(cursors, [nil, nil, "5", nil])
        }
    }

    private func inboxItem(replacing fields: [String: Any]) throws -> TeamInboxItem {
        var object = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(item())) as? [String: Any])
        for (key, value) in fields { object[key] = value }
        return try JSONDecoder().decode(TeamInboxItem.self, from: JSONSerialization.data(withJSONObject: object))
    }

    private func discussionItem(kind: String, sequence: Int = 1, revision: Int = 1, replyTo: String?) -> TeamInboxItem {
        let question = kind == "request_question"
        return .init(sequence: sequence, source_revision: revision, product: "studio", request_id: request,
                     kind: kind, source_id: question ? request : "tcm_" + String(repeating: "b", count: 32),
                     label: question ? "question_posted" : "reply_posted", created_at: 1000, read_at: nil,
                     version: nil, build: nil, availability: nil, action: nil, evidence_kind: nil,
                     device_installed: nil, valid_until: nil, intent: question ? "question" : "reply", reply_to: replyTo)
    }

    private func assertInboxInvalidResponse(_ expression: @autoclosure () throws -> Void, _ message: String,
                                            file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertThrowsError(try expression(), message, file: file, line: line) { error in
            guard case SyncFailure.invalidResponse = error else {
                XCTFail("\(message): expected invalidResponse, got \(error)", file: file, line: line)
                return
            }
        }
    }

}
