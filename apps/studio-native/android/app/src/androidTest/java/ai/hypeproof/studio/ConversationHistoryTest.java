package ai.hypeproof.studio;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Rect;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.os.SystemClock;
import android.util.Log;
import android.view.*;
import android.widget.TextView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.espresso.Espresso;
import androidx.test.espresso.base.DefaultFailureHandler;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.json.*;
import org.junit.*;
import org.junit.runner.RunWith;
import java.io.*;
import java.nio.file.Files;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;
import static org.junit.Assert.*;
import static androidx.test.espresso.Espresso.onView;
import static androidx.test.espresso.action.ViewActions.*;
import static androidx.test.espresso.assertion.ViewAssertions.*;
import static androidx.test.espresso.matcher.ViewMatchers.*;
import static androidx.test.espresso.matcher.RootMatchers.isDialog;

/** Real Activity, gestures, layout and persisted cache; no live requests. */
@RunWith(AndroidJUnit4.class)
public class ConversationHistoryTest {
    private Context context;private ActivityScenario<QuestionActivity> app;private ReflectionStorage store;
    @Rule public final org.junit.rules.TestName testName=new org.junit.rules.TestName();
    @Rule public final org.junit.rules.TestRule deviceFocus=UiSync.deviceFocusRule();
    private File failureDirectory;
    private Throwable firstFailure;
    private final JSONArray imeObservations=new JSONArray();
    private final JSONArray refreshObservations=new JSONArray();
    private volatile String refreshPhase="setup";
    private final AtomicBoolean holdTimedOut=new AtomicBoolean();
    private final CountDownLatch holdFinished=new CountDownLatch(1);
    private final AtomicInteger reflectionReads=new AtomicInteger();
    // Counts menu() reaching dialog.show(), from QuestionActivity's "shown" observation.
    private final AtomicInteger menuShown=new AtomicInteger();

    // Touches the "latest" button received and every scroll of the conversation, newest last.
    // A failure then tells a press that never arrived from a jump that was undone.
    private final ArrayDeque<String> timelineEvents=new ArrayDeque<>();
    private synchronized void observeTimeline(String event){if(timelineEvents.size()>=64)timelineEvents.removeFirst();timelineEvents.addLast(SystemClock.uptimeMillis()+" "+event);}
    private synchronized JSONArray timelineEvidence(){return new JSONArray(new ArrayList<>(timelineEvents));}
    private void watchTimeline(){
        app.onActivity(a->{
            View latest=(View)UiSync.field(a,"latest"),timeline=(View)UiSync.field(a,"timeline");
            latest.setOnTouchListener((v,event)->{observeTimeline("latest touch "+MotionEvent.actionToString(event.getActionMasked())+" pressed="+v.isPressed());return false;});
            timeline.setOnScrollChangeListener((v,x,y,oldX,oldY)->observeTimeline("scroll "+oldY+" to "+y));
        });
    }
    private static JSONObject timelineState(QuestionActivity activity)throws JSONException{
        android.widget.ScrollView timeline=(android.widget.ScrollView)UiSync.field(activity,"timeline");View latest=(View)UiSync.field(activity,"latest");
        return new JSONObject().put("scroll_y",timeline.getScrollY()).put("content_height",timeline.getChildAt(0).getHeight()).put("height",timeline.getHeight())
            .put("following",UiSync.field(timeline,"following")).put("pending",String.valueOf(UiSync.field(timeline,"pending")!=null))
            .put("layout_requested",timeline.isLayoutRequested()).put("parent_layout_requested",timeline.getParent().isLayoutRequested())
            .put("latest_visibility",latest.getVisibility()).put("latest_pressed",latest.isPressed());
    }

    private synchronized void observeRefresh(String phase,JSONObject details) {
        if(refreshObservations.length()>=128)return;
        try {refreshObservations.put(new JSONObject().put("phase",phase).put("test_phase",refreshPhase)
            .put("elapsed_ms",SystemClock.elapsedRealtime()).put("thread",Thread.currentThread().getName()).put("details",details));}
        catch(JSONException problem){Log.e("StudioFailureEvidence","Refresh observation failed",problem);}
    }
    private synchronized JSONArray refreshEvidence()throws JSONException{return new JSONArray(refreshObservations.toString());}
    private void assertHoldHealthy(){assertFalse("controlled response released within 10 seconds",holdTimedOut.get());}
    private void saveRefreshEvidence(){
        try {
            File dir=new File(context.getExternalFilesDir(null),"evidence");if(!dir.isDirectory()&&!dir.mkdirs())throw new IOException("Cannot create refresh evidence directory");
            JSONObject evidence=new JSONObject().put("test",testName.getMethodName()).put("hold_timed_out",holdTimedOut.get())
                .put("reflection_reads",reflectionReads.get()).put("events",refreshEvidence());
            Files.write(new File(dir,testName.getMethodName()+"-refresh.json").toPath(),evidence.toString(2).getBytes(StandardCharsets.UTF_8));
        }catch(Exception problem){Log.e("StudioFailureEvidence","Refresh evidence write failed",problem);}
    }

    // Espresso calls this before the exception unwinds into JUnit's @After.
    // TestWatcher.failed would run too late to observe the original activity.
    private void captureFailure(Throwable error) {
        if(firstFailure!=null)return;
        firstFailure=error;
        try {
            failureDirectory=new File(context.getExternalFilesDir(null),"evidence/failures/"+testName.getMethodName()+"-"+SystemClock.elapsedRealtime());
            if(!failureDirectory.mkdirs())throw new java.io.IOException("Cannot create failure evidence directory");
            String message=String.valueOf(error.getMessage());
            JSONObject state=new JSONObject().put("phase","before_teardown").put("test",testName.getMethodName())
                .put("elapsed_ms",SystemClock.elapsedRealtime()).put("error_class",error.getClass().getName()).put("refresh_observations",refreshEvidence()).put("hold_timed_out",holdTimedOut.get())
                .put("error_message",message.substring(0,Math.min(message.length(),4096))).put("scenario_state",app==null?"absent":app.getState().name());
            if(app!=null)try {
                app.onActivity(activity->{try {
                    state.put("activity",activity.getClass().getName()).put("activity_destroyed",activity.isDestroyed())
                        .put("activity_finishing",activity.isFinishing()).put("window_focus",activity.hasWindowFocus())
                        .put("decor_visible",activity.getWindow().getDecorView().getVisibility())
                        .put("ime",imeState(activity)).put("ime_observations",imeObservations)
                        .put("timeline",timelineState(activity)).put("timeline_events",timelineEvidence());
                }catch(Exception problem){throw new RuntimeException(problem);}});
            }catch(Throwable problem){state.put("activity_observation_error",problem.getClass().getName());}
            writeFailureJson("failure.json",state);
            try {
                Bitmap pixels=InstrumentationRegistry.getInstrumentation().getUiAutomation().takeScreenshot();
                if(pixels==null)throw new java.io.IOException("Screenshot unavailable");
                try(FileOutputStream out=new FileOutputStream(new File(failureDirectory,"screen.png"))){
                    if(!pixels.compress(Bitmap.CompressFormat.PNG,100,out))throw new java.io.IOException("Screenshot write failed");
                }finally{pixels.recycle();}
            }catch(Throwable problem){state.put("screenshot_error",problem.getClass().getName());}
            captureCommand("window.txt","timeout 3 dumpsys window",state);
            captureCommand("power.txt","timeout 3 dumpsys power",state);
            captureCommand("input-method.txt","timeout 3 dumpsys input_method",state);
            // 150 lines held only the teardown; keep the onset of a lost input focus too.
            captureCommand("recent-logcat.txt","timeout 5 logcat -d -v threadtime -b main -b system -b crash -t 2000",state);
            captureCommand("input.txt","timeout 3 dumpsys input",state);
            state.put("capture_finished_ms",SystemClock.elapsedRealtime());writeFailureJson("failure.json",state);
        }catch(Throwable problem){Log.e("StudioFailureEvidence","Failure evidence capture failed: "+problem.getClass().getName());}
    }
    private void captureCommand(String name,String command,JSONObject state) {
        try(java.io.InputStream input=new ParcelFileDescriptor.AutoCloseInputStream(
                InstrumentationRegistry.getInstrumentation().getUiAutomation().executeShellCommand(command));
            FileOutputStream output=new FileOutputStream(new File(failureDirectory,name))) {
            byte[] buffer=new byte[8192];int count,total=0;
            while(total<512*1024&&(count=input.read(buffer,0,Math.min(buffer.length,512*1024-total)))!=-1){output.write(buffer,0,count);total+=count;}
            state.put(name+"_bytes",total).put(name+"_at_byte_limit",total==512*1024);
        }catch(Throwable problem){try{state.put(name+"_error",problem.getClass().getName());}catch(Exception ignored){/* Keep the original Espresso failure. */}}
    }
    private void writeFailureJson(String name,JSONObject value) throws Exception {
        Files.write(new File(failureDirectory,name).toPath(),value.toString(2).getBytes(StandardCharsets.UTF_8));
    }
    @SuppressWarnings("unchecked")
    private static <T extends Throwable> void rethrowOriginal(Throwable error) throws T { throw (T)error; }


    private final AtomicReference<JSONObject> reply=new AtomicReference<>();
    private final AtomicInteger posts=new AtomicInteger();
    private final AtomicBoolean delay=new AtomicBoolean();
    private final CountDownLatch entered=new CountDownLatch(1),release=new CountDownLatch(1);
    private static String words(int i){return "대화 "+i+" · 그때 들었던 이야기를 다시 읽고 내가 할 수 있는 일을 생각했어요.";}
    private JSONObject snapshot(int first,int last,long revision)throws Exception{
        JSONArray messages=new JSONArray();for(int i=first;i<=last;i++)messages.put(new JSONObject().put("id","history-"+i).put("role",i%2==0?"user":"assistant").put("content",words(i)).put("created_at",1000+i));
        return new JSONObject().put("state",new JSONObject().put("id","personal-reflection").put("revision",revision).put("messages",messages).put("turn",JSONObject.NULL).put("has_earlier",first>0)).put("opening",ReflectionState.OPENING).put("hint",ReflectionState.HINT);
    }
    @Before public void setup()throws Exception{
        Assume.assumeTrue(Build.FINGERPRINT.contains("generic")||Build.MODEL.contains("sdk_gphone"));
        context=InstrumentationRegistry.getInstrumentation().getTargetContext();
        Espresso.setFailureHandler(UiSync.focusAware((error,matcher)->{
            captureFailure(error);
            ConversationHistoryTest.<RuntimeException>rethrowOriginal(error);
        }));
        QuestionActivity.testMenuObservation=details->{if("shown".equals(details.optString("phase")))menuShown.incrementAndGet();observeRefresh("menu_"+details.optString("phase"),details);};
        File dir=new File(context.getNoBackupFilesDir(),"reflection");if(dir.isDirectory())for(File f:Objects.requireNonNull(dir.listFiles()))Files.delete(f.toPath());
        store=new ReflectionStorage(context);store.saveCredentials(new NativeDeviceSignIn.Credentials("history-account","history-session","synthetic-access","synthetic-refresh",System.currentTimeMillis()+3600000));
        reply.set(snapshot(0,79,1));ReflectionState state=new ReflectionState("history-account");state.apply(reply.get());state.draft="지켜야 하는 초안";store.save(state);
        QuestionActivity.testTransport=(path,body,bearer,cancel)->{
            NativeDeviceSignIn.Reply accountRead=SignedInReadFixture.read(path,body,bearer,"history-account","history-session");
            if(accountRead!=null)return accountRead;
            if(body!=null)posts.incrementAndGet();assertEquals("/me/reflection",path);
            int read=reflectionReads.incrementAndGet();observeRefresh("reflection_entered",new JSONObject().put("read",read).put("is_get",body==null));
            if(delay.compareAndSet(true,false)){
                observeRefresh("hold_entered",new JSONObject().put("read",read));entered.countDown();
                try {
                    if(!release.await(10,TimeUnit.SECONDS)){
                        holdTimedOut.set(true);observeRefresh("hold_timed_out",new JSONObject().put("read",read));
                        // Fail on the test thread; an AssertionError here kills the
                        // process before Espresso can preserve the primary failure.
                        throw new IOException("controlled response release timed out");
                    }
                    observeRefresh("hold_released",new JSONObject().put("read",read));
                }finally{holdFinished.countDown();}
            }
            observeRefresh("reflection_returned",new JSONObject().put("read",read));
            JSONObject next=reply.get();return new NativeDeviceSignIn.Reply(200,Map.of("state",next.getJSONObject("state"),"opening",next.getString("opening"),"hint",next.getString("hint")));
        };
    }
    @After public void cleanup(){
        release.countDown();
        try {
            if(app!=null)try{app.close();}catch(Throwable problem){
                if(firstFailure==null){captureFailure(problem);ConversationHistoryTest.<RuntimeException>rethrowOriginal(problem);}
                else firstFailure.addSuppressed(problem);
            }
            if(failureDirectory!=null)try {
                writeFailureJson("after-teardown.json",new JSONObject().put("phase","after_teardown")
                    .put("elapsed_ms",SystemClock.elapsedRealtime()).put("scenario_state",app==null?"absent":app.getState().name()));
            }catch(Exception problem){Log.e("StudioFailureEvidence","Teardown evidence write failed: "+problem.getClass().getName());}
        } finally {
            QuestionActivity.testTransport=null;
            QuestionActivity.testMenuObservation=null;
            if(context!=null)Espresso.setFailureHandler(new DefaultFailureHandler(context));
        }
    }
    private void launch()throws Exception{app=ActivityScenario.launch(QuestionActivity.class);ready();watchTimeline();}
    private void ready()throws Exception{
        for(int i=0;i<100;i++){AtomicBoolean busy=new AtomicBoolean();app.onActivity(a->{try{var field=QuestionActivity.class.getDeclaredField("model");field.setAccessible(true);busy.set(((ReflectionModel)field.get(a)).busy);}catch(Exception e){throw new AssertionError(e);}});if(!busy.get()){InstrumentationRegistry.getInstrumentation().waitForIdleSync();return;}Thread.sleep(50);}throw new AssertionError("response did not settle");
    }
    private JSONObject imeState(QuestionActivity activity)throws Exception{
        View decor=activity.getWindow().getDecorView();WindowInsets insets=decor.getRootWindowInsets();
        List<TextView> texts=new ArrayList<>();collect(decor,texts);
        TextView input=texts.stream().filter(v->"질문 대화 입력".contentEquals(v.getContentDescription()==null?"":v.getContentDescription())).findFirst().orElse(null);
        JSONObject state=new JSONObject().put("elapsed_ms",SystemClock.elapsedRealtime()).put("window_focus",activity.hasWindowFocus())
            .put("decor_layout_requested",decor.isLayoutRequested()).put("insets_present",insets!=null)
            .put("ime_visible",insets!=null&&insets.isVisible(WindowInsets.Type.ime()))
            .put("ime_bottom",insets==null?-1:insets.getInsets(WindowInsets.Type.ime()).bottom);
        View focus=activity.getCurrentFocus();state.put("focused_view",focus==null?JSONObject.NULL:focus.getClass().getName());
        if(input!=null){
            int[] xy=new int[2];input.getLocationOnScreen(xy);Rect visible=new Rect();boolean shown=input.getGlobalVisibleRect(visible);
            state.put("editor",new JSONObject().put("enabled",input.isEnabled()).put("focused",input.hasFocus())
                .put("window_focus",input.hasWindowFocus()).put("attached",input.isAttachedToWindow()).put("layout_requested",input.isLayoutRequested())
                .put("x",xy[0]).put("y",xy[1]).put("width",input.getWidth()).put("height",input.getHeight())
                .put("visible",shown).put("visible_bounds",visible.toShortString()).put("text_length",input.length()));
        }
        return state;
    }
    private void observeIme(String phase){
        app.onActivity(a->{try{imeObservations.put(imeState(a).put("phase",phase));}catch(Exception e){throw new AssertionError(e);}});
    }
    private void awaitIme()throws Exception{
        for(int i=0;i<100;i++){AtomicBoolean shown=new AtomicBoolean();app.onActivity(a->{WindowInsets insets=a.getWindow().getDecorView().getRootWindowInsets();shown.set(insets!=null&&insets.isVisible(WindowInsets.Type.ime()));});if(shown.get()){InstrumentationRegistry.getInstrumentation().waitForIdleSync();observeIme("visible");return;}Thread.sleep(50);}
        AssertionError failure=new AssertionError("actual IME did not appear");captureFailure(failure);throw failure;
    }
    private void refresh(){
        refreshPhase="menu_tap";observeRefresh("menu_tap_requested",new JSONObject());
        // A main-thread stall longer than the long-press timeout between DOWN and UP turns this
        // tap into the button's tooltip long press, and the menu never opens (UP 532-698 ms after
        // DOWN in three CI runs). TapRetry taps once more only then, after a visible line.
        int shown=menuShown.get();
        try{
            TapRetry.tapUntil("history-menu",this::tapMenuOnce,()->menuShownSince(shown),ViewConfiguration.getLongPressTimeout(),line->{
                Log.w(TapRetry.TAG,line);
                try{observeRefresh("menu_tap_retry",new JSONObject().put("line",line));}catch(JSONException ignored){}
            });
        }catch(AssertionError failure){captureFailure(failure);throw failure;}
        refreshPhase="refresh_item_tap";observeRefresh("refresh_item_tap_requested",new JSONObject());
        onView(withText("대화 다시 확인")).inRoot(isDialog()).perform(click());
        observeRefresh("refresh_item_tap_completed",new JSONObject());assertHoldHealthy();
    }
    /** Waits up to 2 s for menu() to report its dialog shown; the click itself runs before Espresso is idle. */
    private boolean menuShownSince(int shown){
        long end=SystemClock.uptimeMillis()+2000;
        while(menuShown.get()<=shown){if(SystemClock.uptimeMillis()>=end)return false;SystemClock.sleep(20);}
        return true;
    }
    /** One short menu tap. Returns the DOWN-to-UP delivery gap the button saw in ms, or -1. */
    private long tapMenuOnce(){
        AtomicLong downAt=new AtomicLong(-1),upAt=new AtomicLong(-1);
        onView(withContentDescription("메뉴")).perform(new androidx.test.espresso.ViewAction(){
            public org.hamcrest.Matcher<View> getConstraints(){return click().getConstraints();}
            public String getDescription(){return "one short menu tap with non-consuming touch observation";}
            public void perform(androidx.test.espresso.UiController ui,View view){
                view.setOnTouchListener((target,event)->{
                    long now=SystemClock.uptimeMillis();
                    if(event.getActionMasked()==MotionEvent.ACTION_DOWN)downAt.set(now);
                    if(event.getActionMasked()==MotionEvent.ACTION_UP)upAt.set(now);
                    try{observeRefresh("menu_touch",new JSONObject().put("action",event.getActionMasked()).put("x",event.getX()).put("y",event.getY()).put("attached",target.isAttachedToWindow()).put("window_focus",target.hasWindowFocus()).put("pressed",target.isPressed()).put("down_time",event.getDownTime()).put("event_time",event.getEventTime()).put("uptime_ms",now).put("long_press_timeout_ms",ViewConfiguration.getLongPressTimeout()));}catch(JSONException ignored){}
                    return false;
                });
                // SINGLE waits for app idle after DOWN, which can let a history redraw
                // stretch the intended tap into a real tooltip long press. The existing
                // sequence injector schedules both real events before waiting for idle.
                float[] xy=androidx.test.espresso.action.GeneralLocation.VISIBLE_CENTER.calculateCoordinates(view);
                MotionEvent down=androidx.test.espresso.action.MotionEvents.obtainDownEvent(xy,new float[]{1,1},InputDevice.SOURCE_TOUCHSCREEN,MotionEvent.BUTTON_PRIMARY);
                MotionEvent up=androidx.test.espresso.action.MotionEvents.obtainUpEvent(down,down.getDownTime()+ViewConfiguration.getTapTimeout()/2,xy);
                try{assertTrue("one short DOWN/UP sequence injected",ui.injectMotionEventSequence(java.util.List.of(down,up)));}
                catch(androidx.test.espresso.InjectEventSecurityException problem){throw new AssertionError(problem);}
                finally{up.recycle();down.recycle();view.setOnTouchListener(null);}
            }
        });
        return downAt.get()<0||upAt.get()<0?-1:upAt.get()-downAt.get();
    }
    private record Reading(String text,int y){}
    private void collect(View view,List<TextView> out){if(view instanceof TextView)out.add((TextView)view);if(view instanceof ViewGroup)for(int i=0;i<((ViewGroup)view).getChildCount();i++)collect(((ViewGroup)view).getChildAt(i),out);}
    private Reading readingIn(View root){
        List<TextView> views=new ArrayList<>();collect(root,views);for(TextView v:views){Rect r=new Rect();if(v.getText().toString().startsWith("대화 ")&&v.getGlobalVisibleRect(r)&&r.height()==v.getHeight())return new Reading(v.getText().toString(),r.top);}throw new AssertionError("a full earlier message is visible");
    }
    private Reading reading(){AtomicReference<Reading> found=new AtomicReference<>();app.onActivity(a->found.set(readingIn(a.getWindow().getDecorView())));return found.get();}
    private android.widget.ScrollView scrollIn(View view){if(view instanceof android.widget.ScrollView)return (android.widget.ScrollView)view;if(view instanceof ViewGroup)for(int i=0;i<((ViewGroup)view).getChildCount();i++){var found=scrollIn(((ViewGroup)view).getChildAt(i));if(found!=null)return found;}return null;}

    private void assertReading(Reading kept){onView(withText(kept.text())).check(matches(isDisplayed())).check((v,e)->{if(e!=null)throw e;int[] xy=new int[2];v.getLocationOnScreen(xy);assertTrue("same message stays at reading offset",Math.abs(xy[1]-kept.y())<=3*v.getResources().getDisplayMetrics().density);});}
    private void screenshot(String name)throws Exception{Bitmap b=InstrumentationRegistry.getInstrumentation().getUiAutomation().takeScreenshot();assertNotNull(b);File dir=new File(context.getExternalFilesDir(null),"evidence");assertTrue(dir.isDirectory()||dir.mkdirs());try(FileOutputStream out=new FileOutputStream(new File(dir,name+".png"))){assertTrue(b.compress(Bitmap.CompressFormat.PNG,100,out));}b.recycle();}
    @Test public void opensAndReopensAtLatestWithoutLosingDraft()throws Exception{
        launch();onView(withText(words(79))).check(matches(isDisplayed()));onView(withContentDescription("질문 대화 입력")).check(matches(isCompletelyDisplayed())).check(matches(withText("지켜야 하는 초안")));
        onView(withContentDescription("대화 기록")).perform(swipeDown(),swipeDown());onView(withText("최신 메시지")).check(matches(isCompletelyDisplayed()));
        app.close();app=null;launch();onView(withText(words(79))).check(matches(isDisplayed()));assertEquals("지켜야 하는 초안",store.load("history-account").draft);assertEquals(0,posts.get());screenshot("android-history-reopened-latest");
    }
    static int awaitScrollSettled(java.util.function.IntSupplier scrollY,java.util.function.LongSupplier clock,java.util.function.LongConsumer sleeper){
        long start=clock.getAsLong();int last=scrollY.getAsInt(),run=1;
        while(run<3){
            long elapsed=clock.getAsLong()-start;if(elapsed>=5000)throw new AssertionError("scroll did not settle");
            sleeper.accept(Math.min(16,5000-elapsed));
            if(clock.getAsLong()-start>=5000)throw new AssertionError("scroll did not settle");
            int next=scrollY.getAsInt();run=next==last?run+1:1;last=next;
        }
        return last;
    }
    private void awaitScrollSettled(){
        awaitScrollSettled(()->{AtomicInteger y=new AtomicInteger();app.onActivity(a->y.set(scrollIn(a.getWindow().getDecorView()).getScrollY()));return y.get();},SystemClock::elapsedRealtime,ms->{try{Thread.sleep(ms);}catch(InterruptedException e){Thread.currentThread().interrupt();throw new AssertionError(e);}});
    }
    // TC-0099
    @Test public void delayedRolloverKeepsEarlierReadingUntilExplicitLatest()throws Exception{
        try {
        launch();onView(withText(words(79))).check(matches(isDisplayed()));delay.set(true);refresh();assertTrue(entered.await(5,TimeUnit.SECONDS));
        if(InstrumentationRegistry.getArguments().getString("historyHoldTimeoutControl","false").equals("true")){
            refreshPhase="negative_unreleased_hold";
            assertTrue("unreleased hold worker returns before diagnostic join ends",holdFinished.await(12,TimeUnit.SECONDS));
            assertHoldHealthy();fail("unreleased hold must fail the test");
        }
        refreshPhase="earlier_reading_swipes";
        onView(withContentDescription("대화 기록")).perform(swipeDown(),swipeDown(),swipeDown());awaitScrollSettled();Reading kept=reading();assertNotEquals(words(79),kept.text());
        assertHoldHealthy();refreshPhase="release_rollover";
        reply.set(snapshot(2,81,2));release.countDown();ready();assertEquals(2,store.load("history-account").revision);assertEquals(80,store.load("history-account").messages.length());assertReading(kept);
        onView(withText("최신 메시지")).check(matches(isCompletelyDisplayed())).perform(click());onView(withText(words(81))).check(matches(isDisplayed()));
        reply.set(snapshot(4,83,3));refresh();ready();onView(withText(words(83))).check(matches(isDisplayed()));assertEquals("지켜야 하는 초안",store.load("history-account").draft);assertEquals(0,posts.get());screenshot("android-history-latest-follow");
        assertHoldHealthy();
        }catch(Throwable failure){captureFailure(failure);ConversationHistoryTest.<Exception>rethrowOriginal(failure);}
        finally{release.countDown();observeRefresh("test_finally_release",new JSONObject());saveRefreshEvidence();}
    }
    @Test public void acknowledgedLongLocalWordsKeepTheirReadingAnchor()throws Exception{
        String words="길게 남겨 둔 미확인 생각을 다시 읽고 있어요.\n".repeat(60).trim();
        ReflectionState state=new ReflectionState("history-account");reply.set(snapshot(0,77,1));state.apply(reply.get());state.draft=words;state.enqueue();store.save(state);String id=state.request.getString("id");
        // Place this oversized row using actual viewport geometry; gestures are covered separately.
        launch();app.onActivity(a->{var scroll=scrollIn(a.getWindow().getDecorView());List<TextView> texts=new ArrayList<>();collect(scroll,texts);TextView original=texts.stream().filter(v->words.contentEquals(v.getText())).findFirst().orElseThrow();int[] xy=new int[2];original.getLocationOnScreen(xy);Rect viewport=new Rect();assertTrue(scroll.getGlobalVisibleRect(viewport));scroll.scrollTo(0,scroll.getScrollY()+xy[1]-viewport.top+original.getHeight()/2-viewport.height()/2);});InstrumentationRegistry.getInstrumentation().waitForIdleSync();
        AtomicInteger y=new AtomicInteger();onView(withText(words)).check(matches(isDisplayed())).check((v,e)->{if(e!=null)throw e;int[] xy=new int[2];v.getLocationOnScreen(xy);y.set(xy[1]);android.widget.ScrollView scroll=scrollIn(v.getRootView());Rect viewport=new Rect();assertTrue(scroll.getGlobalVisibleRect(viewport));String geometry="textY="+xy[1]+" height="+v.getHeight()+" viewport="+viewport;assertTrue("long bubble exceeds viewport: "+geometry,v.getHeight()>2*viewport.height());assertTrue("reading inside long local bubble: "+geometry,xy[1]<viewport.top&&xy[1]+v.getHeight()>viewport.bottom);});
        onView(withText("최신 메시지")).check(matches(isCompletelyDisplayed()));
        JSONObject acknowledged=snapshot(0,77,2);acknowledged.getJSONObject("state").getJSONArray("messages").put(new JSONObject().put("id",id).put("role","user").put("content",words).put("created_at",2000));acknowledged.getJSONObject("state").put("turn",new JSONObject().put("id",id).put("text",words).put("status","pending").put("created_at",2000).put("updated_at",2001));reply.set(acknowledged);
        refresh();ready();assertEquals("pending",store.load("history-account").status());assertEquals(id,store.load("history-account").request.getString("id"));
        onView(withText(words)).check((v,e)->{if(e!=null)throw e;assertTrue("acknowledged words remain visible",v.getGlobalVisibleRect(new Rect()));int[] xy=new int[2];v.getLocationOnScreen(xy);assertTrue("acknowledged words keep the same reading offset",Math.abs(xy[1]-y.get())<=3*v.getResources().getDisplayMetrics().density);});
        assertEquals(0,posts.get());screenshot("android-history-acknowledged-anchor");
    }
    private void launchWithLastReply(String text)throws Exception{
        ReflectionState state=new ReflectionState("history-account");JSONObject snap=snapshot(0,77,1);
        snap.getJSONObject("state").getJSONArray("messages").put(new JSONObject().put("id","history-copy").put("role","assistant").put("content",text).put("created_at",3000));
        reply.set(snap);state.apply(snap);store.save(state);launch();
    }
    private String lastClipboardText()throws Exception{
        AtomicReference<String> text=new AtomicReference<>();
        app.onActivity(a->{android.content.ClipData clip=a.getSystemService(android.content.ClipboardManager.class).getPrimaryClip();text.set(clip==null||clip.getItemCount()==0?null:String.valueOf(clip.getItemAt(0).getText()));});
        return text.get();
    }
    private void scrollReplyTopToViewport(String text){
        app.onActivity(a->{var scroll=scrollIn(a.getWindow().getDecorView());List<TextView> texts=new ArrayList<>();collect(scroll,texts);TextView bubble=texts.stream().filter(v->text.contentEquals(v.getText())).findFirst().orElseThrow();int[] xy=new int[2];bubble.getLocationOnScreen(xy);Rect viewport=new Rect();assertTrue(scroll.getGlobalVisibleRect(viewport));scroll.scrollTo(0,scroll.getScrollY()+xy[1]-viewport.top);});
        InstrumentationRegistry.getInstrumentation().waitForIdleSync();
    }
    /** Long press at a visible point near the top of the view; the whole view need not be on screen. */
    private static androidx.test.espresso.ViewAction longPressVisibleTop(){
        return new androidx.test.espresso.ViewAction(){
            public org.hamcrest.Matcher<View> getConstraints(){return isDisplayed();}
            public String getDescription(){return "long press at the visible top-center";}
            public void perform(androidx.test.espresso.UiController ui,View view){
                Rect visible=new Rect();assertTrue(view.getGlobalVisibleRect(visible));
                float[] xy={visible.centerX(),visible.top+Math.min(24*view.getResources().getDisplayMetrics().density,visible.height()/2f)};
                MotionEvent down=androidx.test.espresso.action.MotionEvents.obtainDownEvent(xy,new float[]{1,1},InputDevice.SOURCE_TOUCHSCREEN,MotionEvent.BUTTON_PRIMARY);
                long hold=ViewConfiguration.getLongPressTimeout()*2L;
                MotionEvent up=androidx.test.espresso.action.MotionEvents.obtainUpEvent(down,down.getDownTime()+hold,xy);
                try{assertTrue(ui.injectMotionEvent(down));ui.loopMainThreadForAtLeast(hold);assertTrue(ui.injectMotionEvent(up));}
                catch(androidx.test.espresso.InjectEventSecurityException problem){throw new AssertionError(problem);}
                finally{up.recycle();down.recycle();}
                ui.loopMainThreadUntilIdle();
            }
        };
    }
    /** The reply bubble on the real chat screen; every reply is plain text, so the first match is it. */
    private TextView replyBubble(String text){
        AtomicReference<TextView> found=new AtomicReference<>();
        app.onActivity(a->{List<TextView> texts=new ArrayList<>();collect(a.getWindow().getDecorView(),texts);found.set(texts.stream().filter(v->text.contentEquals(v.getText())).findFirst().orElseThrow());});
        return found.get();
    }
    /** Runs the platform copy action of the selectable reply, as the selection toolbar's 복사 does. */
    private void copySelection(String text,int start,int end){
        app.onActivity(a->{TextView bubble=replyBubble(text);
            if(start>=0)android.text.Selection.setSelection((android.text.Spannable)bubble.getText(),start,end);
            else assertTrue(bubble.onTextContextMenuItem(android.R.id.selectAll));
            assertTrue(bubble.onTextContextMenuItem(android.R.id.copy));});
        InstrumentationRegistry.getInstrumentation().waitForIdleSync();
    }
    private int[] selectionOf(String text){
        int[] range=new int[2];
        app.onActivity(a->{TextView bubble=replyBubble(text);range[0]=bubble.getSelectionStart();range[1]=bubble.getSelectionEnd();});
        return range;
    }
    /** Watches the reply's selection popup; the platform fills in its own items before it asks this callback. */
    private AtomicBoolean watchCopyInPopup(String text){
        AtomicBoolean copy=new AtomicBoolean();
        app.onActivity(a->replyBubble(text).setCustomSelectionActionModeCallback(new ActionMode.Callback(){
            public boolean onCreateActionMode(ActionMode mode,Menu menu){if(menu.findItem(android.R.id.copy)!=null)copy.set(true);return true;}
            public boolean onPrepareActionMode(ActionMode mode,Menu menu){if(menu.findItem(android.R.id.copy)!=null)copy.set(true);return false;}
            public boolean onActionItemClicked(ActionMode mode,MenuItem item){return false;}
            public void onDestroyActionMode(ActionMode mode){}
        }));
        return copy;
    }
    /** The popup may open after an async smart selection; wait for it so it never opens on a closing screen. */
    private void awaitCopyInPopup(AtomicBoolean copy)throws Exception{
        for(int i=0;i<200&&!copy.get();i++){Thread.sleep(50);InstrumentationRegistry.getInstrumentation().waitForIdleSync();}
        assertTrue("selection popup offers copy",copy.get());
        InstrumentationRegistry.getInstrumentation().waitForIdleSync();
    }
    // TC-0121
    @Test public void coachReplyOnChatScreenIsTextSelectable()throws Exception{
        launchWithLastReply("안녕하세요 학생");
        onView(withText("안녕하세요 학생")).check(matches(isDisplayed())).check((v,e)->{if(e!=null)throw e;assertTrue(((TextView)v).isTextSelectable());});
    }
    // TC-0122
    @Test public void copyingPartOfCoachReplyPutsOnlyThatRangeOnClipboard()throws Exception{
        launchWithLastReply("안녕하세요 학생");
        copySelection("안녕하세요 학생",0,5);
        assertEquals("안녕하세요",lastClipboardText());
    }
    // TC-0123
    @Test public void copyingAllOfCoachReplyPutsWholeReplyOnClipboard()throws Exception{
        launchWithLastReply("안녕하세요 학생");
        copySelection("안녕하세요 학생",-1,-1);
        assertEquals("안녕하세요 학생",lastClipboardText());
    }
    // TC-0124
    @Test public void longPressOnCoachReplyStartsTextSelection()throws Exception{
        launchWithLastReply("안녕하세요 학생");
        AtomicBoolean copy=watchCopyInPopup("안녕하세요 학생");
        onView(withText("안녕하세요 학생")).perform(longPressVisibleTop());
        // Smart selection is asynchronous; let its popup finish before teardown closes the Activity.
        awaitCopyInPopup(copy);
        int[] range=selectionOf("안녕하세요 학생");
        assertTrue("selection "+range[0]+".."+range[1],range[0]>=0&&range[0]<range[1]);
    }
    // TC-0108
    @Test public void longPressOnShortReplyShowsCopyInPopup()throws Exception{
        launchWithLastReply("hello");AtomicBoolean copy=watchCopyInPopup("hello");
        onView(withText("hello")).perform(longPressVisibleTop());
        awaitCopyInPopup(copy);
        int[] range=selectionOf("hello");assertTrue(range[0]>=0&&range[0]<range[1]);
    }
    // TC-0109
    @Test public void longPressOnTopOfTallReplyShowsCopyInPopup()throws Exception{
        String text=tallReply();launchWithLastReply(text);scrollReplyTopToViewport(text);
        onView(withText(text)).check((v,e)->{if(e!=null)throw e;Rect r=new Rect();assertTrue(v.getGlobalVisibleRect(r));assertTrue("reply is taller than what is visible",v.getHeight()>r.height());});
        AtomicBoolean copy=watchCopyInPopup(text);
        onView(withText(text)).perform(longPressVisibleTop());
        awaitCopyInPopup(copy);
        int[] range=selectionOf(text);assertTrue(range[0]>=0&&range[0]<range[1]);
    }
    // TC-0110
    @Test public void copyPutsShortReplyOnClipboard()throws Exception{
        launchWithLastReply("hello");
        onView(withText("hello")).perform(longPressVisibleTop());
        copySelection("hello",-1,-1);
        assertEquals("hello",lastClipboardText());
    }
    private static String tallReply(){StringBuilder b=new StringBuilder();for(int i=1;i<=60;i++){if(i>1)b.append('\n');b.append("line ").append(i);}return b.toString();}
    // TC-0111
    @Test public void copyPutsWholeLongReplyOnClipboard()throws Exception{
        String text=tallReply();launchWithLastReply(text);scrollReplyTopToViewport(text);
        onView(withText(text)).perform(longPressVisibleTop());
        copySelection(text,-1,-1);
        String copied=lastClipboardText();assertEquals(text,copied);assertTrue(copied.endsWith("line 60"));
    }
    // TC-0125
    @Test public void journeyLongPressSelectsReplyAndCopiesIt()throws Exception{
        launchWithLastReply("안녕하세요 학생");
        onView(withText("안녕하세요 학생")).perform(longPressVisibleTop());
        int[] range=selectionOf("안녕하세요 학생");assertTrue(range[0]>=0&&range[0]<range[1]);
        copySelection("안녕하세요 학생",range[0],range[1]);
        String copied=lastClipboardText();assertEquals("안녕하세요 학생".substring(range[0],range[1]),copied);
    }
    @Test public void queuedLayoutKeepsActualKeyboardScrollBeforeTraversal()throws Exception{
        launch();onView(withText(words(79))).check(matches(isDisplayed()));AtomicReference<Reading> moved=new AtomicReference<>();
        app.onActivity(a->{try{
            android.widget.ScrollView scroll=scrollIn(a.getWindow().getDecorView());assertNotNull(scroll);scroll.setSmoothScrollingEnabled(false);
            var field=QuestionActivity.class.getDeclaredField("model");field.setAccessible(true);
            // The real model save queues the Activity update/layout, then a platform key
            // moves the viewport in the same UI event before that traversal runs.
            ((ReflectionModel)field.get(a)).retrySave();int before=scroll.getScrollY();
            assertTrue(scroll.executeKeyEvent(new KeyEvent(KeyEvent.ACTION_DOWN,KeyEvent.KEYCODE_PAGE_UP)));
            assertTrue("key moves earlier immediately",scroll.getScrollY()<before);moved.set(readingIn(a.getWindow().getDecorView()));
        }catch(Exception e){throw new AssertionError(e);}});
        InstrumentationRegistry.getInstrumentation().waitForIdleSync();assertReading(moved.get());onView(withText("최신 메시지")).check(matches(isCompletelyDisplayed()));assertEquals(0,posts.get());screenshot("android-history-keyboard-scroll");
    }
    // TEMPORARY MEASUREMENT, removed before review: a press on the button with the app's read started inside it.
    private boolean atEnd(AtomicReference<JSONObject> state){
        AtomicBoolean ok=new AtomicBoolean();
        app.onActivity(a->{try{JSONObject s=timelineState(a);state.set(s);ok.set(s.getInt("scroll_y")>=s.getInt("content_height")-s.getInt("height")-2);}catch(JSONException e){throw new AssertionError(e);}});
        return ok.get();
    }
    @Test public void measurePressAroundARead()throws Exception{
        launch();onView(withContentDescription("질문 대화 입력")).perform(click());awaitIme();
        AtomicReference<QuestionActivity> shown=new AtomicReference<>();app.onActivity(shown::set);int[] tries=new int[8],lost=new int[8];AtomicReference<JSONObject> state=new AtomicReference<>();
        long end=SystemClock.uptimeMillis()+170000;
        for(int n=0;SystemClock.uptimeMillis()<end;n++){
            int at=n%8;long before=at*40L;tries[at]++;
            onView(withContentDescription("대화 기록")).perform(swipeDown(),swipeDown());awaitScrollSettled();
            synchronized(this){timelineEvents.clear();}
            onView(withText("최신 메시지")).perform(new androidx.test.espresso.ViewAction(){
                @Override public org.hamcrest.Matcher<View> getConstraints(){return isDisplayed();}
                @Override public String getDescription(){return "press with a read inside";}
                @Override public void perform(androidx.test.espresso.UiController ui,View view){
                    float[] xy=androidx.test.espresso.action.GeneralLocation.VISIBLE_CENTER.calculateCoordinates(view);
                    android.view.MotionEvent down=androidx.test.espresso.action.MotionEvents.sendDown(ui,xy,new float[]{16,16}).down;
                    if(before>0)ui.loopMainThreadForAtLeast(before);
                    ((ReflectionModel)UiSync.field(shown.get(),"model")).refresh();
                    if(before<280)ui.loopMainThreadForAtLeast(280-before);
                    androidx.test.espresso.action.MotionEvents.sendUp(ui,down,xy);
                }
            });
            onView(withContentDescription("질문 대화 입력")).check(matches(isDisplayed()));
            if(!atEnd(state)){lost[at]++;Log.w("G7MEASURE","press lost, read after "+before+" ms "+state.get()+" "+timelineEvidence());onView(withText("최신 메시지")).perform(click());}
        }
        throw new AssertionError("G7MEASURE read: tries "+java.util.Arrays.toString(tries)+" lost "+java.util.Arrays.toString(lost));
    }
    @Test public void measureGlidePresses()throws Exception{
        launch();int lost=0,n=0;AtomicReference<JSONObject> state=new AtomicReference<>();
        for(;n<25;n++){pressDuringAGlide();awaitScrollSettled();if(!atEnd(state)){lost++;onView(withText("최신 메시지")).perform(click());}}
        throw new AssertionError("G7MEASURE glide: tries "+n+" lost "+lost);
    }
    @Test public void latestPressDuringAGlideStaysAtTheLatestMessage()throws Exception{
        launch();onView(withText(words(79))).check(matches(isDisplayed()));
        try{
            pressDuringAGlide();
            awaitScrollSettled();onView(withText(words(79))).check(matches(isDisplayed()));onView(withText("최신 메시지")).check(matches(withEffectiveVisibility(Visibility.GONE)));
        }catch(Throwable failure){captureFailure(failure);ConversationHistoryTest.<Exception>rethrowOriginal(failure);}
        assertEquals(0,posts.get());
    }
    private void pressDuringAGlide()throws Exception{
        CountDownLatch pressed=new CountDownLatch(1);AtomicReference<String> glide=new AtomicReference<>("");
        app.onActivity(a->{
            android.widget.ScrollView timeline=(android.widget.ScrollView)UiSync.field(a,"timeline");View latest=(View)UiSync.field(a,"latest");
            timeline.fling(-(int)(6000*a.getResources().getDisplayMetrics().density));
            // Press between two frames of the glide, once it moved in two frames in a row.
            timeline.postOnAnimation(new Runnable(){
                private int last=timeline.getScrollY(),moves,frames;
                @Override public void run(){
                    int y=timeline.getScrollY();moves=y<last?moves+1:0;last=y;
                    if(moves>=2&&latest.isShown()){glide.set("moving");latest.performClick();pressed.countDown();}
                    else if(++frames<240)timeline.postOnAnimation(this);
                    else pressed.countDown();
                }
            });
        });
        assertTrue("the glide was watched to its press",pressed.await(20,TimeUnit.SECONDS));assertEquals("pressed while the conversation still glides","moving",glide.get());
    }
    @Test public void latestActionAndDraftStayUsableAboveKeyboard()throws Exception{
        if(InstrumentationRegistry.getArguments().getString("largeDark", "false").equals("true")){assertTrue(context.getResources().getConfiguration().fontScale>=1.9f);assertEquals(android.content.res.Configuration.UI_MODE_NIGHT_YES,context.getResources().getConfiguration().uiMode&android.content.res.Configuration.UI_MODE_NIGHT_MASK);}
        launch();onView(withContentDescription("대화 기록")).perform(swipeDown(),swipeDown());
        String draft="키보드에서 쓰던 글\n둘째 줄";observeIme("before_click");UiSync.tap(onView(withContentDescription("질문 대화 입력")),"history-composer",a->((View)UiSync.field(a,"composer")).hasFocus());observeIme("after_click");awaitIme();
        onView(withContentDescription("질문 대화 입력")).perform(replaceText(draft));observeIme("after_replace");
        onView(withText("최신 메시지")).check(matches(isCompletelyDisplayed())).check((v,e)->{if(e!=null)throw e;float d=v.getResources().getDisplayMetrics().density;assertTrue(v.getHeight()>=48*d);assertTrue(v.getWidth()>=48*d);assertTrue(v.createAccessibilityNodeInfo().isClickable());assertEquals("최신 메시지",v.createAccessibilityNodeInfo().getText().toString());});
        app.onActivity(a->{View decor=a.getWindow().getDecorView();WindowInsets insets=decor.getRootWindowInsets();assertNotNull(insets);assertTrue("actual IME is visible",insets.isVisible(WindowInsets.Type.ime()));});
        onView(withContentDescription("질문 대화 입력")).check(matches(isCompletelyDisplayed())).check(matches(withText(draft)));screenshot("android-history-keyboard");
        File diagnostic=new File(context.getExternalFilesDir(null),"evidence/ime-observations.json");
        Files.write(diagnostic.toPath(),imeObservations.toString(2).getBytes(StandardCharsets.UTF_8));
        onView(withText("최신 메시지")).perform(click());onView(withText(words(79))).check(matches(isDisplayed()));onView(withContentDescription("질문 대화 입력")).check(matches(withText(draft))).check(matches(hasFocus()));
        app.onActivity(a->{WindowInsets insets=a.getWindow().getDecorView().getRootWindowInsets();assertTrue("Latest keeps actual IME visible",insets!=null&&insets.isVisible(WindowInsets.Type.ime()));});assertEquals(draft,store.load("history-account").draft);assertEquals(0,posts.get());
    }
}
