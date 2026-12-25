import XCTest
@testable import StudioCore

final class ConversationApplyBoundaryTests: XCTestCase {
    private func event(_ seq: Int, id: String? = nil, role: String = "user", content: String = "x") -> String {
        #"{"seq":\#(seq),"client_event_id":"e\#(seq)","message":{"id":"\#(id ?? "m\(seq)")","role":"\#(role)","content":"\#(content)","created_at":1}}"#
    }
    private func page(_ events: [String], cursor: Int) throws -> ConversationPage {
        let text = #"{"events":[\#(events.joined(separator: ","))],"cursor":\#(cursor),"has_more":false}"#
        return try JSONDecoder().decode(ConversationPage.self, from: Data(text.utf8))
    }
    private func seeded(cursor: Int = 5) throws -> ConversationCache {
        var cache = ConversationCache()
        try cache.apply(page([event(cursor, id: "seed", content: "기존 기록")], cursor: cursor))
        return cache
    }
    private func assertRejected(_ cache: inout ConversationCache, _ value: ConversationPage, file: StaticString = #filePath, line: UInt = #line) {
        let before = cache.messages, cursor = cache.cursor
        do { try cache.apply(value); XCTFail("expected rejection", file: file, line: line) }
        catch let error as SyncFailure {
            if case .invalidResponse = error {} else { XCTFail("wrong failure \(error)", file: file, line: line) }
        } catch { XCTFail("wrong error \(error)", file: file, line: line) }
        XCTAssertEqual(cache.messages, before, file: file, line: line)
        XCTAssertEqual(cache.cursor, cursor, file: file, line: line)
    }

    func test_tc_0081_page_of_100_events_applies_and_101_is_rejected() throws {
        var cache = ConversationCache()
        try cache.apply(page((1...100).map { event($0) }, cursor: 100))
        XCTAssertEqual(cache.messages.count, 100); XCTAssertEqual(cache.cursor, 100)
        assertRejected(&cache, try page((101...201).map { event($0) }, cursor: 201))
        XCTAssertEqual(cache.messages.count, 100)
    }

    func test_tc_0082_message_of_32000_utf16_units_applies_and_32001_is_rejected() throws {
        var cache = try seeded()
        try cache.apply(page([event(6, id: "long", content: String(repeating: "a", count: 32000))], cursor: 6))
        XCTAssertEqual(cache.messages.last?.content.utf16.count, 32000); XCTAssertEqual(cache.cursor, 6)
        assertRejected(&cache, try page([event(7, id: "too-long", content: String(repeating: "a", count: 32001))], cursor: 7))
    }

    func test_tc_0083_event_seq_must_exceed_current_cursor() throws {
        var cache = try seeded(cursor: 5)
        assertRejected(&cache, try page([event(5, id: "same")], cursor: 5))
        assertRejected(&cache, try page([event(4, id: "older")], cursor: 5))
        assertRejected(&cache, try page([event(7, id: "a"), event(7, id: "b")], cursor: 7))
        try cache.apply(page([event(6, id: "next")], cursor: 6))
        XCTAssertEqual(cache.cursor, 6); XCTAssertEqual(cache.messages.last?.id, "next")
    }

    func test_tc_0084_page_cursor_must_match_last_seq_and_not_go_backwards() throws {
        var cache = try seeded(cursor: 5)
        assertRejected(&cache, try page([event(6, id: "n")], cursor: 7))
        assertRejected(&cache, try page([], cursor: 4))
        try cache.apply(page([event(6, id: "n")], cursor: 6))
        XCTAssertEqual(cache.cursor, 6)
    }

    func test_tc_0085_repeated_id_replaces_message_in_place() throws {
        var cache = ConversationCache()
        try cache.apply(page([event(1, id: "a", content: "첫째"), event(2, id: "b", content: "둘째")], cursor: 2))
        try cache.apply(page([event(3, id: "a", content: "바뀐 첫째")], cursor: 3))
        XCTAssertEqual(cache.messages.count, 2)
        XCTAssertEqual(cache.messages[0].id, "a"); XCTAssertEqual(cache.messages[0].content, "바뀐 첫째")
        XCTAssertEqual(cache.messages[1].id, "b"); XCTAssertEqual(cache.cursor, 3)
    }

    func test_tc_0086_unknown_role_and_empty_id_are_rejected() throws {
        var cache = try seeded(cursor: 5)
        assertRejected(&cache, try page([event(6, id: "s", role: "system")], cursor: 6))
        assertRejected(&cache, try page([event(6, id: "")], cursor: 6))
    }
}
