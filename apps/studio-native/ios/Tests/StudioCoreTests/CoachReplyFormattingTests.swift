import Foundation
import XCTest
@testable import StudioCore

final class CoachReplyFormattingTests: XCTestCase {
    // TC-0476
    func testInlineBoldAndCode() {
        let result = CoachReplyFormatter.format("**중요**와 `코드`")
        XCTAssertEqual(String(result.characters), "중요와 코드")
        let runs = Array(result.runs)
        XCTAssertTrue(runs.contains { String(result[$0.range].characters) == "중요" && $0.inlinePresentationIntent?.contains(.stronglyEmphasized) == true })
        XCTAssertTrue(runs.contains { String(result[$0.range].characters) == "코드" && $0.inlinePresentationIntent?.contains(.code) == true })
    }

    // TC-0477
    func testMixedListItems() {
        let result = CoachReplyFormatter.format("- 사과\n1. 배")
        XCTAssertEqual(String(result.characters), "• 사과\n1. 배")
        let items = result.runs.filter { $0.coachListItem == true }.map { String(result[$0.range].characters) }
        XCTAssertEqual(items, ["사과", "배"])
    }

    // TC-0478
    func testHeadingRemainsPlainText() {
        let result = CoachReplyFormatter.format("# 제목")
        XCTAssertEqual(String(result.characters), "# 제목")
        XCTAssertTrue(result.runs.allSatisfy { $0.inlinePresentationIntent == nil && $0.coachListItem == nil })
    }

    func testUnsupportedSyntaxKeepsAllText() {
        for input in ["**여러\n줄**", "  - 중첩", "```\n코드\n```", "[이름](https://example.com)"] {
            XCTAssertEqual(String(CoachReplyFormatter.format(input).characters), input)
        }
    }
}
