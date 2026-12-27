import XCTest
import Darwin
@testable import StudioCore
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

private final class TendencyProtocol: URLProtocol {
    static var cacheable = false
    static var respond: ((URLRequest, [String: Any]) throws -> (Int, [String: Any]))?
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        do {
            var data = request.httpBody ?? Data()
            if let stream = request.httpBodyStream { stream.open(); defer { stream.close() }; var buffer = [UInt8](repeating: 0, count: 4096)
                while stream.hasBytesAvailable { let n = stream.read(&buffer, maxLength: buffer.count); if n < 0 { throw URLError(.cannotDecodeContentData) }; if n == 0 { break }; data.append(contentsOf: buffer.prefix(n)) }
            }
            let body = data.isEmpty ? [:] : try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
            let (code, result) = try Self.respond!(request, body)
            client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: code, httpVersion: nil, headerFields: ["Content-Type": "application/json", "Cache-Control": Self.cacheable ? "public, max-age=3600" : "no-store"])!, cacheStoragePolicy: Self.cacheable ? .allowed : .notAllowed)
            client?.urlProtocol(self, didLoad: try JSONSerialization.data(withJSONObject: result)); client?.urlProtocolDidFinishLoading(self)
        } catch { client?.urlProtocol(self, didFailWithError: error) }
    }
    override func stopLoading() {}
}

final class TendenciesTests: XCTestCase {
    private func service() -> (ConversationService, URLSession) {
        let config = URLSessionConfiguration.ephemeral; config.protocolClasses = [TendencyProtocol.self]
        let session = URLSession(configuration: config)
        return (ConversationService(session: session, base: URL(string: "https://fixture.invalid")!), session)
    }
    private let learned: [String: Any] = ["schema": "hps-tendencies/1", "learning": "on",
        "tendencies": ["length": "short", "tone": "casual", "question_ratio": 0.3, "mystery_axis": "x"]]

    // TC-0479
    func test_req_0440_get_turns_codes_and_numbers_into_three_korean_items_and_hides_unknown() async throws {
        let (service, session) = service(); defer { session.invalidateAndCancel(); TendencyProtocol.respond = nil }
        TendencyProtocol.respond = { request, _ in
            XCTAssertEqual(request.httpMethod, "GET"); XCTAssertEqual(request.url!.path, "/v1/me/tendencies")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer synthetic-access")
            return (200, self.learned)
        }
        let profile = try await service.tendencies(token: "synthetic-access")
        XCTAssertEqual(profile.items.map(\.title), ["답 길이", "말투", "질문 비율"])
        XCTAssertEqual(profile.items.map(\.value), ["짧게", "편하게", "30%"])
        XCTAssertTrue(profile.learning); XCTAssertFalse(profile.notReady)
        // An unknown code never reaches the screen, and neither does an unknown axis.
        TendencyProtocol.respond = { _, _ in (200, ["learning": "off", "tendencies": ["length": "short", "tone": "galactic", "question_ratio": 0.3, "mystery_axis": "x"]]) }
        let partial = try await service.tendencies(token: "synthetic-access")
        XCTAssertEqual(partial.items.map(\.title), ["답 길이", "질문 비율"]); XCTAssertEqual(partial.items.map(\.value), ["짧게", "30%"])
        XCTAssertFalse(partial.learning)
        XCTAssertFalse(partial.items.contains { $0.value.contains("galactic") || $0.value.contains("x") })
    }

    // TC-0480
    func test_req_0440_patch_body_carries_only_length_tone_sharing_and_learning() async throws {
        let (service, session) = service(); defer { session.invalidateAndCancel(); TendencyProtocol.respond = nil }
        var bodies: [[String: Any]] = []
        TendencyProtocol.respond = { request, body in
            XCTAssertEqual(request.httpMethod, "PATCH"); XCTAssertEqual(request.url!.path, "/v1/me/tendencies")
            bodies.append(body); return (200, ["ok": true])
        }
        try await service.updateTendencies(.init(learning: "off"), token: "synthetic-access")
        XCTAssertEqual(bodies[0] as? [String: String], ["learning": "off"])
        try await service.updateTendencies(.init(length: "long", tone: "polite", sharing: "off", learning: "on"), token: "synthetic-access")
        XCTAssertEqual(Set(bodies[1].keys), ["length", "tone", "sharing", "learning"])
        do { try await service.updateTendencies(.init(), token: "synthetic-access"); XCTFail("An empty patch must not be sent") } catch {}
        XCTAssertEqual(bodies.count, 2)
    }

    // TC-0481
    func test_req_0440_not_ready_is_shown_as_nothing_learned_yet() async throws {
        let (service, session) = service(); defer { session.invalidateAndCancel(); TendencyProtocol.respond = nil }
        TendencyProtocol.respond = { _, _ in (503, ["error": "tendencies_not_ready"]) }
        let profile = try await service.tendencies(token: "synthetic-access")
        XCTAssertTrue(profile.notReady); XCTAssertTrue(profile.items.isEmpty)
        // Another 503 is a failure, not "nothing learned".
        TendencyProtocol.respond = { _, _ in (503, ["error": "unavailable"]) }
        do { _ = try await service.tendencies(token: "synthetic-access"); XCTFail("Only tendencies_not_ready means nothing learned") } catch {}
    }

    func test_req_0442_delete_sends_one_delete_and_a_failure_throws() async throws {
        let (service, session) = service(); defer { session.invalidateAndCancel(); TendencyProtocol.respond = nil }
        var methods: [String] = []
        TendencyProtocol.respond = { request, _ in methods.append(request.httpMethod ?? ""); return (200, ["ok": true]) }
        try await service.deleteTendencies(token: "synthetic-access")
        XCTAssertEqual(methods, ["DELETE"])
        TendencyProtocol.respond = { _, _ in (500, ["error": "synthetic"]) }
        do { try await service.deleteTendencies(token: "synthetic-access"); XCTFail("A failed delete must throw") } catch {}
    }

    @MainActor func test_req_0441_stopping_learning_patches_off_and_says_so_only_after_success() async throws {
        var patches: [String?] = [], shown: [TendenciesController.View] = []
        var fail = true
        let controller = TendenciesController(load: { .init(items: [.init(id: "length", title: "답 길이", value: "짧게")], learning: true) },
            update: { patch in patches.append(patch.learning); if fail { throw SyncFailure.http(500, "x") } },
            erase: {}, changed: { shown.append($0) })
        await controller.refresh()
        XCTAssertEqual(controller.view.items.count, 1); XCTAssertTrue(controller.view.learning)
        await controller.setLearning(false)
        XCTAssertEqual(patches, ["off"]); XCTAssertTrue(controller.view.learning)
        XCTAssertNotEqual(controller.view.status, "배우기를 멈췄어요"); XCTAssertFalse(controller.view.error.isEmpty)
        fail = false
        await controller.setLearning(false)
        XCTAssertEqual(patches, ["off", "off"]); XCTAssertFalse(controller.view.learning)
        XCTAssertEqual(controller.view.status, "배우기를 멈췄어요"); XCTAssertEqual(controller.view.error, "")
        XCTAssertEqual(controller.view.items.count, 1)
    }

    @MainActor func test_req_0442_items_empty_only_after_delete_succeeds_and_failure_shows_error() async throws {
        var deletes = 0, fail = true
        let controller = TendenciesController(load: { .init(items: [.init(id: "tone", title: "말투", value: "편하게")], learning: true) },
            update: { _ in }, erase: { deletes += 1; if fail { throw SyncFailure.http(500, "x") } }, changed: { _ in })
        await controller.refresh()
        await controller.deleteAll()
        XCTAssertEqual(deletes, 1); XCTAssertEqual(controller.view.items.count, 1)
        XCTAssertFalse(controller.view.error.isEmpty); XCTAssertNotEqual(controller.view.status, "모두 지웠어요")
        fail = false
        await controller.deleteAll()
        XCTAssertEqual(deletes, 2); XCTAssertTrue(controller.view.items.isEmpty)
        XCTAssertEqual(controller.view.status, "모두 지웠어요"); XCTAssertEqual(controller.view.emptyMessage, "아직 배운 것이 없어요")
    }

    @MainActor func test_req_0441_correcting_length_and_tone_patches_the_chosen_code_and_shows_it_only_after_success() async throws {
        var bodies: [[String: String]] = [], fail = true
        let profile = TendencyProfile(response: learned)
        let controller = TendenciesController(load: { profile },
            update: { patch in bodies.append(patch.body); if fail { throw SyncFailure.http(500, "x") } }, erase: {}, changed: { _ in })
        await controller.refresh()
        XCTAssertEqual(controller.view.items.map(\.code), ["short", "casual", ""])
        await controller.correct("length", to: "long")
        XCTAssertEqual(bodies, [["length": "long"]]); XCTAssertEqual(controller.view.items[0].value, "짧게")
        XCTAssertFalse(controller.view.error.isEmpty); XCTAssertEqual(controller.view.status, "")
        fail = false
        await controller.correct("length", to: "long")
        XCTAssertEqual(controller.view.items[0].value, "길게"); XCTAssertEqual(controller.view.items[0].code, "long")
        XCTAssertEqual(controller.view.status, "답 길이를 고쳤어요: 길게"); XCTAssertEqual(controller.view.error, "")
        await controller.correct("tone", to: "polite")
        XCTAssertEqual(bodies.last, ["tone": "polite"]); XCTAssertEqual(controller.view.items[1].value, "정중하게")
        XCTAssertEqual(controller.view.items.map(\.title), ["답 길이", "말투", "질문 비율"])
        // An unknown code, an axis that cannot be corrected, or the same code sends nothing.
        await controller.correct("tone", to: "galactic"); await controller.correct("question_ratio", to: "long"); await controller.correct("tone", to: "polite")
        XCTAssertEqual(bodies.count, 3)
        XCTAssertEqual(TendencyProfile.choices(for: "length").map(\.text), ["짧게", "보통", "길게"])
        XCTAssertEqual(TendencyProfile.choices(for: "tone").map(\.text), ["편하게", "정중하게", "따뜻하게"])
        XCTAssertTrue(TendencyProfile.choices(for: "question_ratio").isEmpty)
    }

    /// Nightly run 49659202758: a tap on an enabled picker ended with nothing saved and no message, because a reload
    /// started between the tap and `correct()`. A correction that arrives while a request is in flight waits for it.
    @MainActor func test_req_0441_a_correction_made_while_a_reload_is_in_flight_is_applied_after_it() async throws {
        var bodies: [[String: String]] = [], hold = false
        var held: CheckedContinuation<Void, Never>?
        let profile = TendencyProfile(response: learned)
        let controller = TendenciesController(load: {
            if hold { hold = false; await withCheckedContinuation { held = $0 } }
            return profile
        }, update: { patch in bodies.append(patch.body) }, erase: {}, changed: { _ in })
        func heldReload() async -> Task<Void, Never> {
            hold = true; held = nil
            let reload = Task { await controller.refresh() }
            while held == nil { await Task.yield() }
            return reload
        }
        await controller.refresh()
        let reload = await heldReload()
        XCTAssertTrue(controller.view.busy)
        // Both items are corrected while the reload is in flight; the second length choice replaces the first,
        // and the tone choice is kept beside it.
        await controller.correct("length", to: "medium")
        await controller.correct("tone", to: "polite")
        await controller.correct("length", to: "long")
        XCTAssertEqual(bodies, [], "Nothing is sent while the reload is in flight.")
        held?.resume(); await reload.value
        XCTAssertEqual(bodies, [["length": "long"], ["tone": "polite"]])
        XCTAssertEqual(controller.view.items.map(\.code), ["long", "polite", ""])
        XCTAssertEqual(controller.view.status, "말투를 고쳤어요: 정중하게"); XCTAssertEqual(controller.view.error, "")
        XCTAssertFalse(controller.view.busy)
        // A held choice that equals the reloaded value sends nothing and does not hold back the next item's choice.
        let again = await heldReload()
        await controller.correct("length", to: "short"); await controller.correct("tone", to: "warm")
        held?.resume(); await again.value
        XCTAssertEqual(bodies.count, 3); XCTAssertEqual(bodies.last, ["tone": "warm"])
        XCTAssertEqual(controller.view.items.map(\.code), ["short", "warm", ""]); XCTAssertFalse(controller.view.busy)
    }

    @MainActor func test_req_0441_a_correction_made_while_everything_is_being_deleted_says_so_and_sends_nothing() async throws {
        var bodies: [[String: String]] = []
        var held: CheckedContinuation<Void, Never>?
        let profile = TendencyProfile(response: learned)
        let controller = TendenciesController(load: { profile },
            update: { patch in bodies.append(patch.body) }, erase: { await withCheckedContinuation { held = $0 } }, changed: { _ in })
        await controller.refresh()
        let delete = Task { await controller.deleteAll() }
        while held == nil { await Task.yield() }
        await controller.correct("length", to: "long")
        held?.resume(); await delete.value
        XCTAssertEqual(bodies, []); XCTAssertTrue(controller.view.items.isEmpty)
        XCTAssertEqual(controller.view.error, "답 길이 항목이 없어요. 다시 불러온 뒤 골라 주세요.")
    }

    @MainActor func test_req_0441_a_learning_choice_made_during_a_reload_is_applied_after_it_and_before_held_corrections() async throws {
        var bodies: [[String: String]] = [], hold = false
        var held: CheckedContinuation<Void, Never>?
        let profile = TendencyProfile(response: learned)
        let controller = TendenciesController(load: {
            if hold { hold = false; await withCheckedContinuation { held = $0 } }
            return profile
        }, update: { patch in bodies.append(patch.body) }, erase: {}, changed: { _ in })
        await controller.refresh()
        XCTAssertTrue(controller.view.learning)
        hold = true
        let reload = Task { await controller.refresh() }
        while held == nil { await Task.yield() }
        // The member corrects the length, then turns learning off, then off again, while the reload is in flight.
        await controller.correct("length", to: "long")
        await controller.setLearning(true); await controller.setLearning(false)
        XCTAssertEqual(bodies, [], "Nothing is sent while the reload is in flight.")
        held?.resume(); await reload.value
        XCTAssertEqual(bodies, [["learning": "off"], ["length": "long"]], "The newest learning choice goes first, then the correction.")
        XCTAssertFalse(controller.view.learning); XCTAssertEqual(controller.view.items.first?.code, "long")
        XCTAssertEqual(controller.view.error, ""); XCTAssertFalse(controller.view.busy)
    }

    @MainActor func test_req_0442_delete_all_pressed_during_a_reload_sends_nothing_and_says_so() async throws {
        var deletes = 0
        var held: CheckedContinuation<Void, Never>?
        var hold = false
        let profile = TendencyProfile(response: learned)
        let controller = TendenciesController(load: {
            if hold { hold = false; await withCheckedContinuation { held = $0 } }
            return profile
        }, update: { _ in }, erase: { deletes += 1 }, changed: { _ in })
        await controller.refresh()
        hold = true
        let reload = Task { await controller.refresh() }
        while held == nil { await Task.yield() }
        await controller.deleteAll()
        XCTAssertEqual(controller.view.error, "아직 이전 작업 중이라 지우지 않았어요. 잠시 뒤 다시 눌러 주세요.")
        held?.resume(); await reload.value
        XCTAssertEqual(deletes, 0, "A delete is never held and run later.")
        XCTAssertEqual(controller.view.items.count, 3); XCTAssertNotEqual(controller.view.status, "모두 지웠어요")
        XCTAssertEqual(controller.view.error, "아직 이전 작업 중이라 지우지 않았어요. 잠시 뒤 다시 눌러 주세요.")
    }

    /// Review g159: a held learning-off that fails must not be hidden by the held correction after it.
    @MainActor func test_req_0441_a_failed_held_learning_choice_stops_the_rest_and_stays_in_view() async throws {
        var bodies: [[String: String]] = [], hold = false, failLearning = true
        var held: CheckedContinuation<Void, Never>?
        let profile = TendencyProfile(response: learned)
        let controller = TendenciesController(load: {
            if hold { hold = false; await withCheckedContinuation { held = $0 } }
            return profile
        }, update: { patch in
            bodies.append(patch.body)
            if failLearning, patch.learning != nil { throw SyncFailure.http(500, "x") }
        }, erase: {}, changed: { _ in })
        await controller.refresh()
        hold = true
        let reload = Task { await controller.refresh() }
        while held == nil { await Task.yield() }
        await controller.setLearning(false)
        await controller.correct("length", to: "long")
        held?.resume(); await reload.value
        XCTAssertEqual(bodies, [["learning": "off"]], "After the failed learning change nothing more is sent.")
        XCTAssertTrue(controller.view.learning, "Learning still shows as on.")
        XCTAssertEqual(controller.view.items.first?.code, "short"); XCTAssertEqual(controller.view.status, "")
        let kept = "배우기 멈춤이 저장됐는지 확인하지 못했어요. 지금 상태를 확인하고 다시 시도해 주세요. 나머지 변경은 저장하지 않았어요. 다시 골라 주세요."
        XCTAssertEqual(controller.view.error, kept)
        // A reload the member did not ask for does not clear it; the member's next change does.
        await controller.refresh()
        XCTAssertEqual(controller.view.error, kept)
        failLearning = false
        await controller.setLearning(false)
        XCTAssertEqual(controller.view.error, ""); XCTAssertFalse(controller.view.learning)
        XCTAssertEqual(controller.view.status, "배우기를 멈췄어요")
    }

    @MainActor func test_req_0441_a_held_correction_for_a_missing_item_stops_the_rest_and_stays_in_view() async throws {
        var bodies: [[String: String]] = []
        var held: CheckedContinuation<Void, Never>?
        let profile = TendencyProfile(response: learned)
        let controller = TendenciesController(load: { profile },
            update: { patch in bodies.append(patch.body) }, erase: { await withCheckedContinuation { held = $0 } }, changed: { _ in })
        await controller.refresh()
        let delete = Task { await controller.deleteAll() }
        while held == nil { await Task.yield() }
        await controller.correct("length", to: "long"); await controller.correct("tone", to: "polite")
        held?.resume(); await delete.value
        XCTAssertEqual(bodies, [])
        let kept = "답 길이 항목이 없어요. 다시 불러온 뒤 골라 주세요. 나머지 변경은 저장하지 않았어요. 다시 골라 주세요."
        XCTAssertEqual(controller.view.error, kept)
        await controller.refresh()
        XCTAssertEqual(controller.view.error, kept, "A reload alone does not clear it.")
        XCTAssertEqual(controller.view.items.count, 3)
    }

    /// Review g160: a failed reload is shown beside a kept action error, never in its place, and a later good reload
    /// leaves the action error as it was.
    @MainActor func test_req_0441_a_failed_reload_after_a_failed_change_shows_both_errors() async throws {
        var failLoad = false
        let controller = TendenciesController(load: {
            if failLoad { throw SyncFailure.http(503, "x") }
            return .init(items: [.init(id: "length", title: "답 길이", value: "짧게")], learning: true)
        }, update: { _ in throw SyncFailure.http(500, "x") }, erase: {}, changed: { _ in })
        await controller.refresh()
        await controller.setLearning(false)
        let action = "배우기 멈춤이 저장됐는지 확인하지 못했어요. 지금 상태를 확인하고 다시 시도해 주세요."
        XCTAssertEqual(controller.view.error, action)
        failLoad = true
        await controller.refresh()
        XCTAssertEqual(controller.view.error, action + "\n배운 것을 불러오지 못했어요. 잠시 뒤 다시 시도해 주세요.")
        failLoad = false
        await controller.refresh()
        XCTAssertEqual(controller.view.error, action)
    }

    /// Review g160: the change can reach the Service and its answer still fail. The error then names only what failed;
    /// the next reload shows the stored state, and nothing on screen claims learning is still on.
    @MainActor func test_req_0441_a_change_saved_despite_a_failed_answer_shows_the_reloaded_state() async throws {
        var serverLearning = true
        let controller = TendenciesController(load: {
            .init(items: [.init(id: "length", title: "답 길이", value: "짧게")], learning: serverLearning)
        }, update: { patch in
            if patch.learning == "off" { serverLearning = false }
            throw SyncFailure.http(504, "x")
        }, erase: {}, changed: { _ in })
        await controller.refresh()
        await controller.setLearning(false)
        XCTAssertTrue(controller.view.learning, "Until a reload, the switch shows the last loaded state.")
        await controller.refresh()
        XCTAssertFalse(controller.view.learning, "The reload shows learning off, as the Service stored it.")
        XCTAssertEqual(controller.view.error, "배우기 멈춤이 저장됐는지 확인하지 못했어요. 지금 상태를 확인하고 다시 시도해 주세요.")
        XCTAssertFalse(controller.view.error.contains("켜져"))
    }

    // TC-0767
    @MainActor func testHeldCorrectionPreservesLaterDeleteRefusal() async throws {
        var bodies: [[String: String]] = [], deletes = 0, hold = false
        var held: CheckedContinuation<Void, Never>?
        var profile = TendencyProfile(response: learned)
        profile.items[0] = TendencyProfile.item("length", code: "medium")!
        let controller = TendenciesController(load: {
            if hold { hold = false; await withCheckedContinuation { held = $0 } }
            return profile
        }, update: { patch in bodies.append(patch.body) }, erase: { deletes += 1 }, changed: { _ in })
        await controller.refresh()
        hold = true
        let reload = Task { await controller.refresh() }
        while held == nil { await Task.yield() }
        await controller.correct("length", to: "short")
        await controller.deleteAll()
        let refusal = "아직 이전 작업 중이라 지우지 않았어요. 잠시 뒤 다시 눌러 주세요."
        XCTAssertEqual(controller.view.error, refusal)
        held?.resume(); await reload.value
        XCTAssertEqual(bodies, [["length": "short"]]); XCTAssertEqual(controller.view.items.first?.code, "short")
        XCTAssertEqual(controller.view.error, refusal); XCTAssertEqual(deletes, 0)
    }

    // TC-0806
    @MainActor func test_tc_0806_held_correction_that_succeeds_clears_the_earlier_failed_learning_error() async throws {
        var bodies: [[String: String]] = [], hold = false
        var held: CheckedContinuation<Void, Never>?
        var profile = TendencyProfile(response: learned)
        profile.items[0] = TendencyProfile.item("length", code: "medium")!
        let controller = TendenciesController(load: {
            if hold { hold = false; await withCheckedContinuation { held = $0 } }
            return profile
        }, update: { patch in
            bodies.append(patch.body)
            if patch.learning != nil { throw SyncFailure.http(500, "x") }
        }, erase: {}, changed: { _ in })
        await controller.refresh()
        await controller.setLearning(false)
        XCTAssertEqual(controller.view.error, "배우기 멈춤이 저장됐는지 확인하지 못했어요. 지금 상태를 확인하고 다시 시도해 주세요.")
        hold = true
        let reload = Task { await controller.refresh() }
        while held == nil { await Task.yield() }
        await controller.correct("length", to: "short")
        held?.resume(); await reload.value
        XCTAssertEqual(bodies, [["learning": "off"], ["length": "short"]])
        XCTAssertEqual(controller.view.status, "답 길이를 고쳤어요: 짧게")
        XCTAssertEqual(controller.view.error, "")
    }

    // TC-0807
    @MainActor func test_tc_0807_delete_refusal_shown_while_a_correction_waited_stays_after_it_succeeds() async throws {
        var bodies: [[String: String]] = [], deletes = 0, hold = false
        var held: CheckedContinuation<Void, Never>?
        var profile = TendencyProfile(response: learned)
        profile.items[0] = TendencyProfile.item("length", code: "medium")!
        let controller = TendenciesController(load: {
            if hold { hold = false; await withCheckedContinuation { held = $0 } }
            return profile
        }, update: { patch in bodies.append(patch.body) }, erase: { deletes += 1 }, changed: { _ in })
        await controller.refresh()
        hold = true
        let reload = Task { await controller.refresh() }
        while held == nil { await Task.yield() }
        await controller.correct("length", to: "short")
        await controller.deleteAll()
        held?.resume(); await reload.value
        XCTAssertEqual(bodies, [["length": "short"]]); XCTAssertEqual(deletes, 0)
        XCTAssertTrue(controller.view.error.contains("아직 이전 작업 중이라 지우지 않았어요"))
    }

    // TC-0768
    @MainActor func test_tc_0768_failed_learning_and_correction_say_they_could_not_confirm_and_keep_values() async throws {
        var profile = TendencyProfile(response: learned)
        profile.items[0] = TendencyProfile.item("length", code: "medium")!
        let controller = TendenciesController(load: { profile }, update: { _ in throw SyncFailure.http(500, "x") }, erase: {}, changed: { _ in })
        await controller.refresh()
        await controller.setLearning(false)
        XCTAssertTrue(controller.view.error.contains("확인하지 못했어요")); XCTAssertTrue(controller.view.learning)
        await controller.correct("length", to: "short")
        XCTAssertTrue(controller.view.error.contains("확인하지 못했어요")); XCTAssertFalse(controller.view.error.contains("저장하지 못했어요"))
        XCTAssertEqual(controller.view.items.first?.code, "medium")
    }

    // TC-0769
    @MainActor func test_tc_0769_failed_delete_says_it_could_not_confirm_and_keeps_items() async throws {
        let controller = TendenciesController(load: { TendencyProfile(response: self.learned) }, update: { _ in },
            erase: { throw SyncFailure.http(500, "x") }, changed: { _ in })
        await controller.refresh()
        await controller.deleteAll()
        XCTAssertTrue(controller.view.error.contains("확인하지 못했어요")); XCTAssertFalse(controller.view.error.contains("지우지 못했어요"))
        XCTAssertEqual(controller.view.items.count, 3)
    }

    // TC-0770
    @MainActor func test_tc_0770_first_failed_held_request_drops_the_rest_with_unsent_wording() async throws {
        var bodies: [[String: String]] = [], hold = false
        var held: CheckedContinuation<Void, Never>?
        let profile = TendencyProfile(response: learned)
        let controller = TendenciesController(load: {
            if hold { hold = false; await withCheckedContinuation { held = $0 } }
            return profile
        }, update: { patch in bodies.append(patch.body); throw SyncFailure.http(500, "x") }, erase: {}, changed: { _ in })
        await controller.refresh()
        hold = true
        let reload = Task { await controller.refresh() }
        while held == nil { await Task.yield() }
        await controller.setLearning(false); await controller.correct("tone", to: "polite"); await controller.correct("length", to: "long")
        held?.resume(); await reload.value
        XCTAssertEqual(bodies, [["learning": "off"]])
        XCTAssertTrue(controller.view.error.contains("확인하지 못했어요"))
        XCTAssertTrue(controller.view.error.hasSuffix("나머지 변경은 저장하지 않았어요. 다시 골라 주세요."))
    }

    // TC-0771
    @MainActor func test_tc_0771_held_choices_are_sent_learning_first_then_in_the_order_chosen() async throws {
        var bodies: [[String: String]] = [], hold = false
        var held: CheckedContinuation<Void, Never>?
        let profile = TendencyProfile(response: learned)
        let controller = TendenciesController(load: {
            if hold { hold = false; await withCheckedContinuation { held = $0 } }
            return profile
        }, update: { patch in bodies.append(patch.body) }, erase: {}, changed: { _ in })
        await controller.refresh()
        hold = true
        let reload = Task { await controller.refresh() }
        while held == nil { await Task.yield() }
        await controller.correct("length", to: "long"); await controller.setLearning(false); await controller.correct("tone", to: "polite")
        held?.resume(); await reload.value
        XCTAssertEqual(bodies, [["learning": "off"], ["length": "long"], ["tone": "polite"]])
    }

    // TC-0772
    @MainActor func test_tc_0772_failed_answer_after_saving_shows_new_wording_and_reloaded_server_state() async throws {
        var serverLength = "medium"
        let controller = TendenciesController(load: {
            .init(items: [TendencyProfile.item("length", code: serverLength)!], learning: true)
        }, update: { patch in
            if let length = patch.length { serverLength = length }
            throw SyncFailure.http(504, "x")
        }, erase: {}, changed: { _ in })
        await controller.refresh()
        await controller.correct("length", to: "short")
        XCTAssertEqual(controller.view.items.first?.code, "medium")
        XCTAssertTrue(controller.view.error.contains("확인하지 못했어요"))
        await controller.refresh()
        XCTAssertEqual(controller.view.items.first?.code, "short"); XCTAssertEqual(controller.view.items.first?.value, "짧게")
        XCTAssertTrue(controller.view.error.contains("확인하지 못했어요"))
    }

    @MainActor func test_req_0442_a_failed_delete_after_a_successful_one_shows_the_error_without_the_old_success() async throws {
        var deletes = 0, fail = false
        let controller = TendenciesController(load: { .init(items: [.init(id: "tone", title: "말투", value: "편하게", code: "casual")], learning: true) },
            update: { _ in }, erase: { deletes += 1; if fail { throw SyncFailure.http(500, "x") } }, changed: { _ in })
        await controller.refresh()
        await controller.deleteAll()
        XCTAssertEqual(controller.view.status, "모두 지웠어요"); XCTAssertTrue(controller.view.items.isEmpty)
        fail = true
        await controller.deleteAll()
        XCTAssertEqual(deletes, 2); XCTAssertFalse(controller.view.error.isEmpty)
        XCTAssertEqual(controller.view.status, "", "An earlier '모두 지웠어요' must not sit beside a new failure.")
    }

    @MainActor func test_req_0440_not_ready_read_shows_the_nothing_learned_message() async throws {
        let controller = TendenciesController(load: { .init(items: [], learning: true, notReady: true) }, update: { _ in }, erase: {}, changed: { _ in })
        await controller.refresh()
        XCTAssertTrue(controller.view.items.isEmpty); XCTAssertEqual(controller.view.emptyMessage, "아직 배운 것이 없어요")
        XCTAssertEqual(controller.view.error, "")
    }
    // Reviewer (02ceebbfce3ad2513b1665718b7fe0043ecb02b9, event 23553):
    // apps/studio-native/ios/Tests/StudioCoreTests/TendenciesTests.swift:168: 합성 대화 원문을 포함한 응답을 처리한 뒤 반환된 프로필만 검사하므로 원문이 저장소나 로그에 남는 경우를 이 테스트가 잡지 못한다.
    // TC-0483
    // Scenario review:23553:TC-0483:1
    func testSyntheticConversationTextIsNotRetainedInTendencyProfile() async throws {
        let privateText = "synthetic private conversation phrase"
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        let cache = URLCache(memoryCapacity: 1_000_000, diskCapacity: 1_000_000,
                             diskPath: directory.appendingPathComponent("cache").path)
        let config = URLSessionConfiguration.default
        config.protocolClasses = [TendencyProtocol.self]; config.urlCache = cache
        let session = URLSession(configuration: config)
        let service = ConversationService(session: session, base: URL(string: "https://fixture.invalid")!)
        defer { session.invalidateAndCancel(); cache.removeAllCachedResponses()
            TendencyProtocol.respond = nil; TendencyProtocol.cacheable = false }
        let request = URLRequest(url: URL(string: "https://fixture.invalid/v1/me/tendencies")!)
        // Positive control: this is a working storage sink, not an always-empty spy.
        cache.storeCachedResponse(CachedURLResponse(response: URLResponse(url: request.url!,
            mimeType: "application/json", expectedContentLength: -1, textEncodingName: nil),
            data: Data(privateText.utf8)), for: request)
        XCTAssertEqual(cache.cachedResponse(for: request)?.data, Data(privateText.utf8))
        cache.removeAllCachedResponses()

        // Capture the real process descriptors so print/fputs/NSLog regressions are observable.
        // A file avoids blocking the async GET on a full pipe and is removed after the test.
        let logURL = directory.appendingPathComponent("output.log")
        XCTAssertTrue(FileManager.default.createFile(atPath: logURL.path, contents: nil))
        let log = try FileHandle(forUpdating: logURL)
        defer { try? log.close() }
        fflush(nil)
        let savedOut = dup(STDOUT_FILENO), savedErr = dup(STDERR_FILENO)
        XCTAssertGreaterThanOrEqual(savedOut, 0); XCTAssertGreaterThanOrEqual(savedErr, 0)
        guard savedOut >= 0, savedErr >= 0 else { return XCTFail("Cannot capture process logs") }
        defer { fflush(nil); _ = dup2(savedOut, STDOUT_FILENO); _ = dup2(savedErr, STDERR_FILENO)
            close(savedOut); close(savedErr) }
        XCTAssertGreaterThanOrEqual(dup2(log.fileDescriptor, STDOUT_FILENO), 0)
        XCTAssertGreaterThanOrEqual(dup2(log.fileDescriptor, STDERR_FILENO), 0)
        print("tendency stdout capture control")
        fputs("tendency stderr capture control\n", stderr)

        var requests = 0
        TendencyProtocol.cacheable = true
        TendencyProtocol.respond = { request, _ in
            XCTAssertEqual(request.httpMethod, "GET")
            XCTAssertEqual(request.url?.path, "/v1/me/tendencies")
            requests += 1
            return (200, ["learning": "on", "conversation": privateText,
                "tendencies": ["length": "short", "tone": "casual", "question_ratio": 0.3, "message": privateText]])
        }
        let profile = try await service.tendencies(token: "synthetic-access")
        XCTAssertEqual(requests, 1)
        XCTAssertEqual(profile.items.map(\.title), ["답 길이", "말투", "질문 비율"])
        XCTAssertEqual(profile.items.map(\.value), ["짧게", "편하게", "30%"])
        XCTAssertFalse(String(reflecting: profile).contains(privateText))
        XCTAssertNil(cache.cachedResponse(for: request))
        XCTAssertEqual(cache.currentMemoryUsage, 0)
        XCTAssertEqual(cache.currentDiskUsage, 0)
        XCTAssertFalse(String(reflecting: UserDefaults.standard.dictionaryRepresentation()).contains(privateText))
        fflush(nil)
        try log.synchronize()
        let output = try String(contentsOf: logURL, encoding: .utf8)
        XCTAssertTrue(output.contains("tendency stdout capture control"))
        XCTAssertTrue(output.contains("tendency stderr capture control"))
        XCTAssertFalse(output.contains(privateText), "GET must not log conversation text")

    }

}
