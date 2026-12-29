import XCTest
@testable import StudioCore
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

private final class QuestionProtocol: URLProtocol {
    static var respond: ((URLRequest) throws -> (Int, [String: Any]))?
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        do {
            let (code, object) = try Self.respond!(request)
            client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: code, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: try JSONSerialization.data(withJSONObject: object)); client?.urlProtocolDidFinishLoading(self)
        } catch { client?.urlProtocol(self, didFailWithError: error) }
    }
    override func stopLoading() {}
    static func object(_ request: URLRequest) throws -> [String: Any] {
        var data = request.httpBody ?? Data()
        if let stream = request.httpBodyStream {
            stream.open(); defer { stream.close() }; var buffer = [UInt8](repeating: 0, count: 4096)
            while stream.hasBytesAvailable { let n = stream.read(&buffer, maxLength: buffer.count); if n < 0 { throw URLError(.cannotDecodeContentData) }; if n == 0 { break }; data.append(contentsOf: buffer.prefix(n)) }
        }
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }
    static func body(_ request: URLRequest) throws -> [String: String] { try XCTUnwrap(object(request) as? [String: String]) }
}

final class AccountQuestionTests: XCTestCase {
    static var card: [String: Any] {
        ["schema": "hps-card/1", "key": "growth:choice-a", "kind": "team:choice", "attempt": 1,
         "expires_at": Date().timeIntervalSince1970 * 1000 + 60000, "title": "오늘의 질문", "preface": NSNull(), "prompt": "어디에서 막혔나요?",
         "segments": [["kind": "own_words", "label": "내가 남긴 말", "text": "방법을 찾고 있어요"]],
         "choices": [["id": "method", "label": "방법이 막혔어요"]], "select": "pick",
         "text": ["label": "내 생각", "placeholder": "덧붙일 말", "max": 2000, "value": NSNull()],
         "actions": [["id": "continue", "label": "이 생각으로 이어가기", "primary": true, "needs_answer": true]], "skip": "나중에", "note": NSNull()]
    }
    private func decodedCard(expiresAt: Any) throws -> AccountQuestion {
        var object = Self.card; object["expires_at"] = expiresAt
        let card = try JSONDecoder().decode(AccountQuestion.self, from: JSONSerialization.data(withJSONObject: object))
        try card.validate()
        return card
    }
    func test_tc_0025_card_is_unavailable_at_the_exact_expiry_instant() throws {
        XCTAssertFalse(try decodedCard(expiresAt: 1_000_000).available(now: 1000))
    }
    func test_tc_0026_card_is_available_one_millisecond_before_expiry() throws {
        XCTAssertTrue(try decodedCard(expiresAt: 1_000_000).available(now: 999.999))
    }
    func testStarterChoicesStepAsideOnlyForACardThatCanStillBeAnswered() throws {
        let card = try decodedCard(expiresAt: 1_000_000)
        XCTAssertFalse(AccountQuestion.startersFollowConversation(card: card, requestStatus: nil, now: 999), "a card waits")
        XCTAssertTrue(AccountQuestion.startersFollowConversation(card: card, requestStatus: nil, now: 1000), "the card has expired")
        XCTAssertTrue(AccountQuestion.startersFollowConversation(card: nil, requestStatus: "completed", now: 999))
        XCTAssertFalse(AccountQuestion.startersFollowConversation(card: nil, requestStatus: "failed", now: 999), "a send needs attention")
    }

    func test_tc_0027_card_without_expiry_is_always_available() throws {
        XCTAssertTrue(try decodedCard(expiresAt: NSNull()).available(now: 9_999_999_999))
    }
    @MainActor func testSessionBoundProfileAndRealCardTransportRequireExplicitAnswer() async throws {
        let config = URLSessionConfiguration.ephemeral; config.protocolClasses = [QuestionProtocol.self]
        let session = URLSession(configuration: config); defer { session.invalidateAndCancel(); QuestionProtocol.respond = nil }
        let service = ConversationService(session: session, base: URL(string: "https://fixture.invalid")!)
        var posts: [(String, [String: String])] = []
        QuestionProtocol.respond = { request in
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer fixture-access")
            XCTAssertNil(request.value(forHTTPHeaderField: "Origin"))
            let path = request.url!.path
            if path == "/v1/me" { return (200, ["account": ["id": "A", "status": "active", "display_name": "지윤"], "session_id": "session-A"]) }
            if path == "/v1/me/cards" { XCTAssertEqual(request.url!.query, "surface=mobile"); return (200, ["card": Self.card]) }
            posts.append((path, try QuestionProtocol.body(request)))
            return (200, ["ok": true, "thanks": "선택한 생각을 남겼어요"])
        }
        let profile = try await service.accountProfile("fixture-access", sessionID: "session-A")
        XCTAssertEqual(profile.id, "A"); XCTAssertEqual(profile.displayName, "지윤")
        do { _ = try await service.accountProfile("fixture-access", sessionID: "other"); XCTFail("Session mismatch must fail") } catch {}
        let identity = MemberApprovalIdentity(accountID: "A", sessionID: "session-A")
        let controller = AccountQuestionController(identity: {
            let me = try await service.accountProfile("fixture-access", sessionID: identity.sessionID)
            return me.id == identity.accountID ? identity : nil
        }, load: { _ in try await service.accountQuestion("fixture-access") }, act: { _, key, action, body in
            try await service.accountQuestionAction(key, action: action, body: body, token: "fixture-access")
        }, startingAvailable: { _ in true }, changed: { _ in })
        await controller.refresh(); XCTAssertEqual(controller.view.card?.prompt, "어디에서 막혔나요?"); XCTAssertTrue(posts.isEmpty)
        await controller.presented("growth:choice-a"); await controller.presented("growth:choice-a")
        XCTAssertEqual(posts.count, 1); XCTAssertTrue(posts[0].0.hasSuffix("/shown"))
        controller.pick("method"); controller.edit("직접 쓴 답"); XCTAssertEqual(posts.count, 1)
        await controller.submit(action: "continue")
        XCTAssertEqual(posts.count, 2); XCTAssertEqual(posts[1].1, ["surface": "mobile", "action": "continue", "choice": "method", "text": "직접 쓴 답"])
        XCTAssertNil(controller.view.card); XCTAssertEqual(controller.view.message, "선택한 생각을 남겼어요")
        XCTAssertFalse(posts.contains { $0.0.contains("reflection") || $0.0.contains("approval") })
    }
    @MainActor func testConfirmedAnswerWaitsForExplicitNextReadAndEmptyInboxKeepsStartingChoices() async throws {
        let card = try JSONDecoder().decode(AccountQuestion.self, from: JSONSerialization.data(withJSONObject: Self.card))
        let account = MemberApprovalIdentity(accountID: "A", sessionID: "session-A")
        var reads = 0, answers = 0, failRead = false
        let controller = AccountQuestionController(identity: { account }, load: { _ in
            reads += 1; if failRead { throw URLError(.networkConnectionLost) }; return answers == 0 ? card : nil
        }, act: { _, _, action, _ in XCTAssertEqual(action, "answer"); answers += 1; return "남겼어요" }, startingAvailable: { _ in true }, changed: { _ in })
        await controller.refresh(); controller.pick("method"); await controller.submit(action: "continue")
        XCTAssertTrue(controller.view.answerConfirmed); XCTAssertEqual(reads, 1); XCTAssertEqual(answers, 1)
        failRead = true; await controller.refresh()
        XCTAssertFalse(controller.view.answerConfirmed); XCTAssertEqual(reads, 2); XCTAssertEqual(answers, 1)
        failRead = false; await controller.refresh()
        XCTAssertTrue(controller.view.canStart); XCTAssertNil(controller.view.card); XCTAssertEqual(reads, 3); XCTAssertEqual(answers, 1)
        controller.invalidate(); XCTAssertFalse(controller.view.answerConfirmed)
    }
    @MainActor func testEntryReadIsConsumedOnceIncludingAnEmptyResult() async throws {
        let card = try decodedCard(expiresAt: NSNull())
        let account = MemberApprovalIdentity(accountID: "A", sessionID: "session-A")
        for entryCard in [nil, card] as [AccountQuestion?] {
            var reads = 0
            func read() -> AccountQuestion? { reads += 1; return reads == 1 ? entryCard : card }
            let controller = AccountQuestionController(identity: { account }, load: { _ in read() },
                act: { _, _, _, _ in XCTFail("Opening a sheet must not answer a card"); return "" },
                startingAvailable: { _ in true }, changed: { _ in })
            // The home entry reads to choose inline versus sheet; the sheet then calls refresh.
            controller.useEntryRead(read(), for: account, generation: controller.entryReadGeneration)
            await controller.refresh()
            XCTAssertEqual(reads, 1, "Opening the fallback sheet must reuse even an empty entry read")
            XCTAssertEqual(controller.view.card?.key, entryCard?.key)
            XCTAssertEqual(controller.view.canStart, entryCard == nil)
            // An explicit refresh must read again, not keep using the entry result.
            await controller.refresh()
            XCTAssertEqual(reads, 2)
            XCTAssertEqual(controller.view.card?.key, card.key)
            XCTAssertFalse(controller.view.canStart)
        }
    }
    @MainActor func testEntryReadIsDiscardedOnDismissInvalidationOrIdentityChange() async throws {
        let card = try decodedCard(expiresAt: NSNull())
        let original = MemberApprovalIdentity(accountID: "A", sessionID: "session-A")
        for transition in ["dismiss", "invalidate", "account", "session"] {
            var account = original, reads = 0
            let controller = AccountQuestionController(identity: { account }, load: { binding in
                XCTAssertEqual(binding, account); reads += 1; return nil
            }, act: { _, _, _, _ in XCTFail("No card action"); return "" },
                startingAvailable: { _ in true }, changed: { _ in })
            controller.useEntryRead(card, for: original, generation: controller.entryReadGeneration)
            switch transition {
            case "dismiss": controller.dismiss()
            case "invalidate": controller.invalidate()
            case "account": account = .init(accountID: "B", sessionID: "session-B")
            default: account = .init(accountID: "A", sessionID: "session-new")
            }
            await controller.refresh()
            XCTAssertEqual(reads, 1, transition)
            XCTAssertNil(controller.view.card, transition)
            XCTAssertTrue(controller.view.canStart, transition)
        }
    }
    @MainActor func testInvalidEntryReadShowsFailureAndExplicitRetryLoadsAgain() async throws {
        var object = Self.card; object["schema"] = "unknown"
        let invalid = try JSONDecoder().decode(AccountQuestion.self, from: JSONSerialization.data(withJSONObject: object))
        let valid = try decodedCard(expiresAt: NSNull())
        let account = MemberApprovalIdentity(accountID: "A", sessionID: "session-A")
        var reads = 0
        let controller = AccountQuestionController(identity: { account }, load: { _ in reads += 1; return valid },
            act: { _, _, _, _ in XCTFail("No card action"); return "" },
            startingAvailable: { _ in true }, changed: { _ in })
        controller.useEntryRead(invalid, for: account, generation: controller.entryReadGeneration)
        await controller.refresh()
        XCTAssertEqual(reads, 0, "An invalid entry result must not silently trigger a second read")
        XCTAssertNil(controller.view.card); XCTAssertFalse(controller.view.canStart)
        XCTAssertEqual(controller.view.message, "질문을 불러오지 못했어요. 작성한 답은 남겨 두었어요.")
        await controller.refresh()
        XCTAssertEqual(reads, 1); XCTAssertEqual(controller.view.card?.key, valid.key)
        XCTAssertEqual(controller.view.message, "")
    }
    @MainActor func testLateEmptyEntryReadCannotHideStartingResult() async throws {
        let card = try decodedCard(expiresAt: NSNull())
        let account = MemberApprovalIdentity(accountID: "A", sessionID: "session-A")
        for outcome in ["success", "lostReceipt", "intentRemovalFailure"] {
            var reads = 0, starts = 0
            var saved: AccountQuestionIntent?
            let controller = AccountQuestionController(identity: { account }, load: { _ in
                reads += 1; return starts == 0 ? nil : card
            }, act: { _, _, _, _ in XCTFail("Starting must not answer"); return "" }, start: { _, _, choice in
                XCTAssertEqual(choice, "method"); starts += 1
                if outcome == "lostReceipt" { throw URLError(.networkConnectionLost) }
            }, loadIntent: { _ in saved }, saveIntent: { _, intent in
                if intent == nil && outcome == "intentRemovalFailure" { throw CocoaError(.fileWriteOutOfSpace) }
                saved = intent
            }, startingAvailable: { _ in true }, changed: { _ in })
            // The first entry read is slow. A second tap opens the sheet and its refresh finishes first.
            let entryGeneration = controller.entryReadGeneration
            await controller.refresh()
            XCTAssertTrue(controller.view.canStart); XCTAssertEqual(reads, 1)
            controller.useEntryRead(nil, for: account, generation: entryGeneration)
            await controller.begin("method")
            XCTAssertEqual(starts, 1, outcome)
            if outcome != "success" {
                XCTAssertNil(controller.view.card, outcome); XCTAssertNotNil(saved, outcome)
                XCTAssertFalse(controller.view.answerConfirmed, outcome)
                XCTAssertEqual(reads, 1, "An uncertain start must wait for explicit refresh")
                XCTAssertEqual(controller.view.message, "질문을 준비한 결과를 확인하지 못했어요. 새로고침으로 확인해 주세요. 자동으로 다시 요청하지 않아요.")
                await controller.refresh()
            } else { XCTAssertNil(saved) }
            XCTAssertEqual(reads, 2, outcome)
            XCTAssertEqual(controller.view.card?.prompt, card.prompt, outcome)
            XCTAssertFalse(controller.view.canStart, outcome)
            await controller.refresh()
            XCTAssertEqual(reads, 3, outcome); XCTAssertEqual(starts, 1, "Refresh must not resend a start")
            XCTAssertEqual(controller.view.card?.key, card.key, outcome)
        }
    }
    @MainActor func testLateEntryCardCannotReplaceExplicitReadAfterAnswerSkipOrLostReceipt() async throws {
        let oldCard = try decodedCard(expiresAt: NSNull())
        var object = Self.card; object["key"] = "growth:choice-b"; object["prompt"] = "다음에는 무엇을 바꿔 볼까요?"
        let nextCard = try JSONDecoder().decode(AccountQuestion.self, from: JSONSerialization.data(withJSONObject: object))
        let account = MemberApprovalIdentity(accountID: "A", sessionID: "session-A")
        for outcome in ["answer", "skip", "lostReceipt"] {
            var reads = 0, actions: [String] = []
            let controller = AccountQuestionController(identity: { account }, load: { _ in
                reads += 1; return actions.isEmpty ? oldCard : nextCard
            }, act: { _, key, action, body in
                XCTAssertEqual(key, oldCard.key)
                XCTAssertEqual(action, outcome == "skip" ? "skip" : "answer")
                if action == "answer" { XCTAssertEqual(body["text"], "직접 쓴 답") }
                actions.append(action) // The server accepted it even if the receipt is lost.
                if outcome == "lostReceipt" { throw URLError(.networkConnectionLost) }
                return "남겼어요"
            }, changed: { _ in })
            let entryGeneration = controller.entryReadGeneration
            await controller.refresh()
            controller.useEntryRead(oldCard, for: account, generation: entryGeneration)
            controller.edit("직접 쓴 답"); controller.pick("method")
            await controller.submit(action: "continue", skip: outcome == "skip")
            XCTAssertNil(controller.view.card, outcome)
            XCTAssertEqual(controller.view.answerConfirmed, outcome == "answer", outcome)
            XCTAssertEqual(reads, 1, "A receipt must not fetch the next question")
            XCTAssertEqual(actions.count, 1, outcome)
            if outcome == "lostReceipt" {
                XCTAssertEqual(controller.view.words, "직접 쓴 답")
                XCTAssertEqual(controller.view.message, "처리 결과를 확인하지 못했어요. 작성한 답은 남겨 두었어요. 자동으로 다시 보내지 않아요.")
            }
            // Next question / refresh must consult the server, never redisplay the late old card.
            await controller.refresh()
            XCTAssertEqual(reads, 2, outcome); XCTAssertEqual(actions.count, 1, outcome)
            XCTAssertEqual(controller.view.card?.key, nextCard.key, outcome)
            XCTAssertEqual(controller.view.card?.prompt, nextCard.prompt, outcome)
            XCTAssertFalse(controller.view.answerConfirmed, outcome)
        }
    }
    @MainActor func testEntryReadArrivingDuringFirstRefreshCannotSeedRetry() async throws {
        let card = try decodedCard(expiresAt: NSNull())
        let account = MemberApprovalIdentity(accountID: "A", sessionID: "session-A")
        var reads = 0
        var pending: CheckedContinuation<AccountQuestion?, Error>?
        let controller = AccountQuestionController(identity: { account }, load: { _ in
            reads += 1
            if reads == 1 { return try await withCheckedThrowingContinuation { pending = $0 } }
            return card
        }, act: { _, _, _, _ in XCTFail("Refresh must not answer"); return "" }, changed: { _ in })
        let entryGeneration = controller.entryReadGeneration
        let firstRefresh = Task { await controller.refresh() }
        while pending == nil { await Task.yield() }
        controller.useEntryRead(nil, for: account, generation: entryGeneration)
        pending?.resume(throwing: URLError(.networkConnectionLost))
        await firstRefresh.value
        XCTAssertNil(controller.view.card); XCTAssertEqual(reads, 1)
        XCTAssertEqual(controller.view.message, "질문을 불러오지 못했어요. 작성한 답은 남겨 두었어요.")
        await controller.refresh()
        XCTAssertEqual(reads, 2); XCTAssertEqual(controller.view.card?.prompt, card.prompt)
    }
    @MainActor func testLateEntryReadAfterDismissOrInvalidationCannotSeedReopenedSheet() async throws {
        let card = try decodedCard(expiresAt: NSNull())
        let account = MemberApprovalIdentity(accountID: "A", sessionID: "session-A")
        for invalidate in [false, true] {
            var reads = 0
            let controller = AccountQuestionController(identity: { account }, load: { _ in reads += 1; return card },
                act: { _, _, _, _ in XCTFail("Opening must not answer"); return "" }, changed: { _ in })
            let oldGeneration = controller.entryReadGeneration
            if invalidate { controller.invalidate() } else { controller.dismiss() }
            controller.useEntryRead(nil, for: account, generation: oldGeneration)
            await controller.refresh()
            XCTAssertEqual(reads, 1); XCTAssertEqual(controller.view.card?.key, card.key)
            // A new entry after closing still reuses its own result on the next opening.
            controller.dismiss()
            let newGeneration = controller.entryReadGeneration
            reads += 1
            controller.useEntryRead(card, for: account, generation: newGeneration)
            await controller.refresh()
            XCTAssertEqual(reads, 2); XCTAssertEqual(controller.view.card?.key, card.key)
        }
    }
    @MainActor func testSkipDoesNotBecomeConfirmedAnswer() async throws {
        let card = try JSONDecoder().decode(AccountQuestion.self, from: JSONSerialization.data(withJSONObject: Self.card))
        let controller = AccountQuestionController(identity: { .init(accountID: "A", sessionID: "session-A") }, load: { _ in card }, act: { _, _, action, _ in XCTAssertEqual(action, "skip"); return "나중에 이어가요" }, changed: { _ in })
        await controller.refresh(); await controller.submit(skip: true)
        XCTAssertFalse(controller.view.answerConfirmed); XCTAssertNil(controller.view.card)
    }
    @MainActor func testUncertainAnswerPreservesWordsAndNeverAutomaticallyReplays() async throws {
        let card = try JSONDecoder().decode(AccountQuestion.self, from: JSONSerialization.data(withJSONObject: Self.card))
        var identity: MemberApprovalIdentity? = .init(accountID: "A", sessionID: "session-A"), posts = 0
        let controller = AccountQuestionController(identity: { identity }, load: { _ in card }, act: { _, _, action, _ in if action == "answer" { posts += 1 }; throw URLError(.networkConnectionLost) }, startingAvailable: { _ in true }, changed: { _ in })
        await controller.refresh(); controller.edit("사라지면 안 되는 답"); controller.pick("method"); await controller.submit(action: "continue")
        XCTAssertEqual(posts, 1); XCTAssertFalse(controller.view.answerConfirmed); XCTAssertEqual(controller.view.words, "사라지면 안 되는 답"); XCTAssertNil(controller.view.card)
        await controller.refresh(); XCTAssertEqual(posts, 1); XCTAssertEqual(controller.view.words, "사라지면 안 되는 답")
        identity = .init(accountID: "B", sessionID: "session-B"); await controller.refresh()
        XCTAssertEqual(controller.view.words, ""); XCTAssertNil(controller.view.choice); XCTAssertEqual(posts, 1)
    }
    @MainActor func testEmptyInboxStartingChoiceUsesRealTransportOnlyAfterExplicitAction() async throws {
        let config = URLSessionConfiguration.ephemeral; config.protocolClasses = [QuestionProtocol.self]
        let session = URLSession(configuration: config); defer { session.invalidateAndCancel(); QuestionProtocol.respond = nil }
        let service = ConversationService(session: session, base: URL(string: "https://fixture.invalid")!)
        var started = false, posts = 0
        QuestionProtocol.respond = { request in
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer fixture-access")
            if request.url!.path == "/v1/me/cards" { return (200, ["card": started ? Self.card as Any : NSNull()]) }
            XCTAssertEqual(request.url!.path, "/v1/me/question-triggers"); XCTAssertEqual(request.httpMethod, "POST")
            let body = try QuestionProtocol.object(request); let id = try XCTUnwrap(body["id"] as? String)
            XCTAssertEqual(body["source_id"] as? String, id); XCTAssertEqual(body["source_revision"] as? Int, 1)
            XCTAssertEqual(body["choice"] as? String, "method"); XCTAssertNotNil(UUID(uuidString: id)); posts += 1; started = true
            return (200, ["schema": "hps-question-trigger/1", "key": "growth:choice-a", "source": ["kind": "choice", "id": id, "revision": 1], "reentry": ["method": "GET", "path": "/v1/me/cards"], "model_calls": 0, "policy": "team-question/1", "created": true])
        }
        let identity = MemberApprovalIdentity(accountID: "A", sessionID: "session-A")
        let controller = AccountQuestionController(identity: { identity }, load: { _ in try await service.accountQuestion("fixture-access") }, act: { _, _, _, _ in XCTFail("No answer or exposure from loading"); return "" }, start: { _, id, choice in try await service.startAccountQuestion(id: id, choice: choice, token: "fixture-access") }, startingAvailable: { _ in true }, changed: { _ in })
        await controller.refresh(); XCTAssertTrue(controller.view.canStart); XCTAssertEqual(posts, 0)
        await controller.begin("method"); XCTAssertEqual(posts, 1); XCTAssertNotNil(controller.view.card)
        await controller.refresh(); XCTAssertEqual(posts, 1); XCTAssertFalse(controller.view.canStart)
    }
    @MainActor func testLostStartingReceiptReusesPersistedIdentityAfterReopenAndBlocksOtherChoice() async throws {
        let account = MemberApprovalIdentity(accountID: "A", sessionID: "session-A")
        var disk: AccountQuestionIntent?, attempts: [String] = [], loseReceipt = true, failSave = false
        func reopened() -> AccountQuestionController {
            AccountQuestionController(identity: { account }, load: { _ in nil }, act: { _, _, _, _ in XCTFail("No answer"); return "" }, start: { _, id, choice in
                XCTAssertEqual(choice, "method"); attempts.append(id); if loseReceipt { throw URLError(.networkConnectionLost) }
            }, loadIntent: { _ in disk }, saveIntent: { _, intent in
                if failSave { throw CocoaError(.fileWriteOutOfSpace) }; disk = intent
            }, startingAvailable: { _ in true }, changed: { _ in })
        }
        let first = reopened(); await first.refresh(); await first.begin("method")
        let id = try XCTUnwrap(disk?.id); XCTAssertEqual(attempts, [id])
        let next = reopened(); await next.refresh(); XCTAssertEqual(next.view.pendingChoice, "method")
        await next.begin("goal"); XCTAssertEqual(attempts, [id])
        loseReceipt = false; await next.begin("method"); XCTAssertEqual(attempts, [id, id]); XCTAssertNil(disk)
        failSave = true; await next.begin("method"); XCTAssertEqual(attempts, [id, id]); XCTAssertNil(disk)
    }
    @MainActor func testSameQuestionSecondServerAttemptRecordsAnotherRealExposure() async throws {
        var object = Self.card, shown = 0
        let controller = AccountQuestionController(identity: { .init(accountID: "A", sessionID: "session-A") }, load: { _ in try JSONDecoder().decode(AccountQuestion.self, from: JSONSerialization.data(withJSONObject: object)) }, act: { _, _, action, _ in XCTAssertEqual(action, "shown"); shown += 1; return "" }, startingAvailable: { _ in true }, changed: { _ in })
        await controller.refresh(); await controller.presented("growth:choice-a"); await controller.presented("growth:choice-a"); XCTAssertEqual(shown, 1)
        object["attempt"] = 2; await controller.refresh(); await controller.presented("growth:choice-a"); XCTAssertEqual(shown, 2)
    }
    @MainActor func testUnavailableCapabilityPreservesIntentButDeclinedMetadataAllowsExplicitStart() async throws {
        let config = URLSessionConfiguration.ephemeral; config.protocolClasses = [QuestionProtocol.self]
        let session = URLSession(configuration: config); defer { session.invalidateAndCancel(); QuestionProtocol.respond = nil }
        let service = ConversationService(session: session, base: URL(string: "https://fixture.invalid")!)
        var account = MemberApprovalIdentity(accountID: "A", sessionID: "session-A"), status = 200, malformed = false, starts = 0
        var saved: AccountQuestionIntent?
        QuestionProtocol.respond = { request in
            XCTAssertEqual(request.httpMethod, "GET"); XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer access")
            return (status, ["schema": malformed ? "bad" : "hps-product-consent/1", "notice_version": "team-ux/1", "title": "사용 경험 공유", "notice": "거절해도 질문은 그대로예요", "preference": ["notice_version": "team-ux/1", "granted": 0]])
        }
        let experience = ProductExperienceController(identity: { account }, version: "0.2.0", consent: { _, _ in try await service.productExperienceConsent(nil, token: "access") }, send: { _, _ in XCTFail("No telemetry"); return [] }, load: { _ in .init() }, save: { _, _ in }, changed: { _ in })
        let questions = AccountQuestionController(identity: { account }, load: { _ in nil }, act: { _, _, _, _ in XCTFail("No answer"); return "" }, start: { _, _, _ in starts += 1; throw URLError(.networkConnectionLost) }, loadIntent: { _ in saved }, saveIntent: { _, intent in saved = intent }, startingAvailable: { experience.available(for: $0) }, changed: { _ in })
        await questions.refresh(); await questions.begin("method"); XCTAssertFalse(questions.view.canStart); XCTAssertEqual(starts, 0)
        await experience.refresh(); questions.startAvailabilityChanged(); XCTAssertTrue(questions.view.canStart); XCTAssertFalse(experience.view.granted)
        await questions.begin("method"); let id = try XCTUnwrap(saved?.id); XCTAssertEqual(starts, 1)
        for refusal in [403, 404, 503, 200] {
            status = refusal; malformed = refusal == 200; await experience.refresh(); await questions.refresh()
            XCTAssertFalse(questions.view.canStart); await questions.begin("method"); XCTAssertEqual(starts, 1); XCTAssertEqual(saved?.id, id)
        }
        status = 200; malformed = false; await experience.refresh(); XCTAssertTrue(experience.available(for: account))
        account = .init(accountID: "B", sessionID: "session-B"); XCTAssertFalse(experience.available(for: account))
    }
    func testUnknownSchemaExpiredCardAndUnknownChoiceCannotAct() throws {
        var object = Self.card; object["expires_at"] = 1
        let expired = try JSONDecoder().decode(AccountQuestion.self, from: JSONSerialization.data(withJSONObject: object)); try expired.validate()
        XCTAssertFalse(expired.available()); XCTAssertThrowsError(try expired.answer(action: "continue", choice: "method", words: "draft"))
        object = Self.card; object["schema"] = "unknown"; let unknown = try JSONDecoder().decode(AccountQuestion.self, from: JSONSerialization.data(withJSONObject: object)); XCTAssertThrowsError(try unknown.validate())
        let valid = try JSONDecoder().decode(AccountQuestion.self, from: JSONSerialization.data(withJSONObject: Self.card)); XCTAssertThrowsError(try valid.answer(action: "continue", choice: "invented", words: "draft"))
    }
    @MainActor func testMalformedTriggerReceiptCannotConsumeDurableIntent() async throws {
        let config = URLSessionConfiguration.ephemeral; config.protocolClasses = [QuestionProtocol.self]
        let session = URLSession(configuration: config); defer { session.invalidateAndCancel(); QuestionProtocol.respond = nil }
        let service = ConversationService(session: session, base: URL(string: "https://fixture.invalid")!), identity = MemberApprovalIdentity(accountID: "A", sessionID: "session-A")
        for invalid in ["policy", "created", "key"] {
            var saved: AccountQuestionIntent?, submitted: String?
            QuestionProtocol.respond = { request in
                if request.url!.path == "/v1/me/cards" { return (200, ["card": NSNull()]) }
                let body = try QuestionProtocol.object(request), id = try XCTUnwrap(body["id"] as? String); submitted = id
                var result: [String: Any] = ["schema": "hps-question-trigger/1", "key": "growth:choice-a", "policy": "team-question/1", "created": true, "source": ["kind": "choice", "id": id, "revision": 1], "reentry": ["method": "GET", "path": "/v1/me/cards"], "model_calls": 0]
                if invalid == "created" { result[invalid] = 1 } else { result[invalid] = invalid == "policy" ? "unreviewed/2" : "pmf:other" }
                return (200, result)
            }
            let controller = AccountQuestionController(identity: { identity }, load: { _ in try await service.accountQuestion("access") }, act: { _, _, _, _ in XCTFail("No card action"); return "" }, start: { _, id, choice in try await service.startAccountQuestion(id: id, choice: choice, token: "access") }, loadIntent: { _ in saved }, saveIntent: { _, value in saved = value }, startingAvailable: { _ in true }, changed: { _ in })
            await controller.refresh(); await controller.begin("method"); XCTAssertNotNil(saved, invalid); XCTAssertEqual(saved?.id, submitted); XCTAssertNil(controller.view.card)
        }
    }

}
