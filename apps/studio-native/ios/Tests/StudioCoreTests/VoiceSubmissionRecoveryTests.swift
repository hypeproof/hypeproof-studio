import XCTest
@testable import StudioCore

/// A voice request is an ordinary outbox request of the conversation model. These
/// drive the model's own entry points: a refused or failed voice submission, a
/// relaunch and a stop must leave the conversation recoverable.
@MainActor final class VoiceSubmissionRecoveryTests: XCTestCase {
    @MainActor private final class Store {
        var cache = ConversationCache()
        var sent: [SharedRequest] = []
        func save(_ next: ConversationCache) throws {
            cache = try JSONDecoder().decode(ConversationCache.self, from: JSONEncoder().encode(next))
        }
        /// A new model on the same account file is an app relaunch.
        func launch() -> SharedConversationModel {
            SharedConversationModel(load: { self.cache }, save: { try self.save($0) })
        }
        func accept(_ request: SharedRequest) {
            sent.append(request)
            var done = request; done.status = "completed"; cache.request = done
            cache.messages.append(.init(id: request.id, role: "user", content: request.text, created_at: 1))
        }
    }

    // TC-0831
    func test_tc_0831_q1_refused_with_409_reflection_changed_then_refresh_and_new_send_succeed() async throws {
        let store = Store(), model = store.launch()
        model.editDraft("노션을 설명해 줘")
        let q1 = try XCTUnwrap(model.send())
        let refused = SyncFailure.http(409, "reflection_changed")
        do {
            try await model.retryFromUser(reflection: true) { request in store.sent.append(request); throw refused }
            XCTFail("The server refuses Q1")
        } catch { XCTAssertEqual(error.localizedDescription, refused.localizedDescription) }
        // The refused words come back as a draft; no local request is left to block.
        XCTAssertNil(model.cache.request)
        XCTAssertEqual(model.draftText, q1.text)
        XCTAssertEqual(model.error, refused.localizedDescription)
        // A manual refresh re-reads the account file and keeps the recovered state.
        model.restoreAccount()
        XCTAssertNil(model.cache.request)
        XCTAssertEqual(model.draftText, "노션을 설명해 줘")
        // A new send goes through.
        let q2 = try XCTUnwrap(model.send())
        XCTAssertNotEqual(q2.id, q1.id)
        try await model.retryFromUser(reflection: true) { store.accept($0) }
        XCTAssertEqual(store.sent.map(\.text), ["노션을 설명해 줘", "노션을 설명해 줘"])
        XCTAssertEqual(model.cache.request?.status, "completed")
        XCTAssertNil(model.error)
    }

    // TC-0832
    func test_tc_0832_connection_failure_then_relaunch_syncs_and_new_send_succeeds() async throws {
        let store = Store(), first = store.launch()
        first.editDraft("노션을 설명해 줘")
        let q1 = try XCTUnwrap(first.send())
        do {
            try await first.retryFromUser { request in store.sent.append(request); throw URLError(.notConnectedToInternet) }
            XCTFail("The connection fails")
        } catch { XCTAssertEqual((error as? URLError)?.code, .notConnectedToInternet) }
        XCTAssertEqual(first.cache.request?.status, "local")
        // Close and reopen the app: a local request with no server Q1 stays retryable.
        let second = store.launch()
        XCTAssertEqual(second.cache.request?.id, q1.id)
        XCTAssertEqual(second.cache.request?.status, "local")
        // A new send is refused while that request waits; it never overwrites it.
        second.editDraft("다음 질문")
        XCTAssertNil(second.send())
        XCTAssertEqual(second.cache.request?.id, q1.id)
        // Retry sends the same request once and clears the failure.
        try await second.retryFromUser { store.accept($0) }
        XCTAssertEqual(store.sent.map(\.id), [q1.id, q1.id])
        XCTAssertNil(second.cache.requestFailure)
        // After the server has Q1, the new send succeeds.
        let next = second.send()
        XCTAssertEqual(next?.text, "다음 질문")
        try await second.retryFromUser { store.accept($0) }
        XCTAssertEqual(store.sent.last?.text, "다음 질문")
    }

    // TC-0833
    func test_tc_0833_stop_after_error_leaves_no_block_and_retry_and_new_send_work() async throws {
        let store = Store(), model = store.launch()
        model.editDraft("노션을 설명해 줘")
        let q1 = try XCTUnwrap(model.send())
        do {
            try await model.retryFromUser { _ in throw URLError(.timedOut) }
            XCTFail("The connection fails")
        } catch { XCTAssertEqual((error as? URLError)?.code, .timedOut) }
        XCTAssertEqual(model.cache.request?.status, "local")
        // Stop with no server Q1 to cancel: the words return to the draft, nothing blocks.
        model.releaseLocalRequest()
        XCTAssertNil(model.cache.request)
        XCTAssertNil(model.cache.requestFailure)
        XCTAssertNil(model.error)
        XCTAssertEqual(model.draftText, q1.text)
        XCTAssertNil(store.cache.request)
        // A request the server already holds is not discarded by the same call.
        let again = try XCTUnwrap(model.send())
        try await model.retryFromUser { store.accept($0) }
        model.releaseLocalRequest()
        XCTAssertEqual(model.cache.request?.id, again.id)
        XCTAssertEqual(model.cache.request?.status, "completed")
        // And a new send succeeds.
        model.editDraft("다음 질문")
        XCTAssertNotNil(model.send())
    }
}
