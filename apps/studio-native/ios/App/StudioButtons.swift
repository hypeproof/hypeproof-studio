import SwiftUI

/// The rectangle of the HP Studio mark: the top right corner is cut, the others are almost square.
struct CutShape: InsettableShape {
    var cut: CGFloat = StudioToken.cutButton
    var corner: CGFloat = StudioToken.corner
    var inset: CGFloat = 0
    func path(in rect: CGRect) -> Path {
        let box = rect.insetBy(dx: inset, dy: inset)
        let depth = min(max(cut, 0), box.width / 2, box.height / 2), radius = min(corner, box.width / 2, box.height / 2)
        var path = Path()
        path.move(to: CGPoint(x: box.minX + radius, y: box.minY))
        path.addLine(to: CGPoint(x: box.maxX - depth, y: box.minY))
        path.addLine(to: CGPoint(x: box.maxX, y: box.minY + depth))
        for (point, next) in [(CGPoint(x: box.maxX, y: box.maxY), CGPoint(x: box.minX, y: box.maxY)),
                              (CGPoint(x: box.minX, y: box.maxY), CGPoint(x: box.minX, y: box.minY)),
                              (CGPoint(x: box.minX, y: box.minY), CGPoint(x: box.minX + radius, y: box.minY))] {
            path.addArc(tangent1End: point, tangent2End: next, radius: radius)
        }
        path.closeSubpath()
        return path
    }
    func inset(by amount: CGFloat) -> CutShape { var shape = self; shape.inset += amount; return shape }
}

/// What a button is for decides how it looks. A screen has at most one primary button.
enum StudioButtonRank { case primary, secondary, quiet, destructive, choice }

struct StudioButtonStyle: ButtonStyle {
    let rank: StudioButtonRank
    var wide = false
    var icon = false
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(rank == .primary || rank == .destructive ? .callout.weight(.bold) : .callout.weight(.semibold))
            .multilineTextAlignment(rank == .choice ? .leading : .center)
            .foregroundStyle(ink)
            .padding(.horizontal, icon ? 0 : (rank == .quiet ? 10 : 16)).padding(.vertical, icon ? 0 : 8)
            .frame(maxWidth: wide ? .infinity : nil)
            // One point more: a height of exactly 44 can come out as 43.99999999999994 on the screen.
            .frame(minWidth: StudioToken.touchTarget + 1, minHeight: StudioToken.touchTarget + 1)
            .background { surface }
            .contentShape(Rectangle())
            .opacity(configuration.isPressed ? 0.7 : 1)
    }
    private var ink: Color {
        // Without a box only the ink can show that a button is off.
        guard enabled else { return StudioToken.secondaryText.opacity(rank == .quiet ? 0.5 : 1) }
        switch rank {
        case .primary: return StudioToken.onPrimary
        case .destructive: return StudioToken.onDestructive
        case .secondary, .choice: return StudioToken.text
        case .quiet: return StudioToken.secondaryText
        }
    }
    @ViewBuilder private var surface: some View {
        switch rank {
        case .quiet: Color.clear
        case .choice: RoundedRectangle(cornerRadius: StudioToken.corner).strokeBorder(StudioToken.outline, lineWidth: 1.5)
        case .primary: CutShape().fill(enabled ? StudioToken.primary : StudioToken.raised)
        case .destructive: CutShape().fill(enabled ? StudioToken.destructive : StudioToken.raised)
        case .secondary: CutShape().fill(StudioToken.raised)
        }
    }
}

extension ButtonStyle where Self == StudioButtonStyle {
    static func studio(_ rank: StudioButtonRank, wide: Bool = false, icon: Bool = false) -> StudioButtonStyle {
        StudioButtonStyle(rank: rank, wide: wide, icon: icon)
    }
}

/// A problem: what happened, and the one button that helps. The words are the caller's.
struct StudioNotice<Action: View>: View {
    let text: String
    let identifier: String
    @ViewBuilder let action: Action
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(StudioToken.warning).accessibilityHidden(true)
                Text(text).foregroundStyle(StudioToken.text).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier(identifier)
            }.font(.callout)
            action
        }
        .padding(14).frame(maxWidth: .infinity, alignment: .leading)
        .background { CutShape(cut: StudioToken.cutMessage).fill(StudioToken.panel).overlay { CutShape(cut: StudioToken.cutMessage).strokeBorder(StudioToken.outline, lineWidth: 1) } }
    }
}

/// The official HP mark (docs/brand/hp-studio/hp-studio-mark.svg, 335 x 303): letters in the text colour, the shard in lime.
struct StudioMark: View {
    private struct Outline: Shape {
        let polygons: [[(CGFloat, CGFloat)]]
        func path(in rect: CGRect) -> Path {
            var path = Path()
            for polygon in polygons {
                path.addLines(polygon.map { CGPoint(x: rect.minX + $0.0 / 335 * rect.width, y: rect.minY + $0.1 / 303 * rect.height) })
                path.closeSubpath()
            }
            return path
        }
    }
    var body: some View {
        ZStack {
            Outline(polygons: [
                [(0, 0), (62, 0), (62, 109), (131, 109), (131, 0), (186, 0), (186, 280), (131, 280), (131, 169), (62, 169), (62, 280), (0, 280)],
                [(186, 0), (284, 0), (335, 51), (335, 124), (218, 188), (218, 134), (281, 101), (281, 57), (186, 57)],
            ]).fill(StudioToken.text)
            Outline(polygons: [[(309, 164), (309, 303), (247, 269), (247, 196)]]).fill(StudioToken.shard)
        }.aspectRatio(335 / 303, contentMode: .fit)
    }
}

extension ToolbarContent {
    /// Toolbar items stand on the canvas without the system's grey capsule.
    @ToolbarContentBuilder func withoutCapsule() -> some ToolbarContent {
        if #available(iOS 26.0, *) { self.sharedBackgroundVisibility(.hidden) } else { self }
    }
}
