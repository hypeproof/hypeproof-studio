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

/** Real Activity and menu; the Service's /me/memory answers come from a synthetic fixture. */
@RunWith(AndroidJUnit4.class)
public class MemoryJourneyTest {
    private ActivityScenario<QuestionActivity> app;
    @Rule public final org.junit.rules.TestRule deviceFocus=UiSync.deviceFocusRule();
    private final List<String> calls=Collections.synchronizedList(new ArrayList<>());
    private final List<Map<String,String>> bodies=Collections.synchronizedList(new ArrayList<>());
    private final AtomicInteger failWrites=new AtomicInteger();
    private final Set<String> gone=Collections.synchronizedSet(new HashSet<>());
    private volatile boolean allGone,failReads;
    private volatile java.util.concurrent.CountDownLatch holdRead;

    @Before public void setup()throws Exception {
        Assume.assumeTrue(Build.FINGERPRINT.contains("generic")||Build.MODEL.contains("sdk_gphone"));
        Context context=InstrumentationRegistry.getInstrumentation().getTargetContext();
        File dir=new File(context.getNoBackupFilesDir(),"reflection");if(dir.isDirectory())for(File f:Objects.requireNonNull(dir.listFiles()))Files.delete(f.toPath());
        new ReflectionStorage(context).saveCredentials(new NativeDeviceSignIn.Credentials("memory-account","memory-session","synthetic-access","synthetic-refresh",System.currentTimeMillis()+3600000));
        QuestionActivity.testTransport=(path,body,bearer,cancel)->{
            NativeDeviceSignIn.Reply read=SignedInReadFixture.read(path,body,bearer,"memory-account","memory-session");if(read!=null)return read;
            if(!path.equals("/me/reflection"))throw new java.io.IOException("No live endpoint in fixture");
            return new NativeDeviceSignIn.Reply(200,Map.of("state",new JSONObject().put("id","personal-reflection").put("revision",0).put("messages",new JSONArray()).put("turn",JSONObject.NULL).put("has_earlier",false),"opening",ReflectionState.OPENING,"hint",ReflectionState.HINT));
        };
        QuestionActivity.testMemory=(method,suffix,body,bearer,cancel)->{
            assertEquals("synthetic-access",bearer);calls.add(method+" "+suffix);bodies.add(body);
            if(method.equals("GET")){
                var hold=holdRead;if(hold!=null)hold.await(10,java.util.concurrent.TimeUnit.SECONDS);
                if(failReads)throw new java.io.IOException("offline");
                List<Map<String,Object>> items=new ArrayList<>();
                if(!allGone){
                    if(!gone.contains("m1"))items.add(Map.of("id","m1","said","저는 밤에 공부해요","interpretation","밤 시간대를 선호함"));
                    if(!gone.contains("m2"))items.add(Map.of("id","m2","said","발표가 떨려요","interpretation","발표 불안을 느낌"));
                }
                return new NativeDeviceSignIn.Reply(200,Map.of("enabled",true,"items",items));
            }
            if(failWrites.getAndUpdate(n->Math.max(0,n-1))>0)return new NativeDeviceSignIn.Reply(500,Map.of("error","unavailable"));
            if(method.equals("DELETE")&&suffix.startsWith("/items/"))gone.add(suffix.substring(7));
            if(method.equals("DELETE")&&suffix.isEmpty())allGone=true;
            return new NativeDeviceSignIn.Reply(200,Map.of("ok",true));
        };
    }
    @After public void teardown(){var hold=holdRead;if(hold!=null)hold.countDown();if(app!=null)app.close();QuestionActivity.testTransport=null;QuestionActivity.testMemory=null;}

    private void openFromMenu()throws Exception {
        AtomicInteger shown=new AtomicInteger();
        QuestionActivity.testMenuObservation=value->{if("shown".equals(value.optString("phase")))shown.incrementAndGet();};
        try{UiSync.tap(onView(withContentDescription("메뉴")),"menu",a->shown.get()>0);}finally{QuestionActivity.testMenuObservation=null;}
        onView(withText("Studio가 기억하는 나")).inRoot(isDialog()).perform(click());
    }
    private void see(String text)throws Exception {
        long end=System.currentTimeMillis()+5000;Throwable last=null;
        while(System.currentTimeMillis()<end){try{onView(withText(text)).inRoot(isDialog()).check(matches(isDisplayed()));return;}catch(Throwable t){last=t;Thread.sleep(50);}}
        throw new AssertionError("Not shown: "+text,last);
    }
    private void notSeen(String text)throws Exception {
        Thread.sleep(300);onView(withText(text)).inRoot(isDialog()).check(doesNotExist());
    }
    private void eraseItem(String said){onView(withContentDescription("지우기: "+said)).inRoot(isDialog()).perform(click());}

    // TC-0118
    @Test public void settingsShowItemsAndErasingOneRemovesItAfterAFailedTry()throws Exception {
        app=ActivityScenario.launch(QuestionActivity.class);openFromMenu();
        see("저는 밤에 공부해요");see("밤 시간대를 선호함");see("발표가 떨려요");
        failWrites.set(1);eraseItem("저는 밤에 공부해요");
        see("지우지 못했어요. 이 내용은 그대로 남아 있어요. 다시 시도해 주세요.");see("저는 밤에 공부해요");
        eraseItem("저는 밤에 공부해요");
        see("지웠어요. 이 내용은 질문에 다시 쓰지 않아요");notSeen("저는 밤에 공부해요");see("발표가 떨려요");
        assertEquals(List.of("GET ","DELETE /items/m1","DELETE /items/m1"),calls);
    }

    // TC-0117
    @Test public void deleteAllAndStopRememberingSendTheirCalls()throws Exception {
        app=ActivityScenario.launch(QuestionActivity.class);openFromMenu();see("발표가 떨려요");
        onView(withText("기억하기 멈추기")).inRoot(isDialog()).perform(click());
        see("기억하기를 멈췄어요");
        onView(withText("모두 지우기")).inRoot(isDialog()).perform(click());onView(withText("지우기")).inRoot(isDialog()).perform(click());
        see("모두 지웠어요. 이 내용은 질문에 다시 쓰지 않아요");notSeen("발표가 떨려요");
        assertEquals(List.of("GET ","PUT /settings","DELETE "),calls);
        assertEquals(Map.of("enabled","false"),bodies.get(1));assertNull(bodies.get(2));
    }

    // TC-0120
    @Test public void reopeningReadsTheServiceAgainInsteadOfShowingAStoredCopy()throws Exception {
        app=ActivityScenario.launch(QuestionActivity.class);openFromMenu();see("발표가 떨려요");
        onView(withText("닫기")).inRoot(isDialog()).perform(click());
        gone.add("m2");openFromMenu();
        see("저는 밤에 공부해요");notSeen("발표가 떨려요");
        assertEquals(List.of("GET ","GET "),calls);
    }

    // TC-0120
    @Test public void reopeningWhileTheReadIsPendingThenFailsNeverShowsTheEarlierItems()throws Exception {
        app=ActivityScenario.launch(QuestionActivity.class);openFromMenu();see("저는 밤에 공부해요");see("발표가 떨려요");
        onView(withText("닫기")).inRoot(isDialog()).perform(click());
        gone.add("m2");failReads=true;holdRead=new java.util.concurrent.CountDownLatch(1);openFromMenu();
        see("불러오고 있어요.");
        onView(withText("저는 밤에 공부해요")).inRoot(isDialog()).check(doesNotExist());notSeen("발표가 떨려요");notSeen("밤 시간대를 선호함");
        holdRead.countDown();
        see("기억한 내용을 불러오지 못했어요. 다시 시도해 주세요.");
        notSeen("저는 밤에 공부해요");notSeen("발표가 떨려요");notSeen("발표 불안을 느낌");
        assertEquals(List.of("GET ","GET "),calls);
    }
}
