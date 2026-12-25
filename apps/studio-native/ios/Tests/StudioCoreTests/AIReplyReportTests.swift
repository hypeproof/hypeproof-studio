import XCTest
@testable import StudioCore

/// Reporting one AI reply starts the existing feedback draft with the reply quoted.
@MainActor final class AIReplyReportTests: XCTestCase {
    func testReportQuotesTheReplyAndKeepsAnExistingDraft() {
        var saved: [ProductFeedback] = []
        let controller = ProductFeedbackController(load: { ProductFeedback() }, save: { saved.append($0) }, send: { _ in XCTFail("Reporting does not send by itself"); return (Data(), 500) })
        controller.startAIReplyReport("  틀린 답변이에요.  ")
        XCTAssertEqual(controller.value.text, "[AI 답변 신고]\n신고한 답변:\n\"틀린 답변이에요.\"\n\n신고 이유: ")
        controller.startAIReplyReport("틀린 답변이에요.")
        XCTAssertEqual(saved.count, 1, "The same reply is not added twice")
        controller.edit(text: "내 의견", contact: "")
        controller.startAIReplyReport("두 번째 답변")
        XCTAssertTrue(controller.value.text.hasPrefix("내 의견\n\n[AI 답변 신고]"))
    }
    func testLongReplyIsCutSoTheReportFitsTheFormLimit() throws {
        let draft = ProductFeedback.aiReplyReportDraft(reply: String(repeating: "가", count: 4000))
        XCTAssertLessThanOrEqual(draft.utf16.count, 3100)
        XCTAssertTrue(draft.contains("…"))
        var feedback = ProductFeedback(); feedback.text = draft
        XCTAssertNoThrow(try feedback.request(version: "test", os: "iOS"))
    }
}
