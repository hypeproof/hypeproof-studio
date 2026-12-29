package ai.hypeproof.studio;

import android.app.*;
import android.content.*;
import android.content.res.Configuration;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.net.Uri;
import android.os.*;
import android.text.*;
import android.view.*;
import android.widget.*;
import androidx.core.content.FileProvider;
import org.json.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.Objects;
import java.util.concurrent.*;

/** Same native app, questions first. The existing local notebook stays available. */
public final class QuestionActivity extends Activity {
    // Instrumentation may install a fixture only inside a debug app process; no Intent override.
    static NativeDeviceSignIn.Transport testTransport;
    static NativeTendencies.Wire testTendencies;
    static NativeMemory.Wire testMemory;
    private NativeMemory memory;
    private AlertDialog memoryDialog;
    private LinearLayout memoryContent;
    private NativeTendencies tendencies;
    private AlertDialog tendenciesDialog;
    private LinearLayout tendenciesContent;
    // Fixture journeys pre-grant the AI provider consent unless a test asks for the prompt (as on iPhone).
    static boolean testRequireAIConsent;
    static ProductReport.Sender testReportSender;
    private final Handler handler=new Handler(Looper.getMainLooper());
    // One response and one bounded cancellation may overlap; ordinary requests stay serialized by the model.
    private final ExecutorService worker=Executors.newFixedThreadPool(2);
    private final ScheduledExecutorService deadlines=Executors.newSingleThreadScheduledExecutor();
    private ReflectionStorage storage;
    private ReflectionModel model;
    private final ExecutorService experienceWorker=Executors.newSingleThreadExecutor();
    private NativeProductExperience experience;
    private NativePush push;
    private NativePush.Open pendingPush;
    private Boolean pendingPushDestination;
    private NativeDeviceSignIn.Credentials pendingPushAccount;
    private final ExecutorService pushWorker=Executors.newSingleThreadExecutor();
    private final ExecutorService reportWorker=Executors.newSingleThreadExecutor();
    private AlertDialog pushDialog;
    private TextView pushStatus;
    private NativePush.Permission pushPermission;
    private final StudioMessagingService.Listener pushListener=token->resumePush();
    private static final int PUSH_PERMISSION=41011;
    private AlertDialog experienceDialog;
    private LinearLayout experienceContent;
    private NativeTeamModel team;
    private NativeDeviceSignIn.Credentials teamIdentity;
    private LinearLayout teamEntry,teamContent;
    private TextView greeting;
    private Button questionsEntry,approvalsEntry;
    private AlertDialog teamDialog;
    private boolean approvalDialog;
    private NativeVoice voice;
    private LinearLayout root,messages,actions,guestRestoreActions,voiceActions,body;
    private EditText composer;
    private TextView heading,hint,status,voiceStatus,voiceHint;
    private LinearLayout notice;
    private ImageView noticeSign;
    private Button again;
    private Button send,latest,guestRestore,regenerate;
    private ConversationScroll timeline;
    private ImageButton dictate,talk,voiceStop;
    private String shownAccount,transcriptKey="",voicePrefix="",voiceTurn;
    private long voiceWait,voiceTicket;
    private NativeDeviceSignIn.Credentials voiceCredentials;
    private boolean foreground;
    private boolean visible,editing;
    private int ink,paper,muted;
    // Uptime of the next scheduled refresh poll, 0 when none is scheduled. Instrumentation
    // reads it so a synthetic tap never lands in the moment a poll starts a refresh.
    long pollDueAt;
    private final Runnable poll=new Runnable(){public void run(){pollDueAt=0;if(visible&&model!=null){if(!voice.session.active()||voice.session.phase()==VoiceSession.Phase.WAITING)model.refresh();updateVoiceReply();pollDueAt=SystemClock.uptimeMillis()+4000;handler.postDelayed(this,4000);}}};
    private int dp(int n){return (int)(n*getResources().getDisplayMetrics().density);}
    @Override public void onCreate(Bundle saved){
        super.onCreate(saved);storage=new ReflectionStorage(this);
        NativeDeviceSignIn.Target target=NativeDeviceSignIn.Target.production();
        NativeDeviceSignIn.Transport http=BuildConfig.DEBUG&&testTransport!=null?testTransport:new DeviceSignInHttp(target,deadlines);
        model=new ReflectionModel(storage,new NativeDeviceSignIn(target,http,NativeDeviceSignIn.MONOTONIC),http,worker,r->handler.post(r),this::update);
        experience=new NativeProductExperience(()->model.credentials,http,experienceWorker,r->handler.post(r),storage,()->{renderExperience();if(team!=null)team.startAvailabilityChanged();});
        model.observed=experience::record;
        tendencies=new NativeTendencies(()->model.credentials,BuildConfig.DEBUG&&testTendencies!=null?testTendencies:new DeviceSignInHttp(target,deadlines)::tendencies,worker,r->handler.post(r),this::renderTendencies);
        memory=new NativeMemory(()->model.credentials,BuildConfig.DEBUG&&testMemory!=null?testMemory:new DeviceSignInHttp(target,deadlines)::memory,worker,r->handler.post(r),this::renderMemory);
        DeviceSignInHttp pushHttp=new DeviceSignInHttp(target,deadlines);
        push=new NativePush(()->model.credentials,pushHttp::push,storage,pushWorker,r->handler.post(r),()->{if(pushStatus!=null)pushStatus.setText(push.status);});
        voice=new NativeVoice(this,new NativeVoice.Host(){
            public String projectID(){return voiceScope();}
            public boolean foreground(){return foreground;}
            public boolean allowed(boolean automatic){
                return !model.readOnly&&(model.account()!=null||!model.guestReadOnly)&&Objects.equals(voiceCredentials,model.credentials)
                    &&(!automatic||(model.state!=null&&voiceCredentials!=null&&voiceCredentials.expiresAt()>System.currentTimeMillis()+90000));
            }
            public boolean nextTurn(){
                if(model.busy||model.state==null||model.state.outstanding()||!model.draft.trim().isEmpty())return false;
                voicePrefix="";voiceTurn=null;return true;
            }
            public void changed(){update();}
            public void observed(NativeProductExperience.Kind kind){experience.record(kind);}
            public void failed(String value){voiceTurn=null;model.error=value;update();}
            public void transcript(String id,String value,boolean complete,boolean automatic){
                if(!Objects.equals(id,voiceScope()))return;
                model.edit(voicePrefix.isEmpty()?value:voicePrefix+"\n"+value);
                if(complete&&automatic){experience.record(NativeProductExperience.Kind.VOICE_FINAL);if(model.send()){voiceTurn=model.state.request.optString("id");voiceTicket=voice.session.ticket();voiceWait=SystemClock.elapsedRealtime();}else{voice.stop();model.error="인식한 글을 확인한 뒤 직접 보내 주세요.";}}
                update();
            }
        });
        team=new NativeTeamModel(()->model.credentials,http,worker,r->handler.post(r),storage,()->{update();renderTeamDialog();});
        team.observed=experience::record;team.startingAvailable=experience::availableFor;
        if(saved!=null&&saved.getBundle("unsavedDrafts")!=null){Bundle drafts=saved.getBundle("unsavedDrafts");for(String account:drafts.keySet())model.unsavedDrafts.put(account,drafts.getString(account,""));}
        model.restore();
        if(saved!=null&&Objects.equals(model.account(),saved.getString("draftAccount"))){model.edit(saved.getString("draft",model.draft));if(saved.getBoolean("deletionOpen"))model.deletionInterrupted();}
        update();
    }
    @Override protected void onStart(){super.onStart();visible=true;handler.removeCallbacks(poll);pollDueAt=SystemClock.uptimeMillis();handler.post(poll);}
    @Override protected void onResume(){super.onResume();foreground=true;if(model!=null)model.resumeLogin();if(voice!=null)voice.resumePermission();StudioMessagingService.attach(pushListener);resumePush();consumePush(getIntent());}
    @Override protected void onPause(){foreground=false;if(model!=null){model.suspendQueuedSend();model.withdrawPress();}if(voice!=null&&voice.session.phase()!=VoiceSession.Phase.PERMISSION)stopVoice();super.onPause();}
    @Override protected void onStop(){visible=false;StudioMessagingService.detach(pushListener);handler.removeCallbacks(poll);pollDueAt=0;stopVoice();if(teamDialog!=null)teamDialog.dismiss();if(experienceDialog!=null)experienceDialog.dismiss();if(tendenciesDialog!=null)tendenciesDialog.dismiss();if(memoryDialog!=null)memoryDialog.dismiss();super.onStop();}
    @Override protected void onSaveInstanceState(Bundle out){super.onSaveInstanceState(out);if(model!=null){out.putString("draftAccount",model.account());out.putString("draft",model.draft);out.putBoolean("deletionOpen",model.deletionOpen());Bundle drafts=new Bundle();for(var entry:model.unsavedDrafts.entrySet())drafts.putString(entry.getKey(),entry.getValue());out.putBundle("unsavedDrafts",drafts);}}
    @Override protected void onDestroy(){if(push!=null)push.invalidate();pushWorker.shutdown();reportWorker.shutdown();if(experience!=null)experience.invalidate();if(tendencies!=null)tendencies.invalidate();if(memory!=null)memory.invalidate();experienceWorker.shutdown();if(team!=null)team.invalidate();if(model!=null)model.close();if(voice!=null)voice.close();handler.removeCallbacks(poll);worker.shutdown();deadlines.shutdown();super.onDestroy();}
    @Override public void onRequestPermissionsResult(int request,String[] permissions,int[] grants){super.onRequestPermissionsResult(request,permissions,grants);if(request==NativeVoice.PERMISSION_REQUEST)voice.permission(grants);if(request==PUSH_PERMISSION){if(push.accepts(pushPermission)){if(grants.length>0&&grants[0]==android.content.pm.PackageManager.PERMISSION_GRANTED)resumePush();else disablePush();}pushPermission=null;}}
    private LinearLayout column(){LinearLayout c=new LinearLayout(this);c.setOrientation(LinearLayout.VERTICAL);return c;}
    private TextView text(String value,int size,boolean bold){TextView t=new TextView(this);t.setText(value);t.setTextSize(size);t.setTextColor(ink);StudioText.keepWords(t);t.setPadding(0,dp(6),0,dp(8));if(bold)t.setTypeface(null,Typeface.BOLD);return t;}
    private GradientDrawable rounded(int color,int radius){GradientDrawable shape=new GradientDrawable();shape.setColor(color);shape.setCornerRadius(dp(radius));return shape;}
    private ColorStateList tones(int enabled,int disabled){return new ColorStateList(new int[][]{new int[]{-android.R.attr.state_enabled},new int[]{}},new int[]{disabled,enabled});}
    private RippleDrawable touchSurface(int color,int radius){return new RippleDrawable(ColorStateList.valueOf((ink&0x00ffffff)|0x18000000),rounded(color,radius),rounded(Color.WHITE,radius));}
    private Button button(String title,Runnable action){
        Button b=new Button(this);b.setText(title);b.setAllCaps(false);b.setTextSize(14);b.setTypeface(null,Typeface.NORMAL);
        b.setMinHeight(dp(48));b.setMinimumHeight(dp(48));b.setMinWidth(dp(48));b.setMinimumWidth(dp(48));b.setPadding(dp(12),dp(8),dp(12),dp(8));
        b.setTextColor(tones(ink,muted));b.setBackground(touchSurface(Color.TRANSPARENT,24));b.setStateListAnimator(null);b.setOnClickListener(v->action.run());return b;
    }
    /** A supporting line stops growing at one and a half times its size: it may not push the question away. */
    private void limit(TextView t){float most=21*getResources().getDisplayMetrics().density;if(t.getTextSize()>most)t.setTextSize(android.util.TypedValue.COMPLEX_UNIT_PX,most);}
    /** A button of the conversation screen, with its rank. Windows and sheets still use the plain one above. */
    private Button button(StudioButtons.Rank rank,String title,Runnable action){return StudioButtons.apply(button(title,action),rank);}
    /** A row of the scroll area, which is 10 dp wider on both sides than its text: see build(). */
    private <T extends View> T row(T v){v.setPadding(v.getPaddingLeft()+dp(10),v.getPaddingTop(),v.getPaddingRight()+dp(10),v.getPaddingBottom());return v;}
    private ImageButton iconButton(String label,int icon,Runnable action){
        ImageButton b=new ImageButton(this);b.setImageResource(icon);b.setImageTintList(tones(ink,muted));b.setScaleType(ImageView.ScaleType.CENTER);
        b.setContentDescription(label);b.setTooltipText(label);b.setPadding(dp(12),dp(12),dp(12),dp(12));b.setMinimumWidth(dp(48));b.setMinimumHeight(dp(48));
        b.setLayoutParams(new LinearLayout.LayoutParams(dp(48),dp(48)));b.setBackground(touchSurface(Color.TRANSPARENT,24));b.setOnClickListener(v->action.run());return b;
    }
    private void build(){
        boolean dark=(getResources().getConfiguration().uiMode&Configuration.UI_MODE_NIGHT_MASK)==Configuration.UI_MODE_NIGHT_YES;
        ink=getColor(R.color.studio_text);paper=getColor(R.color.studio_canvas);muted=getColor(R.color.studio_secondary_text);
        shownAccount=model.account();transcriptKey="";root=column();root.setBackgroundColor(paper);root.setPadding(dp(16),dp(4),dp(16),dp(8));
        androidx.core.view.WindowInsetsControllerCompat bars=androidx.core.view.WindowCompat.getInsetsController(getWindow(),getWindow().getDecorView());bars.setAppearanceLightStatusBars(!dark);bars.setAppearanceLightNavigationBars(!dark);
        root.setOnApplyWindowInsetsListener((v,insets)->{int bottom=insets.getSystemWindowInsetBottom();if(Build.VERSION.SDK_INT>=30)bottom=Math.max(insets.getInsets(WindowInsets.Type.systemBars()).bottom,insets.getInsets(WindowInsets.Type.ime()).bottom);v.setPadding(dp(16),insets.getSystemWindowInsetTop()+dp(4),dp(16),bottom+dp(8));return insets;});
        LinearLayout header=new LinearLayout(this);header.setGravity(Gravity.CENTER_VERTICAL);header.setBaselineAligned(false);
        ImageView mark=new ImageView(this);mark.setImageResource(R.drawable.ic_studio_mark);mark.setScaleType(ImageView.ScaleType.FIT_START);mark.setContentDescription("HP Studio");mark.setPadding(0,0,0,0);header.addView(mark,new LinearLayout.LayoutParams(0,-2,1));header.addView(iconButton("메뉴",R.drawable.ic_conversation_menu,this::menu));root.addView(header);
        boolean oneLine=getResources().getConfiguration().fontScale<1.3f;
        // One line when the text size allows it: greeting and entries are not two more beginnings above the question.
        teamEntry=column();if(oneLine){teamEntry.setOrientation(LinearLayout.HORIZONTAL);teamEntry.setGravity(Gravity.CENTER_VERTICAL);}greeting=text("안녕하세요.",14,false);greeting.setContentDescription("계정 인사");greeting.setPadding(0,dp(12),0,dp(4));teamEntry.addView(greeting,oneLine?new LinearLayout.LayoutParams(0,-2,1):new LinearLayout.LayoutParams(-1,-2));
        LinearLayout entries=new LinearLayout(this);questionsEntry=button(StudioButtons.Rank.QUIET,"도착한 질문",()->press(c->openTeam(false)));approvalsEntry=button(StudioButtons.Rank.QUIET,"확인 요청",()->press(c->openTeam(true)));
        entries.addView(questionsEntry);entries.addView(approvalsEntry);teamEntry.addView(entries);if(oneLine)root.addView(teamEntry);
        messages=column();timeline=new ConversationScroll(this,messages);body=column();body.setPadding(0,dp(24),0,dp(20));
        // With large text everything that need not stay in view scrolls with the conversation, so that the question keeps its room.
        if(!oneLine){row(greeting);body.addView(teamEntry);}
        heading=text("",17,false);StudioText.opening(heading,ReflectionState.OPENING,false);
        hint=text(ReflectionState.HINT,17,false);hint.setTextColor(muted);hint.setPadding(0,dp(14),0,dp(8));body.addView(row(heading));body.addView(row(hint));body.addView(messages);timeline.addView(body);
        FrameLayout history=new FrameLayout(this);history.addView(timeline,new FrameLayout.LayoutParams(-1,-1));
        latest=button(StudioButtons.Rank.SECONDARY,"최신 메시지",timeline::showLatest);latest.setVisibility(View.GONE);
        FrameLayout.LayoutParams catchUp=new FrameLayout.LayoutParams(-2,-2,Gravity.BOTTOM|Gravity.END);catchUp.setMargins(dp(10),dp(8),dp(10),dp(8));history.addView(latest,catchUp);
        timeline.onPositionChanged(()->latest.setVisibility(timeline.atLatest()||messages.getChildCount()==0?View.GONE:View.VISIBLE));
        // The scroll area is 10 dp wider on both sides than its content: the label of a quiet button stands on the left edge
        // of the text, so its touch area reaches further out. Rows take the 10 dp back with row().
        LinearLayout.LayoutParams wide=new LinearLayout.LayoutParams(-1,0,1);wide.setMargins(-dp(10),0,-dp(10),0);root.setClipToPadding(false);root.addView(history,wide);
        // The line and its buttons share one box. Only a problem draws it: see showNotice().
        notice=column();LinearLayout line=new LinearLayout(this);noticeSign=new ImageView(this);noticeSign.setImageResource(R.drawable.ic_notice);
        noticeSign.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);LinearLayout.LayoutParams sign=new LinearLayout.LayoutParams(dp(20),dp(20));sign.setMargins(0,dp(6),dp(10),0);line.addView(noticeSign,sign);
        status=text("",14,false);status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);line.addView(status,new LinearLayout.LayoutParams(0,-2,1));notice.addView(line);
        actions=column();actions.setPadding(0,0,0,dp(8));notice.addView(actions);
        // Not made anew at every redraw: a button that is removed while it is pressed loses the press.
        again=button(StudioButtons.Rank.SECONDARY,"대화 다시 확인",this::checkConversation);notice.addView(again,new LinearLayout.LayoutParams(-2,-2));
        LinearLayout.LayoutParams box=new LinearLayout.LayoutParams(-1,-2);box.setMargins(0,0,0,dp(8));root.addView(notice,box);
        // Preserve this touch target across focus/save/poll redraws. Removing a
        // pressed button before ACTION_UP discards the person's explicit choice.
        guestRestoreActions=column();guestRestoreActions.setPadding(0,0,0,dp(8));guestRestoreActions.addView(text("로그인 전 글도 남아 있어요. 입력창을 비운 뒤 가져올 수 있어요.",14,false));
        guestRestore=button(StudioButtons.Rank.SECONDARY,"로그인 전 글 가져오기",()->{stopVoice();model.restoreGuest();update();});guestRestoreActions.addView(guestRestore);root.addView(guestRestoreActions);
        LinearLayout compose=column();compose.setPadding(dp(12),dp(4),dp(12),dp(8));compose.setBackground(StudioButtons.box(this,R.color.studio_panel,0,0));
        if(!dark)compose.setForeground(StudioButtons.box(this,R.color.studio_outline,0,1.5f));
        composer=new EditText(this);composer.setTextColor(ink);composer.setHintTextColor(muted);composer.setHint("정리되지 않은 말도 괜찮아요");composer.setContentDescription("질문 대화 입력");composer.setTextSize(17);StudioText.keepWords(composer);composer.setMinHeight(dp(56));composer.setMaxLines(getResources().getConfiguration().fontScale>=1.3f?2:4);composer.setGravity(Gravity.TOP|Gravity.START);composer.setPadding(dp(4),dp(12),dp(4),dp(12));composer.setBackground(null);composer.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_FLAG_MULTI_LINE|InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);composer.setFilters(new InputFilter[]{new InputFilter.LengthFilter(4000)});
        composer.addTextChangedListener(new TextWatcher(){public void beforeTextChanged(CharSequence s,int a,int c,int f){}public void afterTextChanged(Editable e){}public void onTextChanged(CharSequence s,int a,int b,int c){if(!editing){stopVoice();model.edit(s.toString());status.setText(model.error.isEmpty()?model.notice:model.error);send.setEnabled(canActivatePrimary());handler.post(QuestionActivity.this::update);}}});
        composer.setOnFocusChangeListener((v,focused)->update());compose.addView(composer,new LinearLayout.LayoutParams(-1,-2));
        voiceStatus=text("",14,false);voiceStatus.setTextColor(muted);voiceStatus.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);compose.addView(voiceStatus);
        LinearLayout tools=new LinearLayout(this);tools.setGravity(Gravity.CENTER_VERTICAL);tools.setBaselineAligned(false);
        voiceActions=new LinearLayout(this);voiceActions.setGravity(Gravity.CENTER_VERTICAL);
        dictate=iconButton("말로 적기",R.drawable.ic_conversation_mic,()->startVoice(false));talk=iconButton("음성 대화",R.drawable.ic_conversation_wave,()->withAIConsent(()->startVoice(true)));
        voiceStop=iconButton("음성 멈추기",R.drawable.ic_conversation_stop,()->{stopVoice();update();});voiceStop.setBackground(StudioButtons.surface(this,StudioButtons.Rank.SECONDARY));
        voiceActions.addView(dictate);voiceActions.addView(talk);voiceActions.addView(voiceStop);tools.addView(voiceActions,new LinearLayout.LayoutParams(0,-2,1));
        send=button(StudioButtons.Rank.PRIMARY,"보내기",()->{stopVoice();if(model.account()==null)signIn();else withAIConsent(()->{if(model.send())timeline.showLatest();});});
        tools.addView(send);compose.addView(tools);root.addView(compose);
        voiceHint=text("음성 대화는 말이 끝나면 보내고 계속 들어요.",14,false);voiceHint.setTextColor(muted);voiceHint.setPadding(0,dp(8),0,0);limit(voiceHint);body.addView(row(voiceHint));
        setContentView(root);root.requestApplyInsets();
    }
    private String voiceScope(){return model.account()==null?"guest-local-draft":model.account();}
    private boolean canSend(){return model.canSend()&&voice.session.phase()!=VoiceSession.Phase.LISTENING&&voice.session.phase()!=VoiceSession.Phase.PERMISSION;}
    private boolean canActivatePrimary(){
        if(model.account()!=null)return canSend();
        return !model.readOnly&&!model.guestReadOnly&&!model.busy&&!model.signing&&!model.brokenCredentials
            &&voice.session.phase()!=VoiceSession.Phase.LISTENING&&voice.session.phase()!=VoiceSession.Phase.PERMISSION;
    }
    private final ConversationStatus conversationStatus=new ConversationStatus();
    /** What the status line says now. The screen draws itself again when the confirmation has had its time. */
    private String shownStatus(String words,boolean problem,boolean waiting){
        long before=conversationStatus.until,now=SystemClock.uptimeMillis();
        String shown=conversationStatus.shown(words,problem,model.busy&&model.refreshing&&!model.stoppingResponse&&!model.signing,waiting,now);
        if(conversationStatus.until!=before)handler.postDelayed(this::update,ConversationStatus.STAYS+50);
        return shown;
    }
    private void checkConversation(){conversationStatus.asked();model.refresh();}
    /** The conversation is read every few seconds. A press in such a read is not lost: it acts right after it. */
    private boolean canPress(){return !model.readOnly&&(!model.busy||model.refreshing);}
    private void regenerate(String reply){
        stopVoice();withAIConsent(()->model.pressWhileHere(c->{
            if(!reply.equals(lastMessage()))say("대화가 바뀌었어요. 마지막 답변을 확인한 뒤 다시 눌러 주세요.");
            else if(model.regenerate())timeline.showLatest();
        },this::say));
    }
    private String lastMessage(){
        try{JSONArray shown=model.state==null?new JSONArray():model.state.visibleMessages();return shown.length()==0?"":shown.getJSONObject(shown.length()-1).getString("id");}
        catch(Exception e){return "";}
    }
    /** A problem stands in a box with a warning sign and the button that helps; every other line stays plain. */
    private void showNotice(boolean problem,boolean canAsk){
        problem&=status.getVisibility()==View.VISIBLE;noticeSign.setVisibility(problem?View.VISIBLE:View.GONE);status.setTextColor(problem?ink:muted);
        again.setVisibility(problem&&canAsk?View.VISIBLE:View.GONE);again.setEnabled(canPress());
        if(problem==(notice.getBackground()!=null))return;
        notice.setBackground(problem?StudioButtons.box(this,R.color.studio_panel,R.dimen.studio_cut_message,0):null);
        notice.setForeground(problem?StudioButtons.box(this,R.color.studio_outline,R.dimen.studio_cut_message,1):null);
        int side=problem?dp(14):0,end=problem?dp(8):0;notice.setPadding(side,end,side,problem?dp(12):0);
    }
    private void update(){
        if(isDestroyed()||model==null)return;
        if(team!=null&&!NativeTeamModel.same(teamIdentity,model.credentials)){
            if(push!=null)push.invalidate();
            tendencies.invalidate();if(tendenciesDialog!=null)tendenciesDialog.dismiss();
            memory.invalidate();if(memoryDialog!=null)memoryDialog.dismiss();
            experience.invalidate();if(experienceDialog!=null)experienceDialog.dismiss();team.invalidate();if(teamDialog!=null)teamDialog.dismiss();teamIdentity=model.credentials;
            if(teamIdentity!=null){team.profile(teamIdentity);experience.refresh(teamIdentity);}
        }
        if(root==null||!Objects.equals(shownAccount,model.account())){if(voice!=null)voice.stop();voiceTurn=null;build();}
        teamEntry.setVisibility(model.account()!=null&&!composer.hasFocus()&&!voice.session.active()?View.VISIBLE:View.GONE);
        greeting.setText(team==null||team.displayName.isEmpty()?"안녕하세요.":"안녕하세요, "+team.displayName+"님.");
        questionsEntry.setEnabled(canPress());approvalsEntry.setEnabled(canPress());
        timeline.beforeContentChange();
        ReflectionState s=model.state;StudioText.opening(heading,s==null?ReflectionState.OPENING:s.opening,composer.hasFocus());hint.setText(s==null?"로그인 전에는 이 기기에만 저장돼요.":s.hint);
        body.setGravity(Gravity.TOP);heading.setVisibility(s!=null&&s.messages.length()>0?View.GONE:View.VISIBLE);hint.setVisibility(composer.hasFocus()||(s!=null&&s.messages.length()>0)?View.GONE:View.VISIBLE);
        String key=s==null?"signed-out":s.messages.toString()+String.valueOf(s.request)+s.earlier+s.hidden+s.regen+s.kept;
        if(!key.equals(transcriptKey)){
            transcriptKey=key;messages.removeAllViews();regenerate=null;
            try{
                if(s!=null){
                    if(s.earlier)messages.addView(row(text("최근 대화를 보여주고 있어요.",14,false)));
                    // A re-ask repeats the question the person already sees, so it is never a second bubble.
                    boolean requestShown=s.regen!=null&&s.request!=null&&s.regen.optString("id").equals(s.request.optString("id"));
                    JSONArray shownMessages=s.visibleMessages();boolean canRegenerate=s.canRegenerate();
                    for(int i=0;i<shownMessages.length();i++){JSONObject m=shownMessages.getJSONObject(i);boolean user=m.getString("role").equals("user");LinearLayout box=addMessage(user?"나의 생각":"함께 생각하기",m.getString("content"),m.getString("id"),!user&&i==shownMessages.length()-1&&!s.outstanding());if(user&&s.request!=null&&m.getString("id").equals(s.request.optString("id"))&&m.getString("content").equals(s.request.optString("text")))requestShown=true;
                        if(canRegenerate&&i==shownMessages.length()-1){regenerate=button(StudioButtons.Rank.QUIET,"다시 답하기",()->regenerate(m.optString("id")));regenerate.setId(R.id.regenerate);box.addView(regenerate,new LinearLayout.LayoutParams(-2,-2));}}
                    if(!requestShown&&(s.status().equals("local")||s.status().equals("failed")))addMessage(s.status().equals("local")?"전송 확인이 필요한 내 생각":"나의 생각",s.request.getString("text"),s.request.getString("id"),false);
                    if(s.request!=null&&!s.outstanding()&&!s.status().equals("completed")&&!s.regenerating())messages.addView(row(text("이 답변은 완료되지 않았어요. 이전 글은 남아 있어요.",14,false)));
                }
            }catch(Exception e){model.error="대화를 표시하지 못했어요. 원본은 보존돼요.";}
        }
        if(regenerate!=null)regenerate.setEnabled(canPress()&&!model.brokenCredentials&&!(model.state!=null&&model.state.outstanding()));
        if(!composer.getText().toString().equals(model.draft)){editing=true;composer.setText(model.draft);composer.setSelection(composer.length());editing=false;}
        boolean capturing=voice!=null&&(voice.session.phase()==VoiceSession.Phase.LISTENING||voice.session.phase()==VoiceSession.Phase.PERMISSION);
        composer.setEnabled(!model.readOnly&&(s!=null||!model.guestReadOnly)&&!capturing);send.setText(s==null?"로그인":"보내기");send.setEnabled(canActivatePrimary());
        String visibleError=model.displayError();
        boolean waiting=s!=null&&!model.stoppingResponse&&(s.status().equals("pending")||s.status().equals("running")||(s.status().equals("local")&&model.canStopResponse()));
        String words=shownStatus(!model.deletion.isEmpty()?model.deletion:!visibleError.isEmpty()?visibleError:model.signing?"브라우저에서 로그인을 완료해 주세요.":model.stoppingResponse?"답변 중지를 확인하고 있어요. 보낸 글은 남아 있어요.":waiting&&(model.busy||model.notice.equals(ReflectionModel.CHECKED))?ConversationStatus.WAITING:model.busy?"대화를 확인하고 있어요.":model.notice,!model.deletion.isEmpty()||!visibleError.isEmpty(),waiting);
        // The same words are not set again: TalkBack would read the line at every redraw.
        if(!words.contentEquals(status.getText()))status.setText(words);status.setVisibility(status.length()==0||(composer.hasFocus()&&visibleError.isEmpty()&&(!model.busy||model.refreshing)&&!waiting)?View.GONE:View.VISIBLE);
        actions.removeAllViews();
        if(s==null){
            if(model.brokenCredentials)actions.addView(button(StudioButtons.Rank.SECONDARY,"로그인 복구",()->new AlertDialog.Builder(this).setTitle("로그인 복구").setMessage("읽지 못한 로그인 정보는 이 기기에 보존하고 다시 로그인해요. 대화 파일은 그대로 남아요.").setNegativeButton("취소",null).setPositiveButton("보존 후 다시 로그인",(d,w)->{try{storage.preserveBrokenCredentials();model.brokenCredentials=false;model.error="";update();}catch(Exception e){model.error="연결 정보를 보존하지 못했어요.";update();}}).show()));
            else if(model.signing)actions.addView(button(StudioButtons.Rank.QUIET,"로그인 취소",model::cancelLogin));

        }else if(model.canStopResponse()){actions.addView(button(StudioButtons.Rank.SECONDARY,"응답 수신 멈추기",()->{stopVoice();new AlertDialog.Builder(this).setTitle("응답 수신 멈추기").setMessage("이 답변을 더 받지 않도록 요청해요. 이미 시작된 AI 처리에는 비용이 발생할 수 있어요. 보낸 글은 남아요.").setNegativeButton("계속 기다리기",null).setPositiveButton("멈추기",(d,w)->model.stopResponse()).show();}));
        }else if(s.status().equals("local")&&!model.busy){
            LinearLayout row=new LinearLayout(this);row.addView(button(StudioButtons.Rank.SECONDARY,"먼저 대화 확인",this::checkConversation),new LinearLayout.LayoutParams(0,-2,1));row.addView(button(StudioButtons.Rank.QUIET,"같은 요청 다시 확인",model::retry),new LinearLayout.LayoutParams(0,-2,1));actions.addView(row);
        }
        if(s!=null&&s.status().equals("failed")&&!s.regenerating()){
            Button restore=button(StudioButtons.Rank.SECONDARY,"입력란에 가져오기",()->{stopVoice();if(model.restoreFailedDraft())composer.requestFocus();});
            restore.setEnabled(model.canRestoreFailedDraft());actions.addView(restore);
            if(!model.draft.isEmpty())actions.addView(text("작성 중인 글을 먼저 확인해 주세요. 보낸 이야기는 그대로 남아 있어요.",14,false));
        }
        actions.setVisibility(actions.getChildCount()==0?View.GONE:View.VISIBLE);
        showNotice(!model.deletion.isEmpty()||!visibleError.isEmpty(),s!=null&&model.deletion.isEmpty()&&actions.getChildCount()==0);
        guestRestoreActions.setVisibility(s!=null&&!model.guestDraft.isEmpty()?View.VISIBLE:View.GONE);
        guestRestore.setEnabled(model.canRestoreGuest());
        // Keep the actual touch targets stable while focus/model updates arrive.
        voiceActions.setVisibility(model.readOnly?View.INVISIBLE:View.VISIBLE);voiceStatus.setVisibility(View.GONE);voiceHint.setVisibility(View.GONE);
        boolean active=voice.session.active();dictate.setVisibility(active?View.GONE:View.VISIBLE);talk.setVisibility(!active&&s!=null?View.VISIBLE:View.GONE);voiceStop.setVisibility(active?View.VISIBLE:View.GONE);
        if(!model.readOnly){
            if(voice.session.active()){
                VoiceSession.Phase phase=voice.session.phase();voiceStatus.setText(phase==VoiceSession.Phase.LISTENING?"듣고 있어요 · 기기 내 한국어 인식":phase==VoiceSession.Phase.SPEAKING?"답변을 읽고 있어요":phase==VoiceSession.Phase.READY?"다음 말을 기다려요 · 마이크 꺼짐":phase==VoiceSession.Phase.PERMISSION?"마이크 권한 확인 중":"답변을 기다려요 · 마이크 꺼짐");voiceStatus.setVisibility(View.VISIBLE);

            }else{
                voiceHint.setVisibility(s!=null&&!composer.hasFocus()?View.VISIBLE:View.GONE);
                dictate.setEnabled((model.account()!=null||!model.guestReadOnly)&&!model.busy);
                talk.setEnabled(s!=null&&!model.busy&&!s.outstanding());
            }
        }
        updateVoiceReply();
        openPendingPush();
    }
    @Override protected void onNewIntent(Intent intent){super.onNewIntent(intent);setIntent(intent);consumePush(intent);}
    private void resumePush(){
        if(push==null||!push.enabled()||!StudioMessagingService.configured(this)||!StudioMessagingService.permission(this))return;
        NativePush.Permission ticket=push.permissionTicket();
        if(StudioMessagingService.tokenDeletion!=null){
            com.google.android.gms.tasks.Task<Void> pending=StudioMessagingService.tokenDeletion;
            pending.addOnCompleteListener(this,result->{
                if(!push.accepts(ticket)||StudioMessagingService.tokenDeletion!=pending)return;
                if(!result.isSuccessful()){push.unavailable("이전 알림 해제를 확인하지 못했어요. 알림 끄기를 다시 눌러 주세요.");return;}
                StudioMessagingService.tokenDeletion=null;resumePush();
            });return;
        }
        NativeDeviceSignIn.Credentials expected=model.credentials;
        // Service v1 accepts registration tokens; FID mode is explicitly disabled.
        com.google.firebase.messaging.FirebaseMessaging.getInstance().getToken().addOnCompleteListener(this,task->{
            if(!NativeTeamModel.same(expected,model.credentials)||!push.accepts(ticket)||StudioMessagingService.tokenDeletion!=null||!StudioMessagingService.permission(this))return;
            if(task.isSuccessful())push.register(task.getResult());else push.unavailable("시스템 알림 등록을 확인하지 못했어요. 다시 시도해 주세요.");
        });
    }
    private void disablePush(){
        push.disable();
        if(StudioMessagingService.configured(this)){
            com.google.firebase.messaging.FirebaseMessaging messaging=com.google.firebase.messaging.FirebaseMessaging.getInstance();
            messaging.setAutoInitEnabled(false);if(StudioMessagingService.tokenDeletion==null||StudioMessagingService.tokenDeletion.isComplete())StudioMessagingService.tokenDeletion=messaging.deleteToken();
        }
        getSystemService(NotificationManager.class).cancelAll();
    }
    private void openPushSettings(){
        if(model.credentials==null)return;stopVoice();composer.clearFocus();boolean configured=StudioMessagingService.configured(this);
        LinearLayout content=column();content.setPadding(dp(20),dp(12),dp(20),dp(12));
        pushStatus=text(configured?push.status:"이 버전은 알림 연결이 아직 준비되지 않았어요. 질문과 확인 요청에서 직접 확인할 수 있어요.",15,false);content.addView(pushStatus);
        Button enable=button("알림 켜기",()->press(c->{if(!push.enable())return;pushPermission=push.permissionTicket();
            if(Build.VERSION.SDK_INT>=33&&checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=android.content.pm.PackageManager.PERMISSION_GRANTED)requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS},PUSH_PERMISSION);
            else if(StudioMessagingService.permission(this))resumePush();else push.unavailable("시스템 설정에서 HP Studio 알림을 허용해 주세요.");
        }));enable.setEnabled(configured);content.addView(enable);content.addView(button("알림 끄기",()->{disablePush();}));
        pushDialog=new AlertDialog.Builder(this).setTitle("질문과 확인 요청 알림").setView(content).setNegativeButton("닫기",null).create();pushDialog.setOnDismissListener(d->{pushStatus=null;pushDialog=null;});pushDialog.show();
    }
    private void consumePush(Intent intent){
        if(intent==null||push==null)return;String raw=intent.getStringExtra(StudioMessagingService.EXTRA);
        try{
            JSONObject payload;
            if(raw!=null)payload=new JSONObject(raw);else{if(!"hps-push/1".equals(intent.getStringExtra("schema")))return;payload=new JSONObject();for(String key:new String[]{"schema","delivery_id","kind","id","revision"})payload.put(key,intent.getStringExtra(key));}
            for(String key:new String[]{StudioMessagingService.EXTRA,"schema","delivery_id","kind","id","revision"})intent.removeExtra(key);
            NativePush.Open reference=NativePush.Open.parse(payload);
            pendingPush=reference;openPendingPush();
        }catch(Exception ignored){/* Opaque payloads cannot act as account authority. */}
    }
    private void openPendingPush(){
        if(!foreground||model.credentials==null||model.busy||push.busy)return;
        if(pendingPushDestination!=null){Boolean destination=pendingPushDestination;pendingPushDestination=null;if(NativeTeamModel.same(pendingPushAccount,model.credentials))openTeam(destination);pendingPushAccount=null;return;}
        if(pendingPush==null)return;
        NativePush.Open reference=pendingPush;pendingPush=null;
        model.withCurrentAccount(c->push.open(reference,approvals->{if(!isDestroyed()){pendingPushDestination=approvals;pendingPushAccount=model.credentials;handler.post(this::openPendingPush);}}));
    }
    // The three windows behind the menu open during a read of the conversation too. The visible app starts such
    // a read every four seconds and the menu has closed by then, so a refused press would be lost without a word.
    private void openExperience(){
        if(model.credentials==null)return;stopVoice();composer.clearFocus();ScrollView scroll=new ScrollView(this);experienceContent=column();experienceContent.setPadding(dp(20),dp(8),dp(20),dp(12));scroll.addView(experienceContent);
        experienceDialog=new AlertDialog.Builder(this).setTitle("사용 경험 공유").setView(scroll).setNegativeButton("닫기",null).create();experienceDialog.setOnDismissListener(d->{experienceDialog=null;experienceContent=null;});experienceDialog.show();renderExperience();if(model.busy)experience.refresh(model.credentials);else model.withCurrentAccount(experience::refresh);
    }
    private void openTendencies(){
        if(model.credentials==null)return;stopVoice();composer.clearFocus();ScrollView scroll=new ScrollView(this);tendenciesContent=column();tendenciesContent.setPadding(dp(20),dp(8),dp(20),dp(12));scroll.addView(tendenciesContent);
        tendenciesDialog=new AlertDialog.Builder(this).setTitle("Studio가 배운 나의 대화 방식").setView(scroll).setNegativeButton("닫기",null).create();tendenciesDialog.setOnDismissListener(d->{tendenciesDialog=null;tendenciesContent=null;});tendenciesDialog.show();renderTendencies();tendencies.refresh(model.credentials);
    }
    private void renderTendencies(){
        if(tendenciesDialog==null||tendenciesContent==null||!tendenciesDialog.isShowing())return;tendenciesContent.removeAllViews();
        for(NativeTendencies.Item item:tendencies.items)tendenciesContent.addView(text(item.label()+": "+item.value(),16,false));
        if(tendencies.loading)tendenciesContent.addView(text("불러오고 있어요.",14,false));
        if(!tendencies.status.isEmpty())tendenciesContent.addView(text(tendencies.status,15,true));
        boolean idle=!tendencies.loading&&!tendencies.writing;
        Button learning=button(tendencies.learningOff?"배우기 다시 켜기":"배우기 멈추기",()->tendencies.setLearning(model.credentials,tendencies.learningOff));learning.setEnabled(idle);tendenciesContent.addView(learning);
        Button erase=button("모두 지우기",()->new AlertDialog.Builder(this).setTitle("모두 지우기").setMessage("Studio가 배운 나의 대화 방식을 모두 지워요. 지운 뒤에는 되돌릴 수 없어요.").setNegativeButton("취소",null).setPositiveButton("지우기",(d,w)->tendencies.deleteAll(model.credentials)).show());erase.setEnabled(idle);tendenciesContent.addView(erase);
        Button again=button("다시 확인",()->tendencies.refresh(model.credentials));again.setEnabled(idle);tendenciesContent.addView(again);
    }
    private void openMemory(){
        if(model.credentials==null)return;stopVoice();composer.clearFocus();ScrollView scroll=new ScrollView(this);memoryContent=column();memoryContent.setPadding(dp(20),dp(8),dp(20),dp(12));scroll.addView(memoryContent);
        memory.invalidate();AlertDialog shown=new AlertDialog.Builder(this).setTitle("Studio가 기억하는 나").setView(scroll).setNegativeButton("닫기",null).create();memoryDialog=shown;
        shown.setOnDismissListener(d->{if(memoryDialog!=shown)return;memoryDialog=null;memoryContent=null;memory.invalidate();});shown.show();renderMemory();memory.refresh(model.credentials);
    }
    private void renderMemory(){
        if(memoryDialog==null||memoryContent==null||!memoryDialog.isShowing())return;memoryContent.removeAllViews();
        boolean idle=!memory.loading&&!memory.writing;
        for(NativeMemory.Item item:memory.items){
            memoryContent.addView(text("내가 한 말",13,true));memoryContent.addView(text(item.said(),16,false));
            if(!item.interpretation().isEmpty()){memoryContent.addView(text("Studio의 해석",13,true));memoryContent.addView(text(item.interpretation(),16,false));}
            Button one=button("이 항목 지우기",()->memory.deleteItem(model.credentials,item.id()));one.setContentDescription("지우기: "+item.said());one.setEnabled(idle);memoryContent.addView(one);
        }
        if(memory.loading)memoryContent.addView(text("불러오고 있어요.",14,false));
        if(!memory.status.isEmpty())memoryContent.addView(text(memory.status,15,true));
        Button pause=button(memory.enabled?"기억하기 멈추기":"기억하기 다시 켜기",()->memory.setEnabled(model.credentials,!memory.enabled));pause.setEnabled(idle);memoryContent.addView(pause);
        Button erase=button("모두 지우기",()->new AlertDialog.Builder(this).setTitle("모두 지우기").setMessage("Studio가 기억하는 내용을 모두 지워요. 지운 뒤에는 되돌릴 수 없어요.").setNegativeButton("취소",null).setPositiveButton("지우기",(d,w)->memory.deleteAll(model.credentials)).show());erase.setEnabled(idle);memoryContent.addView(erase);
        Button again=button("다시 확인",()->memory.refresh(model.credentials));again.setEnabled(idle);memoryContent.addView(again);
    }
    private void renderExperience(){
        if(experienceDialog==null||experienceContent==null||!experienceDialog.isShowing())return;experienceContent.removeAllViews();
        experienceContent.addView(text(experience.granted?"사용 경험 공유 켜짐":"사용 경험을 공유하지 않아요",16,true));
        if(!experience.notice.isEmpty())experienceContent.addView(text(experience.notice,15,false));if(!experience.status.isEmpty())experienceContent.addView(text(experience.status,14,false));
        for(boolean allow:new boolean[]{true,false}){Button choice=button(allow?"동의하고 공유하기":"공유하지 않기",()->experience.choose(allow));choice.setEnabled(experience.available&&!experience.busy);experienceContent.addView(choice);}
        Button refresh=button("설정 다시 확인",()->experience.refresh(model.credentials));refresh.setEnabled(!experience.busy);experienceContent.addView(refresh);
    }
    private void openTeam(boolean approvals){
        if(team==null||model.credentials==null||model.busy)return;
        stopVoice();composer.clearFocus();approvalDialog=approvals;
        ScrollView scroll=new ScrollView(this);teamContent=column();teamContent.setPadding(dp(20),dp(8),dp(20),dp(12));scroll.addView(teamContent);
        teamDialog=new AlertDialog.Builder(this).setTitle(approvals?"확인 요청":"도착한 질문").setView(scroll).setNegativeButton("닫기",null).create();
        teamDialog.setOnDismissListener(d->{team.dismiss();teamDialog=null;teamContent=null;});teamDialog.show();
        model.withCurrentAccount(c->{if(teamDialog==null)return;if(approvals)team.approvals(c);else team.questions(c);});
        renderTeamDialog();
    }
    /** A press that needs the sign-in acts now or right after a running read, or says why not. */
    private void press(java.util.function.Consumer<NativeDeviceSignIn.Credentials> action){model.press(action,this::say);}
    private void say(String words){if(!isDestroyed())Toast.makeText(this,words,Toast.LENGTH_LONG).show();}
    private void answerCard(NativeAccountCard card,String action,String choice,boolean skip){
        press(c->{if(team.question==card)team.answer(c,action,choice,skip);else say("질문을 닫아서 답을 보내지 않았어요. 다시 열어 확인해 주세요.");});
    }
    private void renderTeamDialog(){
        if(teamDialog==null||teamContent==null||!teamDialog.isShowing())return;
        teamContent.removeAllViews();if(!team.message.isEmpty())teamContent.addView(text(team.message,15,false));
        if(approvalDialog){
            for(NativeApprovalCard item:team.approvals){try{
                JSONObject source=item.json.getJSONObject("source"),brief=item.json.getJSONObject("brief");
                teamContent.addView(text(source.getString("repo")+" #"+source.getLong("pr"),14,true));
                String summary=brief.getJSONArray("authored").getString(0);if(summary.startsWith("summary: "))summary=summary.substring(9);
                TextView change=text(summary,16,false);change.setMaxLines(3);change.setEllipsize(android.text.TextUtils.TruncateAt.END);teamContent.addView(change);
                teamContent.addView(text("검토 담당자로 지정됐어요. "+item.status(),13,false));
                LinearLayout choices=new LinearLayout(this);
                String[] labels={"승인","보류","설명 요청"},values={"approve","reject","question"};
                for(int i=0;i<labels.length;i++){String choice=values[i];Button b=button(labels[i],()->model.withCurrentAccount(c->team.decide(c,item,choice)));b.setEnabled(!model.busy&&!team.busy&&team.availability.equals("ready")&&!team.pending.contains(item.id)&&item.canDecide());choices.addView(b,new LinearLayout.LayoutParams(0,-2,1));}teamContent.addView(choices);
                LinearLayout evidence=column();evidence.setVisibility(View.GONE);String head=source.getString("head");
                teamContent.addView(button("설명과 근거 "+head.substring(0,7),()->evidence.setVisibility(evidence.getVisibility()==View.VISIBLE?View.GONE:View.VISIBLE)));
                evidence.addView(text("정확한 버전\n"+head,13,false));
                for(String family:new String[]{"authored","verified"}){evidence.addView(text(family.equals("authored")?"작성자가 설명한 변경":"검증된 근거",14,true));JSONArray facts=brief.getJSONArray(family);for(int i=0;i<facts.length();i++)evidence.addView(text(facts.getString(i),14,false));}
                teamContent.addView(evidence);
                JSONObject review=item.json.optJSONObject("review");if(review!=null)teamContent.addView(button("GitHub에 반영된 승인 보기",()->{try{startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(review.optString("html_url"))));}catch(ActivityNotFoundException ignored){}}));
            }catch(JSONException e){teamContent.addView(text("요청 정보를 표시하지 못했어요. 새로고침해 주세요.",14,false));}}
        }else if(team.question!=null){
            NativeAccountCard card=team.question;JSONObject j=card.json;
            try{
                for(String key:new String[]{"title","preface","prompt"})if(!j.isNull(key))teamContent.addView(text(j.getString(key),key.equals("prompt")?20:15,key.equals("prompt")));
                JSONArray segments=j.getJSONArray("segments");for(int i=0;i<segments.length();i++){JSONObject segment=segments.getJSONObject(i);if(!segment.isNull("label"))teamContent.addView(text(segment.getString("label"),13,true));teamContent.addView(text(segment.getString("text"),16,false));}
                JSONArray choices=j.getJSONArray("choices");for(int i=0;i<choices.length();i++){JSONObject choice=choices.getJSONObject(i);String id=choice.getString("id");Button b=button(choice.getString("label")+(id.equals(team.choice)?" ✓":""),()->{if(j.optString("select").equals("tap"))answerCard(card,null,id,false);else{team.choice=id;renderTeamDialog();}});b.setEnabled(!team.busy&&card.available());teamContent.addView(b);}
                JSONObject input=j.optJSONObject("text");if(input!=null){teamContent.addView(text(input.getString("label"),14,true));EditText answer=new EditText(this);answer.setTextColor(ink);answer.setHintTextColor(muted);answer.setTextSize(17);answer.setMinHeight(dp(56));answer.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_FLAG_MULTI_LINE);answer.setHint(input.getString("placeholder"));answer.setFilters(new InputFilter[]{new InputFilter.LengthFilter(input.getInt("max"))});answer.setText(team.words);answer.setEnabled(!team.busy);answer.addTextChangedListener(new TextWatcher(){public void beforeTextChanged(CharSequence s,int a,int c,int f){}public void onTextChanged(CharSequence s,int a,int b,int c){team.words=s.toString();}public void afterTextChanged(Editable e){}});teamContent.addView(answer);}
                JSONArray actions=j.getJSONArray("actions");for(int i=0;i<actions.length();i++){JSONObject action=actions.getJSONObject(i);String id=action.getString("id");Button b=button(action.getString("label"),()->answerCard(card,id,null,false));b.setEnabled(!team.busy&&card.available());teamContent.addView(b);}
                if(!j.isNull("skip")){Button skip=button(j.getString("skip"),()->answerCard(card,null,null,true));skip.setEnabled(!team.busy);teamContent.addView(skip);}
                if(!j.isNull("note"))teamContent.addView(text(j.getString("note"),13,false));
                team.presented();
            }catch(JSONException e){teamContent.addView(text("질문을 표시하지 못했어요. 새로고침해 주세요.",14,false));}
        }
        if(!approvalDialog&&team.answerConfirmed){
            Button next=button("다음 질문 보기",()->model.withCurrentAccount(team::questions));next.setEnabled(!team.busy&&!model.busy);teamContent.addView(next);
            teamContent.addView(text("지금은 닫고 원래 대화로 돌아가도 좋아요.",14,false));
        }
        if(!approvalDialog&&team.canStart){
            String[] labels={"목표를 정리하고 싶어요","방법이 막혔어요","결정을 앞두고 있어요"},values={"goal","method","decision"};
            for(int i=0;i<values.length;i++){String choice=values[i];Button b=button(labels[i],()->model.withCurrentAccount(c->team.begin(c,choice)));b.setEnabled(!team.busy&&!model.busy&&(team.pendingChoice==null||team.pendingChoice.equals(choice)));teamContent.addView(b);}
        }
        Button refresh=button("새로고침",()->model.withCurrentAccount(c->{if(approvalDialog)team.approvals(c);else team.questions(c);}));refresh.setEnabled(!team.busy&&!model.busy);teamContent.addView(refresh);
    }
    private LinearLayout addMessage(String label,String value,String id,boolean waiting){
        boolean user=label.equals("나의 생각")||label.equals("전송 확인이 필요한 내 생각");
        LinearLayout box=column();box.setTag(java.util.Arrays.asList(user?"user":"assistant",id,user?value:""));box.setPadding(user?dp(16):0,dp(4),user?dp(16):0,dp(4));
        if(user)box.setBackground(StudioButtons.box(this,R.color.studio_raised,R.dimen.studio_cut_message,0));
        TextView t=text(value,17,false);if(waiting)t.setText(StudioText.reply(this,value));t.setLineSpacing(dp(6),1);t.setTextIsSelectable(true);t.setContentDescription(label+": "+value);box.addView(user?t:row(t));
        if(!user){
            // Long press selects text (Foundry); the selection toolbar also offers 이 답변 신고 next to 복사 (Play AI-content policy).
            t.setCustomSelectionActionModeCallback(reportInSelection(value));
            androidx.core.view.ViewCompat.addAccessibilityAction(t,"이 답변 신고",(v,args)->{openReport(ProductReport.aiReplyDraft(value));return true;});
        }
        LinearLayout.LayoutParams params=new LinearLayout.LayoutParams(user?-2:-1,-2);params.gravity=user?Gravity.END:Gravity.START;params.bottomMargin=dp(20);if(user){params.leftMargin=dp(34);params.rightMargin=dp(10);}messages.addView(box,params);return box;
    }
    private SharedPreferences consentPreferences(){return getSharedPreferences(AIProviderConsent.PREFERENCES,MODE_PRIVATE);}
    private boolean aiConsentGranted(){
        if(BuildConfig.DEBUG&&testTransport!=null&&!testRequireAIConsent)return true;
        return AIProviderConsent.granted(consentPreferences().getString(AIProviderConsent.KEY,null));
    }
    /** Nothing leaves the device for AI until the person has seen the provider list and agreed. */
    private void withAIConsent(Runnable next){if(aiConsentGranted())next.run();else showAIConsent(next);}
    private void showAIConsent(Runnable next){
        stopVoice();composer.clearFocus();boolean granted=aiConsentGranted();
        AlertDialog.Builder dialog=new AlertDialog.Builder(this).setTitle(next==null?"AI 제공자와 개인정보":"AI에 보내기 전에").setMessage(AIProviderConsent.explanation()+(next==null?"\n\n현재: "+(granted?"동의함":"동의하지 않음"):""))
            .setNeutralButton("개인정보 처리방침",(d,w)->{try{startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(AIProviderConsent.POLICY_URL)));}catch(ActivityNotFoundException ignored){}});
        if(next==null&&granted)dialog.setNegativeButton("닫기",null).setPositiveButton("동의 철회",(d,w)->{consentPreferences().edit().remove(AIProviderConsent.KEY).apply();model.notice="AI 전송 동의를 거두었어요. 다음에 보낼 때 다시 여쭤볼게요.";update();});
        else dialog.setNegativeButton("보내지 않기",null).setPositiveButton("동의하고 보내기",(d,w)->{consentPreferences().edit().putString(AIProviderConsent.KEY,AIProviderConsent.VERSION).apply();if(next!=null)next.run();else update();});
        dialog.show();
    }
    /** Adds 이 답변 신고 to the platform text-selection toolbar of an AI reply; 복사 and the rest stay the platform's. */
    private ActionMode.Callback reportInSelection(String reply){
        return new ActionMode.Callback(){
            public boolean onCreateActionMode(ActionMode mode,Menu menu){menu.add(Menu.NONE,R.id.report_reply,Menu.CATEGORY_SECONDARY,"이 답변 신고");return true;}
            public boolean onPrepareActionMode(ActionMode mode,Menu menu){return false;}
            public boolean onActionItemClicked(ActionMode mode,MenuItem item){if(item.getItemId()!=R.id.report_reply)return false;mode.finish();openReport(ProductReport.aiReplyDraft(reply));return true;}
            public void onDestroyActionMode(ActionMode mode){}
        };
    }
    /** One explicit send per tap. Nothing is sent until 보내기; an uncertain result is never replayed. */
    private void openReport(String draft){
        stopVoice();composer.clearFocus();
        LinearLayout content=column();content.setPadding(dp(20),dp(8),dp(20),dp(8));
        content.addView(text("문제가 있는 답변이나 의견을 HypeProof에 보내요. 보내기 전에는 아무것도 전송하지 않아요.",14,false));
        EditText words=new EditText(this);words.setTextColor(ink);words.setHintTextColor(muted);words.setHint("무엇이 문제였나요?");words.setContentDescription("의견 내용");words.setMinHeight(dp(96));words.setGravity(Gravity.TOP|Gravity.START);words.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_FLAG_MULTI_LINE);words.setFilters(new InputFilter[]{new InputFilter.LengthFilter(ProductReport.MAX_TEXT)});words.setText(draft);words.setSelection(words.length());content.addView(words);
        EditText contact=new EditText(this);contact.setTextColor(ink);contact.setHintTextColor(muted);contact.setHint("답을 받을 연락처 (선택)");contact.setContentDescription("연락처");contact.setSingleLine(true);contact.setFilters(new InputFilter[]{new InputFilter.LengthFilter(ProductReport.MAX_CONTACT)});content.addView(contact);
        ScrollView scroll=new ScrollView(this);scroll.addView(content);
        AlertDialog dialog=new AlertDialog.Builder(this).setTitle(draft.isEmpty()?"의견·문제 보내기":"이 답변 신고").setView(scroll).setNegativeButton("취소",null).setPositiveButton("보내기",null).create();
        dialog.setOnShowListener(d->dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v->{
            String text=words.getText().toString(),reach=contact.getText().toString();
            try{ProductReport.body(text,reach,BuildConfig.VERSION_NAME,"android");}catch(Exception e){words.setError(e.getMessage());return;}
            dialog.dismiss();model.notice="보내고 있어요.";update();
            ProductReport.Sender sender=BuildConfig.DEBUG&&testReportSender!=null?testReportSender:ProductReport.HTTP;
            reportWorker.execute(()->{String receipt=null;try{receipt=ProductReport.send(sender,text,reach,BuildConfig.VERSION_NAME,"android "+Build.VERSION.RELEASE);}catch(Exception ignored){}
                String id=receipt;handler.post(()->{if(isDestroyed())return;model.notice=id!=null?"보냈어요. 접수 번호 "+id:"보냈는지 확인하지 못했어요. 이미 접수됐을 수 있어요. 필요하면 다시 보내 주세요.";update();});});
        }));
        dialog.show();
    }
    private void confirmAccountDeletion(){
        if(model.account()==null){model.notice="로그인한 계정이 없어요.";update();return;}
        stopVoice();
        new AlertDialog.Builder(this).setTitle("계정을 삭제할까요?").setMessage("계정과 서버에 저장된 대화, 동의 기록, 연결된 기기가 모두 지워지고 되돌릴 수 없어요. 이 기기의 사본도 지워요. 기기 기록 메뉴의 로컬 기록은 남아요."+(model.readOnly?" 이 기기에서 읽지 못한 대화 파일의 원본도 지워지니, 남기려면 먼저 ‘기록 내보내기’로 보관해 주세요.":""))
            .setNegativeButton("취소",null).setPositiveButton("계정 영구 삭제",(d,w)->model.deleteAccount(this::disablePush)).show();
    }
    private void signIn(){stopVoice();composer.clearFocus();new AlertDialog.Builder(this).setTitle("로그인하고 대화하기").setMessage("대화는 HP Studio 서버에 저장되고 같은 계정의 iPhone·Android·기존 데스크톱에서 읽을 수 있어요. 전송 시 AI가 최근 대화를 처리하며 계정의 AI 이용 권한과 비용 한도가 적용돼요. 전송 구간은 암호화되지만 종단 간 암호화는 아니에요. 기기 기록은 이 기기에 남으며 계정 대화에 자동으로 복사하거나 보내지 않아요.").setNegativeButton("나중에",null).setPositiveButton("동의하고 로그인",(d,w)->model.login(url->{try{startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(url)));}catch(ActivityNotFoundException e){model.cancelLogin();model.error="로그인할 브라우저를 열지 못했어요.";update();}})).show();}
    private void stopVoice(){voiceTurn=null;if(voice!=null)voice.stop();}
    private void startVoice(boolean automatic){
        if(model.busy||model.readOnly||(model.account()==null&&model.guestReadOnly))return;
        if(automatic&&!model.draft.trim().isEmpty()){model.error="작성 중인 글을 먼저 보내거나 정리해 주세요. 말로 적기는 내용을 덧붙일 수 있어요.";update();return;}
        if(automatic&&(model.state==null||model.state.outstanding()||model.credentials==null||model.credentials.expiresAt()<=System.currentTimeMillis()+90000)){
            model.error="계정 연결을 다시 확인한 뒤 음성 대화를 시작해 주세요. 작성한 글은 남아 있어요.";update();return;
        }
        voicePrefix=model.draft;voiceTurn=null;voiceCredentials=model.credentials;voice.start(automatic);
    }
    private void updateVoiceReply(){
        if(!visible||voiceTurn==null||voice.session.phase()!=VoiceSession.Phase.WAITING||model.state==null)return;
        try{String answer=model.state.voiceAnswer(voiceTurn);if(answer!=null){voiceTurn=null;voice.read(voiceTicket,model.account(),answer);return;}
            JSONObject request=model.state.request;
            boolean waiting=request!=null&&voiceTurn.equals(request.optString("id"))&&java.util.Set.of("running","pending","completed").contains(request.optString("status"));
            if((!waiting&&!model.busy)||SystemClock.elapsedRealtime()-voiceWait>120000){stopVoice();if(model.error.isEmpty())model.error="음성 대기를 멈췄어요. 보낸 글과 답변 상태는 화면에서 확인해 주세요.";handler.post(this::update);}
        }catch(Exception e){stopVoice();}
    }
    static java.util.function.Consumer<JSONObject> testMenuObservation;
    private void menuObservation(String phase,View view){
        if(!BuildConfig.DEBUG||testMenuObservation==null)return;
        try{android.graphics.Rect bounds=new android.graphics.Rect();view.getGlobalVisibleRect(bounds);testMenuObservation.accept(new JSONObject().put("phase",phase).put("elapsed_ms",SystemClock.elapsedRealtime()).put("attached",view.isAttachedToWindow()).put("focused",view.hasWindowFocus()).put("bounds",bounds.toShortString()));}catch(Exception ignored){}
    }
    private void menu(){menuObservation("listener",getWindow().getDecorView());stopVoice();update();AlertDialog dialog=new AlertDialog.Builder(this).setTitle("나의 질문").setItems(new String[]{"대화 다시 확인","다시 저장","기록 내보내기","만들기로 이어가기","응답 확인 복구","계정 연결 해제","기기 기록","로그인","사용 경험 공유 설정","질문 알림 설정","Studio가 배운 나의 대화 방식","Studio가 기억하는 나","AI 제공자와 개인정보","의견·문제 보내기","계정 삭제"},(d,w)->{
        switch(w){case 14:confirmAccountDeletion();break;case 13:openReport("");break;case 12:showAIConsent(null);break;case 11:openMemory();break;case 10:openTendencies();break;case 9:openPushSettings();break;case 8:openExperience();break;case 7:if(model.account()==null)signIn();break;case 6:startActivity(new Intent(this,MainActivity.class));break;case 0:checkConversation();break;case 1:model.retrySave();break;case 2:export();break;case 3:new AlertDialog.Builder(this).setTitle("생각을 만들어 보고 싶다면").setMessage("기존 HP Studio 데스크톱에 같은 계정으로 로그인하고 ‘나의 질문’을 열어 주세요. ‘만들기로 이어가기’에서 구현할 의도를 직접 확인한 뒤 MVP 작업을 시작할 수 있어요.").setPositiveButton("확인",null).show();break;case 4:new AlertDialog.Builder(this).setTitle("응답 확인 복구").setMessage("오래 끝나지 않는 요청을 확인해요. 서버에서 2분 이상 멈춘 요청만 복구하며 이미 발생한 AI 비용은 취소되지 않아요. 같은 요청으로 AI를 다시 실행하지 않아요.").setNegativeButton("취소",null).setPositiveButton("확인",(a,b)->press(c->model.abandon())).show();break;case 5:stopVoice();new AlertDialog.Builder(this).setTitle("기기에서 계정 연결 해제").setMessage("이 기기의 로그인 정보를 지우고 서버 세션 해제를 시도해요. 대화와 초안은 기기에 남으며 같은 계정으로 돌아오면 읽을 수 있어요. 서버 대화를 삭제하는 동작은 아니에요.").setNegativeButton("취소",null).setPositiveButton("연결 해제",(a,b)->{disablePush();model.logout();}).show();break;}
    }).create();dialog.show();menuObservation("shown",dialog.getWindow().getDecorView());}
    private void export(){
        if(model.state==null)return;
        try{File directory=new File(getCacheDir(),"exports");if(!directory.isDirectory()&&!directory.mkdirs())throw new IOException();File out=new File(directory,"studio-questions.json");byte[] bytes;if(model.readOnly){storage.exportOriginal(model.account(),out);bytes=null;}else{ReflectionState copy=model.state.copy();copy.draft=model.draft;bytes=copy.json().toString(2).getBytes(StandardCharsets.UTF_8);}if(bytes!=null)try(FileOutputStream stream=new FileOutputStream(out)){stream.write(bytes);}Uri uri=FileProvider.getUriForFile(this,getPackageName()+".files",out);Intent intent=new Intent(Intent.ACTION_SEND).setType("application/json").putExtra(Intent.EXTRA_STREAM,uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);intent.setClipData(ClipData.newRawUri("HP Studio questions",uri));startActivity(Intent.createChooser(intent,"기록 내보내기"));}
        catch(Exception e){model.error="기록을 내보내지 못했어요. 원본은 그대로 남아 있어요.";update();}
    }
}
