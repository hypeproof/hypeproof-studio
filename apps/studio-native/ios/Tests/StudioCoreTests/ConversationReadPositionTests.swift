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

    /// Sets POSIX permissions and restores owner rwx at teardown so the temp dir can be removed.
    private func setPermissions(_ mode: Int, of url: URL) throws {
        try FileManager.default.setAttributes([.posixPermissions: mode], ofItemAtPath: url.path)
        addTeardownBlock { try? FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: url.path) }
    }

    func test_tc_0051_failed_write_keeps_previous_position() throws {
        let dir = try tempDir()
        let url = dir.appendingPathComponent("pos.json")
        let store = ConversationReadPosition(url: url)
        try store.save("m5")
        let before = try Data(contentsOf: url)
        // The m5 file stays in place; only its directory becomes read-only, so the real
        // atomic write of m12 (temp file + rename in that directory) fails on the file system.
        try setPermissions(0o500, of: dir)
        XCTAssertThrowsError(try store.save("m12"))
        XCTAssertEqual(try Data(contentsOf: url), before)
        XCTAssertEqual(ConversationReadPosition(url: url).load(), "m5")
    }

    func test_tc_0051_failed_write_over_existing_file_leaves_it_intact() throws {
        let dir = try tempDir()
        let url = dir.appendingPathComponent("pos.json")
        try ConversationReadPosition(url: url).save("m5")
        let before = try Data(contentsOf: url)
        // The m5 file itself and its directory are read-only; the default store's real write fails.
        try setPermissions(0o400, of: url)
        try setPermissions(0o500, of: dir)
        XCTAssertThrowsError(try ConversationReadPosition(url: url).save("m12"))
        XCTAssertEqual(try Data(contentsOf: url), before)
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
