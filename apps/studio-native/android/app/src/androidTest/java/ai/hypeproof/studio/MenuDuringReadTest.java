package ai.hypeproof.studio;

import android.content.Context;
import android.os.Build;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.*;
import org.junit.runner.RunWith;
import java.io.File;
import java.nio.file.Files;
import java.util.*;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import static org.junit.Assert.*;
import static androidx.test.espresso.Espresso.onView;
import static androidx.test.espresso.action.ViewActions.*;
import static androidx.test.espresso.assertion.ViewAssertions.*;
import static androidx.test.espresso.matcher.ViewMatchers.*;
import static androidx.test.espresso.matcher.RootMatchers.isDialog;

/**
 * The visible app reads the conversation every four seconds, and the menu closes itself on a press.
 * A press that lands inside such a read must still open its window. Every test here holds one read
 * open from before the press until after the window has shown what it loaded.
 */
@RunWith(AndroidJUnit4.class)
public class MenuDuringReadTest {
    private ActivityScenario<QuestionActivity> app;
    @Rule public final org.junit.rules.TestRule deviceFocus=UiSync.deviceFocusRule();
    private final CountDownLatch release=new CountDownLatch(1),held=new CountDownLatch(1);
    private final AtomicBoolean hold=new AtomicBoolean();
    private final AtomicInteger consentReads=new AtomicInteger();

    @Before public void setup()throws Exception {
        Assume.assumeTrue(Build.FINGERPRINT.contains("generic")||Build.MODEL.contains("sdk_gphone"));
        Context context=InstrumentationRegistry.getInstrumentation().getTargetContext();
        File dir=new File(context.getNoBackupFilesDir(),"reflection");if(dir.isDirectory())for(File f:Objects.requireNonNull(dir.listFiles()))Files.delete(f.toPath());
        new ReflectionStorage(context).saveCredentials(new NativeDeviceSignIn.Credentials("menu-account","menu-session","synthetic-access","synthetic-refresh",System.currentTimeMillis()+3600000));
        QuestionActivity.testTransport=(path,body,bearer,cancel)->{
            if(path.equals("/me/product-events/consent"))consentReads.incrementAndGet();
            NativeDeviceSignIn.Reply read=SignedInReadFixture.read(path,body,bearer,"menu-account","menu-session");if(read!=null)return read;
            if(!path.equals("/me/reflection"))throw new java.io.IOException("No live endpoint in fixture");
            if(hold.get()){held.countDown();release.await(30,TimeUnit.SECONDS);}
            return new NativeDeviceSignIn.Reply(200,Map.of("state",new JSONObject().put("id","personal-reflection").put("revision",0).put("messages",new JSONArray()).put("turn",JSONObject.NULL).put("has_earlier",false),"opening",ReflectionState.OPENING,"hint",ReflectionState.HINT));
        };
        QuestionActivity.testMemory=(method,suffix,body,bearer,cancel)->{
            assertEquals("GET",method);
            return new NativeDeviceSignIn.Reply(200,Map.of("enabled",true,"items",List.of(Map.of("id","m1","said","발표가 떨려요","interpretation","발표 불안을 느낌"))));
        };
        QuestionActivity.testTendencies=(method,body,bearer,cancel)->{
            assertEquals("GET",method);
            return new NativeDeviceSignIn.Reply(200,Map.of("length","short","tone","warm","question_ratio",0.3,"learning","on"));
        };
    }
    @After public void teardown(){release.countDown();if(app!=null)app.close();QuestionActivity.testTransport=null;QuestionActivity.testMemory=null;QuestionActivity.testTendencies=null;}

    /** Lets the first reads end, then waits for the app's own next read of the conversation and keeps it open. */
    private void launchAndHoldTheNextRead()throws Exception {
        app=ActivityScenario.launch(QuestionActivity.class);
        UiSync.awaitIdle(onView(withContentDescription("메뉴")));
        hold.set(true);
        assertTrue("the app did not start its next read",held.await(15,TimeUnit.SECONDS));
        assertTrue(reading());
    }
    private boolean reading(){
        AtomicBoolean busy=new AtomicBoolean();
        app.onActivity(activity->busy.set(((ReflectionModel)UiSync.field(activity,"model")).busy));
        return busy.get();
    }
    private void press(String item){
        AtomicInteger shown=new AtomicInteger();
        QuestionActivity.testMenuObservation=value->{if("shown".equals(value.optString("phase")))shown.incrementAndGet();};
        try{UiSync.tapWhileBusy(onView(withContentDescription("메뉴")),"menu",a->shown.get()>0);}finally{QuestionActivity.testMenuObservation=null;}
        onView(withText(item)).inRoot(isDialog()).perform(click());
    }
    private void see(String text)throws Exception {
        long end=System.currentTimeMillis()+5000;Throwable last=null;
        while(System.currentTimeMillis()<end){try{onView(withText(text)).inRoot(isDialog()).check(matches(isDisplayed()));return;}catch(Throwable t){last=t;Thread.sleep(50);}}
        throw new AssertionError("Not shown: "+text,last);
    }

    @Test public void whatStudioRemembersOpensAndLoads()throws Exception {
        launchAndHoldTheNextRead();press("Studio가 기억하는 나");
        see("발표가 떨려요");
        assertTrue("the read was still open",reading());
    }
    @Test public void whatStudioLearnedOpensAndLoads()throws Exception {
        launchAndHoldTheNextRead();press("Studio가 배운 나의 대화 방식");
        see("말투: 따뜻한 말투");
        assertTrue("the read was still open",reading());
    }
    @Test public void sharingSettingsOpenAndAreReadAgain()throws Exception {
        launchAndHoldTheNextRead();int before=consentReads.get();press("사용 경험 공유 설정");
        see("사용 경험을 공유하지 않아요");
        long end=System.currentTimeMillis()+5000;while(consentReads.get()==before&&System.currentTimeMillis()<end)Thread.sleep(25);
        assertEquals("the settings are read again",before+1,consentReads.get());
        assertTrue("the read was still open",reading());
    }
}
