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
