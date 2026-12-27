import XCTest
@testable import StudioCore

final class ClassStarterQuestionsTests: XCTestCase {
    func test_tc_0701_returning_class_uses_first_two_questions_in_input_order() {
        XCTAssertEqual(ClassStarterQuestions.select(hasClass: true, questions: [
            "분수는 왜 필요한가요?", "분수를 어떻게 더하나요?", "약분은 무엇인가요?"
        ], isFirstLaunch: false), ["분수는 왜 필요한가요?", "분수를 어떻게 더하나요?"])
    }

    func test_tc_0702_first_presentation_puts_capability_before_first_class_question() {
        XCTAssertEqual(ClassStarterQuestions.select(hasClass: true, questions: [
            "분수는 왜 필요한가요?", "분수를 어떻게 더하나요?"
        ], isFirstLaunch: true), ["Studio로 무엇을 할 수 있나요", "분수는 왜 필요한가요?"])
    }

    func test_tc_0703_missing_empty_and_single_question_classes_use_ordered_fallbacks() {
        XCTAssertEqual(ClassStarterQuestions.select(hasClass: false, questions: [], isFirstLaunch: false),
                       ["Studio로 무엇을 할 수 있나요", "오늘 배운 내용을 정리해 주세요"])
        XCTAssertEqual(ClassStarterQuestions.select(hasClass: true, questions: [], isFirstLaunch: false),
                       ["오늘 배운 내용을 정리해 주세요", "Studio로 무엇을 할 수 있나요"])
        XCTAssertEqual(ClassStarterQuestions.select(hasClass: true, questions: ["약분은 무엇인가요?"], isFirstLaunch: false),
                       ["약분은 무엇인가요?", "오늘 배운 내용을 정리해 주세요"])
    }

    func testWhitespaceDuplicatesAndFallbackQuestionsStillProduceExactlyTwoDistinctChips() {
        let capability = "Studio로 무엇을 할 수 있나요"
        let generic = "오늘 배운 내용을 정리해 주세요"
        XCTAssertEqual(ClassStarterQuestions.select(hasClass: true, questions: [
            " 분수는 왜 필요한가요? ", "", "분수는 왜 필요한가요?", "  약분은 무엇인가요?  ", "분수를 어떻게 더하나요?"
        ], isFirstLaunch: false), ["분수는 왜 필요한가요?", "약분은 무엇인가요?"])
        for first in [false, true] {
            XCTAssertEqual(ClassStarterQuestions.select(hasClass: false,
                questions: ["다른 수업 질문"], isFirstLaunch: first), [capability, generic])
            XCTAssertEqual(ClassStarterQuestions.select(hasClass: true,
                questions: [" \n\t", " " + capability + " ", capability], isFirstLaunch: first), [capability, generic])
        }
        XCTAssertEqual(ClassStarterQuestions.select(hasClass: true, questions: [], isFirstLaunch: true), [capability, generic])
        XCTAssertEqual(ClassStarterQuestions.select(hasClass: true, questions: [generic, generic], isFirstLaunch: false),
                       [generic, capability])
        XCTAssertEqual(ClassStarterQuestions.select(hasClass: true, questions: [capability, "약분은 무엇인가요?"], isFirstLaunch: true),
                       [capability, "약분은 무엇인가요?"])
    }
}
