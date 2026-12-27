import Foundation

/// Ordered class input is supplied by the caller; selection never fetches or sends anything.
public enum ClassStarterQuestions {
    public static let capability = "Studio로 무엇을 할 수 있나요"
    public static let generic = "오늘 배운 내용을 정리해 주세요"

    public static func select(hasClass: Bool, questions: [String], isFirstLaunch: Bool) -> [String] {
        guard hasClass else { return [capability, generic] }
        // A present but sparse class keeps its questions first, then the generic
        // question. Only first presentation (or no class) leads with capability.
        let candidates = (isFirstLaunch ? [capability] : []) + questions + [generic, capability]
        var selected: [String] = []
        for candidate in candidates {
            let question = candidate.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !question.isEmpty, !selected.contains(question) else { continue }
            selected.append(question)
            if selected.count == 2 { break }
        }
        return selected
    }
}
