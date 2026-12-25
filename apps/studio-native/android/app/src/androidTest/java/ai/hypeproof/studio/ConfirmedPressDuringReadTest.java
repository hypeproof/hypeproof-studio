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
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;
import static org.junit.Assert.*;
import static androidx.test.espresso.Espresso.onView;
import static androidx.test.espresso.action.ViewActions.*;
import static androidx.test.espresso.matcher.ViewMatchers.*;
import static androidx.test.espresso.matcher.RootMatchers.isDialog;

/**
 * The visible app reads the conversation every four seconds. What a person confirms inside such a read goes to the
 * Service once, right after it. Each test holds one read open, presses, and only then lets the read end.
 */
@RunWith(AndroidJUnit4.class)
public class ConfirmedPressDuringReadTest {
    private ActivityScenario<QuestionActivity> app;
    @Rule public final org.junit.rules.TestRule deviceFocus=UiSync.deviceFocusRule();
    private final CountDownLatch release=new CountDownLatch(1),held=new CountDownLatch(1);
    private final AtomicBoolean hold=new AtomicBoolean(),waiting=new AtomicBoolean();
    private final List<String> sent=new CopyOnWriteArrayList<>();

    @Before public void setup()throws Exception {
        Assume.assumeTrue(Build.FINGERPRINT.contains("generic")||Build.MODEL.contains("sdk_gphone"));
        Context context=InstrumentationRegistry.getInstrumentation().getTargetContext();
        File dir=new File(context.getNoBackupFilesDir(),"reflection");if(dir.isDirectory())for(File f:Objects.requireNonNull(dir.listFiles()))Files.delete(f.toPath());
        new ReflectionStorage(context).saveCredentials(new NativeDeviceSignIn.Credentials("press-account","press-session","synthetic-access","synthetic-refresh",System.currentTimeMillis()+3600000));
        QuestionActivity.testTransport=(path,body,bearer,cancel)->{
            NativeDeviceSignIn.Reply read=SignedInReadFixture.read(path,body,bearer,"press-account","press-session");if(read!=null)return read;
            if(path.equals("/me/cards?surface=mobile"))return new NativeDeviceSignIn.Reply(200,Map.of("card",question()));
            if(path.endsWith("/shown"))return new NativeDeviceSignIn.Reply(200,Map.of("ok",true));
            if(path.endsWith("/answer")){sent.add(path+" "+body.get("choice"));return new NativeDeviceSignIn.Reply(200,Map.of("ok",true,"thanks","다음 생각을 남겼어요"));}
            if(path.endsWith("/abandon")){sent.add(path);waiting.set(false);return conversation();}
            if(!path.equals("/me/reflection"))throw new java.io.IOException("No live endpoint in fixture");
            if(hold.compareAndSet(true,false)){held.countDown();release.await(30,TimeUnit.SECONDS);}
            return conversation();
        };
    }
    @After public void teardown(){release.countDown();if(app!=null)app.close();QuestionActivity.testTransport=null;}

    private NativeDeviceSignIn.Reply conversation()throws Exception {
        Object turn=waiting.get()?new JSONObject().put("id","turn-1").put("text","기다리는 말").put("status","running").put("created_at",1000).put("updated_at",1000):JSONObject.NULL;
        return new NativeDeviceSignIn.Reply(200,Map.of("state",new JSONObject().put("id","personal-reflection").put("revision",0).put("messages",new JSONArray()).put("turn",turn).put("has_earlier",false),"opening",ReflectionState.OPENING,"hint",ReflectionState.HINT));
    }
    private static JSONObject question()throws Exception {
        return new JSONObject().put("schema","hps-card/1").put("key","growth:fixture").put("kind","team:choice").put("attempt",1).put("expires_at",System.currentTimeMillis()+60000)
            .put("prompt","지금 바꿔 볼 작은 방법은 무엇인가요?").put("segments",new JSONArray()).put("choices",new JSONArray().put(new JSONObject().put("id","next").put("label","한 가지 바꿔 볼게요")))
            .put("select","tap").put("text",JSONObject.NULL).put("actions",new JSONArray()).put("skip","나중에");
    }
    private void launch(){app=ActivityScenario.launch(QuestionActivity.class);UiSync.awaitIdle(onView(withContentDescription("메뉴")));}
    private void holdTheNextRead()throws Exception {hold.set(true);assertTrue("the app did not start its next read",held.await(15,TimeUnit.SECONDS));}
    private void sentOnce(String expected)throws Exception {
        Thread.sleep(500);assertEquals("nothing is sent while the read is open",List.of(),sent);
        release.countDown();
        for(long end=System.currentTimeMillis()+10000;sent.isEmpty()&&System.currentTimeMillis()<end;)Thread.sleep(25);
        Thread.sleep(5000); // One more read of the app: it must not send again.
        assertEquals(List.of(expected),sent);
    }

    @Test public void anAnswerToAQuestionIsSentOnceAfterTheRead()throws Exception {
        launch();UiSync.tap(onView(withText("도착한 질문")),"questions",a->UiSync.field(a,"teamDialog")!=null);
        UiSync.awaitIdle(onView(withText("한 가지 바꿔 볼게요")).inRoot(isDialog()));
        holdTheNextRead();
        onView(withText("한 가지 바꿔 볼게요")).inRoot(isDialog()).perform(click());onView(withText("한 가지 바꿔 볼게요")).inRoot(isDialog()).perform(click());
        sentOnce("/me/cards/growth:fixture/answer next");
    }
    @Test public void recoveringAnAnswerIsAskedOnceAfterTheRead()throws Exception {
        waiting.set(true);launch();UiSync.openMenu();
        onView(withText("응답 확인 복구")).inRoot(isDialog()).perform(click());
        holdTheNextRead();
        onView(withText("확인")).inRoot(isDialog()).perform(click());
        sentOnce("/me/reflection/turns/turn-1/abandon");
    }
}
