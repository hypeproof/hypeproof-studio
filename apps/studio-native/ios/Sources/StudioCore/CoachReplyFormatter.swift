import Foundation

public enum CoachListItemAttribute: AttributedStringKey {
    public typealias Value = Bool
    public static let name = "studio.coachListItem"
}

public extension AttributeScopes {
    struct CoachAttributes: AttributeScope {
        public let coachListItem: CoachListItemAttribute
    }
    var coach: CoachAttributes.Type { CoachAttributes.self }
}

public extension AttributeDynamicLookup {
    subscript<T: AttributedStringKey>(dynamicMember keyPath: KeyPath<AttributeScopes.CoachAttributes, T>) -> T { self[T.self] }
}

public enum CoachReplyFormatter {
    public static func format(_ source: String) -> AttributedString {
        var result = AttributedString()
        var inCodeBlock = false
        for (index, line) in source.components(separatedBy: "\n").enumerated() {
            if index > 0 { result.append(AttributedString("\n")) }
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if trimmed.hasPrefix("```") || trimmed.hasPrefix("~~~") {
                inCodeBlock.toggle()
                result.append(AttributedString(line))
                continue
            }
            if inCodeBlock || line.hasPrefix(" ") || line.hasPrefix("\t") || trimmed.hasPrefix("#") || line.contains("](") {
                result.append(AttributedString(line))
                continue
            }
            var content = line
            var prefix = ""
            if line.hasPrefix("- ") {
                prefix = "• "
                content = String(line.dropFirst(2))
            } else if let match = line.range(of: #"^[0-9]+\. "#, options: .regularExpression) {
                prefix = String(line[match])
                content = String(line[match.upperBound...])
            }
            result.append(AttributedString(prefix))
            // Unmatched delimiters, including bold spanning lines, remain literal.
            let boldCount = content.components(separatedBy: "**").count - 1
            let codeCount = content.filter { $0 == "`" }.count
            // Plain replies keep their exact characters without parser attributes.
            // Include escapes, entities and link delimiters to preserve inline syntax.
            let hasInlineMarkdown = content.contains { "*_`~\\[<&".contains($0) }
            var text = AttributedString(content)
            if hasInlineMarkdown && boldCount % 2 == 0 && codeCount % 2 == 0 {
                text = (try? AttributedString(markdown: content, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(content)
            }
            if !prefix.isEmpty { text.coachListItem = true }
            result.append(text)
        }
        return result
    }
}
