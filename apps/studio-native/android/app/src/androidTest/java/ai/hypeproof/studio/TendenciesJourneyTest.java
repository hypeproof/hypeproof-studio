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
import java.util.concurrent.atomic.AtomicInteger;
import static org.junit.Assert.*;
import static androidx.test.espresso.Espresso.onView;
import static androidx.test.espresso.action.ViewActions.*;
import static androidx.test.espresso.assertion.ViewAssertions.*;
import static androidx.test.espresso.matcher.ViewMatchers.*;
import static androidx.test.espresso.matcher.RootMatchers.isDialog;

/** Real Activity and menu; the Service's /me/tendencies answers come from a synthetic fixture. */
@RunWith(AndroidJUnit4.class)
public class TendenciesJourneyTest {
    private ActivityScenario<QuestionActivity> app;
    @Rule public final org.junit.rules.TestRule deviceFocus=UiSync.deviceFocusRule();
    private final List<String> calls=Collections.synchronizedList(new ArrayList<>());
    private final List<Map<String,String>> bodies=Collections.synchronizedList(new ArrayList<>());
    private final AtomicInteger failWrites=new AtomicInteger();
    private volatile boolean notReady;
    private volatile String tone="warm";

    @Before public void setup()throws Exception {
        Assume.assumeTrue(Build.FINGERPRINT.contains("generic")||Build.MODEL.contains("sdk_gphone"));
        Context context=InstrumentationRegistry.getInstrumentation().getTargetContext();
        File dir=new File(context.getNoBackupFilesDir(),"reflection");if(dir.isDirectory())for(File f:Objects.requireNonNull(dir.listFiles()))Files.delete(f.toPath());
        new ReflectionStorage(context).saveCredentials(new NativeDeviceSignIn.Credentials("tendency-account","tendency-session","synthetic-access","synthetic-refresh",System.currentTimeMillis()+3600000));
        QuestionActivity.testTransport=(path,body,bearer,cancel)->{
            NativeDeviceSignIn.Reply read=SignedInReadFixture.read(path,body,bearer,"tendency-account","tendency-session");if(read!=null)return read;
            if(!path.equals("/me/reflection"))throw new java.io.IOException("No live endpoint in fixture");
            return new NativeDeviceSignIn.Reply(200,Map.of("state",new JSONObject().put("id","personal-reflection").put("revision",0).put("messages",new JSONArray()).put("turn",JSONObject.NULL).put("has_earlier",false),"opening",ReflectionState.OPENING,"hint",ReflectionState.HINT));
        };
        QuestionActivity.testTendencies=(method,body,bearer,cancel)->{
            assertEquals("synthetic-access",bearer);calls.add(method);bodies.add(body);
            if(method.equals("GET")){
                if(notReady)return new NativeDeviceSignIn.Reply(503,Map.of("error","tendencies_not_ready"));
                return new NativeDeviceSignIn.Reply(200,Map.of("length","short","tone",tone,"question_ratio",0.3,"learning","on"));
            }
            if(failWrites.getAndUpdate(n->Math.max(0,n-1))>0)return new NativeDeviceSignIn.Reply(500,Map.of("error","unavailable"));
            if(method.equals("DELETE"))notReady=true;
            return new NativeDeviceSignIn.Reply(200,Map.of("ok",true));
        };
    }
    @After public void teardown(){if(app!=null)app.close();QuestionActivity.testTransport=null;QuestionActivity.testTendencies=null;}

    private void openFromMenu()throws Exception {
        AtomicInteger shown=new AtomicInteger();
        QuestionActivity.testMenuObservation=value->{if("shown".equals(value.optString("phase")))shown.incrementAndGet();};
        try{UiSync.tap(onView(withContentDescription("메뉴")),"menu",a->shown.get()>0);}finally{QuestionActivity.testMenuObservation=null;}
        onView(withText("Studio가 배운 나의 대화 방식")).inRoot(isDialog()).perform(click());
    }
    private void see(String text)throws Exception {
        long end=System.currentTimeMillis()+5000;Throwable last=null;
        while(System.currentTimeMillis()<end){try{onView(withText(text)).inRoot(isDialog()).check(matches(isDisplayed()));return;}catch(Throwable t){last=t;Thread.sleep(50);}}
        throw new AssertionError("Not shown: "+text,last);
    }
    private void notSeen(String text)throws Exception {
        Thread.sleep(300);onView(withText(text)).inRoot(isDialog()).check(doesNotExist());
    }

    // TC-0114
    @Test public void settingsShowThreeItemsAndStopLearningSendsLearningOffAfterARetry()throws Exception {
        failWrites.set(1);
        app=ActivityScenario.launch(QuestionActivity.class);openFromMenu();
        see("답 길이: 짧게");see("말투: 따뜻한 말투");see("질문 비율: 30%");
        onView(withText("배우기 멈추기")).inRoot(isDialog()).perform(click());
        see("배우기를 멈추지 못했어요. 다시 시도해 주세요.");notSeen("배우기를 멈췄어요");
        onView(withText("배우기 멈추기")).inRoot(isDialog()).perform(click());
        see("배우기를 멈췄어요");
        assertEquals(List.of("PATCH","PATCH"),calls.subList(1,calls.size()));
        for(Map<String,String> body:bodies.subList(1,bodies.size()))assertEquals(Map.of("learning","off"),body);
    }

    // TC-0113
    @Test public void unknownCodeIsHiddenAndANotReadyReadSaysNothingWasLearned()throws Exception {
        tone="unheard-of";
        app=ActivityScenario.launch(QuestionActivity.class);openFromMenu();
        see("답 길이: 짧게");see("질문 비율: 30%");notSeen("말투: unheard-of");notSeen("unheard-of");
        onView(withText("닫기")).inRoot(isDialog()).perform(click());
        notReady=true;openFromMenu();
        see("아직 배운 것이 없어요");
    }

    // TC-0115
    @Test public void deleteAllWaitsForConfirmationAndKeepsItemsUntilTheServiceAccepts()throws Exception {
        app=ActivityScenario.launch(QuestionActivity.class);openFromMenu();see("답 길이: 짧게");
        onView(withText("모두 지우기")).inRoot(isDialog()).perform(click());
        onView(withText("취소")).inRoot(isDialog()).perform(click());
        Thread.sleep(300);assertEquals(List.of("GET"),calls);see("답 길이: 짧게");
        failWrites.set(1);
        onView(withText("모두 지우기")).inRoot(isDialog()).perform(click());onView(withText("지우기")).inRoot(isDialog()).perform(click());
        see("지우지 못했어요. 기존 항목은 그대로 남아 있어요. 다시 시도해 주세요.");see("답 길이: 짧게");
        onView(withText("모두 지우기")).inRoot(isDialog()).perform(click());onView(withText("지우기")).inRoot(isDialog()).perform(click());
        see("모두 지웠어요. 아직 배운 것이 없어요");notSeen("답 길이: 짧게");
        assertEquals(List.of("GET","DELETE","DELETE"),calls);
        for(Map<String,String> body:bodies.subList(1,bodies.size()))assertNull(body);
    }
}
