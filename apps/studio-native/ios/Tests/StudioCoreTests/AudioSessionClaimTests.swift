import XCTest
@testable import StudioCore

/// #4432 F23: stop() deactivates the audio session only after an activation; an active turn still deactivates.
final class AudioSessionClaimTests: XCTestCase {
    func testStopWithoutActivationDoesNotDeactivate() {
        var claim = AudioSessionClaim()
        XCTAssertFalse(claim.release(), "A sign-in tap with no voice turn must not call setActive(false).")
        XCTAssertFalse(claim.release())
    }
    func testActiveTurnStillDeactivatesOnceOnStop() {
        var claim = AudioSessionClaim()
        claim.activating()  // capture, playback or own-voice replay
        XCTAssertTrue(claim.held)
        XCTAssertTrue(claim.release(), "Stopping an active turn must still call setActive(false).")
        XCTAssertFalse(claim.held)
        XCTAssertFalse(claim.release(), "A second stop has nothing left to release.")
    }
    func testEveryActivationIsFollowedByADeactivation() {
        var claim = AudioSessionClaim()
        for _ in 0..<3 {
            claim.activating(); claim.activating()  // capture, then playback in the same turn
            XCTAssertTrue(claim.release())
            XCTAssertFalse(claim.release())
        }
    }
    func testFailedDeactivationIsTriedAgainOnTheNextStop() {
        var claim = AudioSessionClaim()
        claim.activating()
        XCTAssertTrue(claim.release())
        claim.deactivationFailed()
        XCTAssertTrue(claim.release(), "A failed setActive(false) must be retried by the next stop, as before.")
        XCTAssertFalse(claim.release())
    }
    func test_tc_0183_two_activations_make_a_single_claim() {
        var claim = AudioSessionClaim()
        claim.activating()
        claim.activating()
        XCTAssertTrue(claim.release())
        XCTAssertFalse(claim.release())
    }
    func test_tc_0184_repeated_deactivation_failures_keep_one_claim() {
        var claim = AudioSessionClaim()
        claim.activating()
        XCTAssertTrue(claim.release())
        claim.deactivationFailed()
        claim.deactivationFailed()
        XCTAssertTrue(claim.release())
        XCTAssertFalse(claim.release())
    }
    func test_tc_0185_deactivation_failure_without_activation_holds_the_claim() {
        var claim = AudioSessionClaim()
        claim.deactivationFailed()
        XCTAssertTrue(claim.held)
        XCTAssertTrue(claim.release())
        XCTAssertFalse(claim.release())
    }
    func test_tc_0186_fresh_claim_never_releases() {
        var claim = AudioSessionClaim()
        XCTAssertFalse(claim.held)
        XCTAssertFalse(claim.release())
        XCTAssertFalse(claim.release())
        XCTAssertFalse(claim.release())
        XCTAssertFalse(claim.held)
    }
}
