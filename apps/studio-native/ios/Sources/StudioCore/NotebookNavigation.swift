import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// Horizontal slots of the notebook's one native navigation bar. The toolbar
/// buttons size themselves from `minimumTarget`, and the title is bounded to
/// the space the three controls leave free, so none can cover another.
public enum NotebookNavigationLayout {
    public enum Control: CaseIterable, Hashable { case title, back, history, menu }
    public static let minimumTarget: CGFloat = 44
    public static let backWidth: CGFloat = 88
    public static let margin: CGFloat = 8
    public static let gap: CGFloat = 8

    public static func frames(width: CGFloat) -> [Control: CGRect] {
        let h = minimumTarget
        let back = CGRect(x: margin, y: 0, width: backWidth, height: h)
        let menu = CGRect(x: width - margin - minimumTarget, y: 0, width: minimumTarget, height: h)
        let history = CGRect(x: menu.minX - gap - minimumTarget, y: 0, width: minimumTarget, height: h)
        let side = max(back.maxX, width - history.minX) + gap
        let title = CGRect(x: side, y: 0, width: max(0, width - 2 * side), height: h)
        return [.title: title, .back: back, .history: history, .menu: menu]
    }
}

/// Whether the settings menu has fully gone. SwiftUI clears a sheet's binding
/// when dismissal begins, while the sheet is still animating away; only its
/// `onDismiss` means the menu is no longer present.
public struct NotebookVoiceMenuState: Equatable {
    private enum Phase { case dismissed, open, dismissing }
    private var phase: Phase = .dismissed
    public init() {}
    public var isDismissed: Bool { phase == .dismissed }
    public var voiceTappable: Bool { isDismissed }
    public mutating func menuOpened() { phase = .open }
    public mutating func menuBeganDismissing() { if phase == .open { phase = .dismissing } }
    public mutating func menuFinishedDismissing() { phase = .dismissed }
}
