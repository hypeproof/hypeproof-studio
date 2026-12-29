import Foundation

/// Finds the question that waits for an answer in what Studio said. Only the look depends on it: the words never change.
/// The same rules are in StudioText.java; both are tested with tests/fixtures/coach-questions.json.
public enum CoachQuestion {
    /// A longer sentence stays body text: in large type it would fill the screen.
    public static let longest = 90
    /// A longer opening question is shown in the size of a question in a conversation.
    public static let longestOpening = 40

    private static let closing: [Character: Character] = ["\"": "\"", "“": "”", "‘": "’", "「": "」", "『": "』", "«": "»"]

    /// Character offsets of the last question sentence outside code, lists, headings and quotes.
    public static func range(in text: String) -> Range<Int>? {
        var found: Range<Int>?, offset = 0, inCode = false, quotes: [Character] = []
        for line in text.split(separator: "\n", omittingEmptySubsequences: false) {
            let characters = Array(line)
            defer { offset += characters.count + 1 }
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if trimmed.hasPrefix("```") || trimmed.hasPrefix("~~~") { inCode.toggle(); continue }
            // A quotation can run over several lines, but not over an empty one.
            if trimmed.isEmpty { quotes = [] }
            if inCode || line.range(of: #"^(\s|#|•|[-*] |[0-9]+[.)] )"#, options: .regularExpression) != nil { continue }
            var start = 0
            for (position, character) in characters.enumerated() {
                if character == quotes.last { quotes.removeLast() }
                else if let close = closing[character] { quotes.append(close) }
                // An emoji right behind the mark belongs to the sentence.
                var index = position
                while ".!?？。…".contains(character), index + 1 < characters.count, isSymbol(characters[index + 1]) { index += 1 }
                let ends = index + 1 == characters.count || characters[index + 1].isWhitespace
                guard ends, quotes.isEmpty, ".!?？。…".contains(character) else { continue }
                if "?？".contains(character), index + 1 - start <= longest { found = offset + start ..< offset + index + 1 }
                start = index + 1
                while start < characters.count, characters[start].isWhitespace { start += 1 }
            }
        }
        return found
    }

    private static func isSymbol(_ character: Character) -> Bool {
        character.unicodeScalars.allSatisfy {
            // Skin tones are named one by one: the category they belong to also holds the backtick.
            $0.properties.generalCategory == .otherSymbol || (0x1F3FB...0x1F3FF).contains($0.value) || $0.value == 0xFE0F || $0.value == 0x200D
        }
    }
}
