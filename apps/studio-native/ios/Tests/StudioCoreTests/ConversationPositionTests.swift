import XCTest
@testable import StudioCore

final class ConversationPositionTests: XCTestCase {
    private func window(_ prefix: String, _ range: ClosedRange<Int>) -> [SharedMessage] {
        range.map { SharedMessage(id: "\(prefix)\($0)", role: $0 % 2 == 0 ? "assistant" : "user", content: "\(prefix)\($0)", created_at: Double($0)) }
    }

    func test_tc_0102_cached_eighty_message_restore_anchors_on_m80() {
        let anchor = ConversationAnchor(conversation: "personal", messages: window("m", 1...80))
        XCTAssertEqual(anchor.lastMessageID, "m80")
        let decision = ConversationPosition.decide(previous: nil, next: anchor, reading: false, ownSend: false)
        XCTAssertEqual(decision, .showLatest, "A first open must show the last message, not the oldest visible window.")
        XCTAssertEqual(ConversationPosition.decide(previous: nil, next: anchor, reading: true, ownSend: false), .showLatest)
    }

    func test_tc_0103_equal_count_conversation_switch_resets_anchor_to_b30() {
        let a = ConversationAnchor(conversation: "a", messages: window("a", 1...30))
        let b = ConversationAnchor(conversation: "b", messages: window("b", 1...30))
        XCTAssertEqual(a.count, b.count)
        XCTAssertEqual(ConversationPosition.decide(previous: a, next: b, reading: true, ownSend: false), .showLatest)
        XCTAssertEqual(b.lastMessageID, "b30")
        XCTAssertEqual(ConversationPosition.decide(previous: a, next: a, reading: true, ownSend: false), .keep)
    }

    func test_tc_0104_eighty_window_rollover_detects_new_tail_m81_with_equal_count() {
        let before = ConversationAnchor(conversation: "personal", messages: window("m", 1...80))
        let after = ConversationAnchor(conversation: "personal", messages: window("m", 2...81))
        XCTAssertEqual(before.count, after.count)
        XCTAssertEqual(after.lastMessageID, "m81")
        XCTAssertTrue(ConversationPosition.hasNewTail(previous: before, next: after))
        XCTAssertFalse(ConversationPosition.hasNewTail(previous: before, next: before))
        XCTAssertFalse(ConversationPosition.hasNewTail(previous: nil, next: after))
    }

    func test_tc_0105_reading_m10_keeps_position_for_peer_tail_and_follows_own_send() {
        let before = ConversationAnchor(conversation: "personal", messages: window("m", 1...80))
        let peer = ConversationAnchor(conversation: "personal", messages: window("m", 2...81))
        XCTAssertEqual(ConversationPosition.decide(previous: before, next: peer, reading: true, ownSend: false), .keep)
        XCTAssertEqual(ConversationPosition.decide(previous: before, next: peer, reading: true, ownSend: true), .showLatest)
        XCTAssertEqual(ConversationPosition.decide(previous: before, next: peer, reading: false, ownSend: false), .showLatest,
                       "Someone already at the bottom keeps following the tail.")
    }

    /// Replays layout reports (top of the content, its height) in a 450.7 pt viewport, as the view does.
    private struct Replay {
        var state = ConversationPosition.Following(following: true, programmatic: false, scrollPending: false)
        var y = 0.0, height = 325.0, scrolls = 0
        mutating func report(y newY: Double, height newHeight: Double) {
            let result = ConversationPosition.afterLayout(
                state, moved: abs(newY - y) > 0.5, contentChanged: abs(newHeight - height) > 0.5, atLatest: newY + newHeight - 450.7 <= 48)
            y = newY; height = newHeight; state = result.state
            if result.showLatest { state.following = true; state.scrollPending = true }
        }
        /// The queued scroll's turn: it runs only while the reader still follows.
        mutating func turn() {
            guard state.scrollPending else { return }
            state.scrollPending = false
            if state.following { state.programmatic = true; scrolls += 1 }
        }
    }

    func test_new_card_is_shown_when_a_short_list_snaps_back_before_the_queued_scroll() {
        // Nightly run 52035688534: the list stood low after the first answer (188.7 pt), the second card
        // arrived, and the list went back to its top before the scroll to the card ran.
        var list = Replay(y: 188.7, height: 282)
        list.report(y: 188.7, height: 555)
        XCTAssertTrue(list.state.scrollPending)
        list.report(y: 0, height: 555)
        XCTAssertTrue(list.state.following, "Nobody scrolled: the person is still at the latest message.")
        list.turn()
        XCTAssertEqual(list.scrolls, 1, "The queued scroll to the card must run.")
        list.report(y: -104.3, height: 555)
        XCTAssertEqual(list.state, .init(following: true, programmatic: false, scrollPending: false))
    }

    func test_reader_movement_without_a_queued_scroll_still_ends_following() {
        // A scroll without a drag (VoiceOver, the status bar) reports movement at a stable size.
        var list = Replay(y: -400, height: 850)
        list.report(y: -100, height: 850)
        XCTAssertFalse(list.state.following)
        list.report(y: -100, height: 1000)
        XCTAssertFalse(list.state.scrollPending, "New content must not pull a reader away.")
        list.report(y: -549.3, height: 1000)
        XCTAssertTrue(list.state.following, "Back at the latest message, following starts again.")
    }

    func test_a_drag_during_the_queued_turn_cancels_the_scroll() {
        var list = Replay(y: 0, height: 325)
        list.report(y: 0, height: 555)
        list.state.following = false // the drag handler
        list.report(y: 40, height: 555)
        list.turn()
        XCTAssertEqual(list.scrolls, 0)
        XCTAssertFalse(list.state.following)
    }

    func test_the_apps_own_scroll_is_repeated_when_content_grows_under_it() {
        var list = Replay(y: 0, height: 325)
        list.report(y: 0, height: 555); list.turn()
        XCTAssertTrue(list.state.programmatic)
        list.report(y: 0, height: 700)
        XCTAssertTrue(list.state.scrollPending)
        list.turn(); list.report(y: -249.3, height: 700)
        XCTAssertEqual(list.scrolls, 2)
        XCTAssertFalse(list.state.programmatic)
    }
}
