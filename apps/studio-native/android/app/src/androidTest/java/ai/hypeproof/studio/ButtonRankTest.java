package ai.hypeproof.studio;

import android.content.Context;
import android.graphics.Rect;
import android.os.Build;
import android.view.View;
import android.view.ViewGroup;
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
import static org.junit.Assert.*;

/** Start page and conversation: everything that can be pressed is at least 48 dp, and at most one button is the primary one. */
@RunWith(AndroidJUnit4.class)
public class ButtonRankTest {
    private Context context;
    private ActivityScenario<QuestionActivity> app;
    private volatile String status;
    private volatile boolean offline;
    private volatile java.util.concurrent.CountDownLatch held;
    @Rule public final org.junit.rules.TestRule deviceFocus=UiSync.deviceFocusRule();

    @Before public void setup()throws Exception {
        Assume.assumeTrue(Build.FINGERPRINT.contains("generic")||Build.MODEL.contains("sdk_gphone"));
        context=InstrumentationRegistry.getInstrumentation().getTargetContext();
        File dir=new File(context.getNoBackupFilesDir(),"reflection");if(dir.isDirectory())for(File f:Objects.requireNonNull(dir.listFiles()))Files.delete(f.toPath());
        QuestionActivity.testTransport=(path,body,bearer,cancel)->{
            NativeDeviceSignIn.Reply read=SignedInReadFixture.read(path,body,bearer,"rank-account","rank-session");if(read!=null)return read;
            if(offline)throw new java.io.IOException("offline");
            if(!path.equals("/me/reflection"))throw new java.io.IOException("No live endpoint in fixture");
            java.util.concurrent.CountDownLatch hold=held;if(hold!=null)hold.await(10,java.util.concurrent.TimeUnit.SECONDS);
            JSONArray messages=new JSONArray();Object turn=JSONObject.NULL;
            if(status!=null){
                messages.put(new JSONObject().put("id","turn").put("role","user").put("content","내 생각").put("created_at",1000));
                if(status.equals("completed"))messages.put(new JSONObject().put("id","answer").put("role","assistant").put("content","무엇을 바꾸고 싶으세요?").put("created_at",1001));
                turn=new JSONObject().put("id","turn").put("text","내 생각").put("status",status).put("created_at",1000).put("updated_at",1001);
            }
            return new NativeDeviceSignIn.Reply(200,Map.of("state",new JSONObject().put("id","personal-reflection").put("revision",messages.length()).put("messages",messages).put("turn",turn).put("has_earlier",false),"opening",ReflectionState.OPENING,"hint",ReflectionState.HINT));
        };
    }
    @After public void teardown(){if(held!=null)held.countDown();if(app!=null)app.close();QuestionActivity.testTransport=null;}

    private static void pressable(View view,List<View> found){
        if(view.getVisibility()!=View.VISIBLE)return;
        // Text fields and selectable answers are not buttons.
        if(view.isClickable()&&!(view instanceof android.widget.EditText)&&(view instanceof android.widget.Button||view instanceof android.widget.ImageButton)&&view.getGlobalVisibleRect(new Rect()))found.add(view);
        if(view instanceof ViewGroup)for(int i=0;i<((ViewGroup)view).getChildCount();i++)pressable(((ViewGroup)view).getChildAt(i),found);
    }
    private void check(String screen,String awaited,int primaries){
        long end=System.currentTimeMillis()+10000;String[] seen={""};
        do{app.onActivity(a->{
            List<View> buttons=new ArrayList<>();pressable(a.getWindow().getDecorView(),buttons);
            boolean ready=false;int primary=0;StringBuilder wrong=new StringBuilder();float density=a.getResources().getDisplayMetrics().density;
            for(View b:buttons){
                String name=b instanceof android.widget.Button?((android.widget.Button)b).getText().toString():String.valueOf(b.getContentDescription());ready|=name.equals(awaited);
                if(b.getTag(R.id.studio_rank)==StudioButtons.Rank.PRIMARY)primary++;
                if(b.getWidth()<48*density-0.5||b.getHeight()<48*density-0.5)wrong.append(name).append(' ').append(b.getWidth()/density).append('x').append(b.getHeight()/density).append("; ");
            }
            seen[0]=!ready?"not shown: "+awaited:wrong.length()>0?"too small: "+wrong:primary!=primaries?"primary buttons: "+primary:"";
        });if(seen[0].isEmpty())return;android.os.SystemClock.sleep(50);}while(System.currentTimeMillis()<end);
        fail(screen+": "+seen[0]);
    }
    private void open(String turn)throws Exception {
        status=turn;new ReflectionStorage(context).saveCredentials(new NativeDeviceSignIn.Credentials("rank-account","rank-session","synthetic-access","synthetic-refresh",System.currentTimeMillis()+3600000));
        app=ActivityScenario.launch(QuestionActivity.class);
    }
    private void await(String what,java.util.function.Predicate<QuestionActivity> reached){
        long end=System.currentTimeMillis()+10000;boolean[] done={false};
        do{app.onActivity(a->done[0]=reached.test(a));if(done[0])return;android.os.SystemClock.sleep(30);}while(System.currentTimeMillis()<end);
        fail(what);
    }
    private static String line(QuestionActivity a){android.widget.TextView t=(android.widget.TextView)UiSync.field(a,"status");return t.getVisibility()==View.VISIBLE?t.getText().toString():"";}
    /** The app reads the conversation every few seconds: a press meanwhile must not be lost. */
    @Test public void aPressDuringTheRegularReadIsKept()throws Exception{
        open("completed");check("conversation","다시 답하기",1);held=new java.util.concurrent.CountDownLatch(1);
        await("a read runs",a->((ReflectionModel)UiSync.field(a,"model")).refreshing);
        app.onActivity(a->{
            for(String name:new String[]{"questionsEntry","approvalsEntry","regenerate"})assertTrue(name+" stays usable",((View)UiSync.field(a,name)).isEnabled());
            ((View)UiSync.field(a,"questionsEntry")).performClick();assertNull(UiSync.field(a,"teamDialog"));
        });
        held.countDown();held=null;await("the list opens after the read",a->UiSync.field(a,"teamDialog")!=null);
    }
    @Test public void theArrivalOfAnAnswerIsSaidOnce()throws Exception{
        open("running");await("waiting is shown",a->line(a).equals(ConversationStatus.WAITING));
        List<String> said=Collections.synchronizedList(new ArrayList<>());
        app.onActivity(a->((android.widget.TextView)UiSync.field(a,"status")).addTextChangedListener(new android.text.TextWatcher(){
            public void beforeTextChanged(CharSequence s,int i,int c,int f){}public void onTextChanged(CharSequence s,int i,int b,int c){}
            public void afterTextChanged(android.text.Editable e){said.add(e.toString());}
        }));
        status="completed";await("the arrival is said",a->line(a).equals(ReflectionModel.CHECKED));
        // A read of the app's own falls into the four seconds.
        app.onActivity(a->((ReflectionModel)UiSync.field(a,"model")).refresh());
        await("and goes by itself",a->line(a).isEmpty());assertEquals(List.of(ReflectionModel.CHECKED,""),said);
    }
    @Test public void waitingIsShownWhileThePersonWrites()throws Exception{
        open("running");await("waiting is shown",a->line(a).equals(ConversationStatus.WAITING));
        app.onActivity(a->((View)UiSync.field(a,"composer")).requestFocus());
        await("also with the message box in use",a->((View)UiSync.field(a,"composer")).hasFocus()&&line(a).equals(ConversationStatus.WAITING));
    }
    /** A problem stands in a box with a sign and one button; when it is over, the line is plain again. */
    @Test public void aProblemIsANoticeWithOneButton()throws Exception{
        open("completed");check("conversation","다시 답하기",1);
        app.onActivity(a->{assertNull(((View)UiSync.field(a,"notice")).getBackground());assertEquals(View.GONE,((View)UiSync.field(a,"again")).getVisibility());});
        offline=true;app.onActivity(a->((ReflectionModel)UiSync.field(a,"model")).refresh());
        await("the notice",a->!((ReflectionModel)UiSync.field(a,"model")).displayError().isEmpty()&&((View)UiSync.field(a,"notice")).getBackground()!=null);
        check("a problem","대화 다시 확인",1);
        app.onActivity(a->{
            assertEquals(View.VISIBLE,((View)UiSync.field(a,"noticeSign")).getVisibility());
            assertEquals(a.getColor(R.color.studio_text),((android.widget.TextView)UiSync.field(a,"status")).getCurrentTextColor());
            assertEquals(View.VISIBLE,((View)UiSync.field(a,"voiceHint")).getVisibility());
        });
        // A deletion that waits or runs is progress, also while an older problem is still kept.
        app.onActivity(a->{ReflectionModel m=(ReflectionModel)UiSync.field(a,"model");m.deletion="계정을 삭제하고 있어요.";((Runnable)UiSync.field(m,"changed")).run();assertFalse(m.displayError().isEmpty());assertEquals(View.GONE,((View)UiSync.field(a,"noticeSign")).getVisibility());assertNull(((View)UiSync.field(a,"notice")).getBackground());m.deletion="";((Runnable)UiSync.field(m,"changed")).run();assertEquals(View.VISIBLE,((View)UiSync.field(a,"noticeSign")).getVisibility());});
        offline=false;app.onActivity(a->((View)UiSync.field(a,"again")).performClick());
        await("plain again",a->((View)UiSync.field(a,"notice")).getBackground()==null&&((View)UiSync.field(a,"again")).getVisibility()==View.GONE);
    }
    /** No size limit for the line that carries every error: at double text size it is at least the 13 sp it always had. */
    @Test public void anErrorGrowsWithTheTextSize()throws Exception{
        String before=setting("get system font_scale");
        try{
            setting("put system font_scale 2.0");open("completed");
            await("double text size",a->a.getResources().getConfiguration().fontScale==2f&&UiSync.field(a,"status")!=null);
            app.onActivity(a->{
                float least=android.util.TypedValue.applyDimension(android.util.TypedValue.COMPLEX_UNIT_SP,13,a.getResources().getDisplayMetrics());
                assertTrue(least>21*a.getResources().getDisplayMetrics().density);
                assertTrue(((android.widget.TextView)UiSync.field(a,"status")).getTextSize()>=least);
            });
        }finally{setting("put system font_scale "+(before.equals("null")||before.isEmpty()?"1.0":before));}
    }
    private static String setting(String words)throws Exception{
        try(java.io.InputStream in=new android.os.ParcelFileDescriptor.AutoCloseInputStream(InstrumentationRegistry.getInstrumentation().getUiAutomation().executeShellCommand("settings "+words))){
            java.io.ByteArrayOutputStream out=new java.io.ByteArrayOutputStream();byte[] part=new byte[256];for(int n;(n=in.read(part))>0;)out.write(part,0,n);return out.toString("UTF-8").trim();
        }
    }
    @Test public void aButtonThatIsOffLooksOff(){
        android.view.ContextThemeWrapper themed=new android.view.ContextThemeWrapper(context,android.R.style.Theme_Material_Light);
        InstrumentationRegistry.getInstrumentation().runOnMainSync(()->{for(StudioButtons.Rank rank:StudioButtons.Rank.values()){
            android.widget.Button b=StudioButtons.apply(new android.widget.Button(themed),rank);int on=b.getCurrentTextColor();b.setEnabled(false);assertNotEquals(rank.name(),on,b.getCurrentTextColor());
        }});
    }
    @Test public void signedOut(){app=ActivityScenario.launch(QuestionActivity.class);check("signed out","로그인",1);}
    @Test public void startPage()throws Exception{open(null);check("start page","보내기",1);}
    @Test public void conversation()throws Exception{open("completed");check("conversation","다시 답하기",1);}
    /** A question that is found, rightly or wrongly, changes the look only: every word stays, in the same order, and is read once. */
    @Test public void theLargeQuestionKeepsEveryWordAndIsReadOnce()throws Exception{
        JSONArray replies=new JSONArray().put("두 가지가 섞여 있네요. 먼저 무엇을 바꾸고 싶으세요? 천천히 생각해도 좋아요.").put("그랬군요.\n\n언제였나요?").put("잘 정리했어요.").put("왜?");
        for(int i=0;i<replies.length();i++){
            String said=replies.getString(i);CharSequence shown=StudioText.reply(context,said);
            assertEquals(said.replaceAll("\\s"," "),shown.toString().replaceAll("\\s"," "));
        }
        open("completed");check("conversation","다시 답하기",1);
        app.onActivity(a->{
            ArrayList<View> found=new ArrayList<>();a.getWindow().getDecorView().findViewsWithText(found,"무엇을 바꾸고 싶으세요?",View.FIND_VIEWS_WITH_TEXT|View.FIND_VIEWS_WITH_CONTENT_DESCRIPTION);
            assertEquals("The reply must be one element for TalkBack",1,found.size());assertEquals("함께 생각하기: 무엇을 바꾸고 싶으세요?",String.valueOf(found.get(0).getContentDescription()));
        });
    }
    @Test public void aQuestionMarkNeverStandsAloneOnALine(){
        float density=context.getResources().getDisplayMetrics().density;
        InstrumentationRegistry.getInstrumentation().runOnMainSync(()->{
            for(String said:new String[]{"요즘 어떤 일에 시간을 많이 쓰세요?","그랬군요. 이 모임이 가장 먼저 이루고 싶은 모습은 무엇인가요?"})for(int width=220;width<=640;width+=5){
                android.widget.TextView view=new android.widget.TextView(context);StudioText.keepWords(view);
                if(said.startsWith("요즘"))StudioText.opening(view,said,false);else view.setText(StudioText.reply(context,said));
                view.measure(View.MeasureSpec.makeMeasureSpec(Math.round(width*density),View.MeasureSpec.EXACTLY),View.MeasureSpec.UNSPECIFIED);
                android.text.Layout layout=view.getLayout();int last=layout.getLineCount()-1;
                String line=layout.getText().subSequence(layout.getLineStart(last),layout.getLineEnd(last)).toString().trim();
                assertTrue(width+" dp: the last line is only \""+line+"\"",line.length()>=3);
                if(said.startsWith("요즘")&&last>=2)assertEquals(width+" dp: the last line keeps the distance of the others",layout.getLineBaseline(1)-layout.getLineBaseline(0),layout.getLineBaseline(last)-layout.getLineBaseline(last-1),1);
            }
        });
    }
    @Test public void failedAnswer()throws Exception{open("failed");check("failed answer","입력란에 가져오기",1);}
}
