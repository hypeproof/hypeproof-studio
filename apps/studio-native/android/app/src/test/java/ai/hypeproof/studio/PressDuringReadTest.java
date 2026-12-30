package ai.hypeproof.studio;

import org.junit.Test;
import org.json.*;
import java.util.*;
import static org.junit.Assert.*;

/** The app reads the conversation every few seconds. A press in such a read acts once after it, or says at once why not. */
public class PressDuringReadTest {
    private static final String WAITS="대화를 확인한 뒤 바로 할게요.";
    private final ReflectionModelTest.Store store=new ReflectionModelTest.Store();
    private final ReflectionModelTest.Queue worker=new ReflectionModelTest.Queue();
    private final Deque<Runnable> ui=new ArrayDeque<>();
    private final List<String> calls=new ArrayList<>(),said=new ArrayList<>(),acted=new ArrayList<>();
    private NativeDeviceSignIn.Reply read=snapshot(null);
    private final NativeDeviceSignIn.Transport service=new NativeDeviceSignIn.Transport(){
        @Override public NativeDeviceSignIn.Reply call(String path,Map<String,String> body,String bearer,NativeDeviceSignIn.Cancel cancel){
            if(path.equals("/auth/logout"))return new NativeDeviceSignIn.Reply(200,Map.of("ok",true));
            calls.add((body==null?"GET ":"POST ")+path);
            if(path.equals("/auth/refresh"))return new NativeDeviceSignIn.Reply(200,Map.of("access_token","fresh","refresh_token","fresh-refresh","expires_in",3600,"session_id","session"));
            if(path.equals("/me"))return new NativeDeviceSignIn.Reply(200,Map.of("account_id","A","session_id","session","account_status","active"));
            if(path.endsWith("/cancel"))read=turn("cancelled");
            return read;
        }
        @Override public NativeDeviceSignIn.Reply deleteAccount(String bearer,NativeDeviceSignIn.Cancel cancel){calls.add("DELETE /me");return new NativeDeviceSignIn.Reply(200,Map.of("ok",true));}
    };
    private final ReflectionModel model=new ReflectionModel(store,new NativeDeviceSignIn(NativeDeviceSignIn.Target.production(),service,NativeDeviceSignIn.MONOTONIC),service,worker,ui::add,()->{});
    { model.restore(); }

    private static NativeDeviceSignIn.Reply snapshot(JSONObject turn){
        try{JSONObject value=ReflectionStateTest.reply(2,new JSONArray(),turn);Map<String,Object> body=new HashMap<>();for(Iterator<String> it=value.keys();it.hasNext();){String k=it.next();body.put(k,value.opt(k));}return new NativeDeviceSignIn.Reply(200,body);}
        catch(Exception e){throw new AssertionError(e);}
    }
    private static NativeDeviceSignIn.Reply turn(String status){
        try{return snapshot(new JSONObject().put("id",ID).put("text","한 질문").put("status",status).put("created_at",1000).put("updated_at",1000));}catch(Exception e){throw new AssertionError(e);}
    }
    private static final String ID="22222222-2222-4222-8222-222222222222";
    private void finishOne(){worker.one();while(!ui.isEmpty())ui.remove().run();}
    private void press(String name){model.press(c->acted.add(name+" "+c.account()),said::add);}

    @Test public void stopStaysDuringAReadAndActsOnceAfterIt() {
        // An answer that was started before the app was opened again: nothing of this session is on its way.
        read=turn("running");model.refresh();finishOne();assertTrue(model.canStopResponse());
        String cancel="POST /me/reflection/turns/"+ID+"/cancel";
        model.refresh();assertTrue("a read does not take Stop away",model.canStopResponse());
        model.stopResponse();model.stopResponse();assertFalse(calls.contains(cancel));assertFalse(model.stoppingResponse);
        finishOne();assertTrue("the press was lost",model.stoppingResponse);finishOne();
        assertEquals(1,Collections.frequency(calls,cancel));assertEquals("cancelled",model.state.status());assertFalse(model.canStopResponse());
    }
    @Test public void stopDuringAReadThatBringsTheAnswerAsksForNothing() {
        read=turn("running");model.refresh();finishOne();model.refresh();model.stopResponse();
        read=turn("completed");finishOne();
        assertFalse(model.stoppingResponse);assertEquals("",model.notice);assertTrue(calls.stream().noneMatch(c->c.endsWith("/cancel")));
    }
    @Test public void stopNeverReachesAnotherQuestionThatTheReadBrings()throws Exception {
        read=turn("running");model.refresh();finishOne();model.refresh();model.stopResponse();
        String other="33333333-3333-4333-8333-333333333333";
        read=snapshot(new JSONObject().put("id",other).put("text","다른 기기의 질문").put("status","running").put("created_at",2000).put("updated_at",2000));
        finishOne();assertEquals(other,model.state.request.getString("id"));
        assertFalse(model.stoppingResponse);assertEquals("",model.notice);assertTrue(model.canStopResponse());
        while(!worker.tasks.isEmpty())finishOne();
        assertTrue(calls.stream().noneMatch(c->c.endsWith("/cancel")));
    }
    @Test public void aPressOutsideAReadActsAtOnceAndSaysNothing() {
        press("one");assertEquals(List.of("one A"),acted);assertTrue(said.isEmpty());
    }
    @Test public void aPressDuringAReadActsOnceWhenItHasEnded() {
        model.refresh();press("one");assertTrue(acted.isEmpty());assertEquals(List.of(WAITS),said);
        finishOne();assertEquals(List.of("one A"),acted);
        model.refresh();finishOne();model.refresh();finishOne();
        assertEquals("a later read does not repeat it",List.of("one A"),acted);assertEquals(List.of(WAITS),said);
    }
    @Test public void aSecondPressMeanwhileIsNoSecondAction() {
        model.refresh();press("one");press("one");press("two");
        assertEquals(List.of(WAITS,"앞서 누른 것을 먼저 할게요. 대화를 확인하고 있어요.","앞서 누른 것을 먼저 할게요. 대화를 확인하고 있어요."),said);
        finishOne();assertEquals(List.of("one A"),acted);
    }
    @Test public void aPressThatAsksTheAIIsWithdrawnWhenThePersonLeaves() {
        model.refresh();model.pressWhileHere(c->acted.add("again"),said::add);model.withdrawPress();finishOne();
        assertTrue(acted.isEmpty());assertEquals(2,said.size());assertEquals("앱을 떠나서 다시 답하기를 시작하지 않았어요. 필요하면 다시 눌러 주세요.",said.get(1));
        model.refresh();press("one");model.withdrawPress();finishOne();assertEquals("other presses stay",List.of("one A"),acted);
        model.refresh();model.pressWhileHere(c->acted.add("again"),said::add);finishOne();assertEquals("and it acts when the person stays",List.of("one A","again"),acted);
    }
    @Test public void aReadThatFailsDoesNotDropThePress() {
        read=null;model.refresh();press("one");finishOne();assertEquals(List.of("one A"),acted);
    }
    @Test public void anActionThatStartsAReadOfItsOwnStillActsOnce() {
        int[] times={0};model.refresh();model.press(c->{times[0]++;model.refresh();},said::add);
        finishOne();assertTrue(model.busy);finishOne();assertEquals(1,times[0]);
    }
    @Test public void aReadThatSlipsInBeforeThePressRunsIsWaitedForToo() {
        model.refresh();press("one");worker.one();
        while(!ui.isEmpty()){ui.remove().run();model.refresh();}
        assertTrue(acted.isEmpty());finishOne();assertEquals(List.of("one A"),acted);
    }
    @Test public void aSignInThatEndsMeanwhileActsOnNothingAndSaysSo() {
        read=new NativeDeviceSignIn.Reply(401,Map.of("error","authentication_required"));
        model.refresh();press("one");finishOne();
        assertTrue(acted.isEmpty());assertEquals(List.of(WAITS,"로그인이 끊겨서 하지 못했어요. 다시 로그인해 주세요."),said);
    }
    @Test public void aPressNeverReachesAnotherAccount() {
        model.refresh();press("one");model.logout();
        model.credentials=new NativeDeviceSignIn.Credentials("B","B-session","B-bearer","B-refresh",Long.MAX_VALUE);
        while(!ui.isEmpty())ui.remove().run();
        assertTrue(acted.isEmpty());assertEquals("계정이 바뀌어서 하지 못했어요. 다시 눌러 주세요.",said.get(1));
        press("two");assertEquals(List.of("two B"),acted);
    }
    @Test public void aPressDuringAnAnswerSaysAtOnceWhyNot() {
        model.edit("보내는 말");assertTrue(model.send());assertTrue(model.busy);
        press("one");assertEquals(List.of("다른 일을 처리하고 있어 하지 못했어요. 끝난 뒤 다시 눌러 주세요."),said);
        finishOne();assertTrue(acted.isEmpty());
    }
    @Test public void aQuestionThatIsSentRightAfterTheReadComesFirstAndThePressSaysWhyNot() {
        model.edit("보내려던 말");model.refresh();assertTrue(model.send());press("one");finishOne();
        assertTrue(acted.isEmpty());assertEquals(List.of(WAITS,"다른 일을 처리하고 있어 하지 못했어요. 끝난 뒤 다시 눌러 주세요."),said);
        finishOne();assertTrue(acted.isEmpty());
        assertEquals(1,calls.stream().filter("POST /me/reflection/turns"::equals).count());
    }
    @Test public void aConfirmedDeletionGoesFirst() {
        model.refresh();press("one");model.deleteAccount(()->{});finishOne();finishOne();
        assertTrue(acted.isEmpty());assertEquals(List.of(WAITS,"계정을 삭제하는 중이라 지금은 할 수 없어요."),said);
        assertEquals(List.of("GET /me/reflection","DELETE /me"),calls);
    }
    @Test public void aFileThatCannotBeReadIsNamed() {
        store.records.put("A","not a conversation");model.restore();press("one");
        assertTrue(acted.isEmpty());assertEquals(1,said.size());assertTrue(said.get(0).startsWith("대화 파일을 읽지 못했어요."));
    }
    @Test public void aScreenThatIsClosedActsOnNothingLater() {
        model.refresh();press("one");model.close();worker.one();while(!ui.isEmpty())ui.remove().run();
        assertTrue(acted.isEmpty());assertEquals(List.of(WAITS),said);
    }
    @Test public void recoveringAnAnswerDuringAReadIsAskedOnceAndWithNothingToRecoverItIsSaid()throws Exception {
        read=snapshot(new JSONObject().put("id","turn-1").put("text","기다리는 말").put("status","running").put("created_at",1000).put("updated_at",1000));
        model.refresh();finishOne();calls.clear();
        model.refresh();model.press(c->model.abandon(),said::add);finishOne();
        assertEquals(List.of("GET /me/reflection"),calls);finishOne();
        assertEquals(List.of("GET /me/reflection","POST /me/reflection/turns/turn-1/abandon"),calls);
        read=snapshot(null);model.state=new ReflectionState("A");calls.clear();
        model.press(c->model.abandon(),said::add);assertTrue(calls.isEmpty());assertEquals("기다리는 답변이 없어요. 대화를 확인해 주세요.",model.notice);
    }
}
