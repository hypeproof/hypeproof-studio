import XCTest
@testable import StudioCore

final class VoiceReviewPCMTests: XCTestCase {
    func testInMemoryClipIsPlayablePCMContainerWithSignedSamples() throws {
        var clip = try XCTUnwrap(VoiceReviewPCM(sampleRate: 48000, channels: 1))
        XCTAssertNil(clip.wav)
        clip.append([0, 32767, -32768])
        let wav = try XCTUnwrap(clip.wav)
        XCTAssertEqual(String(decoding: wav.prefix(4), as: UTF8.self), "RIFF")
        XCTAssertEqual(String(decoding: wav[8..<16], as: UTF8.self), "WAVEfmt ")
        XCTAssertEqual(Array(wav.suffix(6)), [0, 0, 255, 127, 0, 128])
        XCTAssertEqual(wav.count, 50)
    }
    func testThirtySecondCapAndFrameAlignmentCannotGrowWithoutBound() throws {
        var clip = try XCTUnwrap(VoiceReviewPCM(sampleRate: 8000, channels: 2))
        clip.append([1]) // Half a stereo frame is not retained.
        XCTAssertNil(clip.wav)
        clip.append(Array(repeating: 1, count: 8000 * 2 * 31))
        let before = clip.wav
        clip.append([2, 2])
        XCTAssertEqual(clip.wav, before)
        XCTAssertEqual(before?.count, 44 + 8000 * 2 * 30 * 2)
        XCTAssertNil(VoiceReviewPCM(sampleRate: 48000, channels: 100))
    }
    func test_tc_0034_boundary_rate_and_channel_clips_are_created() {
        XCTAssertNotNil(VoiceReviewPCM(sampleRate: 8000, channels: 1))
        XCTAssertNotNil(VoiceReviewPCM(sampleRate: 192000, channels: 2))
    }
    func test_tc_0035_sample_rates_just_outside_range_return_nil() {
        XCTAssertNil(VoiceReviewPCM(sampleRate: 7999, channels: 1))
        XCTAssertNil(VoiceReviewPCM(sampleRate: 192001, channels: 1))
    }
    func test_tc_0036_channel_counts_zero_and_three_return_nil() {
        XCTAssertNil(VoiceReviewPCM(sampleRate: 48000, channels: 0))
        XCTAssertNil(VoiceReviewPCM(sampleRate: 48000, channels: 3))
    }
    func test_tc_0037_stereo_one_frame_wav_size_and_header_fields() throws {
        var clip = try XCTUnwrap(VoiceReviewPCM(sampleRate: 16000, channels: 2))
        clip.append([1, -1])
        let wav = try XCTUnwrap(clip.wav)
        XCTAssertEqual(wav.count, 48)
        XCTAssertEqual(Array(wav[22..<24]), [2, 0])
        XCTAssertEqual(Array(wav[28..<32]), [0, 250, 0, 0])
        XCTAssertEqual(Array(wav[32..<34]), [4, 0])
    }
}
