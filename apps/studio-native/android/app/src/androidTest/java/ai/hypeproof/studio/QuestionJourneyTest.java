package ai.hypeproof.studio;

import android.content.Context;
import android.graphics.Bitmap;
import android.os.Build;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.json.*;
import org.junit.*;
import org.junit.runner.RunWith;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.*;
import static org.junit.Assert.*;
import static androidx.test.espresso.Espresso.onView;
import static androidx.test.espresso.action.ViewActions.*;
import static androidx.test.espresso.assertion.ViewAssertions.*;
import static androidx.test.espresso.matcher.ViewMatchers.*;

/** Disposable emulator only. Fake network, real Activity / AtomicFile / Android Keystore. */
@RunWith(AndroidJUnit4.class)
public class QuestionJourneyTest {
    private Context context;private ActivityScenario<QuestionActivity> app;
    @Before public void setup() throws Exception {
        Assume.assumeTrue(Build.FINGERPRINT.contains("generic")||Build.MODEL.contains("sdk_gphone"));
        context=InstrumentationRegistry.getInstrumentation().getTargetContext();
        File dir=new File(context.getNoBackupFilesDir(),"reflection");if(dir.isDirectory())for(File f:Objects.requireNonNull(dir.listFiles()))Files.delete(f.toPath());
        QuestionActivity.testTransport=(p,b,t,c)->{NativeDeviceSignIn.Reply accountRead=SignedInReadFixture.read(p,b,t,"test-account","test-session");if(accountRead!=null)return accountRead;if(!p.equals("/me/reflection"))throw new IOException("No live endpoint in fixture");return new NativeDeviceSignIn.Reply(200,Map.of("state",new JSONObject().put("id","personal-reflection").put("revision",2).put("messages",new JSONArray().put(new JSONObject().put("id","fixture-user").put("role","user").put("content","최근에 이웃의 말을 들어줬어요").put("created_at",1000))).put("turn",JSONObject.NULL).put("has_earlier",false),"opening",ReflectionState.OPENING,"hint",ReflectionState.HINT));};
    }
    @After public void teardown(){if(app!=null)app.close();QuestionActivity.testTransport=null;}
    @Rule public final org.junit.rules.TestWatcher failureEvidence=UiSync.failureWatcher();
    @Rule public final org.junit.rules.TestRule deviceFocus=UiSync.deviceFocusRule();
    /** One idle tap on a voice control that must start exactly one new capture. */
    private void startVoice(String control,VoiceFixture voice){
        int before=voice.starts;android.speech.RecognitionListener previous=voice.capture;
        UiSync.tap(onView(withContentDescription(control)),control,a->voice.starts==before+1&&voice.capture!=null&&voice.capture!=previous);
    }
    private static boolean composerFocused(QuestionActivity a){return ((android.view.View)UiSync.field(a,"composer")).hasFocus();}
    private void ready()throws Exception{for(int i=0;i<100;i++){java.util.concurrent.atomic.AtomicBoolean busy=new java.util.concurrent.atomic.AtomicBoolean();app.onActivity(a->{try{var field=QuestionActivity.class.getDeclaredField("model");field.setAccessible(true);busy.set(((ReflectionModel)field.get(a)).busy);}catch(Exception e){throw new AssertionError(e);}});if(!busy.get())return;Thread.sleep(50);}throw new AssertionError("fixture did not settle");}
    private void screen(String name)throws Exception{Bitmap pixels=InstrumentationRegistry.getInstrumentation().getUiAutomation().takeScreenshot();assertNotNull(pixels);File dir=new File(context.getExternalFilesDir(null),"evidence");assertTrue(dir.isDirectory()||dir.mkdirs());try(FileOutputStream out=new FileOutputStream(new File(dir,name+".png"))){assertTrue(pixels.compress(Bitmap.CompressFormat.PNG,100,out));}pixels.recycle();}
    private static ReflectionModel questionModel(QuestionActivity a){try{var field=QuestionActivity.class.getDeclaredField("model");field.setAccessible(true);return (ReflectionModel)field.get(a);}catch(Exception e){throw new AssertionError(e);}}
    private static NativeDeviceSignIn.Reply stopSnapshot(JSONObject request,String status)throws Exception{
        JSONObject turn=request==null?null:new JSONObject(request.toString()).put("status",status);
        JSONArray messages=new JSONArray();if(turn!=null)messages.put(new JSONObject().put("id",turn.getString("id")).put("role","user").put("content",turn.getString("text")).put("created_at",1000));
        return new NativeDeviceSignIn.Reply(200,Map.of("state",new JSONObject().put("id","personal-reflection").put("revision",turn==null?0:3).put("messages",messages).put("turn",turn==null?JSONObject.NULL:turn).put("has_earlier",false),"opening",ReflectionState.OPENING,"hint",ReflectionState.HINT));
    }
    @Test public void sendDuringHeldHistoryUsesOneDurableIntentAndKeepsLaterDraft()throws Exception{
        var entered=new java.util.concurrent.CountDownLatch(1);var release=new java.util.concurrent.CountDownLatch(1);
        var sent=new java.util.concurrent.atomic.AtomicReference<Map<String,String>>();var posts=new java.util.concurrent.atomic.AtomicInteger();
        ReflectionStorage store=new ReflectionStorage(context);store.saveCredentials(new NativeDeviceSignIn.Credentials("test-account","test-session","synthetic-access","synthetic-refresh",System.currentTimeMillis()+3600000));
        ReflectionState initial=new ReflectionState("test-account");initial.draft="동기화가 끝나기 전에 보낼 내 생각";store.save(initial);
        QuestionActivity.testTransport=(path,body,bearer,cancel)->{
            NativeDeviceSignIn.Reply accountRead=SignedInReadFixture.read(path,body,bearer,"test-account","test-session");
            if(accountRead!=null)return accountRead;
            assertEquals("synthetic-access",bearer);
            if(path.equals("/me/reflection")){
                entered.countDown();if(!release.await(12,java.util.concurrent.TimeUnit.SECONDS))throw new IOException("held history not released");
                if(sent.get()==null)return new NativeDeviceSignIn.Reply(200,Map.of("state",new JSONObject().put("id","personal-reflection").put("revision",7).put("messages",new JSONArray()).put("turn",JSONObject.NULL).put("has_earlier",false),"opening",ReflectionState.OPENING,"hint",ReflectionState.HINT));
            }else{assertEquals("/me/reflection/turns",path);posts.incrementAndGet();sent.set(new HashMap<>(body));assertEquals("7",body.get("revision"));}
            Map<String,String> value=sent.get();JSONObject turn=new JSONObject().put("id",value.get("id")).put("text",value.get("text")).put("status","completed").put("created_at",1000).put("updated_at",1001);
            JSONArray messages=new JSONArray().put(new JSONObject().put("id",value.get("id")).put("role","user").put("content",value.get("text")).put("created_at",1000)).put(new JSONObject().put("id","queued-answer").put("role","assistant").put("content","그 경험에서 무엇을 바꾸고 싶으세요?").put("created_at",1001));
            return new NativeDeviceSignIn.Reply(200,Map.of("state",new JSONObject().put("id","personal-reflection").put("revision",8).put("messages",messages).put("turn",turn).put("has_earlier",false),"opening",ReflectionState.OPENING,"hint",ReflectionState.HINT));
        };
        try{
            app=ActivityScenario.launch(QuestionActivity.class);assertTrue(entered.await(3,java.util.concurrent.TimeUnit.SECONDS));drain();
            onView(withText("보내기")).check(matches(isEnabled())).perform(click());
            ReflectionState queued=store.load("test-account");String id=queued.request.getString("id");assertEquals(initial.draft,queued.request.getString("text"));assertEquals("local",queued.status());assertEquals(0,posts.get());
            onView(withContentDescription("질문 대화 입력")).perform(replaceText("기다리는 동안 적은 다음 생각"),closeSoftKeyboard());onView(withText("보내기")).check(matches(org.hamcrest.Matchers.not(isEnabled())));
            screen("android-send-waits-for-history");release.countDown();ready();drain();
            onView(withText("그 경험에서 무엇을 바꾸고 싶으세요?")).check(matches(isDisplayed()));onView(withContentDescription("질문 대화 입력")).check(matches(withText("기다리는 동안 적은 다음 생각")));
            assertEquals(1,posts.get());assertEquals(id,sent.get().get("id"));assertEquals(initial.draft,sent.get().get("text"));assertEquals("completed",store.load("test-account").status());
            app.close();app=ActivityScenario.launch(QuestionActivity.class);ready();drain();assertEquals(1,posts.get());assertEquals(id,store.load("test-account").request.getString("id"));onView(withContentDescription("질문 대화 입력")).check(matches(withText("기다리는 동안 적은 다음 생각")));screen("android-queued-send-restored");
        }finally{release.countDown();}
    }
    @Test public void leavingWhileSendWaitsForHistoryKeepsWordsWithoutLaterDispatch()throws Exception{
        var entered=new java.util.concurrent.CountDownLatch(1);var release=new java.util.concurrent.CountDownLatch(1);var posts=new java.util.concurrent.atomic.AtomicInteger();
        ReflectionStorage store=new ReflectionStorage(context);store.saveCredentials(new NativeDeviceSignIn.Credentials("test-account","test-session","synthetic-access","synthetic-refresh",System.currentTimeMillis()+3600000));
        ReflectionState initial=new ReflectionState("test-account");initial.draft="나중에 직접 다시 확인할 질문";store.save(initial);
        QuestionActivity.testTransport=(path,body,bearer,cancel)->{
            NativeDeviceSignIn.Reply accountRead=SignedInReadFixture.read(path,body,bearer,"test-account","test-session");
            if(accountRead!=null)return accountRead;
            if(body!=null){posts.incrementAndGet();throw new AssertionError("Leaving must not dispatch a queued question");}
            assertEquals("/me/reflection",path);entered.countDown();if(!release.await(10,java.util.concurrent.TimeUnit.SECONDS))throw new IOException("held history not released");return stopSnapshot(null,"pending");
        };
        try{
            app=ActivityScenario.launch(QuestionActivity.class);assertTrue(entered.await(3,java.util.concurrent.TimeUnit.SECONDS));drain();onView(withText("보내기")).check(matches(isEnabled())).perform(click());String id=store.load("test-account").request.getString("id");
            app.moveToState(androidx.lifecycle.Lifecycle.State.CREATED);release.countDown();app.moveToState(androidx.lifecycle.Lifecycle.State.RESUMED);ready();drain();
            assertEquals(0,posts.get());assertEquals(id,store.load("test-account").request.getString("id"));assertEquals(initial.draft,store.load("test-account").request.getString("text"));
            app.close();app=ActivityScenario.launch(QuestionActivity.class);ready();drain();assertEquals(0,posts.get());assertEquals(id,store.load("test-account").request.getString("id"));onView(withText(initial.draft)).check(matches(isDisplayed()));screen("android-queued-send-background");
        }finally{release.countDown();}
    }
    @Test public void heldVoiceResponseCanStopBeforePostReturnsAndKeepsWordsAcrossRestart()throws Exception{
        var posted=new java.util.concurrent.CountDownLatch(1);var stopRead=new java.util.concurrent.CountDownLatch(1);var releasePost=new java.util.concurrent.CountDownLatch(1);var postReturned=new java.util.concurrent.CountDownLatch(1);var releaseCancel=new java.util.concurrent.CountDownLatch(1);
        var registered=new java.util.concurrent.atomic.AtomicBoolean();var cancelled=new java.util.concurrent.atomic.AtomicBoolean();var posts=new java.util.concurrent.atomic.AtomicInteger();var cancels=new java.util.concurrent.atomic.AtomicInteger();var request=new java.util.concurrent.atomic.AtomicReference<JSONObject>();
        QuestionActivity.testTransport=(path,body,bearer,cancel)->{
            NativeDeviceSignIn.Reply accountRead=SignedInReadFixture.read(path,body,bearer,"test-account","test-session");
            if(accountRead!=null)return accountRead;
            assertEquals("synthetic-access",bearer);
            if(path.equals("/me/reflection/turns")){
                posts.incrementAndGet();JSONObject value=new JSONObject().put("id",body.get("id")).put("text",body.get("text")).put("created_at",1000).put("updated_at",1000);request.set(value);posted.countDown();
                try{if(!releasePost.await(15,java.util.concurrent.TimeUnit.SECONDS))throw new IOException("held fixture not released");return stopSnapshot(value,"completed");}finally{postReturned.countDown();}
            }
            if(path.equals("/me/reflection")){if(request.get()!=null)stopRead.countDown();return stopSnapshot(registered.get()?request.get():null,cancelled.get()?"cancelled":"running");}
            assertEquals("/me/reflection/turns/"+request.get().getString("id")+"/cancel",path);assertTrue(registered.get());cancels.incrementAndGet();
            if(!releaseCancel.await(8,java.util.concurrent.TimeUnit.SECONDS))throw new IOException("cancel fixture not released");cancelled.set(true);return stopSnapshot(request.get(),"cancelled");
        };
        ReflectionStorage store=new ReflectionStorage(context);store.saveCredentials(new NativeDeviceSignIn.Credentials("test-account","test-session","synthetic-access","synthetic-refresh",System.currentTimeMillis()+3600000));
        try{
            app=ActivityScenario.launch(QuestionActivity.class);ready();VoiceFixture voice=new VoiceFixture();app.onActivity(a->voice.install(a));
            startVoice("음성 대화",voice);app.onActivity(a->voice.result("중지해도 남겨 둘 나의 말"));assertTrue(posted.await(3,java.util.concurrent.TimeUnit.SECONDS));drain();
            onView(withText("응답 수신 멈추기")).check(matches(isCompletelyDisplayed())).check((v,e)->{if(e!=null)throw e;assertTrue(v.getHeight()>=48*v.getResources().getDisplayMetrics().density);});
            onView(withText("응답 수신 멈추기")).perform(click());onView(withText("멈추기")).perform(click());assertTrue(stopRead.await(3,java.util.concurrent.TimeUnit.SECONDS));drain();
            assertEquals(0,cancels.get());assertEquals("local",store.load("test-account").status());assertFalse(voice.controller.session.active());
            onView(withContentDescription("질문 대화 입력")).perform(replaceText("답변을 기다리며 적은 다른 글"),closeSoftKeyboard());
            screen("android-response-stop-pending");
            registered.set(true);releaseCancel.countDown();ready();drain();
            releasePost.countDown();assertTrue(postReturned.await(3,java.util.concurrent.TimeUnit.SECONDS));
            // The transport returning precedes ui.accept. Wait for the actual
            // model callback to consume the late result before asserting state.
            var consumed=new java.util.concurrent.atomic.AtomicBoolean();for(int i=0;i<100&&!consumed.get();i++){app.onActivity(a->{try{var f=ReflectionModel.class.getDeclaredField("responseFlight");f.setAccessible(true);consumed.set(f.get(questionModel(a))==null);}catch(Exception e){throw new AssertionError(e);}});if(!consumed.get())Thread.sleep(25);}assertTrue("late response callback consumed",consumed.get());drain();
            assertEquals(1,voice.starts);assertEquals(0,voice.spoken.size());assertEquals(1,posts.get());assertEquals(1,cancels.get());assertFalse(voice.controller.session.active());
            ReflectionState saved=store.load("test-account");assertEquals("cancelled",saved.status());assertEquals(request.get().getString("id"),saved.request.getString("id"));assertEquals("중지해도 남겨 둘 나의 말",saved.request.getString("text"));assertEquals("답변을 기다리며 적은 다른 글",saved.draft);
            app.close();app=ActivityScenario.launch(QuestionActivity.class);ready();onView(withContentDescription("질문 대화 입력")).check(matches(withText(saved.draft)));onView(withText("중지해도 남겨 둘 나의 말")).check(matches(isDisplayed()));assertEquals("cancelled",store.load("test-account").status());assertEquals(1,posts.get());screen("android-response-stop-restored");
        }finally{releasePost.countDown();releaseCancel.countDown();}
    }
    @Test public void stopDuringAdmissionFailureShowsMonthlyReasonWithoutPretendingCancellation()throws Exception{
        var posted=new java.util.concurrent.CountDownLatch(1);var release=new java.util.concurrent.CountDownLatch(1);var request=new java.util.concurrent.atomic.AtomicReference<JSONObject>();var posts=new java.util.concurrent.atomic.AtomicInteger();var cancels=new java.util.concurrent.atomic.AtomicInteger();
        QuestionActivity.testTransport=(path,body,bearer,cancel)->{
            NativeDeviceSignIn.Reply accountRead=SignedInReadFixture.read(path,body,bearer,"test-account","test-session");
            if(accountRead!=null)return accountRead;
            if(path.equals("/me/reflection/turns")){posts.incrementAndGet();request.set(new JSONObject().put("id",body.get("id")).put("text",body.get("text")).put("created_at",1000).put("updated_at",1000));posted.countDown();if(!release.await(12,java.util.concurrent.TimeUnit.SECONDS))throw new IOException("fixture body not released");return new NativeDeviceSignIn.Reply(429,Map.of("error","reflection_monthly_limit"));}
            if(path.endsWith("/cancel")){cancels.incrementAndGet();throw new AssertionError("terminal failure must not cancel");}
            assertEquals("/me/reflection",path);return stopSnapshot(request.get(),"failed");
        };
        ReflectionStorage store=new ReflectionStorage(context);store.saveCredentials(new NativeDeviceSignIn.Credentials("test-account","test-session","synthetic-access","synthetic-refresh",System.currentTimeMillis()+3600000));
        try{
            app=ActivityScenario.launch(QuestionActivity.class);ready();onView(withContentDescription("질문 대화 입력")).perform(replaceText("한도에 닿아도 지킬 말"),closeSoftKeyboard());onView(withText("보내기")).perform(click());assertTrue(posted.await(3,java.util.concurrent.TimeUnit.SECONDS));
            onView(withText("응답 수신 멈추기")).perform(click());onView(withText("멈추기")).perform(click());
            var failed=new java.util.concurrent.atomic.AtomicBoolean();for(int i=0;i<60&&!failed.get();i++){app.onActivity(a->failed.set(questionModel(a).state.status().equals("failed")));if(!failed.get())Thread.sleep(25);}assertTrue(failed.get());
            release.countDown();ready();drain();onView(withText("이번 달 이용 한도에 닿았습니다. 다음 달에 다시 쓸 수 있습니다. 만든 파일과 대화는 그대로 남아 있습니다.")).check(matches(isDisplayed()));
            assertEquals("failed",store.load("test-account").status());assertEquals("한도에 닿아도 지킬 말",store.load("test-account").request.getString("text"));assertEquals(1,posts.get());assertEquals(0,cancels.get());screen("android-response-stop-monthly");
        }finally{release.countDown();}
    }
    @Test public void launcherStartsWithEditableGuestDraftAndConsentCanBeDeclined()throws Exception{
        assertEquals(QuestionActivity.class.getName(),context.getPackageManager().getLaunchIntentForPackage(context.getPackageName()).getComponent().getClassName());
        java.util.concurrent.atomic.AtomicInteger calls=new java.util.concurrent.atomic.AtomicInteger();
        QuestionActivity.testTransport=(p,b,t,c)->{calls.incrementAndGet();throw new IOException("No guest network");};
        app=ActivityScenario.launch(QuestionActivity.class);
        onView(withText(ReflectionState.OPENING)).check(matches(isDisplayed()));
        onView(withContentDescription("질문 대화 입력")).check(matches(isDisplayed())).perform(replaceText("  로그인 전 내 생각\n다음 줄  "),closeSoftKeyboard());
        onView(withText("로그인")).perform(click());onView(withText("동의하고 로그인")).check(matches(isDisplayed()));screen("android-question-consent");
        onView(withText("나중에")).perform(click());assertNull(new ReflectionStorage(context).loadCredentials());
        app.close();app=ActivityScenario.launch(QuestionActivity.class);
        onView(withContentDescription("질문 대화 입력")).check(matches(withText("  로그인 전 내 생각\n다음 줄  ")));assertEquals("  로그인 전 내 생각\n다음 줄  ",new ReflectionStorage(context).loadGuestDraft());assertEquals(0,calls.get());screen("android-question-home");
    }
    @Test public void emptyGuestCanOpenLoginAndCancelWithoutDraftOrNetwork()throws Exception{
        java.util.concurrent.atomic.AtomicInteger calls=new java.util.concurrent.atomic.AtomicInteger();
        QuestionActivity.testTransport=(p,b,t,c)->{calls.incrementAndGet();throw new IOException("No request before login consent");};
        app=ActivityScenario.launch(QuestionActivity.class);
        onView(withContentDescription("질문 대화 입력")).check(matches(withText("")));
        onView(withText("로그인")).check(matches(isEnabled())).perform(click());
        onView(withText("동의하고 로그인")).check(matches(isDisplayed()));screen("android-design-empty-login");onView(withText("나중에")).perform(click());
        onView(withContentDescription("질문 대화 입력")).check(matches(withText("")));
        ReflectionStorage store=new ReflectionStorage(context);assertEquals("",store.loadGuestDraft());assertNull(store.loadCredentials());assertEquals(0,calls.get());
    }
    private final java.util.List<JSONObject> dictationTouchEvents=new java.util.ArrayList<>();
    private void dictationTouch(String phase,QuestionActivity activity,android.view.View target,VoiceFixture voice,android.view.MotionEvent event){
        try{
            ReflectionModel model=questionModel(activity);
            var hostField=NativeVoice.class.getDeclaredField("host");hostField.setAccessible(true);NativeVoice.Host host=(NativeVoice.Host)hostField.get(voice.controller);
            var composerField=QuestionActivity.class.getDeclaredField("composer");composerField.setAccessible(true);android.view.View composer=(android.view.View)composerField.get(activity);
            int[] xy=new int[2];target.getLocationOnScreen(xy);android.graphics.Rect visible=new android.graphics.Rect();boolean hasVisibleRect=target.getGlobalVisibleRect(visible);
            JSONObject row=new JSONObject().put("phase",phase).put("uptime_ms",android.os.SystemClock.uptimeMillis())
                .put("target_identity",System.identityHashCode(target)).put("attached",target.isAttachedToWindow()).put("enabled",target.isEnabled()).put("pressed",target.isPressed())
                .put("x",xy[0]).put("y",xy[1]).put("width",target.getWidth()).put("height",target.getHeight()).put("window_focus",target.hasWindowFocus())
                .put("shown",target.isShown()).put("clickable",target.isClickable()).put("visible_rect",hasVisibleRect).put("visible_width",visible.width()).put("visible_height",visible.height())
                .put("busy",model.busy).put("read_only",model.readOnly).put("guest_read_only",model.guestReadOnly).put("signed_in",model.account()!=null)
                .put("model_error_present",model.error!=null&&!model.error.isEmpty())
                .put("foreground",host.foreground()).put("voice_allowed",host.allowed(false)).put("scope_present",host.projectID()!=null).put("composer_focused",composer.hasFocus()).put("capture_starts",voice.starts).put("voice_phase",voice.controller.session.phase().name()).put("long_press_timeout_ms",android.view.ViewConfiguration.getLongPressTimeout());
            if(event!=null)row.put("action",event.getActionMasked()).put("event_time_ms",event.getEventTime()).put("down_time_ms",event.getDownTime()).put("event_duration_ms",event.getEventTime()-event.getDownTime());
            dictationTouchEvents.add(row);
        }catch(Exception error){throw new AssertionError(error);}
    }
    private void saveDictationTouch(String outcome)throws Exception{
        saveDictationTouch(outcome,"guest-dictation/touch.json");
    }
    private void saveDictationTouch(String outcome,String filename)throws Exception{
        File file=new File(context.getExternalFilesDir(null),"evidence/"+filename);File dir=file.getParentFile();assertTrue(dir.isDirectory()||dir.mkdirs());
        Files.write(file.toPath(),new JSONObject().put("outcome",outcome).put("events",new JSONArray(dictationTouchEvents)).toString(2).getBytes(StandardCharsets.UTF_8));
    }
    @Test public void guestDictationAndBackgroundPreserveWordsWithoutAnAccountOrSend()throws Exception{
        java.util.concurrent.atomic.AtomicInteger calls=new java.util.concurrent.atomic.AtomicInteger();QuestionActivity.testTransport=(p,b,t,c)->{calls.incrementAndGet();throw new IOException("No guest network");};
        app=ActivityScenario.launch(QuestionActivity.class);VoiceFixture voice=new VoiceFixture();app.onActivity(a->voice.install(a));
        onView(withContentDescription("질문 대화 입력")).perform(replaceText("이미 적은 글"));
        UiSync.tap(onView(withContentDescription("질문 대화 입력")),"guest-composer",QuestionJourneyTest::composerFocused);
        onView(withContentDescription("질문 대화 입력")).perform(closeSoftKeyboard());
        java.util.concurrent.atomic.AtomicReference<QuestionActivity> activity=new java.util.concurrent.atomic.AtomicReference<>();
        java.util.concurrent.atomic.AtomicReference<android.view.View> target=new java.util.concurrent.atomic.AtomicReference<>(),edit=new java.util.concurrent.atomic.AtomicReference<>();
        app.onActivity(activity::set);
        onView(withContentDescription("질문 대화 입력")).check((v,e)->{if(e!=null)throw e;edit.set(v);});
        onView(withContentDescription("말로 적기")).check((v,e)->{if(e!=null)throw e;target.set(v);});
        try {
        // A focus update may arrive between physical DOWN/UP; it must not eat the tap.
        // The hook clears focus inside DOWN dispatch, after the mic is pressed and before
        // UP. No Espresso barrier or main-thread wait sits between the two real events,
        // so a slow frame cannot stretch this tap into the tooltip long press.
        java.util.concurrent.atomic.AtomicReference<Throwable> hookFailure=new java.util.concurrent.atomic.AtomicReference<>();
        UiSync.tap(onView(withContentDescription("말로 적기")),"guest-dictation",true,new UiSync.Hook(){
            @Override public void touched(android.view.View view,android.view.MotionEvent event){dictationTouch("touch",activity.get(),view,voice,event);}
            @Override public boolean interceptsDown(){return true;}
            @Override public void afterDown(android.view.View view){
                // An assertion thrown inside input dispatch would crash the process; keep it.
                try{
                    dictationTouch("before_focus",activity.get(),view,voice,null);
                    assertTrue("focus change must occur while the actual mic is pressed",view.isPressed());
                    assertTrue("the composer starts focused",edit.get().hasFocus());
                    edit.get().clearFocus();
                    assertFalse("real focus loss completed before UP",edit.get().hasFocus());
                    dictationTouch("after_focus",activity.get(),view,voice,null);
                }catch(Throwable failure){hookFailure.compareAndSet(null,failure);}
            }
        },a->hookFailure.get()!=null||voice.capture!=null);
        Throwable focusFailure=hookFailure.get();
        if(focusFailure instanceof Error)throw (Error)focusFailure;
        if(focusFailure!=null)throw new AssertionError(focusFailure);
        drain();
        app.onActivity(a->dictationTouch("after_up",a,target.get(),voice,null));saveDictationTouch("after_up");screen("android-guest-dictation-after-up");
        java.util.List<JSONObject> delivered=new java.util.ArrayList<>();for(JSONObject event:dictationTouchEvents)if(event.getString("phase").equals("touch"))delivered.add(event);
        assertEquals("one actual DOWN/UP, no retry or cancellation",2,delivered.size());
        assertEquals(android.view.MotionEvent.ACTION_DOWN,delivered.get(0).getInt("action"));assertEquals(android.view.MotionEvent.ACTION_UP,delivered.get(1).getInt("action"));
        long limit=android.view.ViewConfiguration.getLongPressTimeout();
        assertTrue("injected gesture must stay below the device long-press threshold",delivered.get(1).getLong("event_duration_ms")<limit);
        assertTrue("delivered gesture must stay below the device long-press threshold",delivered.get(1).getLong("uptime_ms")-delivered.get(0).getLong("uptime_ms")<limit);
        app.onActivity(a->{try{var f=QuestionActivity.class.getDeclaredField("model");f.setAccessible(true);ReflectionModel model=(ReflectionModel)f.get(a);assertNotNull("dictation tap must start capture; phase="+voice.controller.session.phase()+" error="+model.error,voice.capture);}catch(ReflectiveOperationException e){throw new AssertionError(e);}});
        app.onActivity(a->voice.partial("말로 이어 적은 글"));app.moveToState(androidx.lifecycle.Lifecycle.State.CREATED);UiSync.resumeWithFocus(app,"dictation background");
        app.onActivity(a->voice.result("늦게 온 말"));drain();assertFalse(voice.controller.session.active());
        app.close();app=ActivityScenario.launch(QuestionActivity.class);onView(withContentDescription("질문 대화 입력")).check(matches(withText("이미 적은 글\n말로 이어 적은 글")));assertEquals(0,calls.get());saveDictationTouch("PASS");
        }catch(Exception|AssertionError failure){
            try{saveDictationTouch("FAIL");screen("android-guest-dictation-failure");}catch(Exception|AssertionError capture){failure.addSuppressed(capture);}throw failure;
        }
    }
    private java.util.concurrent.atomic.AtomicInteger loginTransport(boolean denied){
        java.util.concurrent.atomic.AtomicInteger sends=new java.util.concurrent.atomic.AtomicInteger();
        QuestionActivity.testTransport=(path,body,bearer,cancel)->{
            NativeDeviceSignIn.Reply accountRead=SignedInReadFixture.read(path,body,bearer,"test-account","test-session");
            if(accountRead!=null)return accountRead;
            if(path.equals("/auth/device/start"))return new NativeDeviceSignIn.Reply(200,Map.of("device_code","a".repeat(64),"user_code","ABCD-EFGH","verification_uri","https://hypeproof-ai.xyz/studio/connect","verification_uri_complete","https://hypeproof-ai.xyz/studio/connect?code=ABCD-EFGH","expires_in",30,"interval",3));
            if(path.equals("/auth/device/poll"))return denied?new NativeDeviceSignIn.Reply(403,Map.of("error","access_denied")):new NativeDeviceSignIn.Reply(200,Map.of("access_token","synthetic-access","refresh_token","synthetic-refresh","account_id","test-account","session_id","test-session","expires_in",3600));
            if(path.equals("/me/reflection/turns"))sends.incrementAndGet();
            if(path.equals("/auth/logout"))return new NativeDeviceSignIn.Reply(200,Map.of());
            assertTrue("unexpected fixture route: "+path,path.equals("/me/reflection")||path.equals("/me/reflection/turns"));
            return new NativeDeviceSignIn.Reply(200,Map.of("state",new JSONObject().put("id","personal-reflection").put("revision",0).put("messages",new JSONArray()).put("turn",JSONObject.NULL).put("has_earlier",false),"opening",ReflectionState.OPENING,"hint",ReflectionState.HINT));
        };return sends;
    }
    private void approveLogin()throws Exception{
        androidx.test.espresso.intent.Intents.init();
        try{
            androidx.test.espresso.intent.Intents.intending(androidx.test.espresso.intent.matcher.IntentMatchers.hasAction(android.content.Intent.ACTION_VIEW)).respondWith(new android.app.Instrumentation.ActivityResult(android.app.Activity.RESULT_CANCELED,null));
            onView(withText("로그인")).perform(click());onView(withText("동의하고 로그인")).perform(click());ready();drain();
        }finally{androidx.test.espresso.intent.Intents.release();}
    }
    @Test public void realLoginAdoptsGuestOnlyIntoEmptyAccountAndNeverSends()throws Exception{
        var sends=loginTransport(false);ReflectionStorage store=new ReflectionStorage(context);store.saveGuestDraft("로그인 뒤에도 내가 보낼 글");app=ActivityScenario.launch(QuestionActivity.class);approveLogin();
        onView(withContentDescription("질문 대화 입력")).check(matches(withText("로그인 뒤에도 내가 보낼 글")));assertEquals("",store.loadGuestDraft());assertEquals("로그인 뒤에도 내가 보낼 글",store.load("test-account").draft);assertNull(store.load("test-account").request);assertEquals(0,sends.get());
    }
    /**
     * #4935. Behind the browser, Android blocks the app's network (APP_BACKGROUND), so each poll
     * fails at DNS. The person approves during that time; sign-in must finish once the app returns.
     * The fixture fails polls only while the Activity is stopped; the 15 s interval shows the return polls at once.
     */
    @Test public void approvalWhileBehindTheBrowserCompletesWhenTheAppReturns()throws Exception{
        java.util.concurrent.atomic.AtomicBoolean behind=new java.util.concurrent.atomic.AtomicBoolean(),approved=new java.util.concurrent.atomic.AtomicBoolean();
        java.util.concurrent.atomic.AtomicInteger blocked=new java.util.concurrent.atomic.AtomicInteger();java.util.concurrent.atomic.AtomicLong answeredAt=new java.util.concurrent.atomic.AtomicLong();
        QuestionActivity.testTransport=(path,body,bearer,cancel)->{
            NativeDeviceSignIn.Reply accountRead=SignedInReadFixture.read(path,body,bearer,"test-account","test-session");
            if(accountRead!=null)return accountRead;
            if(path.equals("/auth/device/start"))return new NativeDeviceSignIn.Reply(200,Map.of("device_code","a".repeat(64),"user_code","ABCD-EFGH","verification_uri","https://hypeproof-ai.xyz/studio/connect","verification_uri_complete","https://hypeproof-ai.xyz/studio/connect?code=ABCD-EFGH","expires_in",120,"interval",15));
            if(path.equals("/auth/device/poll")){
                // What DeviceSignInHttp throws when the OS blocks the request before any HTTP answer.
                if(behind.get()){blocked.incrementAndGet();throw new NativeDeviceSignIn.NoResponse(new java.net.UnknownHostException("Unable to resolve host \"api.hypeproof-ai.xyz\": No address associated with hostname"));}
                if(!approved.get())return new NativeDeviceSignIn.Reply(202,Map.of("status","pending"));
                answeredAt.compareAndSet(0,android.os.SystemClock.elapsedRealtime());
                return new NativeDeviceSignIn.Reply(200,Map.of("access_token","synthetic-access","refresh_token","synthetic-refresh","account_id","test-account","session_id","test-session","expires_in",3600));
            }
            if(path.equals("/auth/logout"))return new NativeDeviceSignIn.Reply(200,Map.of());
            assertTrue("unexpected fixture route: "+path,path.equals("/me/reflection"));
            return new NativeDeviceSignIn.Reply(200,Map.of("state",new JSONObject().put("id","personal-reflection").put("revision",0).put("messages",new JSONArray()).put("turn",JSONObject.NULL).put("has_earlier",false),"opening",ReflectionState.OPENING,"hint",ReflectionState.HINT));
        };
        ReflectionStorage store=new ReflectionStorage(context);app=ActivityScenario.launch(QuestionActivity.class);
        androidx.test.espresso.intent.Intents.init();
        try{
            androidx.test.espresso.intent.Intents.intending(androidx.test.espresso.intent.matcher.IntentMatchers.hasAction(android.content.Intent.ACTION_VIEW)).respondWith(new android.app.Instrumentation.ActivityResult(android.app.Activity.RESULT_CANCELED,null));
            onView(withText("로그인")).perform(click());onView(withText("동의하고 로그인")).perform(click());drain();
            behind.set(true);app.moveToState(androidx.lifecycle.Lifecycle.State.CREATED);
            for(int i=0;i<250&&blocked.get()==0;i++)Thread.sleep(100);
            assertTrue("a poll ran while the app was behind the browser",blocked.get()>0);
            approved.set(true);Thread.sleep(500);
            // Wait on the model, not the file: login saves account.bin and only then sets credentials,
            // both on the main thread, so a file read here could meet a half-written AtomicFile.
            assertNull("no account before the app returns",signedIn());
            behind.set(false);long returned=android.os.SystemClock.elapsedRealtime();app.moveToState(androidx.lifecycle.Lifecycle.State.RESUMED);
            for(int i=0;i<100&&signedIn()==null;i++)Thread.sleep(100);
            assertNotNull("signed in after returning (sign-in ended while the app was behind the browser)",signedIn());
            NativeDeviceSignIn.Credentials saved=store.loadCredentials();assertNotNull("saved before the model was signed in",saved);assertEquals("test-account",saved.account());
            assertTrue("polled on return, not after the 15 s interval: "+(answeredAt.get()-returned)+" ms",answeredAt.get()-returned<5000);
            drain();onView(withText("로그인을 완료하지 못했어요. 다시 연결할 수 있어요.")).check(doesNotExist());onView(withText("보내기")).check(matches(isDisplayed()));
        }finally{androidx.test.espresso.intent.Intents.release();}
    }
    private NativeDeviceSignIn.Credentials signedIn(){
        java.util.concurrent.atomic.AtomicReference<NativeDeviceSignIn.Credentials> held=new java.util.concurrent.atomic.AtomicReference<>();
        app.onActivity(a->{try{var field=QuestionActivity.class.getDeclaredField("model");field.setAccessible(true);held.set(((ReflectionModel)field.get(a)).credentials);}catch(Exception e){throw new AssertionError(e);}});
        return held.get();
    }
    private void captureGuestRestore(String phase,android.view.View target,ReflectionStorage store)throws Exception{
        JSONObject observation=new JSONObject().put("phase",phase).put("elapsed_ms",android.os.SystemClock.elapsedRealtime());
        app.onActivity(a->{try{ReflectionModel model=questionModel(a);observation.put("busy",model.busy).put("draft",model.draft).put("guest_draft",model.guestDraft)
            .put("target_attached",target!=null&&target.isAttachedToWindow()).put("target_enabled",target!=null&&target.isEnabled()).put("target_pressed",target!=null&&target.isPressed());}catch(Exception e){throw new AssertionError(e);}});
        observation.put("saved_guest",store.loadGuestDraft()).put("saved_account",store.load("test-account").draft).put("request_present",store.load("test-account").request!=null);
        File dir=new File(context.getExternalFilesDir(null),"evidence/guest-restore");assertTrue(dir.isDirectory()||dir.mkdirs());
        Files.write(new File(dir,phase+".json").toPath(),observation.toString(2).getBytes(StandardCharsets.UTF_8));
    }
    @Test public void realLoginCollisionAndExplicitRestorePreserveBothFilesWithoutSending()throws Exception{
        var sends=loginTransport(false);ReflectionStorage store=new ReflectionStorage(context);store.saveGuestDraft("로그인 전에 적은 글");ReflectionState previous=new ReflectionState("test-account");previous.draft="계정에 남긴 글";store.save(previous);
        java.util.concurrent.atomic.AtomicReference<android.view.View> target=new java.util.concurrent.atomic.AtomicReference<>();
        try{
            app=ActivityScenario.launch(QuestionActivity.class);approveLogin();onView(withContentDescription("질문 대화 입력")).check(matches(withText("계정에 남긴 글")));assertEquals("로그인 전에 적은 글",store.loadGuestDraft());onView(withText("로그인 전 글 가져오기")).check(matches(org.hamcrest.Matchers.not(isEnabled())));
            onView(withContentDescription("질문 대화 입력")).perform(replaceText(""),closeSoftKeyboard());
            java.util.concurrent.atomic.AtomicReference<float[]> point=new java.util.concurrent.atomic.AtomicReference<>();
            onView(withText("로그인 전 글 가져오기")).check(matches(isEnabled())).check((v,e)->{if(e!=null)throw e;target.set(v);int[] xy=new int[2];v.getLocationOnScreen(xy);point.set(new float[]{xy[0]+v.getWidth()/2f,xy[1]+v.getHeight()/2f});});
            captureGuestRestore("before_down",target.get(),store);
            var instrumentation=InstrumentationRegistry.getInstrumentation();float[] xy=point.get();long downTime=android.os.SystemClock.uptimeMillis();
            android.view.MotionEvent down=android.view.MotionEvent.obtain(downTime,downTime,android.view.MotionEvent.ACTION_DOWN,xy[0],xy[1],0);down.setSource(android.view.InputDevice.SOURCE_TOUCHSCREEN);instrumentation.sendPointerSync(down);down.recycle();
            try{
                // A real local save emits the same model/UI update as background reconciliation.
                // Keep the one physical gesture in flight; do not call the restore handler.
                app.onActivity(a->questionModel(a).retrySave());
                captureGuestRestore("after_refresh_before_up",target.get(),store);
            }finally{
                android.view.MotionEvent up=android.view.MotionEvent.obtain(downTime,android.os.SystemClock.uptimeMillis(),android.view.MotionEvent.ACTION_UP,xy[0],xy[1],0);up.setSource(android.view.InputDevice.SOURCE_TOUCHSCREEN);instrumentation.sendPointerSync(up);up.recycle();
            }
            drain();captureGuestRestore("after_up",target.get(),store);
            onView(withContentDescription("질문 대화 입력")).check(matches(withText("로그인 전에 적은 글")));assertEquals("",store.loadGuestDraft());assertEquals("로그인 전에 적은 글",store.load("test-account").draft);assertNull(store.load("test-account").request);assertEquals(0,sends.get());screen("android-guest-restored");
        }catch(Exception|AssertionError failure){
            try{captureGuestRestore("failure",target.get(),store);screen("android-guest-restore-failure");}catch(Exception|AssertionError capture){failure.addSuppressed(capture);}throw failure;
        }
    }
    @Test public void deniedLoginAndCorruptGuestFileRemainLocalAndIntact()throws Exception{
        var sends=loginTransport(true);ReflectionStorage store=new ReflectionStorage(context);store.saveGuestDraft("취소해도 지킬 글");app=ActivityScenario.launch(QuestionActivity.class);approveLogin();assertNull(store.loadCredentials());assertEquals("취소해도 지킬 글",store.loadGuestDraft());app.close();app=null;
        File file=new File(new File(context.getNoBackupFilesDir(),"reflection"),"guest-draft-v1.json");byte[] corrupt={(byte)0xc3,0x28};Files.write(file.toPath(),corrupt);
        app=ActivityScenario.launch(QuestionActivity.class);onView(withContentDescription("질문 대화 입력")).check(matches(org.hamcrest.Matchers.not(isEnabled())));assertArrayEquals(corrupt,Files.readAllBytes(file.toPath()));assertEquals(0,sends.get());
    }
    @Test public void composerRemainsReachableWithKeyboardAndSystemTheme()throws Exception{
        app=ActivityScenario.launch(QuestionActivity.class);
        String text="첫째 줄\n둘째 줄\n셋째 줄\n넷째 줄\n다섯째 줄";
        onView(withContentDescription("질문 대화 입력")).perform(replaceText(text),click());
        java.util.concurrent.atomic.AtomicBoolean keyboard=new java.util.concurrent.atomic.AtomicBoolean();
        for(int i=0;i<80&&!keyboard.get();i++){app.onActivity(a->{android.view.WindowInsets insets=a.getWindow().getDecorView().getRootWindowInsets();keyboard.set(insets!=null&&insets.isVisible(android.view.WindowInsets.Type.ime()));});if(!keyboard.get())Thread.sleep(50);}
        assertTrue("actual software keyboard must be visible",keyboard.get());
        screen("android-first-use-keyboard");
        app.onActivity(a->{try{
            var field=QuestionActivity.class.getDeclaredField("composer");field.setAccessible(true);android.widget.EditText edit=(android.widget.EditText)field.get(a);int[] xy=new int[2];edit.getLocationOnScreen(xy);
            android.view.WindowInsets insets=a.getWindow().getDecorView().getRootWindowInsets();int keyboardTop=a.getWindowManager().getCurrentWindowMetrics().getBounds().bottom-insets.getInsets(android.view.WindowInsets.Type.ime()).bottom;
            var sendField=QuestionActivity.class.getDeclaredField("send");sendField.setAccessible(true);android.widget.Button send=(android.widget.Button)sendField.get(a);int[] sendXY=new int[2];send.getLocationOnScreen(sendXY);
            JSONObject proof=new JSONObject().put("font_scale",a.getResources().getConfiguration().fontScale).put("ui_mode",a.getResources().getConfiguration().uiMode).put("keyboard_top",keyboardTop).put("composer_y",xy[1]).put("composer_height",edit.getHeight()).put("full_text_retained",edit.getText().toString().equals(text)).put("send_y",sendXY[1]).put("send_height",send.getHeight()).put("send_parent_y",send.getY()).put("compose_height",((android.view.View)send.getParent()).getHeight());
            File dir=new File(context.getExternalFilesDir(null),"evidence");assertTrue(dir.isDirectory()||dir.mkdirs());try(FileOutputStream out=new FileOutputStream(new File(dir,"android-first-use-layout.json"))){out.write(proof.toString().getBytes(StandardCharsets.UTF_8));}
            assertTrue("composer must stay above keyboard",xy[1]+edit.getHeight()<=keyboardTop);assertTrue("composer remains below top controls",xy[1]>insets.getInsets(android.view.WindowInsets.Type.statusBars()).top+48*a.getResources().getDisplayMetrics().density);
        }catch(Exception e){throw new AssertionError(e);}});
        onView(withContentDescription("질문 대화 입력")).check(matches(isCompletelyDisplayed())).check(matches(withText(text)));
        onView(withText("로그인")).check(matches(isCompletelyDisplayed()));
        onView(withContentDescription("질문 대화 입력")).perform(closeSoftKeyboard());
    }
    private void compactControl(String label){
        onView(org.hamcrest.Matchers.anyOf(withContentDescription(label),withText(label))).check((view,error)->{
            if(error!=null)throw error;
            float density=view.getResources().getDisplayMetrics().density;
            android.graphics.Rect visible=new android.graphics.Rect();assertTrue(label+" is visible",view.getGlobalVisibleRect(visible));
            assertEquals(label+" full width",view.getWidth(),visible.width());assertEquals(label+" full height",view.getHeight(),visible.height());
            assertTrue(label+" has a 48dp touch target",view.getWidth()>=48*density&&view.getHeight()>=48*density);
            assertTrue(label+" stays a compact tool, not a full-width bar",view.getWidth()<=64*density);
            android.view.accessibility.AccessibilityNodeInfo node=view.createAccessibilityNodeInfo();
            assertTrue(label+" exposes an accessible action",node.isClickable());assertTrue(label+" remains enabled",node.isEnabled());
            assertTrue(label+" has a readable name",label.contentEquals(node.getContentDescription()==null?node.getText():node.getContentDescription()));
        });
    }
    @Test public void compactConversationToolsKeepHumanWordsAndVoiceStopVisible()throws Exception{
        app=ActivityScenario.launch(QuestionActivity.class);onView(withContentDescription("질문 대화 입력")).check(matches(isCompletelyDisplayed()));
        screen("android-design-guest");compactControl("메뉴");compactControl("말로 적기");app.close();app=null;
        java.util.List<String> submitted=Collections.synchronizedList(new ArrayList<>());VoiceFixture voice=conversation(submitted);
        compactControl("말로 적기");compactControl("음성 대화");
        startVoice("음성 대화",voice);compactControl("음성 멈추기");
        onView(withContentDescription("질문 대화 입력")).check(matches(org.hamcrest.Matchers.not(isEnabled())));screen("android-design-listening");
        app.onActivity(a->voice.result("이웃의 이야기를 듣고 내가 할 수 있는 일을 생각했어요."));ready();drain();
        onView(withText("이웃의 이야기를 듣고 내가 할 수 있는 일을 생각했어요.")).check(matches(isDisplayed()));
        onView(withText("내 생각의 답변 1")).check(matches(isDisplayed()));compactControl("음성 멈추기");screen("android-design-messages");
        // Run 45842954516: a slow frame turned the plain click() into the tooltip long press
        // ("Overslept and turned a tap into a long press"), so the session stayed active.
        UiSync.tap(onView(withContentDescription("음성 멈추기")),"voice-stop",a->!voice.controller.session.active());
        drain();assertFalse(voice.controller.session.active());assertEquals(1,submitted.size());
        compactControl("말로 적기");compactControl("음성 대화");
    }
    @Test public void sameAccountDraftAndVoiceStopSurviveRecreationWithoutLiveNetwork()throws Exception{
        ReflectionStorage store=new ReflectionStorage(context);store.saveCredentials(new NativeDeviceSignIn.Credentials("test-account","test-session","synthetic-access","synthetic-refresh",System.currentTimeMillis()+3600000));ReflectionState state=new ReflectionState("test-account");state.draft="내가 더 듣고 싶은 이야기";store.save(state);
        app=ActivityScenario.launch(QuestionActivity.class);
        onView(withContentDescription("질문 대화 입력")).check(matches(withText("내가 더 듣고 싶은 이야기")));
        ready();VoiceFixture voice=new VoiceFixture();app.onActivity(a->voice.install(a));
        startVoice("말로 적기",voice);onView(withContentDescription("음성 멈추기")).perform(click());
        onView(withContentDescription("질문 대화 입력")).perform(replaceText("한 번 더 생각한 말"),closeSoftKeyboard());app.recreate();
        app.onActivity(a->{try{var root=QuestionActivity.class.getDeclaredField("root");root.setAccessible(true);assertTrue(((android.view.View)root.get(a)).getPaddingLeft()>0);}catch(Exception e){throw new AssertionError(e);}});
        onView(withContentDescription("질문 대화 입력")).check(matches(withText("한 번 더 생각한 말")));assertEquals("한 번 더 생각한 말",store.load("test-account").draft);screen("android-account-questions");
    }
    @Test public void realKeystoreEncryptsRotatesAndRefusesTamperedCredentials()throws Exception{
        ReflectionStorage store=new ReflectionStorage(context);var credentials=new NativeDeviceSignIn.Credentials("test-account","test-session","private-synthetic-access","private-synthetic-refresh",System.currentTimeMillis()+3600000);
        store.saveCredentials(credentials);assertEquals(credentials,store.loadCredentials());File file=new File(new File(context.getNoBackupFilesDir(),"reflection"),"account.bin");byte[] bytes=Files.readAllBytes(file.toPath());assertFalse(new String(bytes,StandardCharsets.ISO_8859_1).contains("private-synthetic"));
        store.markRefreshSpent();assertNull(store.loadCredentials());store.saveCredentials(credentials);bytes=Files.readAllBytes(file.toPath());bytes[bytes.length-1]^=1;Files.write(file.toPath(),bytes);assertThrows(Exception.class,store::loadCredentials);byte[] corrupt=Files.readAllBytes(file.toPath());assertArrayEquals(bytes,corrupt);store.preserveBrokenCredentials();assertNull(store.loadCredentials());
    }
    @Test public void malformedUTF8CacheStaysUntouchedAndExportsOriginalBytes()throws Exception{
        ReflectionStorage store=new ReflectionStorage(context);ReflectionState state=new ReflectionState("corrupt-account");state.draft="kept";store.save(state);
        File file=new File(new File(context.getNoBackupFilesDir(),"reflection"),"conversation-corrupt-account.json");byte[] bytes=Files.readAllBytes(file.toPath());for(int i=0;i<bytes.length-4;i++)if(bytes[i]=='k'&&bytes[i+1]=='e'&&bytes[i+2]=='p'&&bytes[i+3]=='t'){bytes[i]=(byte)0xc3;bytes[i+1]=0x28;break;}Files.write(file.toPath(),bytes);
        assertThrows(Exception.class,()->store.load("corrupt-account"));assertArrayEquals(bytes,Files.readAllBytes(file.toPath()));File exported=new File(context.getCacheDir(),"malformed-questions-export.json");store.exportOriginal("corrupt-account",exported);assertArrayEquals(bytes,Files.readAllBytes(exported.toPath()));Files.delete(exported.toPath());
    }

    private VoiceFixture conversation(java.util.List<String> submitted)throws Exception{
        return conversation(submitted,(String)null);
    }
    private VoiceFixture conversation(java.util.List<String> submitted,String denial)throws Exception{
        return conversation(submitted,()->denial);
    }
    private VoiceFixture conversation(java.util.List<String> submitted,java.util.function.Supplier<String> denial)throws Exception{
        return conversation(submitted,denial,new JSONArray());
    }
    /** Like the service, answers with only the most recent 80 rows of the whole transcript, which starts with {@code earlier}. */
    private VoiceFixture conversation(java.util.List<String> submitted,java.util.function.Supplier<String> denial,JSONArray earlier)throws Exception{
        ReflectionStorage store=new ReflectionStorage(context);
        store.saveCredentials(new NativeDeviceSignIn.Credentials("test-account","test-session","synthetic-access","synthetic-refresh",System.currentTimeMillis()+3600000));
        store.save(new ReflectionState("test-account"));
        JSONArray messages=new JSONArray(earlier.toString());JSONObject[] turn={null};long[] revision={0};
        QuestionActivity.testTransport=(path,body,bearer,cancel)->{
            NativeDeviceSignIn.Reply accountRead=SignedInReadFixture.read(path,body,bearer,"test-account","test-session");
            if(accountRead!=null)return accountRead;
            assertEquals("synthetic-access",bearer);
            synchronized(submitted){
                if(path.equals("/me/reflection/turns")){
                    assertNotNull(body);String id=body.get("id"),text=body.get("text");
                    ReflectionState durable=store.load("test-account");assertEquals(id,durable.request.getString("id"));assertEquals(text,durable.request.getString("text"));assertEquals(String.valueOf(revision[0]),body.get("revision"));assertEquals(body.get("revision"),durable.submission().get("revision"));
                    assertFalse(submitted.contains(id));submitted.add(id);
                    messages.put(new JSONObject().put("id",id).put("role","user").put("content",text).put("created_at",1000+revision[0]));
                    String denied=denial.get();
                    if(denied!=null){
                        // Service persists the failed user turn before admission rejects execution.
                        turn[0]=new JSONObject().put("id",id).put("text",text).put("status","failed").put("created_at",1000).put("updated_at",1001);revision[0]++;
                        return new NativeDeviceSignIn.Reply(403,Map.of("error",denied));
                    }
                    messages.put(new JSONObject().put("id","answer-"+id).put("role","assistant").put("content","내 생각의 답변 "+submitted.size()).put("created_at",1001+revision[0]));
                    turn[0]=new JSONObject().put("id",id).put("text",text).put("status","completed").put("created_at",1000).put("updated_at",1001);revision[0]++;
                }else assertEquals("/me/reflection",path);
                JSONArray recent=new JSONArray();for(int i=Math.max(0,messages.length()-80);i<messages.length();i++)recent.put(new JSONObject(messages.getJSONObject(i).toString()));
                return new NativeDeviceSignIn.Reply(200,Map.of("state",new JSONObject().put("id","personal-reflection").put("revision",revision[0]).put("messages",recent).put("turn",turn[0]==null?JSONObject.NULL:new JSONObject(turn[0].toString())).put("has_earlier",messages.length()>80),"opening",ReflectionState.OPENING,"hint",ReflectionState.HINT));
            }
        };
        app=ActivityScenario.launch(QuestionActivity.class);ready();VoiceFixture voice=new VoiceFixture();app.onActivity(a->voice.install(a));return voice;
    }
    private void drain(){InstrumentationRegistry.getInstrumentation().waitForIdleSync();}
    private void askTyped(String words)throws Exception{
        onView(withContentDescription("질문 대화 입력")).perform(replaceText(words),closeSoftKeyboard());
        onView(withText("보내기")).perform(click());ready();drain();
    }
    private static int shown(String text){
        int[] count={0};
        onView(withId(android.R.id.content)).check((v,e)->{if(e!=null)throw e;count[0]=countText((android.view.View)v,text);});
        return count[0];
    }
    private static int countText(android.view.View v,String text){
        int n=0;
        if(v instanceof android.widget.TextView&&v.getVisibility()==android.view.View.VISIBLE&&text.equals(((android.widget.TextView)v).getText().toString()))n++;
        if(v instanceof android.view.ViewGroup){android.view.ViewGroup g=(android.view.ViewGroup)v;for(int i=0;i<g.getChildCount();i++)n+=countText(g.getChildAt(i),text);}
        return n;
    }
    /** The words of every question and reply bubble on screen, top to bottom. */
    private static List<String> transcript(){
        List<String> out=new ArrayList<>();
        onView(withId(android.R.id.content)).check((v,e)->{if(e!=null)throw e;collectBubbles((android.view.View)v,out);});
        return out;
    }
    private static void collectBubbles(android.view.View v,List<String> out){
        if(v.getVisibility()!=android.view.View.VISIBLE)return;
        if(v.getTag() instanceof List&&v instanceof android.view.ViewGroup&&((android.view.ViewGroup)v).getChildAt(0) instanceof android.widget.TextView){out.add(((android.widget.TextView)((android.view.ViewGroup)v).getChildAt(0)).getText().toString());return;}
        if(v instanceof android.view.ViewGroup){android.view.ViewGroup g=(android.view.ViewGroup)v;for(int i=0;i<g.getChildCount();i++)collectBubbles(g.getChildAt(i),out);}
    }
    private static int regenerateButtons(){
        int[] count={0};
        onView(withId(android.R.id.content)).check((v,e)->{if(e!=null)throw e;count[0]=countRegenerate((android.view.View)v);});
        return count[0];
    }
    private static int countRegenerate(android.view.View v){
        int n=v.getId()==R.id.regenerate&&v.getVisibility()==android.view.View.VISIBLE?1:0;
        if(v instanceof android.view.ViewGroup){android.view.ViewGroup g=(android.view.ViewGroup)v;for(int i=0;i<g.getChildCount();i++)n+=countRegenerate(g.getChildAt(i));}
        return n;
    }
    // TC-0133
    @Test public void regenerateActionShowsOnlyOnTheLastCoachReply()throws Exception{
        java.util.List<String> submitted=Collections.synchronizedList(new ArrayList<>());conversation(submitted,()->null);
        askTyped("질문 A");askTyped("질문 B");
        assertEquals(1,shown("질문 A"));assertEquals(1,shown("질문 B"));assertEquals(1,shown("내 생각의 답변 1"));assertEquals(1,shown("내 생각의 답변 2"));
        assertEquals(1,regenerateButtons());
        onView(withText("다시 답하기")).check(matches(isDisplayed()));
        // The action sits in the box of reply B, not reply A.
        onView(withId(R.id.regenerate)).check((v,e)->{if(e!=null)throw e;android.view.ViewGroup box=(android.view.ViewGroup)v.getParent();assertEquals("assistant",((List<?>)box.getTag()).get(0));assertEquals("answer-"+submitted.get(1),((List<?>)box.getTag()).get(1));});
        app.close();app=ActivityScenario.launch(QuestionActivity.class);ready();drain();
        assertEquals(1,regenerateButtons());assertEquals(1,shown("내 생각의 답변 2"));
    }
    // TC-0134
    @Test public void regenerateActionResendsTheSameQuestionOnce()throws Exception{
        java.util.List<String> submitted=Collections.synchronizedList(new ArrayList<>());conversation(submitted,()->null);
        askTyped("질문 A");askTyped("질문 B");
        ReflectionStorage store=new ReflectionStorage(context);
        onView(withId(R.id.regenerate)).perform(click());ready();drain();
        assertEquals(3,submitted.size());assertNotEquals(submitted.get(1),submitted.get(2));
        ReflectionState saved=store.load("test-account");assertEquals("질문 B",saved.request.getString("text"));assertEquals(submitted.get(2),saved.request.getString("id"));
    }
    // TC-0135
    @Test public void newReplyReplacesTheLastReplyAndKeepsEarlierTurns()throws Exception{
        java.util.List<String> submitted=Collections.synchronizedList(new ArrayList<>());conversation(submitted,()->null);
        askTyped("질문 A");askTyped("질문 B");
        assertEquals(List.of("질문 A","내 생각의 답변 1","질문 B","내 생각의 답변 2"),transcript());
        onView(withId(R.id.regenerate)).perform(click());ready();drain();
        assertEquals(List.of("질문 A","내 생각의 답변 1","질문 B","내 생각의 답변 3"),transcript());
        assertEquals(1,shown("질문 A"));assertEquals(1,shown("내 생각의 답변 1"));assertEquals(1,shown("질문 B"));
        assertEquals(0,shown("내 생각의 답변 2"));assertEquals(1,shown("내 생각의 답변 3"));assertEquals(1,regenerateButtons());
        // Polling and a restart read the server transcript again and must not bring the old reply or a duplicate question back.
        UiSync.openMenu();onView(withText("대화 다시 확인")).perform(click());ready();drain();
        assertEquals(List.of("질문 A","내 생각의 답변 1","질문 B","내 생각의 답변 3"),transcript());
        app.close();app=ActivityScenario.launch(QuestionActivity.class);ready();drain();
        assertEquals(List.of("질문 A","내 생각의 답변 1","질문 B","내 생각의 답변 3"),transcript());
        assertEquals(1,shown("질문 A"));assertEquals(1,shown("질문 B"));assertEquals(0,shown("내 생각의 답변 2"));assertEquals(1,shown("내 생각의 답변 3"));assertEquals(1,regenerateButtons());
        // Regenerating again still replaces the one visible reply.
        onView(withId(R.id.regenerate)).perform(click());ready();drain();
        assertEquals(List.of("질문 A","내 생각의 답변 1","질문 B","내 생각의 답변 4"),transcript());
        assertEquals(1,shown("질문 B"));assertEquals(0,shown("내 생각의 답변 3"));assertEquals(1,shown("내 생각의 답변 4"));assertEquals(1,shown("내 생각의 답변 1"));
    }
    @Test public void regenerateInAFullRecentWindowKeepsEveryEarlierTurnInOrder()throws Exception{
        // 80 rows on screen: the most the service sends. Each re-ask pushes the oldest rows out of its window.
        JSONArray earlier=new JSONArray();List<String> expected=new ArrayList<>();
        for(int i=1;i<=40;i++){
            earlier.put(new JSONObject().put("id","earlier-q-"+i).put("role","user").put("content","이전 질문 "+i).put("created_at",i*2));
            earlier.put(new JSONObject().put("id","earlier-a-"+i).put("role","assistant").put("content","이전 답변 "+i).put("created_at",i*2+1));
            expected.add("이전 질문 "+i);expected.add("이전 답변 "+i);
        }
        java.util.List<String> submitted=Collections.synchronizedList(new ArrayList<>());conversation(submitted,()->null,earlier);drain();
        assertEquals(expected,transcript());assertEquals(1,regenerateButtons());
        for(int n=1;n<=3;n++){
            onView(withId(R.id.regenerate)).perform(click());ready();drain();
            assertEquals(n,submitted.size());
            expected.set(79,"내 생각의 답변 "+n);
            assertEquals(expected,transcript());assertEquals(1,regenerateButtons());
        }
        UiSync.openMenu();onView(withText("대화 다시 확인")).perform(click());ready();drain();
        assertEquals(expected,transcript());
        app.close();app=ActivityScenario.launch(QuestionActivity.class);ready();drain();
        assertEquals(expected,transcript());assertEquals(1,regenerateButtons());
        // A new question after the re-asks still pushes rows out as usual, and the turns before it stay in order.
        askTyped("질문 C");
        List<String> after=new ArrayList<>(expected.subList(2,80));after.add("질문 C");after.add("내 생각의 답변 4");
        assertEquals(after,transcript());
    }
    @Test public void failedRegenerateKeepsEarlierTurnsAndALaterRetryReplacesTheReply()throws Exception{
        java.util.List<String> submitted=Collections.synchronizedList(new ArrayList<>());
        var denial=new java.util.concurrent.atomic.AtomicReference<String>(null);conversation(submitted,denial::get);
        askTyped("질문 A");askTyped("질문 B");
        denial.set("reflection_admission_unavailable");
        onView(withId(R.id.regenerate)).perform(click());ready();drain();
        assertEquals(1,shown("질문 A"));assertEquals(1,shown("질문 B"));assertEquals(1,shown("내 생각의 답변 1"));assertEquals(1,shown("내 생각의 답변 2"));
        assertEquals(1,regenerateButtons());
        // The refusal stays on screen, and a refused re-ask is not offered back as a draft.
        assertEquals(1,shown("AI 이용 상태를 확인하지 못했어요. 잠시 뒤 다시 확인해 주세요. 보낸 이야기와 기록은 남아 있어요."));assertEquals(0,shown("입력란에 가져오기"));
        app.close();app=ActivityScenario.launch(QuestionActivity.class);ready();drain();
        assertEquals(1,shown("질문 B"));assertEquals(1,shown("내 생각의 답변 2"));assertEquals(1,regenerateButtons());assertEquals(3,submitted.size());
        denial.set(null);
        onView(withId(R.id.regenerate)).perform(click());ready();drain();
        assertEquals(1,shown("질문 A"));assertEquals(1,shown("질문 B"));assertEquals(1,shown("내 생각의 답변 1"));assertEquals(0,shown("내 생각의 답변 2"));assertEquals(1,shown("내 생각의 답변 4"));
    }
    @Test public void voiceAdmissionDenialKeepsServiceReasonAndStopsWithoutReplay()throws Exception{
        java.util.List<String> submitted=Collections.synchronizedList(new ArrayList<>());VoiceFixture voice=conversation(submitted,"reflection_monthly_limit");
        String words="이번 주에 시도해 보고 싶은 일이 있어요";
        startVoice("음성 대화",voice);
        app.onActivity(a->{voice.partial("이번 주에 시도해 보고 싶은 일");voice.endpoint();voice.result(words);});ready();drain();
        onView(withText("이번 달 이용 한도에 닿았습니다. 다음 달에 다시 쓸 수 있습니다. 만든 파일과 대화는 그대로 남아 있습니다.")).check(matches(isDisplayed()));
        assertFalse(voice.controller.session.active());assertTrue(voice.spoken.isEmpty());assertEquals(1,voice.starts);assertEquals(1,submitted.size());
        ReflectionStorage store=new ReflectionStorage(context);ReflectionState saved=store.load("test-account");
        assertEquals(words,saved.request.getString("text"));assertEquals(submitted.get(0),saved.request.getString("id"));assertNotNull(store.loadCredentials());
        app.onActivity(a->{voice.result("오래된 최종 결과");voice.endpoint();});drain();
        assertFalse(voice.controller.session.active());assertEquals(1,voice.starts);assertEquals(1,submitted.size());assertTrue(voice.spoken.isEmpty());
        confirmFailedTurn();
        onView(withText("이번 달 이용 한도에 닿았습니다. 다음 달에 다시 쓸 수 있습니다. 만든 파일과 대화는 그대로 남아 있습니다.")).check(matches(isDisplayed()));
        app.close();app=ActivityScenario.launch(QuestionActivity.class);ready();drain();
        onView(withText("이번 달 이용 한도에 닿았습니다. 다음 달에 다시 쓸 수 있습니다. 만든 파일과 대화는 그대로 남아 있습니다.")).check(matches(isDisplayed()));
        onView(withText(words)).check(matches(isDisplayed()));assertEquals(1,submitted.size());assertEquals(submitted.get(0),store.load("test-account").request.getString("id"));
        app.onActivity(a->{try{var field=QuestionActivity.class.getDeclaredField("voice");field.setAccessible(true);assertFalse(((NativeVoice)field.get(a)).session.active());}catch(Exception e){throw new AssertionError(e);}});
        screen("android-voice-admission-denial");
    }
    private void confirmFailedTurn()throws Exception{
        UiSync.openMenu();onView(withText("대화 다시 확인")).perform(click());ready();drain();
        onView(withText("입력란에 가져오기")).check(matches(isCompletelyDisplayed())).check((v,e)->{if(e!=null)throw e;assertTrue(v.getHeight()>=48*v.getResources().getDisplayMetrics().density);});
    }
    @Test public void confirmedFailedQuestionRestoresAfterRestartAndSendsOnlyOnLaterTap()throws Exception{
        java.util.List<String> submitted=Collections.synchronizedList(new ArrayList<>());
        var denial=new java.util.concurrent.atomic.AtomicReference<String>("reflection_monthly_limit");VoiceFixture first=conversation(submitted,denial::get);
        String words="다시 확인하고 보낼 내 이야기";startVoice("음성 대화",first);app.onActivity(a->first.result(words));ready();drain();
        assertFalse(first.controller.session.active());ReflectionStorage store=new ReflectionStorage(context);String failedID=store.load("test-account").request.getString("id");
        assertEquals(1,submitted.size());
        confirmFailedTurn();assertEquals("failed",store.load("test-account").status());
        onView(withText(words)).check(matches(isDisplayed())); // duplicate failed bubbles make this ambiguous
        app.close();app=ActivityScenario.launch(QuestionActivity.class);ready();drain();
        onView(withText(words)).check(matches(isDisplayed()));onView(withContentDescription("질문 대화 입력")).check(matches(withText("")));
        VoiceFixture restarted=new VoiceFixture();app.onActivity(a->restarted.install(a));assertEquals(0,restarted.starts);
        onView(withText("입력란에 가져오기")).check(matches(isEnabled())).perform(click());
        onView(withContentDescription("질문 대화 입력")).check(matches(withText(words))).perform(closeSoftKeyboard());
        assertEquals(1,submitted.size());assertEquals(0,restarted.starts);assertTrue(restarted.spoken.isEmpty());assertFalse(restarted.controller.session.active());
        ReflectionState restored=store.load("test-account");assertEquals(words,restored.draft);assertEquals(failedID,restored.request.getString("id"));assertEquals("failed",restored.status());assertEquals(1,restored.messages.length());screen("android-failed-restored");
        app.close();app=ActivityScenario.launch(QuestionActivity.class);ready();drain();
        onView(withContentDescription("질문 대화 입력")).check(matches(withText(words)));assertEquals(1,submitted.size());
        denial.set(null);long expected=store.load("test-account").revision;
        onView(withText("보내기")).perform(click());ready();drain();
        assertEquals(2,submitted.size());assertNotEquals(failedID,submitted.get(1));ReflectionState done=store.load("test-account");assertEquals("completed",done.status());assertEquals(submitted.get(1),done.request.getString("id"));assertEquals(expected+1,done.revision);assertEquals("",done.draft);assertEquals(3,done.messages.length());screen("android-failed-resent");
    }
    @Test public void failedRestoreDoesNotOverwriteDraftOrAdoptAWriteFailure()throws Exception{
        java.util.List<String> submitted=Collections.synchronizedList(new ArrayList<>());VoiceFixture voice=conversation(submitted,"reflection_admission_unavailable");
        String words="지켜야 하는 실패 질문";startVoice("음성 대화",voice);app.onActivity(a->voice.result(words));ready();drain();confirmFailedTurn();
        onView(withContentDescription("질문 대화 입력")).perform(replaceText("따로 쓰던 초안"),closeSoftKeyboard());
        onView(withText("입력란에 가져오기")).check(matches(org.hamcrest.Matchers.not(isEnabled())));
        ReflectionStorage store=new ReflectionStorage(context);String failedID=store.load("test-account").request.getString("id");
        app.close();app=ActivityScenario.launch(QuestionActivity.class);ready();drain();onView(withContentDescription("질문 대화 입력")).check(matches(withText("따로 쓰던 초안")));onView(withText("입력란에 가져오기")).check(matches(org.hamcrest.Matchers.not(isEnabled())));
        onView(withContentDescription("질문 대화 입력")).perform(replaceText(""),closeSoftKeyboard());
        File disk=new File(new File(context.getNoBackupFilesDir(),"reflection"),"conversation-test-account.json"),blocked=new File(disk+".new");byte[] before=Files.readAllBytes(disk.toPath());assertTrue(blocked.mkdir());
        try{
            onView(withText("입력란에 가져오기")).perform(click());
            onView(withContentDescription("질문 대화 입력")).check(matches(withText("")));
            onView(withText("기록을 저장하지 못했어요. 작성한 글은 화면에 남아 있어요. 다시 저장하거나 내보내 주세요.")).check(matches(isDisplayed()));
            assertArrayEquals(before,Files.readAllBytes(disk.toPath()));assertEquals(failedID,store.load("test-account").request.getString("id"));assertEquals(1,submitted.size());
            app.onActivity(a->{try{var f=QuestionActivity.class.getDeclaredField("model");f.setAccessible(true);ReflectionModel model=(ReflectionModel)f.get(a);assertEquals("",model.state.draft);assertEquals(failedID,model.state.request.getString("id"));}catch(Exception e){throw new AssertionError(e);}});
        }finally{if(blocked.exists())assertTrue(blocked.delete());assertFalse(blocked.exists());}
        onView(withText("입력란에 가져오기")).perform(click());onView(withContentDescription("질문 대화 입력")).check(matches(withText(words))).perform(closeSoftKeyboard());assertEquals(words,store.load("test-account").draft);assertEquals(1,submitted.size());
    }
    @Test public void sameIDWithDifferentHistoryTextKeepsUncertainOriginalVisible()throws Exception{
        ReflectionStorage store=new ReflectionStorage(context);store.saveCredentials(new NativeDeviceSignIn.Credentials("test-account","test-session","synthetic-access","synthetic-refresh",System.currentTimeMillis()+3600000));
        String original="미확인 원래 문장",different="같은 ID로 온 다른 문장";ReflectionState state=new ReflectionState("test-account");state.draft=original;state.enqueue();store.save(state);String id=state.request.getString("id");
        java.util.concurrent.atomic.AtomicInteger sends=new java.util.concurrent.atomic.AtomicInteger();
        QuestionActivity.testTransport=(path,body,bearer,cancel)->{
            NativeDeviceSignIn.Reply accountRead=SignedInReadFixture.read(path,body,bearer,"test-account","test-session");
            if(accountRead!=null)return accountRead;
            if(body!=null)sends.incrementAndGet();assertEquals("/me/reflection",path);
            JSONArray messages=new JSONArray().put(new JSONObject().put("id",id).put("role","user").put("content",different).put("created_at",1000));
            return new NativeDeviceSignIn.Reply(200,Map.of("state",new JSONObject().put("id","personal-reflection").put("revision",5).put("messages",messages).put("turn",JSONObject.NULL).put("has_earlier",false),"opening",ReflectionState.OPENING,"hint",ReflectionState.HINT));
        };
        app=ActivityScenario.launch(QuestionActivity.class);ready();drain();
        onView(withText(different)).check(matches(isDisplayed()));onView(withText(original)).check(matches(isDisplayed()));onView(withText("입력란에 가져오기")).check(doesNotExist());
        assertEquals("local",store.load("test-account").status());assertEquals(id,store.load("test-account").request.getString("id"));assertEquals(original,store.load("test-account").request.getString("text"));assertEquals(0,sends.get());
        app.close();app=ActivityScenario.launch(QuestionActivity.class);ready();drain();onView(withText(original)).check(matches(isDisplayed()));assertEquals(id,store.load("test-account").request.getString("id"));assertEquals(0,sends.get());screen("android-uncertain-original-retained");
    }
    @Test public void oneTapFiveAutomaticTurnsUseDurableOwnRepliesWithoutRmsOrNextTap()throws Exception{
        java.util.List<String> submitted=Collections.synchronizedList(new ArrayList<>());VoiceFixture voice=conversation(submitted);
        startVoice("음성 대화",voice);onView(withText("말하기 끝")).check(doesNotExist());
        onView(withText("다시 말하기")).check(doesNotExist());
        for(int i=0;i<5;i++){
            final int n=i;app.onActivity(a->{assertEquals(n+1,voice.starts);voice.partial("생각 "+n);voice.endpoint();voice.endpoint();assertEquals(n,submitted.size());voice.result("생각 "+n+" 최종");voice.result("중복 결과");});
            ready();drain();assertEquals(i+1,submitted.size());assertEquals(i+1,voice.spoken.size());assertEquals("내 생각의 답변 "+(i+1),voice.spoken.get(i));
            var listener=voice.output;String utterance=voice.utterance;
            app.onActivity(a->{listener.onDone(utterance+"-intermediate");listener.onError("foreign");listener.onError(utterance+"-foreign");});drain();assertEquals(i+1,voice.starts);
            app.onActivity(a->{listener.onDone(utterance);listener.onDone(utterance);});drain();assertEquals(i+2,voice.starts);
            app.onActivity(a->listener.onError(utterance));drain();assertTrue(voice.controller.session.active());
        }
        onView(withContentDescription("음성 멈추기")).perform(click());int starts=voice.starts;
        app.onActivity(a->{voice.partial("중단 뒤 인식");voice.result("중단 뒤 최종");voice.output.onDone(voice.utterance);});drain();
        assertEquals(starts,voice.starts);assertEquals(5,submitted.size());assertEquals(10,new ReflectionStorage(context).load("test-account").messages.length());
        screen("android-continuous-voice-fixture");
    }
    @Test public void dictationEndpointTimeoutKeepsPartialAndNeverSubmits()throws Exception{
        java.util.List<String> submitted=Collections.synchronizedList(new ArrayList<>());VoiceFixture voice=conversation(submitted);
        java.util.concurrent.atomic.AtomicReference<QuestionActivity> activity=new java.util.concurrent.atomic.AtomicReference<>();app.onActivity(activity::set);
        var hostField=NativeVoice.class.getDeclaredField("host");hostField.setAccessible(true);NativeVoice.Host host=(NativeVoice.Host)hostField.get(voice.controller);
        java.util.concurrent.atomic.AtomicReference<android.view.View> target=new java.util.concurrent.atomic.AtomicReference<>();
        try{
        onView(withContentDescription("말로 적기")).perform(new androidx.test.espresso.ViewAction(){
            public org.hamcrest.Matcher<android.view.View> getConstraints(){return isAssignableFrom(android.view.View.class);}
            public String getDescription(){return "observe foreground, account scope and dictation target readiness before one click";}
            public void perform(androidx.test.espresso.UiController ui,android.view.View view){
                target.set(view);view.setOnTouchListener((v,event)->{dictationTouch("touch",activity.get(),v,voice,event);return false;});
                long deadline=android.os.SystemClock.uptimeMillis()+5000;
                for(;;){
                    ReflectionModel model=questionModel(activity.get());android.graphics.Rect visible=new android.graphics.Rect();
                    assertEquals("test-account",model.account());assertNotNull(model.credentials);assertEquals("test-session",model.credentials.session());
                    assertEquals("test-account",host.projectID());assertEquals(0,voice.starts);assertNull(voice.capture);
                    assertEquals(VoiceSession.Phase.IDLE,voice.controller.session.phase());
                    boolean ready=host.foreground()&&!activity.get().isFinishing()&&!activity.get().isDestroyed()
                        &&!model.busy&&!model.readOnly&&model.state!=null
                        &&view.isAttachedToWindow()&&view.hasWindowFocus()&&view.isShown()&&view.isEnabled()&&view.isClickable()
                        &&view.getGlobalVisibleRect(visible)&&visible.width()==view.getWidth()&&visible.height()==view.getHeight()
                        &&view.getWidth()>0&&view.getHeight()>0;
                    if(ready){dictationTouch("ready_before_click",activity.get(),view,voice,null);return;}
                    if(android.os.SystemClock.uptimeMillis()>=deadline){dictationTouch("readiness_timeout",activity.get(),view,voice,null);fail("dictation target must be ready before the single click");}
                    ui.loopMainThreadForAtLeast(16);
                }
            }
        });
        startVoice("말로 적기",voice);
        app.onActivity(a->{
            dictationTouch("after_click",a,target.get(),voice,null);
            assertEquals("one real click must start capture exactly once",1,voice.starts);assertNotNull("capture must start before injecting recognition",voice.capture);
            assertEquals(VoiceSession.Phase.LISTENING,voice.controller.session.phase());
            assertEquals("test-account",voice.controller.session.project());assertTrue(host.foreground());assertTrue(host.allowed(false));
        });
        app.onActivity(a->{voice.partial("인식이 끝나지 않아도 남길 말");voice.endpoint();voice.expire();voice.result("늦게 온 최종");});drain();
        assertFalse(voice.controller.session.active());assertTrue(submitted.isEmpty());
        onView(withContentDescription("질문 대화 입력")).check(matches(withText("인식이 끝나지 않아도 남길 말")));
        app.recreate();onView(withContentDescription("질문 대화 입력")).check(matches(withText("인식이 끝나지 않아도 남길 말")));
        saveDictationTouch("PASS","guest-dictation/endpoint-timeout.json");
        }catch(Exception|AssertionError failure){
            try{if(target.get()!=null)app.onActivity(a->dictationTouch("failure",a,target.get(),voice,null));}
            catch(Exception|AssertionError capture){failure.addSuppressed(capture);}
            try{saveDictationTouch("FAIL","failures/dictation-endpoint-timeout.json");}catch(Exception|AssertionError capture){failure.addSuppressed(capture);}
            try{screen("failures/android-dictation-endpoint-timeout-failure");}catch(Exception|AssertionError capture){failure.addSuppressed(capture);}
            throw failure;
        }
    }
    @Test public void editingDuringReplyOrBackgroundInvalidatesAutomaticReopen()throws Exception{
        java.util.List<String> submitted=Collections.synchronizedList(new ArrayList<>());VoiceFixture voice=conversation(submitted);
        startVoice("음성 대화",voice);app.onActivity(a->voice.result("내가 보낸 말"));ready();drain();
        onView(withContentDescription("질문 대화 입력")).perform(replaceText("답변을 들으며 직접 적은 글"),closeSoftKeyboard());
        app.onActivity(a->voice.output.onDone(voice.utterance));drain();assertEquals(1,voice.starts);assertEquals(1,submitted.size());
        onView(withContentDescription("질문 대화 입력")).check(matches(withText("답변을 들으며 직접 적은 글")));
        onView(withContentDescription("질문 대화 입력")).perform(replaceText(""),closeSoftKeyboard());
        var previousCapture=voice.capture;
        java.util.concurrent.atomic.AtomicReference<QuestionActivity> activity=new java.util.concurrent.atomic.AtomicReference<>();app.onActivity(activity::set);
        var hostField=NativeVoice.class.getDeclaredField("host");hostField.setAccessible(true);NativeVoice.Host host=(NativeVoice.Host)hostField.get(voice.controller);
        java.util.concurrent.atomic.AtomicReference<android.view.View> target=new java.util.concurrent.atomic.AtomicReference<>();
        java.util.function.Consumer<String> observe=phase->{
            if(target.get()==null)return;
            dictationTouch(phase,activity.get(),target.get(),voice,null);
            try{dictationTouchEvents.get(dictationTouchEvents.size()-1)
                .put("conversation_allowed",host.allowed(true)).put("draft_empty",questionModel(activity.get()).draft.trim().isEmpty())
                .put("new_capture",voice.capture!=null&&voice.capture!=previousCapture);}
            catch(Exception error){throw new AssertionError(error);}
        };
        try{
            onView(withContentDescription("음성 대화")).perform(new androidx.test.espresso.ViewAction(){
                public org.hamcrest.Matcher<android.view.View> getConstraints(){return isAssignableFrom(android.view.View.class);}
                public String getDescription(){return "await second conversation target readiness before one real click";}
                public void perform(androidx.test.espresso.UiController ui,android.view.View view){
                    target.set(view);long deadline=android.os.SystemClock.uptimeMillis()+5000;
                    for(;;){
                        ReflectionModel model=questionModel(activity.get());android.graphics.Rect visible=new android.graphics.Rect();
                        boolean ready=host.foreground()&&host.allowed(true)&&model.draft.trim().isEmpty()
                            &&!model.busy&&!model.readOnly&&view.isAttachedToWindow()&&view.hasWindowFocus()
                            &&view.isShown()&&view.isEnabled()&&view.isClickable()&&view.getWidth()>0&&view.getHeight()>0
                            &&view.getGlobalVisibleRect(visible)&&visible.width()==view.getWidth()&&visible.height()==view.getHeight();
                        if(ready){observe.accept("second_capture_ready");return;}
                        if(android.os.SystemClock.uptimeMillis()>=deadline){observe.accept("second_capture_readiness_timeout");fail("second conversation target must be ready before its single click");}
                        ui.loopMainThreadForAtLeast(16);
                    }
                }
            });startVoice("음성 대화",voice);
            app.onActivity(a->{
                observe.accept("after_second_click");
                assertEquals("one second click must start exactly one new capture",2,voice.starts);
                assertNotNull(voice.capture);assertNotSame("must inject into the new capture, never a stale listener",previousCapture,voice.capture);
                assertEquals(VoiceSession.Phase.LISTENING,voice.controller.session.phase());
                voice.partial("화면을 떠나도 남길 말");
            });
            var old=voice.capture;app.moveToState(androidx.lifecycle.Lifecycle.State.CREATED);UiSync.resumeWithFocus(app,"reply background");
            app.onActivity(a->old.onResults(VoiceFixture.words("뒤늦은 말")));drain();assertFalse(voice.controller.session.active());assertEquals(2,voice.starts);assertEquals(1,submitted.size());
            onView(withContentDescription("질문 대화 입력")).check(matches(withText("화면을 떠나도 남길 말")));
        }catch(Exception|AssertionError failure){
            try{app.onActivity(a->observe.accept("second_capture_failure"));saveDictationTouch("FAIL","failures/second-conversation-capture.json");}
            catch(Exception|AssertionError capture){failure.addSuppressed(capture);}
            throw failure;
        }
    }

    @Test public void expiredOrReplacedCredentialCannotSendOrReopenTheOldVoiceTurn()throws Exception{
        java.util.List<String> submitted=Collections.synchronizedList(new ArrayList<>());VoiceFixture voice=conversation(submitted);
        startVoice("음성 대화",voice);
        app.onActivity(a->{voice.partial("연결이 끝나기 전에 적은 말");try{
            var f=QuestionActivity.class.getDeclaredField("model");f.setAccessible(true);ReflectionModel m=(ReflectionModel)f.get(a);
            m.credentials=new NativeDeviceSignIn.Credentials("test-account","test-session","synthetic-access","synthetic-refresh",0);
            voice.result("만료된 연결의 최종 말");voice.checkScope();
            assertFalse(voice.controller.session.active());assertTrue(submitted.isEmpty());assertEquals("연결이 끝나기 전에 적은 말",m.draft);
            m.credentials=new NativeDeviceSignIn.Credentials("test-account","new-session","synthetic-access","new-refresh",System.currentTimeMillis()+3600000);
        }catch(Exception e){throw new AssertionError(e);}});
        onView(withContentDescription("질문 대화 입력")).perform(replaceText(""),closeSoftKeyboard());
        startVoice("음성 대화",voice);app.onActivity(a->voice.result("새 연결의 말"));ready();drain();
        app.onActivity(a->{try{
            var f=QuestionActivity.class.getDeclaredField("model");f.setAccessible(true);ReflectionModel m=(ReflectionModel)f.get(a);
            m.credentials=new NativeDeviceSignIn.Credentials("test-account","replacement-session","synthetic-access","replacement-refresh",System.currentTimeMillis()+3600000);
            voice.output.onDone(voice.utterance);voice.checkScope();
        }catch(Exception e){throw new AssertionError(e);}});drain();assertEquals(2,voice.starts);assertEquals(1,submitted.size());assertFalse(voice.controller.session.active());
    }

}

/** Only OS audio is synthetic; listener, Host, model, storage and lifecycle are production code. */
final class VoiceFixture {
    NativeVoice controller;android.speech.RecognitionListener capture;
    android.speech.tts.UtteranceProgressListener output;String utterance;
    int starts;final java.util.List<String> spoken=new java.util.ArrayList<>();
    static android.os.Bundle words(String text){android.os.Bundle b=new android.os.Bundle();b.putStringArrayList(android.speech.SpeechRecognizer.RESULTS_RECOGNITION,new java.util.ArrayList<>(java.util.List.of(text)));return b;}
    void install(android.app.Activity activity){try{
        var field=activity.getClass().getDeclaredField("voice");field.setAccessible(true);NativeVoice previous=(NativeVoice)field.get(activity);
        var host=NativeVoice.class.getDeclaredField("host");host.setAccessible(true);NativeVoice.Host existing=(NativeVoice.Host)host.get(previous);previous.close();
        controller=new NativeVoice(activity,existing,()->true,listener->new NativeVoice.Capture(){
            public void start(){capture=listener;starts++;}public void close(){}
        },new NativeVoice.Playback(){
            public void speak(String text,String id,android.speech.tts.UtteranceProgressListener listener){spoken.add(text);utterance=id;output=listener;listener.onStart(id);}public void stop(){}
        },()->true);field.set(activity,controller);
    }catch(Exception e){throw new AssertionError(e);}}
    void partial(String text){capture.onPartialResults(words(text));}void endpoint(){capture.onEndOfSpeech();}void result(String text){capture.onResults(words(text));}
    void checkScope(){try{var f=NativeVoice.class.getDeclaredField("guard");f.setAccessible(true);((Runnable)f.get(controller)).run();}catch(Exception e){throw new AssertionError(e);}}
    void expire(){try{var f=NativeVoice.class.getDeclaredField("timeout");f.setAccessible(true);((Runnable)f.get(controller)).run();}catch(Exception e){throw new AssertionError(e);}}
}
