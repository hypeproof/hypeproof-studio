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
