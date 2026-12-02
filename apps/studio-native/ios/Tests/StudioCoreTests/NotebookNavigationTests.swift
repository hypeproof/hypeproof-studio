import XCTest
@testable import StudioCore

final class NotebookNavigationTests: XCTestCase {
    func test_tc_0112_four_controls_fit_a_320pt_width_without_intersecting() {
        let frames = NotebookNavigationLayout.frames(width: 320)
        XCTAssertEqual(Set(frames.keys), Set(NotebookNavigationLayout.Control.allCases))
        for (control, frame) in frames {
            XCTAssertGreaterThanOrEqual(frame.minX, 0, "\(control)")
            XCTAssertLessThanOrEqual(frame.maxX, 320, "\(control)")
            XCTAssertGreaterThan(frame.width, 0, "\(control)")
        }
        for control in [NotebookNavigationLayout.Control.back, .history, .menu] {
            XCTAssertGreaterThanOrEqual(frames[control]!.width, 44)
            XCTAssertGreaterThanOrEqual(frames[control]!.height, 44)
        }
        let all = Array(frames)
        for i in all.indices {
            for j in all.indices where j > i {
                XCTAssertFalse(all[i].value.intersects(all[j].value), "\(all[i].key) overlaps \(all[j].key)")
            }
        }
    }
    func test_tc_0114_voice_is_not_tappable_until_the_menu_is_gone() {
        var state = NotebookVoiceMenuState()
        XCTAssertTrue(state.isDismissed)
        state.menuOpened()
        XCTAssertFalse(state.isDismissed)
        XCTAssertFalse(state.voiceTappable, "An open menu is not a tappable voice surface.")
        state.menuBeganDismissing()
        XCTAssertFalse(state.isDismissed, "A menu that is still animating away is not dismissed.")
        XCTAssertFalse(state.voiceTappable)
        state.menuFinishedDismissing()
        XCTAssertTrue(state.isDismissed)
        XCTAssertTrue(state.voiceTappable)
    }
}
