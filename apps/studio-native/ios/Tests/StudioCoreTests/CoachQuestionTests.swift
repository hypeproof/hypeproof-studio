import Foundation
import XCTest
@testable import StudioCore

final class CoachQuestionTests: XCTestCase {
    private struct Case: Decodable { let text: String; let question: String? }
    func testTheWaitingQuestionIsFoundLikeOnAndroid() throws {
        let native = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let cases = try JSONDecoder().decode([Case].self, from: Data(contentsOf: native.appendingPathComponent("tests/fixtures/coach-questions.json")))
        XCTAssertGreaterThan(cases.count, 10)
        for item in cases {
            let characters = Array(item.text)
            XCTAssertEqual(CoachQuestion.range(in: item.text).map { String(characters[$0]) }, item.question, item.text)
        }
    }
}
