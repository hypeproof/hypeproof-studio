package ai.hypeproof.studio;

import android.content.Context;
import android.graphics.Bitmap;
import android.os.Build;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.*;
import org.junit.runner.RunWith;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.file.Files;
import java.util.*;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import static org.hamcrest.CoreMatchers.is;
import static org.junit.Assert.*;
import static androidx.test.espresso.Espresso.onData;
import static androidx.test.espresso.Espresso.onView;
import static androidx.test.espresso.action.ViewActions.*;
import static androidx.test.espresso.assertion.ViewAssertions.*;
import static androidx.test.espresso.matcher.ViewMatchers.*;
import static androidx.test.espresso.matcher.RootMatchers.isDialog;

/** Real menu, question and status line. The invented Service holds one read of the conversation open during the press. */
@RunWith(AndroidJUnit4.class)
public class DeleteAccountPressTest {
    private Context context;
    private ActivityScenario<QuestionActivity> app;
    @Rule public final org.junit.rules.TestRule deviceFocus=UiSync.deviceFocusRule();
    private final CountDownLatch release=new CountDownLatch(1),held=new CountDownLatch(1);
    private final AtomicBoolean hold=new AtomicBoolean();
    private final AtomicInteger deletions=new AtomicInteger();

    @Before public void setup()throws Exception {
        Assume.assumeTrue(Build.FINGERPRINT.contains("generic")||Build.MODEL.contains("sdk_gphone"));
        context=InstrumentationRegistry.getInstrumentation().getTargetContext();
        File dir=new File(context.getNoBackupFilesDir(),"reflection");if(dir.isDirectory())for(File f:Objects.requireNonNull(dir.listFiles()))Files.delete(f.toPath());
        new ReflectionStorage(context).saveCredentials(new NativeDeviceSignIn.Credentials("leaving-account","leaving-session","synthetic-access","synthetic-refresh",System.currentTimeMillis()+3600000));
        QuestionActivity.testTransport=new NativeDeviceSignIn.Transport(){
            @Override public NativeDeviceSignIn.Reply call(String path,Map<String,String> body,String bearer,NativeDeviceSignIn.Cancel cancel)throws Exception {
                NativeDeviceSignIn.Reply read=SignedInReadFixture.read(path,body,bearer,"leaving-account","leaving-session");if(read!=null)return read;
                if(!path.equals("/me/reflection"))throw new java.io.IOException("No live endpoint in fixture");
                if(hold.get()){held.countDown();release.await(30,TimeUnit.SECONDS);}
                return new NativeDeviceSignIn.Reply(200,Map.of("state",new JSONObject().put("id","personal-reflection").put("revision",0).put("messages",new JSONArray()).put("turn",JSONObject.NULL).put("has_earlier",false),"opening",ReflectionState.OPENING,"hint",ReflectionState.HINT));
            }
            @Override public NativeDeviceSignIn.Reply deleteAccount(String bearer,NativeDeviceSignIn.Cancel cancel){
                assertEquals("synthetic-access",bearer);deletions.incrementAndGet();return new NativeDeviceSignIn.Reply(200,Map.of("ok",true));
            }
        };
    }
    @After public void teardown(){release.countDown();if(app!=null)app.close();QuestionActivity.testTransport=null;}

    private void see(String text)throws Exception {
        long end=System.currentTimeMillis()+5000;Throwable last=null;
        while(System.currentTimeMillis()<end){try{onView(withText(text)).check(matches(isDisplayed()));return;}catch(Throwable t){last=t;Thread.sleep(50);}}
        throw new AssertionError("Not shown: "+text,last);
    }
    private void screenshot(String name)throws Exception {
        Bitmap image=InstrumentationRegistry.getInstrumentation().getUiAutomation().takeScreenshot();assertNotNull(image);
        File dir=new File(context.getExternalFilesDir(null),"evidence");assertTrue(dir.isDirectory()||dir.mkdirs());
        try(FileOutputStream out=new FileOutputStream(new File(dir,name+".png"))){assertTrue(image.compress(Bitmap.CompressFormat.PNG,100,out));}finally{image.recycle();}
    }

    @Test public void thePressWaitsForTheReadSaysSoAndThenDeletes()throws Exception {
        app=ActivityScenario.launch(QuestionActivity.class);UiSync.awaitIdle(onView(withContentDescription("메뉴")));
        hold.set(true);assertTrue("the app did not start its next read",held.await(15,TimeUnit.SECONDS));
        AtomicInteger shown=new AtomicInteger();QuestionActivity.testMenuObservation=value->{if("shown".equals(value.optString("phase")))shown.incrementAndGet();};
        try{UiSync.tapWhileBusy(onView(withContentDescription("메뉴")),"menu",a->shown.get()>0);}finally{QuestionActivity.testMenuObservation=null;}
        onData(is("계정 삭제")).inRoot(isDialog()).perform(click());
        onView(withText("계정 영구 삭제")).inRoot(isDialog()).perform(click());
        see("진행 중인 확인을 마친 뒤 계정을 삭제할게요.");assertEquals(0,deletions.get());screenshot("android-delete-account-waits");
        release.countDown();
        see("계정을 삭제했어요.");assertEquals(1,deletions.get());
        assertNull(new ReflectionStorage(context).loadCredentials());
    }
}
