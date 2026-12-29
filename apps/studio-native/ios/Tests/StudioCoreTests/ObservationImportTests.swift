import XCTest
@testable import StudioCore

private final class FlakyTransport: ObservationUploadTransport {
    var calls: [String] = []
    var failFirst = true
    func upload(_ item: PendingObservationUpload) async throws -> String {
        calls.append(item.id)
        if failFirst { failFirst = false; throw StudioError.message("interrupted at 40%") }
        return "obs-" + item.id
    }
}

private let photos = (1...3).map { ObservationMaterial(id: "P\($0)", name: "photo\($0).jpg", bytes: 1_000) }

@MainActor
final class ObservationImportTests: XCTestCase {
    // TC-1087
    func test_tc_1087_denied_and_cancelled_pick_keep_draft_and_add_nothing() {
        var state = ObservationImportState(draft: "삼각형 넓이")
        state.apply(.permissionDenied)
        XCTAssertEqual(state.draft, "삼각형 넓이"); XCTAssertEqual(state.attachments.count, 0)
        state.apply(.cancelled)
        XCTAssertEqual(state.draft, "삼각형 넓이"); XCTAssertEqual(state.attachments.count, 0)
    }

    // TC-1088
    func test_tc_1088_editing_extracted_text_keeps_original_and_layers_are_distinct() {
        var layers = ObservationLayers(original: "원본 사진 글자", extractedText: "abc", aiInterpretation: "삼각형으로 보여요")
        layers.editExtractedText("abd")
        XCTAssertEqual(layers.original, "원본 사진 글자")
        XCTAssertEqual(layers.extractedText, "abd")
        XCTAssertEqual(layers.aiInterpretation, "삼각형으로 보여요")
        XCTAssertEqual(layers.label(.aiInterpretation), "AI 해석")
        let labels = ObservationLayer.allCases.map { layers.label($0) }
        let descriptions = ObservationLayer.allCases.map { layers.accessibilityDescription($0) }
        XCTAssertEqual(Set(labels).count, 3)
        XCTAssertEqual(Set(descriptions).count, 3)
    }

    // TC-1089
    func test_tc_1089_send_list_has_only_what_was_chosen() {
        var state = ObservationImportState(draft: "")
        state.chooseProject("A")
        XCTAssertTrue(state.sendList.isEmpty); XCTAssertFalse(state.canSend)
        state.apply(.picked(photos[1]))
        XCTAssertEqual(state.sendList, [photos[1]]); XCTAssertTrue(state.canSend)
    }

    // TC-1090
    func test_tc_1090_validator_gives_distinct_reasons() {
        let ten = 10 * 1024 * 1024
        XCTAssertEqual(AttachmentValidator.check(name: "a.png", bytes: ten), .accepted)
        XCTAssertEqual(AttachmentValidator.check(name: "a.png", bytes: ten + 1), .tooLarge)
        XCTAssertEqual(AttachmentValidator.check(name: "a.exe", bytes: 10), .unsupported)
        let reasons = [AttachmentCheck.tooLarge.reason, AttachmentCheck.unsupported.reason]
        XCTAssertNotNil(reasons[0]); XCTAssertNotNil(reasons[1]); XCTAssertNotEqual(reasons[0], reasons[1])
        var state = ObservationImportState(draft: "x")
        state.apply(.picked(ObservationMaterial(id: "E", name: "a.exe", bytes: 10)))
        XCTAssertEqual(state.attachments.count, 0); XCTAssertEqual(state.message, AttachmentCheck.unsupported.reason)
    }

    private let unknownSentence = "파일 크기를 확인할 수 없어요. 다른 파일을 골라 주세요."

    // TC-1112
    func test_tc_1112_unknown_size_is_refused_with_its_own_sentence() {
        let check = AttachmentValidator.check(name: "a.png", bytes: nil)
        XCTAssertEqual(check, .unknownSize)
        XCTAssertEqual(check.reason, unknownSentence)
        XCTAssertEqual(AttachmentValidator.check(name: "a.exe", bytes: nil), .unsupported)
    }

    // TC-1113
    func test_tc_1113_size_boundary_is_kept() {
        let ten = 10 * 1024 * 1024
        XCTAssertEqual(ten, 10_485_760)
        XCTAssertEqual(AttachmentValidator.check(name: "a.png", bytes: 10_485_761), .tooLarge)
        XCTAssertEqual(AttachmentCheck.tooLarge.reason, "파일이 너무 커요. 10MB 이하로 골라 주세요.")
        XCTAssertEqual(AttachmentValidator.check(name: "a.png", bytes: 10_485_760), .accepted)
        XCTAssertEqual(AttachmentValidator.check(name: "a.png", bytes: 0), .accepted)
    }

    // TC-1111
    func test_tc_1111_unreadable_size_pick_changes_nothing_and_shows_the_sentence() {
        var state = ObservationImportState(draft: "적던 글")
        state.chooseProject("P1")
        state.apply(.picked(photos[0]))
        let before = state
        state.apply(.unreadableSize(name: "big.png"))
        XCTAssertEqual(state.attachments, before.attachments)
        XCTAssertEqual(state.sendList, before.sendList)
        XCTAssertEqual(state.draft, "적던 글")
        XCTAssertEqual(state.projectID, "P1")
        XCTAssertEqual(state.message, unknownSentence)
        state.apply(.unreadableSize(name: "a.exe"))
        XCTAssertEqual(state.message, AttachmentCheck.unsupported.reason)
        XCTAssertEqual(state.attachments, before.attachments)
    }

    // TC-1110
    func test_tc_1110_picked_file_size_is_read_and_a_missing_file_is_size_unknown() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let readable = dir.appendingPathComponent("관찰.png")
        try Data(repeating: 7, count: 1_234).write(to: readable)
        XCTAssertEqual(ObservationPickResult.fromPickedFile(readable),
                       .picked(ObservationMaterial(id: "관찰.png", name: "관찰.png", bytes: 1_234)))
        let empty = dir.appendingPathComponent("빈.txt")
        try Data().write(to: empty)
        XCTAssertEqual(ObservationPickResult.fromPickedFile(empty),
                       .picked(ObservationMaterial(id: "빈.txt", name: "빈.txt", bytes: 0)))
        let missing = dir.appendingPathComponent("없는.png")
        XCTAssertEqual(ObservationPickResult.fromPickedFile(missing), .unreadableSize(name: "없는.png"))
        var state = ObservationImportState(draft: "글")
        state.apply(.fromPickedFile(missing))
        XCTAssertTrue(state.attachments.isEmpty)
        XCTAssertEqual(state.message, unknownSentence)
    }

    // TC-1091
    // TC-1115
    func test_tc_1091_interrupted_upload_stays_pending_and_retries_once_online() async {
        let transport = FlakyTransport()
        let queue = ObservationUploadQueue(transport: transport)
        let item = PendingObservationUpload(id: "U1", projectID: "A", draft: "삼각형 넓이", materials: [photos[0]])
        await queue.submit(item)                       // interrupted at 40%
        XCTAssertEqual(queue.pending, [item])
        await queue.setOnline(false)
        await queue.submit(item)                       // offline: not attempted again
        XCTAssertEqual(transport.calls.count, 1)
        XCTAssertEqual(queue.pending, [item])
        await queue.setOnline(true)
        await queue.setOnline(true)                    // repeated reconnect
        XCTAssertEqual(transport.calls.count, 2)
        XCTAssertEqual(queue.created, ["U1": "obs-U1"])
        XCTAssertTrue(queue.pending.isEmpty)
    }

    func test_offline_send_tapped_twice_queues_one_upload_and_creates_one_observation() async {
        let transport = FlakyTransport(); transport.failFirst = false
        let queue = ObservationUploadQueue(transport: transport, online: false)
        var state = ObservationImportState(draft: "삼각형 넓이")
        state.chooseProject("P1")
        state.apply(.picked(photos[1]))
        var ids = 0
        func tapSend() async {
            ids += 1
            guard let item = state.takeUpload(id: "U\(ids)") else { return }
            await queue.submit(item)
        }
        await tapSend()
        XCTAssertFalse(state.canSend)
        await tapSend()
        XCTAssertEqual(queue.pending.count, 1)
        XCTAssertTrue(transport.calls.isEmpty)
        await queue.setOnline(true)
        await queue.setOnline(true)
        XCTAssertEqual(transport.calls, ["U1"])
        XCTAssertEqual(queue.created.count, 1)
        XCTAssertTrue(queue.pending.isEmpty)
    }

    func test_pending_upload_survives_closing_the_screen_and_retries_once_online() async {
        let transport = FlakyTransport(); transport.failFirst = false
        let queue = ObservationUploadQueue(transport: transport, online: false)
        do {
            var screen = ObservationImportState(draft: "삼각형 넓이")
            screen.chooseProject("P1")
            screen.apply(.picked(photos[1]))
            if let item = screen.takeUpload(id: "U1") { await queue.submit(item) }
        }
        XCTAssertEqual(queue.pending, [PendingObservationUpload(id: "U1", projectID: "P1", draft: "삼각형 넓이", materials: [photos[1]])])
        await queue.setOnline(true)
        await queue.setOnline(true)
        XCTAssertEqual(transport.calls, ["U1"])
        XCTAssertEqual(queue.created, ["U1": "obs-U1"])
        XCTAssertTrue(queue.pending.isEmpty)
    }

    // Without a real upload service: no send control, no queue lines, and a notice that the material stays on the device.
    func test_without_transport_there_is_no_send_control_no_queue_lines_and_a_device_only_notice() {
        let none = ObservationSendPolicy(hasTransport: false)
        XCTAssertFalse(none.showsSend)
        XCTAssertFalse(none.showsQueueLines)
        XCTAssertEqual(none.notice, "고른 자료는 이 기기에 남아 있어요.")
        for word in ["보내", "연결", "기다"] { XCTAssertFalse(none.notice?.contains(word) ?? false) }
        let some = ObservationSendPolicy(hasTransport: true)
        XCTAssertTrue(some.showsSend)
        XCTAssertTrue(some.showsQueueLines)
        XCTAssertNil(some.notice)
    }

    // Layers of a picked file come from the file; nothing is invented for extracted text or AI interpretation.
    func test_layers_of_a_picked_file_have_no_invented_extracted_text_or_interpretation() {
        var layers = ObservationLayers.forPicked(photos[1])
        XCTAssertEqual(layers.original, "photo2.jpg")
        XCTAssertFalse(layers.isAvailable(.extractedText))
        XCTAssertFalse(layers.isAvailable(.aiInterpretation))
        XCTAssertEqual(layers.content(.extractedText), "없음")
        XCTAssertEqual(layers.content(.aiInterpretation), "없음")
        XCTAssertTrue(layers.accessibilityDescription(.aiInterpretation).hasPrefix("AI 해석"))
        XCTAssertEqual(Set(ObservationLayer.allCases.map { layers.accessibilityDescription($0) }).count, 3)
        for layer in ObservationLayer.allCases {
            XCTAssertFalse(layers.content(layer).contains("삼각형"))
            XCTAssertFalse(layers.content(layer).contains("넓이"))
        }
        layers.editExtractedText("abc")
        XCTAssertTrue(layers.isAvailable(.extractedText))
        XCTAssertEqual(layers.original, "photo2.jpg")
        XCTAssertEqual(layers.content(.aiInterpretation), "없음")
    }
}
