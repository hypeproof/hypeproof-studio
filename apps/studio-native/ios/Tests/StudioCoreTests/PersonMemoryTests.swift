import XCTest
@testable import StudioCore
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

private final class MemoryProtocol: URLProtocol {
    static var respond: ((URLRequest) throws -> (Int, [String: Any]))?
    static var cacheable = false
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        do {
            let (code, object) = try Self.respond!(request)
            let headers = ["Content-Type": "application/json", "Cache-Control": Self.cacheable ? "max-age=3600" : "no-store"]
            client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: code, httpVersion: nil, headerFields: headers)!, cacheStoragePolicy: Self.cacheable ? .allowed : .notAllowed)
            client?.urlProtocol(self, didLoad: try JSONSerialization.data(withJSONObject: object)); client?.urlProtocolDidFinishLoading(self)
        } catch { client?.urlProtocol(self, didFailWithError: error) }
    }
    override func stopLoading() {}
    static func body(_ request: URLRequest) throws -> [String: Any] {
        var data = request.httpBody ?? Data()
        if let stream = request.httpBodyStream {
            stream.open(); defer { stream.close() }; var buffer = [UInt8](repeating: 0, count: 4096)
            while stream.hasBytesAvailable { let n = stream.read(&buffer, maxLength: buffer.count); if n <= 0 { break }; data.append(contentsOf: buffer.prefix(n)) }
        }
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }
}

final class PersonMemoryTests: XCTestCase {
    static func payload(_ ids: [String] = ["mem-1", "mem-2"], enabled: Bool = true) -> [String: Any] {
        ["schema": "hps-person-memory/1", "settings": ["enabled": enabled],
         "items": ids.map { ["id": $0, "own_words": "내 말 \($0)", "ai_summary": "해석 \($0)"] }]
    }
    private let account = MemberApprovalIdentity(accountID: "A", sessionID: "session-A")
    private func service(cache: URLCache? = nil) -> (ConversationService, URLSession) {
        let config = URLSessionConfiguration.default; config.protocolClasses = [MemoryProtocol.self]; config.urlCache = cache
        let session = URLSession(configuration: config)
        return (ConversationService(session: session, base: URL(string: "https://fixture.invalid")!), session)
    }
    override func tearDown() { MemoryProtocol.respond = nil; MemoryProtocol.cacheable = false }

    func testClientSeparatesOwnWordsFromInterpretationAndSendsTheThreeWrites() async throws {
        let (service, session) = service(); defer { session.invalidateAndCancel() }
        var calls: [String] = [], settingsBody: [String: Any]?
        MemoryProtocol.respond = { request in
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer fixture-access")
            calls.append(request.httpMethod! + " " + request.url!.path)
            if request.httpMethod == "GET" { return (200, Self.payload()) }
            if request.httpMethod == "PUT" { settingsBody = try MemoryProtocol.body(request) }
            return (200, ["ok": true])
        }
        let memory = try await service.personMemory(token: "fixture-access")
        XCTAssertEqual(memory.items.map(\.id), ["mem-1", "mem-2"])
        XCTAssertEqual(memory.items[0].ownWords, "내 말 mem-1"); XCTAssertEqual(memory.items[0].interpretation, "해석 mem-1")
        XCTAssertTrue(memory.enabled)
        try await service.deletePersonMemoryItem("mem-1", token: "fixture-access")
        try await service.deleteAllPersonMemory(token: "fixture-access")
        try await service.setPersonMemoryEnabled(false, token: "fixture-access")
        XCTAssertEqual(calls, ["GET /v1/me/memory", "DELETE /v1/me/memory/items/mem-1", "DELETE /v1/me/memory", "PUT /v1/me/memory/settings"])
        XCTAssertEqual(settingsBody as? [String: Bool], ["enabled": false])
    }

    func testClientRefusesAnItemIdThatCouldChangeThePathAndAnAnswerThatIsNotOk() async throws {
        let (service, session) = service(); defer { session.invalidateAndCancel() }
        var requests = 0
        MemoryProtocol.respond = { _ in requests += 1; return (200, ["ok": false]) }
        do { try await service.deletePersonMemoryItem("../settings", token: "t"); XCTFail("path traversal id") } catch {}
        XCTAssertEqual(requests, 0)
        do { try await service.deleteAllPersonMemory(token: "t"); XCTFail("ok:false is not a success") } catch {}
        MemoryProtocol.respond = { _ in (200, ["schema": "other/1", "settings": ["enabled": true], "items": []]) }
        do { _ = try await service.personMemory(token: "t"); XCTFail("unknown schema") } catch {}
    }

    func testMemoryReplyIsNotStoredInTheURLCache() async throws {
        let cache = URLCache(memoryCapacity: 1_000_000, diskCapacity: 0)
        let (service, session) = service(cache: cache); defer { session.invalidateAndCancel() }
        MemoryProtocol.cacheable = true
        MemoryProtocol.respond = { _ in (200, Self.payload()) }
        _ = try await service.personMemory(token: "fixture-access")
        XCTAssertEqual(cache.currentMemoryUsage, 0)
        XCTAssertNil(cache.cachedResponse(for: URLRequest(url: URL(string: "https://fixture.invalid/v1/me/memory")!)))
    }

    @MainActor private func controller(_ ids: [String] = ["mem-1", "mem-2"], delete: @escaping (String) async throws -> Void) -> PersonMemoryController {
        PersonMemoryController(identity: { self.account }, load: { _ in
            try JSONDecoder().decode(PersonMemory.self, from: JSONSerialization.data(withJSONObject: Self.payload(ids)))
        }, deleteItem: { _, id in try await delete(id) }, deleteAll: { _ in try await delete("*") }, setEnabled: { _, _ in }, changed: { _ in })
    }

    @MainActor func testItemStaysInTheListUntilTheServiceAnswersThenLeavesWithTheNotice() async throws {
        var release: CheckedContinuation<Void, Never>?
        let controller = controller { _ in await withCheckedContinuation { release = $0 } }
        await controller.refresh()
        XCTAssertEqual(controller.view.items.map(\.id), ["mem-1", "mem-2"])
        let task = Task { await controller.delete("mem-1") }
        while release == nil { await Task.yield() }
        XCTAssertEqual(controller.view.items.map(\.id), ["mem-1", "mem-2"]); XCTAssertTrue(controller.view.busy)
        release?.resume(); await task.value
        XCTAssertEqual(controller.view.items.map(\.id), ["mem-2"]); XCTAssertFalse(controller.view.busy)
        XCTAssertEqual(controller.view.message, "지웠어요. 이 내용은 질문에 다시 쓰지 않아요"); XCTAssertEqual(controller.view.error, "")
    }

    @MainActor func testFailedDeleteKeepsTheItemShowsTheErrorAndRetrySucceeds() async throws {
        var fail = true, attempts: [String] = []
        let controller = controller { id in attempts.append(id); if fail { throw URLError(.networkConnectionLost) } }
        await controller.refresh()
        await controller.delete("mem-1")
        XCTAssertEqual(controller.view.items.map(\.id), ["mem-1", "mem-2"])
        XCTAssertEqual(controller.view.error, "지우지 못했어요. 항목은 그대로 남아 있어요. 다시 시도해 주세요.")
        XCTAssertNotEqual(controller.view.message, PersonMemoryController.erased); XCTAssertFalse(controller.view.busy)
        fail = false; await controller.delete("mem-1")
        XCTAssertEqual(attempts, ["mem-1", "mem-1"])
        XCTAssertEqual(controller.view.items.map(\.id), ["mem-2"]); XCTAssertEqual(controller.view.error, "")
        XCTAssertEqual(controller.view.message, PersonMemoryController.erased)
    }

    @MainActor func testStopRememberingChangesTheSettingOnlyAfterTheServiceAnswers() async throws {
        var sent: [Bool] = [], fail = true
        let controller = PersonMemoryController(identity: { self.account }, load: { _ in
            try JSONDecoder().decode(PersonMemory.self, from: JSONSerialization.data(withJSONObject: Self.payload()))
        }, deleteItem: { _, _ in }, deleteAll: { _ in }, setEnabled: { _, value in sent.append(value); if fail { throw URLError(.timedOut) } }, changed: { _ in })
        await controller.refresh(); await controller.stopRemembering()
        XCTAssertTrue(controller.view.enabled); XCTAssertFalse(controller.view.error.isEmpty)
        fail = false; await controller.stopRemembering()
        XCTAssertEqual(sent, [false, false]); XCTAssertFalse(controller.view.enabled); XCTAssertEqual(controller.view.error, "")
    }

    @MainActor func testDeleteAllEmptiesTheListOnlyAfterSuccess() async throws {
        var fail = true
        let controller = controller { id in XCTAssertEqual(id, "*"); if fail { throw URLError(.timedOut) } }
        await controller.refresh(); await controller.deleteAll()
        XCTAssertEqual(controller.view.items.count, 2); XCTAssertFalse(controller.view.error.isEmpty)
        fail = false; await controller.deleteAll()
        XCTAssertTrue(controller.view.items.isEmpty); XCTAssertEqual(controller.view.message, "모두 " + PersonMemoryController.erased)
    }
}
