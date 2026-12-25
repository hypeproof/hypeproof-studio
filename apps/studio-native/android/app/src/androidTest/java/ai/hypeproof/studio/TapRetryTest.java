package ai.hypeproof.studio;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.List;
import org.junit.Test;

/** TapRetry with a fake tap: no device state, no UI. Gaps 532, 535 and 698 ms are the measured CI ones. */
public class TapRetryTest {
    private static final long LONG_PRESS_TIMEOUT_MS = 400;

    private final List<String> lines = new ArrayList<>();
    private int taps;

    /** Tap n returns gaps[n]; its effect is effects[n]. A third tap fails the test. */
    private boolean run(long[] gaps, boolean[] effects) {
        return TapRetry.tapUntil("history-menu", () -> gaps[taps++], () -> effects[taps - 1], LONG_PRESS_TIMEOUT_MS, lines::add);
    }

    @Test public void aSlowUpRecoversWithOneRetryAndALine() {
        assertFalse(run(new long[]{532, 50}, new boolean[]{false, true}));
        assertEquals(2, taps);
        assertEquals(List.of("history-menu-tap-retry gap_ms=532 long_press_timeout_ms=400"), lines);
    }

    @Test public void eachMeasuredCiGapRecoversWithOneRetry() {
        for (long gap : new long[]{532, 535, 698}) {
            taps = 0;
            lines.clear();
            assertFalse(run(new long[]{gap, 50}, new boolean[]{false, true}));
            assertEquals(2, taps);
            assertEquals(List.of("history-menu-tap-retry gap_ms=" + gap + " long_press_timeout_ms=400"), lines);
        }
    }

    @Test public void aSecondSlowTapFails() {
        AssertionError failure = assertThrows(AssertionError.class, () -> run(new long[]{532, 698}, new boolean[]{false, false}));
        assertEquals("history-menu: no effect after a second tap (gap_ms=532 then 698, long_press_timeout_ms=400)", failure.getMessage());
        assertEquals(2, taps);
        assertEquals(1, lines.size());
    }

    @Test public void aSecondTapInTimeWithoutEffectFails() {
        assertThrows(AssertionError.class, () -> run(new long[]{532, 50}, new boolean[]{false, false}));
        assertEquals(2, taps);
    }

    @Test public void aTapInTimeWithoutEffectIsNotRetried() {
        AssertionError failure = assertThrows(AssertionError.class, () -> run(new long[]{50}, new boolean[]{false}));
        assertTrue(failure.getMessage(), failure.getMessage().endsWith("not retried"));
        assertEquals(1, taps);
        assertEquals(List.of(), lines);
    }

    @Test public void aGapEqualToTheTimeoutIsNotRetried() {
        assertThrows(AssertionError.class, () -> run(new long[]{400}, new boolean[]{false}));
        assertEquals(1, taps);
        assertEquals(List.of(), lines);
    }

    @Test public void anUnobservedGapIsNotRetried() {
        AssertionError failure = assertThrows(AssertionError.class, () -> run(new long[]{-1}, new boolean[]{false}));
        assertTrue(failure.getMessage(), failure.getMessage().contains("did not see both DOWN and UP"));
        assertEquals(1, taps);
        assertEquals(List.of(), lines);
    }

    @Test public void aSlowTapThatStillWorkedIsNotRetried() {
        assertTrue(run(new long[]{698}, new boolean[]{true}));
        assertEquals(1, taps);
        assertEquals(List.of(), lines);
    }

    @Test public void aTapInTimeThatWorkedIsNotRetried() {
        assertTrue(run(new long[]{50}, new boolean[]{true}));
        assertEquals(1, taps);
        assertEquals(List.of(), lines);
    }
}
