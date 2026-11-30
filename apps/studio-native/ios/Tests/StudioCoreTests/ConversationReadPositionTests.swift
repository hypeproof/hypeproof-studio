import XCTest
@testable import StudioCore

final class ConversationReadPositionTests: XCTestCase {
    private func tempDir() throws -> URL {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("readpos-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: dir) }
        return dir
    }

    func test_tc_0049_saved_position_loads_from_new_instance() throws {
        let url = try tempDir().appendingPathComponent("pos.json")
        try ConversationReadPosition(url: url).save("m12")
        XCTAssertEqual(ConversationReadPosition(url: url).load(), "m12")
    }

    func test_tc_0050_save_into_missing_directory_throws() throws {
        let url = try tempDir().appendingPathComponent("missing/deeper/pos.json")
        XCTAssertThrowsError(try ConversationReadPosition(url: url).save("m12"))
        XCTAssertNil(ConversationReadPosition(url: url).load())
    }

    func test_tc_0051_failed_write_keeps_previous_position() throws {
        let dir = try tempDir().appendingPathComponent("sub")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = dir.appendingPathComponent("pos.json")
        let store = ConversationReadPosition(url: url)
        try store.save("m5")
        let saved = try Data(contentsOf: url)
        // Make the next write impossible: the target is moved away and replaced by a directory path.
        try FileManager.default.removeItem(at: dir)
        XCTAssertThrowsError(try store.save("m12"))
        // Restore the earlier file as it was; a failed save must not have touched it.
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try saved.write(to: url)
        XCTAssertEqual(ConversationReadPosition(url: url).load(), "m5")
    }

    func test_tc_0051_failed_write_over_existing_file_leaves_it_intact() throws {
        let dir = try tempDir()
        let url = dir.appendingPathComponent("pos.json")
        try ConversationReadPosition(url: url).save("m5")
        let store = ConversationReadPosition(url: url, write: { _, _ in throw CocoaError(.fileWriteUnknown) })
        XCTAssertThrowsError(try store.save("m12"))
        XCTAssertEqual(ConversationReadPosition(url: url).load(), "m5")
    }

    func test_tc_0052_corrupted_file_loads_nil() throws {
        let url = try tempDir().appendingPathComponent("pos.json")
        try Data("{broken".utf8).write(to: url)
        XCTAssertNil(ConversationReadPosition(url: url).load())
    }

    func test_tc_0053_missing_file_loads_nil_and_creates_nothing() throws {
        let url = try tempDir().appendingPathComponent("pos.json")
        XCTAssertNil(ConversationReadPosition(url: url).load())
        XCTAssertFalse(FileManager.default.fileExists(atPath: url.path))
    }

    func test_tc_0054_store_is_callable_from_studio_core() throws {
        let url = try tempDir().appendingPathComponent("pos.json")
        let store = ConversationReadPosition(url: url)
        try store.save("m1")
        XCTAssertEqual(store.load(), "m1")
    }
}
