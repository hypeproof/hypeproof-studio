package ai.hypeproof.studio;

import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.LongSupplier;

/**
 * Retries a tap once when the device stretched it into a long press.
 *
 * <p>On the CI emulator the main thread can stall between an injected DOWN and UP for longer
 * than the long-press timeout. The control then runs its long press (for an icon button, its
 * tooltip) and never clicks. In runs 49611349086, 49203061426 and 48767676599 the history menu
 * button received UP 532, 535 and 698 ms after DOWN against a 400 ms timeout, and the menu
 * never opened.
 *
 * <p>Only that case is retried, once, after a "&lt;name&gt;-tap-retry" line that carries the
 * measured gap. A tap whose UP arrived in time, a gap that was not observed and a second miss
 * all fail. Callers still assert everything the tap must cause. The same rule as the iOS
 * tapUntilChanged in StudioShellTests.swift, with the stretched tap measured instead of inferred.
 *
 * <p>Plain Java on purpose: TapRetryTest runs it with a fake tap, on a device or a plain JVM.
 */
final class TapRetry {
    /** Logcat tag of the retry line. scripts/android-emulator.py prints these lines in the job log. */
    static final String TAG = "StudioTapRetry";

    private TapRetry() {}

    /**
     * Taps until {@code effect} holds, at most twice.
     *
     * @param tap performs one tap and returns the DOWN-to-UP delivery gap the control saw in ms,
     *     or -1 when it did not see both events
     * @param effect waits a bounded time for the tap's effect and reports whether it happened
     * @param log receives the retry line before the second tap
     * @return whether the first tap alone had its effect
     */
    static boolean tapUntil(String name, LongSupplier tap, BooleanSupplier effect, long longPressTimeoutMs, Consumer<String> log) {
        long first = tap.getAsLong();
        if (effect.getAsBoolean()) return true;
        if (first < 0)
            throw new AssertionError(name + ": the tap had no effect and the control did not see both DOWN and UP; not retried");
        if (first <= longPressTimeoutMs)
            throw new AssertionError(name + ": the tap had no effect although UP arrived in time (gap_ms=" + first
                    + ", long_press_timeout_ms=" + longPressTimeoutMs + "); not retried");
        log.accept(name + "-tap-retry gap_ms=" + first + " long_press_timeout_ms=" + longPressTimeoutMs);
        long second = tap.getAsLong();
        if (effect.getAsBoolean()) return false;
        throw new AssertionError(name + ": no effect after a second tap (gap_ms=" + first + " then " + second
                + ", long_press_timeout_ms=" + longPressTimeoutMs + ")");
    }
}
