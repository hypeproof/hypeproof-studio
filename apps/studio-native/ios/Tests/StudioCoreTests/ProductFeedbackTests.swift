import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
#if canImport(XCTest)
import XCTest
@testable import StudioCore
final class ProductFeedbackTests: XCTestCase {
    @MainActor func testDurableSubmissionBoundaries() async throws { try await verifyProductFeedback() }

    func test_tc_0682_mac_compatibility_runtime_description() {
        XCTAssertEqual(FeedbackRuntime.description(isiOSAppOnMac: true, systemVersion: "26.4"), "Mac에서 실행 중")
    }

    func test_tc_0683_iphone_runtime_description() {
        XCTAssertEqual(FeedbackRuntime.description(isiOSAppOnMac: false, systemVersion: "26.4"), "iOS 26.4")
    }

    @MainActor func test_tc_0684_mac_submission_attaches_runtime_to_actual_request() async throws {
        var requests: [URLRequest] = []
        let controller = ProductFeedbackController(load: { ProductFeedback() }, save: { _ in }, send: {
            requests.append($0)
            return (Data(#"{"report_id":"runtime-mac"}"#.utf8), 200)
        })
        controller.edit(text: "창 구성이 불편해요", contact: "")
        await controller.submit(version: "0.2.0 (20.2)",
                                os: FeedbackRuntime.description(isiOSAppOnMac: true, systemVersion: "26.4"))
        XCTAssertEqual(requests.count, 1)
        let request = try XCTUnwrap(requests.first)
        XCTAssertEqual(request.httpMethod, "POST")
        XCTAssertEqual(request.url?.absoluteString, "https://api.hypeproof-ai.xyz/v1/report")
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(request.httpBody)) as? [String: Any])
        XCTAssertEqual(body["description"] as? String, "창 구성이 불편해요")
        let attachments = try XCTUnwrap(body["attachments"] as? [String: String])
        XCTAssertEqual(attachments["studio_version"], "0.2.0 (20.2)")
        XCTAssertEqual(attachments["os"], "Mac에서 실행 중")
        XCTAssertEqual(controller.value.receipt, "runtime-mac")
    }

    @MainActor func test_tc_0685_iphone_submission_attaches_runtime_to_actual_request() async throws {
        var requests: [URLRequest] = []
        let controller = ProductFeedbackController(load: { ProductFeedback() }, save: { _ in }, send: {
            requests.append($0)
            return (Data(#"{"report_id":"runtime-iphone"}"#.utf8), 200)
        })
        controller.edit(text: "질문 입력이 불편해요", contact: "")
        await controller.submit(version: "0.2.0 (20.2)",
                                os: FeedbackRuntime.description(isiOSAppOnMac: false, systemVersion: "26.4"))
        XCTAssertEqual(requests.count, 1)
        let request = try XCTUnwrap(requests.first)
        XCTAssertEqual(request.httpMethod, "POST")
        XCTAssertEqual(request.url?.absoluteString, "https://api.hypeproof-ai.xyz/v1/report")
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(request.httpBody)) as? [String: Any])
        XCTAssertEqual(body["description"] as? String, "질문 입력이 불편해요")
        let attachments = try XCTUnwrap(body["attachments"] as? [String: String])
        XCTAssertEqual(attachments["studio_version"], "0.2.0 (20.2)")
        XCTAssertEqual(attachments["os"], "iOS 26.4")
        XCTAssertEqual(controller.value.receipt, "runtime-iphone")
    }

    @MainActor func testRestoredDraftUsesCurrentRuntimeAfterStorageFailureAndRetry() async throws {
        for (onMac, expectedOS) in [(true, "Mac에서 실행 중"), (false, "iOS 26.4")] {
            // Decode the pre-existing draft schema, which does not persist an operating system.
            var disk = Data(#"{"text":"창 구성 확인","contact":"","phase":"draft"}"#.utf8)
            var failSave = true
            var requests: [URLRequest] = []
            let controller = ProductFeedbackController(load: { try JSONDecoder().decode(ProductFeedback.self, from: disk) }, save: {
                if failSave { throw CocoaError(.fileWriteOutOfSpace) }
                disk = try JSONEncoder().encode($0)
            }, send: {
                requests.append($0)
                return (Data(#"{"report_id":"runtime-retry"}"#.utf8), 200)
            })
            let os = FeedbackRuntime.description(isiOSAppOnMac: onMac, systemVersion: "26.4")
            XCTAssertEqual(controller.value.text, "창 구성 확인")
            await controller.submit(version: "0.2.0 (20.2)", os: os)
            XCTAssertTrue(requests.isEmpty)
            XCTAssertEqual(controller.value.phase, .draft)
            XCTAssertEqual(controller.value.text, "창 구성 확인")
            XCTAssertEqual(try JSONDecoder().decode(ProductFeedback.self, from: disk), controller.value)
            XCTAssertEqual(controller.error, "보내지 않았어요. 기기에 전송 상태를 저장하지 못했어요. 내용을 내보내고 저장 공간을 확인해 주세요.")
            failSave = false
            await controller.submit(version: "0.2.0 (20.2)", os: os)
            XCTAssertEqual(requests.count, 1)
            let request = try XCTUnwrap(requests.first)
            let body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(request.httpBody)) as? [String: Any])
            XCTAssertEqual(body["description"] as? String, "창 구성 확인")
            XCTAssertEqual((body["attachments"] as? [String: String])?["os"], expectedOS)
            XCTAssertNil(controller.error)
            XCTAssertEqual(try JSONDecoder().decode(ProductFeedback.self, from: disk).receipt, "runtime-retry")
        }
    }

    @MainActor func testUncertainFeedbackDoesNotReplayWhenRuntimeChangesAfterRestart() async throws {
        for disconnect in [true, false] {
            var disk = feedback(text: "창 구성 확인")
            var requests: [URLRequest] = []
            func reopen() -> ProductFeedbackController {
                ProductFeedbackController(load: { disk }, save: { disk = $0 }, send: {
                    requests.append($0)
                    if disconnect { throw URLError(.timedOut) }
                    return (Data("{}".utf8), 200)
                })
            }
            let first = reopen()
            await first.submit(version: "0.2.0 (20.2)",
                               os: FeedbackRuntime.description(isiOSAppOnMac: false, systemVersion: "26.4"))
            XCTAssertEqual(first.value.phase, .uncertain)
            XCTAssertNotNil(first.error)
            let restored = reopen()
            XCTAssertEqual(restored.value.text, "창 구성 확인")
            await restored.submit(version: "0.2.0 (20.2)",
                                  os: FeedbackRuntime.description(isiOSAppOnMac: true, systemVersion: "26.4"))
            XCTAssertEqual(restored.value.phase, .uncertain)
            XCTAssertEqual(requests.count, 1)
            let body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(requests.first?.httpBody)) as? [String: Any])
            XCTAssertEqual((body["attachments"] as? [String: String])?["os"], "iOS 26.4")
        }
    }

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
    let os = FeedbackRuntime.description(isiOSAppOnMac: true, systemVersion: "26.4")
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
            try check((body["attachments"] as? [String: String])?["os"] == "Mac에서 실행 중", "Runtime reaches transport during delayed submission")
            if suspend { await withCheckedContinuation { release = $0 } }
            return (response, status)
        })
    }
    let first = make()
    first.edit(text: "아이폰에서 의견", contact: "")
    try check(make().value.text == first.value.text, "Draft survives reopen")
    failSave = true
    await first.submit(version: "test", os: os)
    try check(calls == 0 && first.value.phase == .draft, "Failed persistence prevents dispatch")
    failSave = false
    suspend = true
    let task = Task { await first.submit(version: "test", os: os) }
    while release == nil { await Task.yield() }
    await first.submit(version: "test", os: os)
    try check(calls == 1, "Concurrent tap does not duplicate")
    release?.resume(); await task.value; suspend = false
    try check(disk.receipt == "report-123" && disk.phase == .received, "Receipt persists")
    await make().submit(version: "test", os: os)
    try check(calls == 1, "Receipt does not replay after restart")

    for failure in [(200, Data("{}".utf8)), (500, response), (200, Data("invalid".utf8))] {
        first.clear(); first.edit(text: "실패 확인", contact: "")
        status = failure.0; response = failure.1
        await first.submit(version: "test", os: os)
        let before = calls
        await make().submit(version: "test", os: os)
        try check(disk.phase == .uncertain && calls == before, "Ambiguous response survives restart without replay")
    }
    let broken = ProductFeedbackController(load: { throw CocoaError(.fileReadCorruptFile) }, save: { _ in
        throw StudioError.message("Must not overwrite corrupt storage")
    }, send: { _ in throw StudioError.message("Must not send corrupt draft") })
    broken.edit(text: "replace", contact: ""); broken.clear()
    await broken.submit(version: "test", os: os)
    try check(broken.readOnly && broken.value.text.isEmpty, "Corrupt storage remains read-only")

    first.clear(); first.edit(text: "保存", contact: "")
    let receiptSaveFailure = ProductFeedbackController(load: { disk }, save: { value in
        if value.phase == .received { throw CocoaError(.fileWriteOutOfSpace) }; disk = value
    }, send: { _ in (Data(#"{"report_id":"kept-123"}"#.utf8), 200) })
    await receiptSaveFailure.submit(version: "test", os: os)
    try check(receiptSaveFailure.value.receipt == "kept-123" && disk.phase == .uncertain, "Retain receipt in memory when disk fails")
    let offline = ProductFeedbackController(load: { var v = ProductFeedback(); v.text = "offline"; return v }, save: { disk = $0 }, send: { _ in throw URLError(.timedOut) })
    await offline.submit(version: "test", os: os)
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
