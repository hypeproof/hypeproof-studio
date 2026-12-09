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
}
