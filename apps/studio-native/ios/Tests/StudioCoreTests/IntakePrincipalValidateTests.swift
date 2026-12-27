import XCTest
@testable import StudioCore

final class IntakePrincipalValidateTests: XCTestCase {
    private let origin = "https://a.example"
    private let now = Date(timeIntervalSince1970: 1_800_000_000)
    private let goodId = "lab-0123abcd-0123-0123-0123-0123456789ab"

    private func principal(id: String? = nil, endpoint: String? = nil, offset: TimeInterval = 100) -> IntakePrincipal {
        IntakePrincipal(id: id ?? goodId, endpoint: endpoint ?? origin + "/mcp", expiresAt: now.addingTimeInterval(offset))
    }

    private func assertInvalid(_ p: IntakePrincipal, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertThrowsError(try p.validate(origin: origin, now: now), file: file, line: line) { error in
            XCTAssertEqual(error as? IntakeFailure, IntakeFailure.invalidResponse, file: file, line: line)
        }
    }

    private func assertValid(_ p: IntakePrincipal, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertNoThrow(try p.validate(origin: origin, now: now), file: file, line: line)
    }

    func test_tc_0071_remaining_lifetime_boundary_28860_passes_28861_rejected() {
        assertValid(principal(offset: 28860))
        assertInvalid(principal(offset: 28861))
    }

    func test_tc_0072_expires_at_must_be_strictly_after_now() {
        assertInvalid(principal(offset: 0))
        assertValid(principal(offset: 1))
    }

    func test_tc_0073_endpoint_must_equal_origin_plus_mcp() {
        assertValid(principal(endpoint: "https://a.example/mcp"))
        assertInvalid(principal(endpoint: "https://a.example/mcp/"))
        assertInvalid(principal(endpoint: "https://b.example/mcp"))
    }

    func test_tc_0074_id_must_match_lab_uuid_like_format() {
        assertValid(principal(id: "lab-0123abcd-0123-0123-0123-0123456789ab"))
        assertInvalid(principal(id: "lab-0123abcd-0123-0123-0123-0123456789a"))
        assertInvalid(principal(id: "0123abcd-0123-0123-0123-0123456789ab"))
    }
}
