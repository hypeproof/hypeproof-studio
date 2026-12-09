import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
#if canImport(XCTest)
import XCTest
@testable import StudioCore
final class ProductFeedbackTests: XCTestCase {
    @MainActor func testDurableSubmissionBoundaries() async throws { try await verifyProductFeedback() }

    private func feedback(text: String = "질문", contact: String = "", phase: ProductFeedback.Phase = .draft) -> ProductFeedback {
        var value = ProductFeedback(); value.text = text; value.contact = contact; value.phase = phase
        return value
    }

    func test_tc_0065_text_limit_is_5000_utf16_units() throws {
        _ = try feedback(text: String(repeating: "a", count: 5000)).request(version: "t", os: "t")
        XCTAssertThrowsError(try feedback(text: String(repeating: "a", count: 5001)).request(version: "t", os: "t")) {
            XCTAssertTrue($0 is StudioError)
        }
    }

    func test_tc_0066_contact_limit_counts_emoji_as_two_units() throws {
        _ = try feedback(contact: String(repeating: "😀", count: 100)).request(version: "t", os: "t")
        XCTAssertThrowsError(try feedback(contact: String(repeating: "😀", count: 101)).request(version: "t", os: "t")) {
            XCTAssertTrue($0 is StudioError)
        }
    }

    func test_tc_0067_whitespace_only_text_is_rejected_and_text_is_trimmed() throws {
        XCTAssertThrowsError(try feedback(text: "  \n ").request(version: "t", os: "t")) {
            XCTAssertTrue($0 is StudioError)
        }
        let request = try feedback(text: " 질문 ").request(version: "t", os: "t")
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(request.httpBody)) as? [String: Any])
        XCTAssertEqual(body["description"] as? String, "질문")
    }

    func test_tc_0068_non_draft_phase_is_rejected() {
        for phase in [ProductFeedback.Phase.uncertain, .received] {
            XCTAssertThrowsError(try feedback(phase: phase).request(version: "t", os: "t")) {
                XCTAssertTrue($0 is StudioError)
            }
        }
    }

    @MainActor private func submit(reportID: String) async -> (ProductFeedbackController, Int) {
        var calls = 0
        let controller = ProductFeedbackController(load: { self.feedback() }, save: { _ in }, send: { _ in
            calls += 1
            return (Data(#"{"report_id":"\#(reportID)"}"#.utf8), 200)
        })
        await controller.submit(version: "t", os: "t")
        await controller.submit(version: "t", os: "t")
        return (controller, calls)
    }

    @MainActor func test_tc_0069_valid_receipt_is_received_and_invalid_stays_uncertain() async {
        let (ok, okCalls) = await submit(reportID: "r-1_A")
        XCTAssertEqual(ok.value.phase, .received)
        XCTAssertEqual(ok.value.receipt, "r-1_A")
        XCTAssertEqual(okCalls, 1)
        let (bad, badCalls) = await submit(reportID: "r-한글")
        XCTAssertEqual(bad.value.phase, .uncertain)
        XCTAssertNil(bad.value.receipt)
        XCTAssertEqual(badCalls, 1)
    }

    @MainActor func test_tc_0070_receipt_length_limit_is_128() async {
        let (long, longCalls) = await submit(reportID: String(repeating: "a", count: 129))
        XCTAssertEqual(long.value.phase, .uncertain)
        XCTAssertEqual(longCalls, 1)
        let (max, _) = await submit(reportID: String(repeating: "a", count: 128))
        XCTAssertEqual(max.value.phase, .received)
    }
}
#else
// Also executable with Command Line Tools when the XCTest SDK is unavailable.
@main struct ProductFeedbackSmoke {
    @MainActor static func main() async throws {
        try await verifyProductFeedback()
        print("PASS: feedback payload, persistence, failures, restart and concurrent submission")
    }
}
#endif

@MainActor private func verifyProductFeedback() async throws {
    func check(_ value: Bool, _ message: String) throws {
        if !value { throw StudioError.message(message) }
    }
    var disk = ProductFeedback(), calls = 0, failSave = false
    var status = 200, response = Data(#"{"report_id":"report-123"}"#.utf8)
    var release: CheckedContinuation<Void, Never>?
    var suspend = false
    func make() -> ProductFeedbackController {
        ProductFeedbackController(load: { disk }, save: {
            if failSave { throw CocoaError(.fileWriteOutOfSpace) }; disk = $0
        }, send: { request in
            calls += 1
            try check(disk.phase == .uncertain, "Persist before network")
            try check(request.url?.absoluteString == "https://api.hypeproof-ai.xyz/v1/report", "Endpoint")
            try check(request.httpMethod == "POST" && request.value(forHTTPHeaderField: "Authorization") == nil, "Anonymous POST")
            let body = try JSONSerialization.jsonObject(with: request.httpBody!) as! [String: Any]
            try check(Set(body.keys) == Set(["description", "contact", "include_recent_turns", "attachments"]), "Payload allowlist")
            try check(body["include_recent_turns"] as? Bool == false, "No conversation history")
            if suspend { await withCheckedContinuation { release = $0 } }
            return (response, status)
        })
    }
    let first = make()
    first.edit(text: "아이폰에서 의견", contact: "")
    try check(make().value.text == first.value.text, "Draft survives reopen")
    failSave = true
    await first.submit(version: "test", os: "test")
    try check(calls == 0 && first.value.phase == .draft, "Failed persistence prevents dispatch")
    failSave = false
    suspend = true
    let task = Task { await first.submit(version: "test", os: "test") }
    while release == nil { await Task.yield() }
    await first.submit(version: "test", os: "test")
    try check(calls == 1, "Concurrent tap does not duplicate")
    release?.resume(); await task.value; suspend = false
    try check(disk.receipt == "report-123" && disk.phase == .received, "Receipt persists")
    await make().submit(version: "test", os: "test")
    try check(calls == 1, "Receipt does not replay after restart")

    for failure in [(200, Data("{}".utf8)), (500, response), (200, Data("invalid".utf8))] {
        first.clear(); first.edit(text: "실패 확인", contact: "")
        status = failure.0; response = failure.1
        await first.submit(version: "test", os: "test")
        let before = calls
        await make().submit(version: "test", os: "test")
        try check(disk.phase == .uncertain && calls == before, "Ambiguous response survives restart without replay")
    }
    let broken = ProductFeedbackController(load: { throw CocoaError(.fileReadCorruptFile) }, save: { _ in
        throw StudioError.message("Must not overwrite corrupt storage")
    }, send: { _ in throw StudioError.message("Must not send corrupt draft") })
    broken.edit(text: "replace", contact: ""); broken.clear()
    await broken.submit(version: "test", os: "test")
    try check(broken.readOnly && broken.value.text.isEmpty, "Corrupt storage remains read-only")

    first.clear(); first.edit(text: "保存", contact: "")
    let receiptSaveFailure = ProductFeedbackController(load: { disk }, save: { value in
        if value.phase == .received { throw CocoaError(.fileWriteOutOfSpace) }; disk = value
    }, send: { _ in (Data(#"{"report_id":"kept-123"}"#.utf8), 200) })
    await receiptSaveFailure.submit(version: "test", os: "test")
    try check(receiptSaveFailure.value.receipt == "kept-123" && disk.phase == .uncertain, "Retain receipt in memory when disk fails")
    let offline = ProductFeedbackController(load: { var v = ProductFeedback(); v.text = "offline"; return v }, save: { disk = $0 }, send: { _ in throw URLError(.timedOut) })
    await offline.submit(version: "test", os: "test")
    try check(disk.phase == .uncertain && offline.error != nil, "Timeout remains uncertain")
    var emoji = ProductFeedback(); emoji.text = String(repeating: "😀", count: 2500)
    _ = try emoji.request(version: "test", os: "test")
    emoji.text += "😀"
    var rejectedEmoji = false
    do { _ = try emoji.request(version: "test", os: "test") } catch { rejectedEmoji = true }
    try check(rejectedEmoji, "UTF-16 limit also applies to emoji")
    var oversized = ProductFeedback(); oversized.text = String(repeating: "a", count: 5001)
    do { _ = try oversized.request(version: "test", os: "test"); throw StudioError.message("Oversized payload accepted") }
    catch let error as StudioError { try check(error.localizedDescription != "Oversized payload accepted", "Input bound") }
}
