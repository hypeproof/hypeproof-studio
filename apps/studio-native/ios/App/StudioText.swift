import SwiftUI

/// The lime piece of the mark, standing after a question like a cursor: it is the person's turn.
private enum Shard {
    static func text(size: CGFloat) -> Text {
        let height = size * 0.84, width = height * 62 / 139
        let image = UIGraphicsImageRenderer(size: CGSize(width: width, height: height)).image { _ in
            let path = UIBezierPath()
            path.move(to: CGPoint(x: width, y: 0)); path.addLine(to: CGPoint(x: width, y: height))
            path.addLine(to: CGPoint(x: 0, y: height * 105 / 139)); path.addLine(to: CGPoint(x: 0, y: height * 32 / 139))
            path.close(); path.fill()
        }.withRenderingMode(.alwaysTemplate)
        // The joiner and the narrow no-break space keep the shard on the line of the last word.
        let gap = Text(verbatim: "\u{2060}\u{202F}").font(.system(size: size * 0.6))
        return Text("\(gap)\(Text(Image(uiImage: image)).foregroundStyle(StudioToken.shard).baselineOffset(-size * 0.1))")
    }
}

private func questionFont(_ size: CGFloat) -> Font { .system(size: size, weight: .heavy) }

/// A question in the largest type of the screen. While the person writes, an opening question makes room for the words.
struct StudioQuestionText: View {
    let text: String
    var opening = false
    var writing = false
    @ScaledMetric(relativeTo: .largeTitle) private var openingSize = StudioToken.textOpening
    @ScaledMetric(relativeTo: .title) private var questionSize = StudioToken.textQuestion
    var body: some View {
        let large = opening && !writing && text.count <= CoachQuestion.longestOpening
        let size = min(large ? openingSize : questionSize, StudioToken.textLargest)
        Text("\(Text(verbatim: text).font(questionFont(size)).tracking(-size * 0.03))\(Shard.text(size: size))")
            .lineSpacing(large ? 0 : 3).fixedSize(horizontal: false, vertical: true)
            .accessibilityLabel(text)
            // Large letters carry more empty space on their left: take it out, so that they stand on the edge of the small text.
            .padding(.leading, -size * 0.035)
    }
}

/// What Studio said. The question that waits for an answer stands on its own line in large type; the words do not change.
struct StudioReplyText: View {
    let reply: AttributedString
    let waiting: Bool
    @ScaledMetric(relativeTo: .title) private var questionSize = StudioToken.textQuestion
    var body: some View {
        content.font(.body).lineSpacing(6)
    }
    private var content: Text {
        let characters = reply.characters
        guard waiting, let range = CoachQuestion.range(in: String(characters)),
              let start = characters.index(characters.startIndex, offsetBy: range.lowerBound, limitedBy: characters.endIndex),
              let end = characters.index(start, offsetBy: range.count, limitedBy: characters.endIndex) else { return Text(reply) }
        let size = min(questionSize, StudioToken.textLargest)
        var before = characters.startIndex..<start, after = end..<characters.endIndex
        while !before.isEmpty, characters[characters.index(before: before.upperBound)].isWhitespace {
            before = before.lowerBound..<characters.index(before: before.upperBound)
        }
        while !after.isEmpty, characters[after.lowerBound].isWhitespace {
            after = characters.index(after: after.lowerBound)..<after.upperBound
        }
        // The second, small line break is the space between the body text and the question.
        let gap = Text("\(Text(verbatim: "\n"))\(Text(verbatim: "\n").font(.system(size: 8)))")
        let question = Text("\(Text(AttributedString(reply[start..<end])).font(questionFont(size)).tracking(-size * 0.03))\(Shard.text(size: size))")
        let lead = before.isEmpty ? Text(verbatim: "") : Text("\(Text(AttributedString(reply[before])))\(gap)")
        let rest = after.isEmpty ? Text(verbatim: "") : Text("\(gap)\(Text(AttributedString(reply[after])))")
        return Text("\(lead)\(question)\(rest)")
    }
}

/// An answer choice is never wider than `width`, so the start of the next one always shows that the row can be moved.
struct AtMost: Layout {
    let width: CGFloat
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        guard let view = subviews.first else { return .zero }
        let ideal = view.sizeThatFits(.unspecified)
        return ideal.width <= width ? ideal : view.sizeThatFits(ProposedViewSize(width: width, height: nil))
    }
    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        subviews.first?.place(at: bounds.origin, proposal: ProposedViewSize(bounds.size))
    }
}
