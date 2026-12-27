import XCTest
@testable import StudioCore
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

private final class StoreStub: URLProtocol {
    static var bodies: [Data] = []
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        var data = request.httpBody ?? Data()
        if data.isEmpty, let stream = request.httpBodyStream {
            stream.open(); defer { stream.close() }
            var buffer = [UInt8](repeating: 0, count: 4096)
            while stream.hasBytesAvailable {
                let count = stream.read(&buffer, maxLength: buffer.count)
                if count <= 0 { break }; data.append(contentsOf: buffer.prefix(count))
            }
        }
        Self.bodies.append(data)
        client?.urlProtocol(self, didFailWithError: URLError(.networkConnectionLost))
    }
    override func stopLoading() {}
}

final class ReflectionStoreTests: XCTestCase {
    private func directory() throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("reflection-store-" + UUID().uuidString)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }
    private let v1 = """
    {"version":1,"projects":[{"id":"p1","title":"관찰","messages":[{"id":"m1","role":"user","content":"안내판 관찰"}],"revisions":[{"revision":1,"text":"횡단보도 관찰","confirmedAt":0,"author":"user"}],"draft":"","intentDraft":"","updatedAt":0},{"id":"p2","title":"다른 기록","messages":[{"id":"m2","role":"user","content":"버스 정류장 글씨"}],"revisions":[],"draft":"","intentDraft":"","updatedAt":0}]}
    """

    // TC-1030
    func test_tc_1030_store_opens_v1_unchanged_and_keeps_notes_and_failed_save_edit_across_restart() throws {
        let dir = try directory(); let file = dir.appendingPathComponent("studio-notebook-v1.json")
        let original = Data(v1.utf8); try original.write(to: file)
        var store = ReflectionStore(file: file)
        XCTAssertFalse(store.readOnly)
        XCTAssertEqual(try Data(contentsOf: file), original, "Opening must not touch the v1 bytes.")
        // A saved note.
        store.select("p1")
        try store.update { $0.reflection = ["observation": "메모N"] }
        // A later edit 'A' whose save fails: the notebook path becomes a directory.
        let saved = try Data(contentsOf: file)
        try FileManager.default.removeItem(at: file)
        try FileManager.default.createDirectory(at: file, withIntermediateDirectories: false)
        store.setEdit("p1:reflection:learning", "A")
        XCTAssertThrowsError(try store.persist(store.visibleNotebook))
        XCTAssertEqual(store.visibleNotebook.projects[0].reflection?["learning"], "A")
        XCTAssertTrue(store.hasUnsavedEdits)
        // Restart: disk is back, edit 'A' is still listed with the failed-save state.
        try FileManager.default.removeItem(at: file); try saved.write(to: file)
        store = ReflectionStore(file: file)
        XCTAssertEqual(store.visibleNotebook.projects[0].reflection?["learning"], "A")
        XCTAssertEqual(store.visibleNotebook.projects[0].reflection?["observation"], "메모N")
        XCTAssertTrue(store.hasUnsavedEdits, "The failed-save marker survives restart.")
        XCTAssertNil(store.notebook.projects[0].reflection?["learning"], "The disk copy still holds the older bytes.")
        // Export keeps both, and a later successful save clears the marker.
        let exported = try Notebook.decode(store.visibleNotebook.encode())
        XCTAssertEqual(exported.projects[0].reflection?["learning"], "A")
        XCTAssertEqual(exported.projects[0].messages.first?.content, "안내판 관찰")
        try store.persist(store.visibleNotebook)
        XCTAssertFalse(store.hasUnsavedEdits)
        store = ReflectionStore(file: file)
        XCTAssertFalse(store.hasUnsavedEdits)
        XCTAssertEqual(store.notebook.projects[0].reflection?["learning"], "A")
    }

    // TC-1039
    func test_tc_1039_pending_edit_restores_after_restart_and_is_excluded_from_backup() throws {
        let dir = try directory(); let file = dir.appendingPathComponent("studio-notebook-v1.json")
        try Data(v1.utf8).write(to: file)
        var store = ReflectionStore(file: file)
        store.setEdit("p1:reflection:learning", "메모")
        XCTAssertFalse(store.pendingWriteFailed)
        let pending = dir.appendingPathComponent("studio-notebook-pending-v1.json")
        XCTAssertTrue(FileManager.default.fileExists(atPath: pending.path))
#if canImport(Darwin)
        let values = try pending.resourceValues(forKeys: [.isExcludedFromBackupKey])
        XCTAssertEqual(values.isExcludedFromBackup, true)
#endif
        store = ReflectionStore(file: file)
        XCTAssertEqual(store.visibleNotebook.projects[0].reflection?["learning"], "메모")
    }

    // TC-1040
    func test_tc_1040_pending_write_failure_is_reported_and_clears_after_a_later_write() throws {
        let dir = try directory(); let file = dir.appendingPathComponent("studio-notebook-v1.json")
        try Data(v1.utf8).write(to: file)
        let store = ReflectionStore(file: file)
        let pending = dir.appendingPathComponent("studio-notebook-pending-v1.json")
        try FileManager.default.createDirectory(at: pending.appendingPathComponent("x"), withIntermediateDirectories: true)
        store.setEdit("p1:note", "메모")
        XCTAssertTrue(store.pendingWriteFailed)
        try FileManager.default.removeItem(at: pending)
        store.setEdit("p1:other", "다른 메모")
        XCTAssertFalse(store.pendingWriteFailed)
        // A failed delete after a successful save is reported; a missing file is not a failure.
        try FileManager.default.createDirectory(at: pending.appendingPathComponent("x"), withIntermediateDirectories: true)
        try store.persist(store.notebook)
        XCTAssertFalse(store.pendingWriteFailed, "removing a directory tree succeeds")
        store.clearEdit("p1:none")
        XCTAssertFalse(store.pendingWriteFailed)
    }

    // TC-1041
    func test_tc_1041_unusable_storage_folder_makes_store_read_only() throws {
        let dir = try directory()
        let blocker = dir.appendingPathComponent("blocker"); try Data("x".utf8).write(to: blocker)
        let store = ReflectionStore(file: blocker.appendingPathComponent("sub").appendingPathComponent("studio-notebook-v1.json"))
        XCTAssertTrue(store.readOnly)
        XCTAssertThrowsError(try store.persist(Notebook()))
        let good = ReflectionStore(file: dir.appendingPathComponent("new").appendingPathComponent("studio-notebook-v1.json"))
        XCTAssertFalse(good.readOnly)
    }

    // Drives the real store with a note written for a record that is not the first one.
    func test_note_on_non_first_record_survives_restart_and_stays_out_of_context_and_intent() throws {
        let dir = try directory(); let file = dir.appendingPathComponent("studio-notebook-v1.json")
        try Data(v1.utf8).write(to: file)
        var store = ReflectionStore(file: file)
        store.select("p2")
        store.setEdit("p2:reflection:observation", "메모N")
        try store.update { $0.reflection = ($0.reflection ?? [:]).merging(["observation": "메모N"]) { $1 } }
        store = ReflectionStore(file: file)
        XCTAssertEqual(store.active, "p1", "The first record opens after a restart.")
        XCTAssertEqual(store.notebook.projects[1].reflection?["observation"], "메모N")
        XCTAssertNil(store.notebook.projects[0].reflection)
        XCTAssertTrue(store.notebook.projects[1].matches("메모N"))
        XCTAssertFalse(store.notebook.projects[1].conversation().description.contains("메모N"))
        XCTAssertEqual(store.notebook.projects[1].revisions.count, 0)
        XCTAssertEqual(store.notebook.projects[0].revisions.map(\.text), ["횡단보도 관찰"])
    }

    // TC-1032
    func test_tc_1032_switching_project_hides_other_record_resends_nothing_and_open_record_search_works() async throws {
        let dir = try directory(); let file = dir.appendingPathComponent("studio-notebook-v1.json")
        try Data(v1.utf8).write(to: file)
        let store = ReflectionStore(file: file)
        store.select("p1")
        store.setEdit("p1:draft", "A만의 저장 안 된 글")
        StoreStub.bodies = []
        let config = URLSessionConfiguration.ephemeral; config.protocolClasses = [StoreStub.self]
        let service = StudioService(session: URLSession(configuration: config), base: URL(string: "https://fixture.invalid")!)
        let grant = try JSONDecoder().decode(Grant.self, from: Data(#"{"code":"synthetic","expires_at":99999999999999}"#.utf8))
        do { _ = try await service.reply(project: try XCTUnwrap(store.project), grant: grant); XCTFail("The connection was cut") } catch {}
        XCTAssertEqual(StoreStub.bodies.count, 1)
        // Open-record search stays inside the open record.
        XCTAssertTrue(try XCTUnwrap(store.project).matches("관찰"))
        XCTAssertFalse(try XCTUnwrap(store.project).matches("버스"))
        store.select("p2")
        XCTAssertEqual(store.active, "p2")
        let shown = try XCTUnwrap(store.project)
        XCTAssertFalse(String(describing: shown).contains("A만의"))
        XCTAssertFalse(shown.messages.contains { $0.content.contains("안내판") })
        XCTAssertTrue(shown.matches("버스"))
        XCTAssertFalse(shown.matches("안내판"))
        XCTAssertFalse(shown.matches("A만의"))
        XCTAssertEqual(StoreStub.bodies.count, 1, "Switching must not resend the interrupted request.")
        // The My records search still searches every record.
        XCTAssertEqual(store.visibleNotebook.projects.filter { $0.matches("안내판") }.map(\.id), ["p1"])
        XCTAssertEqual(store.visibleNotebook.projects.filter { $0.matches("버스") }.map(\.id), ["p2"])
    }
}
