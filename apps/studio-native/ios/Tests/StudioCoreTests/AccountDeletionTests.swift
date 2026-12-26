import XCTest
@testable import StudioCore
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

private final class DeletionProtocol: URLProtocol {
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
            client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: code, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: try JSONSerialization.data(withJSONObject: result)); client?.urlProtocolDidFinishLoading(self)
        } catch { client?.urlProtocol(self, didFailWithError: error) }
    }
    override func stopLoading() {}
}

/// The words after a deletion that the Service did not confirm.
final class AccountDeletionFailureTests: XCTestCase {
    private let kept = "계정을 삭제하지 못했어요. 인터넷을 확인하고 다시 시도해 주세요. 계정은 그대로예요."
    private let unknown = "계정이 삭제됐는지 확인하지 못했어요. 인터넷을 확인하고, 아직 로그인되어 있으면 다시 눌러 주세요."
    func testOnlyAClearRefusalSaysThatTheAccountIsStillThere() {
        for status in [400, 403, 404, 409, 429] {
            XCTAssertEqual(AccountDeletionFailure.message(requestSent: true, error: SyncFailure.http(status, "refused")), kept, "\(status)")
        }
        for status in [401, 408, 500, 502, 503, 504, 524] {
            XCTAssertEqual(AccountDeletionFailure.message(requestSent: true, error: SyncFailure.http(status, "")), unknown, "\(status)")
        }
        for error in [URLError(.timedOut), URLError(.networkConnectionLost), SyncFailure.invalidResponse, CancellationError()] as [Error] {
            XCTAssertEqual(AccountDeletionFailure.message(requestSent: true, error: error), unknown)
        }
    }
    func test_tc_0983_sent_or_unsent_decides_between_unknown_and_kept_words() {
        XCTAssertEqual(AccountDeletionFailure.message(requestSent: false, error: URLError(.notConnectedToInternet)), kept)
        XCTAssertTrue(kept.hasSuffix("계정은 그대로예요."))
        XCTAssertEqual(AccountDeletionFailure.message(requestSent: true, error: URLError(.notConnectedToInternet)), unknown)
        XCTAssertEqual(AccountDeletionFailure.message(requestSent: true, error: SyncFailure.http(500, "")), unknown)
        XCTAssertTrue(unknown.hasPrefix("계정이 삭제됐는지 확인하지 못했어요"))
    }
    func testARequestThatNeverWentOutDeletedNothing() {
        for error in [URLError(.notConnectedToInternet), SyncFailure.http(401, "account_required"), SyncFailure.http(503, "")] as [Error] {
            XCTAssertEqual(AccountDeletionFailure.message(requestSent: false, error: error), kept)
        }
    }
}

/// App Store 5.1.1(v): the app deletes the account itself, through the Service's DELETE /v1/me.
final class AccountDeletionTests: XCTestCase {
    func testDeleteAccountSendsConfirmedBearerDeleteAndNeedsServerOK() async throws {
        let config = URLSessionConfiguration.ephemeral; config.protocolClasses = [DeletionProtocol.self]
        let session = URLSession(configuration: config); defer { session.invalidateAndCancel(); DeletionProtocol.respond = nil }
        let service = ConversationService(session: session, base: URL(string: "https://fixture.invalid")!)
        var seen: [String] = [], reply: (Int, [String: Any]) = (200, ["ok": true])
        DeletionProtocol.respond = { request, body in
            XCTAssertEqual(request.httpMethod, "DELETE"); XCTAssertEqual(request.url?.path, "/v1/me")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer synthetic-access")
            XCTAssertNil(request.value(forHTTPHeaderField: "Cookie"))
            XCTAssertEqual(body as NSDictionary, ["confirmation": "DELETE"] as NSDictionary)
            seen.append(request.httpMethod! + " " + request.url!.path); return reply
        }
        try await service.deleteAccount("synthetic-access")
        reply = (200, ["ok": false])
        do { try await service.deleteAccount("synthetic-access"); XCTFail("A response without ok:true is not a deletion") } catch SyncFailure.invalidResponse {}
        reply = (401, ["error": "authentication_required"])
        do { try await service.deleteAccount("synthetic-access"); XCTFail("A refused deletion must throw") } catch SyncFailure.http(let status, let code) { XCTAssertEqual(status, 401); XCTAssertEqual(code, "authentication_required") }
        XCTAssertEqual(seen, ["DELETE /v1/me", "DELETE /v1/me", "DELETE /v1/me"])
    }
}
