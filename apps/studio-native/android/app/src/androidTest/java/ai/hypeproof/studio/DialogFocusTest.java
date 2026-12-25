package ai.hypeproof.studio;

import android.app.AlertDialog;
import android.os.Build;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import org.junit.After;
import org.junit.Assume;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TestRule;
import org.junit.runner.RunWith;
import static androidx.test.espresso.Espresso.onView;
import static androidx.test.espresso.assertion.ViewAssertions.matches;
import static androidx.test.espresso.matcher.ViewMatchers.isDisplayed;
import static androidx.test.espresso.matcher.ViewMatchers.withText;
import static org.junit.Assert.assertNotNull;

/** Espresso must look into a dialog from the moment it is shown, also while its window focus is still on the way. */
@RunWith(AndroidJUnit4.class)
public class DialogFocusTest {
    @Rule public final TestRule deviceFocus = UiSync.deviceFocusRule();
    private ActivityScenario<MainActivity> app;
    private AlertDialog open;

    @Before public void start() {
        Assume.assumeTrue(Build.FINGERPRINT.contains("generic") || Build.MODEL.contains("sdk_gphone"));
        app = ActivityScenario.launch(MainActivity.class);
    }
    @After public void stop() { if (app != null) { if (open != null) app.onActivity(activity -> open.dismiss()); app.close(); } }

    // TEMPORARY MEASUREMENT, removed before review.
    private String dialogs(boolean wait, long millis) {
        androidx.test.espresso.IdlingRegistry registry = androidx.test.espresso.IdlingRegistry.getInstance();
        java.util.List<androidx.test.espresso.IdlingResource> ours = new java.util.ArrayList<>();
        for (androidx.test.espresso.IdlingResource one : registry.getResources()) if (one instanceof UiSync.DialogFocus) ours.add(one);
        if (!wait) for (androidx.test.espresso.IdlingResource one : ours) registry.unregister(one);
        androidx.test.espresso.Espresso.setFailureHandler((error, matcher) -> { throw new IllegalStateException(error); });
        int tries = 0, noView = 0, noFocus = 0; long slowest = 0, end = android.os.SystemClock.uptimeMillis() + millis;
        while (android.os.SystemClock.uptimeMillis() < end) {
            String words = "dialog " + wait + " " + tries;
            if (tries++ % 2 == 0 && open != null) app.onActivity(activity -> open.dismiss());
            app.onActivity(activity -> { if (open != null) open.dismiss(); open = new AlertDialog.Builder(activity).setMessage(words).show(); });
            long from = android.os.SystemClock.uptimeMillis();
            try { onView(withText(words)).check(matches(isDisplayed())); }
            catch (RuntimeException lost) { if (String.valueOf(lost.getCause()).contains("window focus and not request layout")) noFocus++; else noView++; }
            slowest = Math.max(slowest, android.os.SystemClock.uptimeMillis() - from);
        }
        if (!wait) for (androidx.test.espresso.IdlingResource one : ours) registry.register(one);
        return "wait " + wait + ": tries " + tries + " noView " + noView + " noFocus " + noFocus + " slowest " + slowest + " ms";
    }
    @Test public void measureDialogs() {
        String without = dialogs(false, 90000), with = dialogs(true, 60000);
        throw new AssertionError("G7MEASURE dialogs: " + without + "; " + with);
    }

    /** Every second dialog replaces the one before it at once, as an entry of a menu does. */
    @Test public void aNewDialogIsFoundBeforeItsFocusArrived() {
        for (int number = 0; number < 12; number++) {
            String words = "dialog " + number;
            if (number % 2 == 0 && open != null) app.onActivity(activity -> open.dismiss());
            app.onActivity(activity -> {
                if (open != null) open.dismiss();
                open = new AlertDialog.Builder(activity).setMessage(words).show();
                assertNotNull("a dialog has no focus in the moment it is shown", UiSync.dialogWithoutFocus());
            });
            onView(withText(words)).check(matches(isDisplayed()));
        }
    }
}
