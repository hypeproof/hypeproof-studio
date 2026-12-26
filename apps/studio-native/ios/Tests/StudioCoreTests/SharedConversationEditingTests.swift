import XCTest
@testable import StudioCore

@MainActor final class SharedConversationEditingTests: XCTestCase {
    @MainActor private final class Store {
        var cache: ConversationCache
        var fails = false
        var sent: [SharedRequest] = []
        let contextFeedback = ConversationContextFeedback()
        init() {
            cache = ConversationCache()
            cache.messages = [
                .init(id: "u1", role: "user", content: "질문1", created_at: 1),
                .init(id: "a1", role: "assistant", content: "답변1", created_at: 2),
                .init(id: "u2", role: "user", content: "원래 질문", created_at: 3),
                .init(id: "a2", role: "assistant", content: "답변2", created_at: 4)
            ]
            cache.cursor = 4
        }
        func save(_ next: ConversationCache) throws {
            if fails { throw StudioError.message("저장 실패") }
            // Cross the same Codable boundary as the account's local file.
            cache = try JSONDecoder().decode(ConversationCache.self, from: JSONEncoder().encode(next))
        }
        func model() -> SharedConversationModel {
            SharedConversationModel(load: { self.cache }, save: { try self.save($0) }, contextFeedback: contextFeedback)
        }
        func accept(_ request: SharedRequest) {
            sent.append(request)
            var completed = request; completed.status = "completed"
            cache.request = completed
        }
    }

    // TC-0491
    func testStartEditPreservesMultilineDraftAndStartSaveFailure() {
        for fail in [false, true] {
            let store = Store(), model = store.model()
            model.editDraft("다음 질문\n메모")
            store.fails = fail
            model.startEdit("u2")
            XCTAssertEqual(model.draftText, fail ? "다음 질문\n메모" : "원래 질문")
            XCTAssertEqual(model.cache.messageEdit?.savedDraft, fail ? nil : "다음 질문\n메모")
            XCTAssertEqual(model.error, fail ? "저장 실패" : nil)
            XCTAssertEqual(model.cache.messages, store.cache.messages)
            XCTAssertTrue(store.sent.isEmpty)
        }
    }

    // TC-0492
    func testSendEditRestoresDraftAndRecoversRejectedText() async throws {
        for reject in [false, true] {
            let store = Store(), model = store.model()
            model.editDraft("다음 질문"); model.startEdit("u2"); model.editDraft("수정 질문")
            let request = try XCTUnwrap(model.send())
            XCTAssertEqual(model.draftText, "다음 질문")
            XCTAssertEqual(request.text, "수정 질문")
            XCTAssertNotEqual(request.id, "u2")
            XCTAssertEqual(model.cache.messages.map(\.content), ["질문1", "답변1"])
            let rejection = SyncFailure.http(400, "invalid_request")
            do {
                try await model.retryFromUser { request in
                    if reject { store.sent.append(request); throw rejection }
                    store.accept(request)
                }
                XCTAssertFalse(reject)
            } catch { XCTAssertTrue(reject) }
            XCTAssertEqual(store.sent.map(\.text), ["수정 질문"])
            XCTAssertEqual(model.draftText, reject ? "다음 질문\n수정 질문" : "다음 질문")
            XCTAssertEqual(model.error, reject ? rejection.localizedDescription : nil)
            if reject { XCTAssertNil(model.cache.request) }
        }
    }

    // TC-0493
    func testCancelEditRestoresExactDraftWithoutChangingConversationOrSending() {
        let store = Store(), model = store.model(), original = store.cache.messages
        model.editDraft("다음 질문\n메모"); model.startEdit("u2"); model.editDraft("수정 질문")
        model.cancelEdit()
        XCTAssertEqual(model.draftText, "다음 질문\n메모")
        XCTAssertNil(model.error)
        XCTAssertEqual(model.cache.messages, original)
        XCTAssertNil(model.cache.request)
        XCTAssertNil(model.cache.messageEdit)
        XCTAssertTrue(store.sent.isEmpty)
    }

    // TC-0494
    func testDraftTransitionsDoNotCommitFailedSavesAndCanCancelAfterRecovery() throws {
        let store = Store(); store.cache.draft = "다음 질문"
        var drafts = SharedConversationDrafts(cache: store.cache)
        store.fails = true
        XCTAssertThrowsError(try drafts.startEdit("u2", save: store.save)) { XCTAssertEqual($0.localizedDescription, "저장 실패") }
        XCTAssertEqual(drafts.cache.draft, "다음 질문")
        XCTAssertNil(drafts.cache.messageEdit)
        store.fails = false
        try drafts.startEdit("u2", save: store.save)
        try drafts.editDraft("수정 질문", save: store.save)
        let original = drafts.cache.messages
        store.fails = true
        XCTAssertThrowsError(try drafts.send(reflection: true, save: store.save)) { XCTAssertEqual($0.localizedDescription, "저장 실패") }
        XCTAssertEqual(drafts.cache.draft, "수정 질문")
        XCTAssertEqual(drafts.cache.messageEdit?.savedDraft, "다음 질문")
        XCTAssertEqual(drafts.cache.messages, original)
        XCTAssertNil(drafts.cache.request)
        XCTAssertThrowsError(try drafts.cancelEdit(save: store.save)) { XCTAssertEqual($0.localizedDescription, "저장 실패") }
        XCTAssertEqual(drafts.cache.draft, "수정 질문")
        XCTAssertEqual(drafts.cache.messageEdit?.savedDraft, "다음 질문")
        store.fails = false
        try drafts.cancelEdit(save: store.save)
        XCTAssertEqual(drafts.cache.draft, "다음 질문")
        XCTAssertEqual(store.cache.draft, "다음 질문")
    }

    // TC-0495
    func testRetryKeepsEditedRequestIdentityAndRestoredDraftAfterNetworkFailure() async throws {
        let store = Store(), model = store.model()
        model.editDraft("다음 질문"); model.startEdit("u2"); model.editDraft("수정 질문")
        _ = try XCTUnwrap(model.send())
        // Q1 is a fixed synthetic outbox identity, persisted before transport.
        store.cache.request?.id = "Q1"
        do {
            try await model.retryFromUser { request in
                store.sent.append(request); throw URLError(.notConnectedToInternet)
            }
            XCTFail("The transport must fail")
        } catch { XCTAssertEqual((error as? URLError)?.code, .notConnectedToInternet) }
        XCTAssertEqual(model.draftText, "다음 질문")
        XCTAssertEqual(model.cache.request?.id, "Q1")
        XCTAssertEqual(model.error, URLError(.notConnectedToInternet).localizedDescription)
        XCTAssertEqual(model.cache.requestFailure, model.error)
        try await model.retryFromUser { store.accept($0) }
        XCTAssertEqual(store.sent.map(\.id), ["Q1", "Q1"])
        XCTAssertEqual(store.sent.map(\.text), ["수정 질문", "수정 질문"])
        XCTAssertEqual(model.draftText, "다음 질문")
        XCTAssertNil(model.error)
        XCTAssertNil(model.cache.requestFailure)
    }

    // TC-0496
    func testDraftRejectionKeepsRestoredDraftBeforeRejectedEditAndClearsOutbox() throws {
        let store = Store(); store.cache.draft = "다음 질문"
        var drafts = SharedConversationDrafts(cache: store.cache)
        try drafts.startEdit("u2", save: store.save)
        try drafts.editDraft("수정 질문", save: store.save)
        try drafts.send(reflection: true, save: store.save)
        let request = try XCTUnwrap(drafts.cache.request)
        let rejection = SyncFailure.http(400, "invalid_request")
        try drafts.failed(request, error: rejection, reflection: true, save: store.save)
        XCTAssertEqual(drafts.cache.draft, "다음 질문\n수정 질문")
        XCTAssertNil(drafts.cache.request)
        XCTAssertEqual(drafts.cache.requestFailure, rejection.localizedDescription)
        XCTAssertEqual(store.cache.draft, drafts.cache.draft)
    }

    // TC-0497
    func testRestoreAccountAndChooseSavedEditThenCancelWithoutAutomaticSend() throws {
        let store = Store(), model = store.model()
        model.editDraft("다음 질문"); model.startEdit("u2"); model.editDraft("수정 질문")
        let reopened = store.model()
        reopened.restoreAccount(); reopened.choose()
        XCTAssertEqual(reopened.draftText, "수정 질문")
        XCTAssertNil(reopened.error)
        XCTAssertEqual(reopened.cache.messageEdit?.savedDraft, "다음 질문")
        XCTAssertTrue(store.sent.isEmpty)
        reopened.cancelEdit()
        XCTAssertEqual(reopened.draftText, "다음 질문")
        XCTAssertNil(reopened.error)
        XCTAssertTrue(store.sent.isEmpty)
        // Files written before editing existed still open normally.
        let legacy = try JSONDecoder().decode(ConversationCache.self, from: Data("{\"messages\":[],\"cursor\":0,\"draft\":\"기존 초안\"}".utf8))
        store.cache = legacy
        reopened.restoreAccount(); reopened.choose()
        XCTAssertEqual(reopened.draftText, "기존 초안")
        XCTAssertNil(reopened.cache.messageEdit)
        XCTAssertNil(reopened.error)
    }

    func testNetworkFailurePreservesEditedOutboxAndDraftInHelper() throws {
        let store = Store(); store.cache.draft = "다음 질문"
        var drafts = SharedConversationDrafts(cache: store.cache)
        try drafts.startEdit("u2", save: store.save)
        try drafts.editDraft("수정 질문", save: store.save)
        try drafts.send(reflection: true, save: store.save)
        let pending = try XCTUnwrap(drafts.cache.request)
        let failure = URLError(.notConnectedToInternet)
        try drafts.failed(pending, error: failure, reflection: true, save: store.save)
        XCTAssertEqual(drafts.cache.request, pending)
        XCTAssertEqual(drafts.cache.draft, "다음 질문")
        XCTAssertNil(drafts.cache.messageEdit)
        XCTAssertEqual(drafts.cache.requestFailure, failure.localizedDescription)
    }

    func testHistoryCannotClearEditRejectionOrRestoreOldRequest() async throws {
        let store = Store(), model = store.model(), original = store.cache.messages
        model.editDraft("다음 질문"); model.startEdit("u2"); model.editDraft("수정 질문")
        _ = try XCTUnwrap(model.send())
        let rejection = SyncFailure.http(400, "invalid_request")
        do { try await model.retryFromUser { _ in throw rejection }; XCTFail("Expected rejection") }
        catch { XCTAssertEqual(error.localizedDescription, rejection.localizedDescription) }
        let payload: [String: Any] = ["state": ["id": "personal-reflection", "revision": 4,
            "messages": try JSONSerialization.jsonObject(with: JSONEncoder().encode(original)),
            "has_earlier": false, "turn": ["id": "u2", "text": "원래 질문", "status": "completed", "created_at": 3, "updated_at": 4]],
            "opening": "질문", "hint": "힌트"]
        let reflection = try JSONDecoder().decode(PersonalReflection.self, from: JSONSerialization.data(withJSONObject: payload))
        for _ in 0..<2 {
            try store.cache.applyReflection(reflection)
            model.choose()
            XCTAssertEqual(model.draftText, "다음 질문\n수정 질문")
            XCTAssertEqual(model.error, rejection.localizedDescription)
            XCTAssertNil(model.cache.request)
            XCTAssertEqual(model.cache.messages.map(\.content), ["질문1", "답변1"])
        }
    }

    func testWordsAboutAFailedAccountDeletionSurviveReadsUntilThePersonActs() throws {
        let store = Store(), model = store.model(), feedback = store.contextFeedback
        let words = AccountDeletionFailure.message(requestSent: true, error: URLError(.timedOut))
        feedback.deletionFailed(words)
        for _ in 0..<2 {
            model.restoreAccount()
            XCTAssertEqual(feedback.afterSynchronization(guestFailure: nil, requestFailure: nil), words)
            XCTAssertEqual(feedback.afterFailedSynchronization("offline"), words)
        }
        // Writing again, or pressing a button that checks again, ends it.
        model.editDraft("다음 질문")
        XCTAssertNil(feedback.afterSynchronization(guestFailure: nil, requestFailure: nil))
        feedback.deletionFailed(words); feedback.checkedByHand()
        XCTAssertNil(feedback.afterSynchronization(guestFailure: nil, requestFailure: nil))
        XCTAssertEqual(feedback.afterFailedSynchronization("offline"), "offline")
        // The other kind of feedback keeps its own rules.
        feedback.rejectEmptyShare(); feedback.checkedByHand()
        XCTAssertNotNil(feedback.error)
        XCTAssertEqual(feedback.afterFailedSynchronization("offline"), "offline")
    }

    func testEmptyContextFeedbackSurvivesReadsUntilWritingResumes() throws {
        let store = Store(), model = store.model()
        let feedback = store.contextFeedback
        feedback.rejectEmptyShare()
        let emptyMessage = "공유하고 싶은 내용 한 가지만 적어도 괜찮아요."
        for _ in 0..<2 {
            model.restoreAccount()
            XCTAssertEqual(feedback.afterSynchronization(guestFailure: nil, requestFailure: model.cache.requestFailure), emptyMessage)
        }
        model.editDraft("분수 덧셈을 이해하고 싶어요")
        XCTAssertNil(feedback.error)
        XCTAssertEqual(store.cache.draft, "분수 덧셈을 이해하고 싶어요")
        model.restoreAccount()
        XCTAssertNil(feedback.afterSynchronization(guestFailure: nil, requestFailure: model.cache.requestFailure))
        // A context edit uses the same clear transition and must not alter saved input.
        feedback.rejectEmptyShare(); feedback.clear()
        XCTAssertNil(feedback.error)
        XCTAssertEqual(store.cache.draft, "분수 덧셈을 이해하고 싶어요")
    }

    func testEmptyContextFeedbackCannotMaskSendOrRetryFailureAfterHistoryRefresh() async throws {
        let store = Store(), model = store.model(), feedback = store.contextFeedback
        // Existing saved input exercises Send independently of editDraft clearing.
        store.cache.draft = "분수 덧셈을 이해하고 싶어요"
        feedback.rejectEmptyShare()
        let request = try XCTUnwrap(model.send())
        XCTAssertNil(feedback.error)
        let payload: [String: Any] = ["state": ["id": "personal-reflection", "revision": 4,
            "messages": try JSONSerialization.jsonObject(with: JSONEncoder().encode(store.cache.messages)),
            "has_earlier": false, "turn": NSNull()], "opening": "질문", "hint": "힌트"]
        let history = try JSONDecoder().decode(PersonalReflection.self, from: JSONSerialization.data(withJSONObject: payload))
        let failures = [SyncFailure.http(403, "reflection_access_required"),
                        SyncFailure.http(503, "reflection_ai_unavailable")]
        for failure in failures {
            // Reopen the empty context form before Retry, without editing a field
            // or the composer. Retry must independently retire its validation.
            feedback.rejectEmptyShare()
            do {
                try await model.retryFromUser { pending in
                    XCTAssertNil(feedback.error)
                    store.sent.append(pending)
                    throw failure
                }
                XCTFail("Expected the real transport failure")
            } catch { XCTAssertEqual(error.localizedDescription, failure.localizedDescription) }
            XCTAssertEqual(model.error, failure.localizedDescription)
            XCTAssertEqual(store.cache.requestFailure, failure.localizedDescription)
            for _ in 0..<2 {
                try store.cache.applyReflection(history)
                model.restoreAccount()
                XCTAssertEqual(feedback.afterSynchronization(guestFailure: nil, requestFailure: model.cache.requestFailure), failure.localizedDescription)
                XCTAssertEqual(model.error, failure.localizedDescription)
            }
        }
        XCTAssertEqual(store.sent.map(\.id), [request.id, request.id])
        XCTAssertEqual(store.sent.map(\.text), [request.text, request.text])
        // A successful explicit retry clears the failure and a later read cannot
        // resurrect the earlier empty-context validation either.
        feedback.rejectEmptyShare()
        try await model.retryFromUser { store.accept($0) }
        model.restoreAccount()
        XCTAssertNil(feedback.error)
        XCTAssertNil(feedback.afterSynchronization(guestFailure: nil, requestFailure: model.cache.requestFailure))
    }

    func testHistoryRefreshCannotBringBackReplacedTurn() throws {
        let store = Store(), model = store.model(), oldMessages = store.cache.messages
        model.startEdit("u2"); model.editDraft("수정 질문")
        let request = try XCTUnwrap(model.send())
        let payload: [String: Any] = ["state": ["id": "personal-reflection", "revision": 4,
            "messages": try JSONSerialization.jsonObject(with: JSONEncoder().encode(oldMessages)),
            "has_earlier": false, "turn": NSNull()], "opening": "질문", "hint": "힌트"]
        let reflection = try JSONDecoder().decode(PersonalReflection.self, from: JSONSerialization.data(withJSONObject: payload))
        try store.cache.applyReflection(reflection)
        XCTAssertEqual(store.cache.messages.map(\.content), ["질문1", "답변1"])
        XCTAssertEqual(store.cache.request?.id, request.id)
        XCTAssertEqual(store.cache.request?.text, "수정 질문")
        XCTAssertEqual(store.cache.draft, "")
    }
}
