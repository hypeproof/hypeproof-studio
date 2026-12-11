import XCTest
@testable import StudioCore

final class AIProviderConsentTests: XCTestCase {
    func testOnlyTheCurrentVersionCountsAsConsent() {
        XCTAssertTrue(AIProviderConsent.granted(AIProviderConsent.version))
        XCTAssertFalse(AIProviderConsent.granted(nil))
        XCTAssertFalse(AIProviderConsent.granted(""))
        XCTAssertFalse(AIProviderConsent.granted("2026-01-01"))
    }

    func testEveryMeasuredProviderIsNamed() {
        let names = AIProviderConsent.providers.map(\.name).joined(separator: " ")
        for provider in ["Anthropic", "TypeSafe", "OpenAI"] { XCTAssertTrue(names.contains(provider), provider) }
    }
}
