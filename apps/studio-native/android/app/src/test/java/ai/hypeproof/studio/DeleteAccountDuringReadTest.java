package ai.hypeproof.studio;

import org.junit.Test;
import org.json.*;
import java.util.*;
import static org.junit.Assert.*;

/** The app reads the conversation every few seconds. A confirmed account deletion pressed in such a read must not be lost. */
public class DeleteAccountDuringReadTest {
    private static final String WAITS="진행 중인 확인을 마친 뒤 계정을 삭제할게요.",RUNS="계정을 삭제하고 있어요.";
    private final ReflectionModelTest.Store store=new ReflectionModelTest.Store();
    private final ReflectionModelTest.Queue worker=new ReflectionModelTest.Queue();
    private final Deque<Runnable> ui=new ArrayDeque<>();
    /** Every call to the Service in order, with the sign-in it used. Signing out runs on a thread of its own and is left out. */
    private final List<String> calls=new ArrayList<>();
    private NativeDeviceSignIn.Reply read,deletion=new NativeDeviceSignIn.Reply(200,Map.of("ok",true));
    private int deleted;
    private boolean renews=true;
    private final NativeDeviceSignIn.Transport service=new NativeDeviceSignIn.Transport(){
        @Override public NativeDeviceSignIn.Reply call(String path,Map<String,String> body,String bearer,NativeDeviceSignIn.Cancel cancel){
            if(path.equals("/auth/logout"))return new NativeDeviceSignIn.Reply(200,Map.of("ok",true));
            calls.add((body==null?"GET ":"POST ")+path+" "+bearer);
            if(path.equals("/auth/refresh"))return !renews?null:new NativeDeviceSignIn.Reply(200,Map.of("access_token","fresh","refresh_token","fresh-refresh","expires_in",3600,"session_id","session"));
            if(path.equals("/me"))return new NativeDeviceSignIn.Reply(200,Map.of("account_id","A","session_id","session","account_status","active"));
            return read;
        }
        @Override public NativeDeviceSignIn.Reply deleteAccount(String bearer,NativeDeviceSignIn.Cancel cancel){calls.add("DELETE /me "+bearer);return deletion;}
    };
    private final ReflectionModel model=new ReflectionModel(store,new NativeDeviceSignIn(NativeDeviceSignIn.Target.production(),service,NativeDeviceSignIn.MONOTONIC),service,worker,ui::add,()->{});
    { read=snapshot();model.restore(); }

    private static NativeDeviceSignIn.Reply snapshot(){
        try{JSONObject value=ReflectionStateTest.reply(2,new JSONArray(),null);Map<String,Object> body=new HashMap<>();for(Iterator<String> it=value.keys();it.hasNext();){String k=it.next();body.put(k,value.opt(k));}return new NativeDeviceSignIn.Reply(200,body);}
        catch(Exception e){throw new AssertionError(e);}
    }
    private void finishOne(){worker.one();while(!ui.isEmpty())ui.remove().run();}
    private void press(){model.deleteAccount(()->deleted++);}

    @Test public void aPressDuringAReadSaysThatItWaitsAndDeletesOnceWhenTheReadHasEnded() {
        model.refresh();assertTrue(model.busy);press();
        assertEquals(WAITS,model.deletion);assertTrue(model.deletionOpen());press();
        finishOne();
        assertEquals("nothing is deleted before the read has ended",List.of("GET /me/reflection bearer"),calls);
        assertEquals(RUNS,model.deletion);assertTrue(model.deletionOpen());press();
        finishOne();
        assertEquals(List.of("GET /me/reflection bearer","DELETE /me bearer"),calls);assertTrue(worker.tasks.isEmpty());
        assertNull(model.credentials);assertNull(store.loadCredentials());assertEquals(1,deleted);
        assertEquals("",model.deletion);assertEquals("계정을 삭제했어요.",model.notice);assertEquals("",model.displayError());
    }
    @Test public void aReadThatFailsDoesNotStopTheDeletion() {
        read=null;model.refresh();press();finishOne();assertEquals(RUNS,model.deletion);finishOne();
        assertEquals(1,deleted);assertEquals("계정을 삭제했어요.",model.notice);
    }
    @Test public void aQuestionThatWaitsForTheSameReadIsNotSentFirst() {
        model.edit("보내려던 말");model.refresh();assertTrue(model.send());press();
        assertFalse("nothing new is sent while the account is being deleted",model.canSend());
        finishOne();finishOne();
        assertEquals(List.of("GET /me/reflection bearer","DELETE /me bearer"),calls);assertEquals(1,deleted);
    }
    @Test public void aPressWhileTheSignInIsRenewedUsesTheNewSignIn() {
        model.credentials=new NativeDeviceSignIn.Credentials("A","session","old","refresh",System.currentTimeMillis()+1000);
        model.refresh();press();assertEquals(WAITS,model.deletion);
        for(int i=0;i<3;i++)finishOne();
        assertEquals(List.of("POST /auth/refresh null","GET /me fresh","GET /me/reflection fresh","DELETE /me fresh"),calls);assertEquals(1,deleted);
    }
    @Test public void aSecondPressWhileTheSignInIsRenewedNeverSaysNotDeletedAboutADeletedAccount() {
        model.credentials=new NativeDeviceSignIn.Credentials("A","session","old","refresh",System.currentTimeMillis()+1000);
        press();press();finishOne();press();finishOne();
        assertEquals(List.of("POST /auth/refresh null","GET /me fresh","DELETE /me fresh"),calls);assertEquals(1,deleted);assertNull(model.credentials);
        assertEquals("",model.displayError());assertEquals("계정을 삭제했어요.",model.notice);
    }
    /** Every way to press once or more at six moments, with a sign-in that lasts or not, with or without a next read slipping in. */
    @Test public void howeverOftenAndWheneverItIsPressedTheAccountIsDeletedOnceAndTheWordsAreTrue() {
        for(int presses=1;presses<64;presses++)for(boolean lasts:new boolean[]{true,false})for(boolean reading:new boolean[]{true,false})for(boolean slipsIn:new boolean[]{true,false}){
            var h=new DeleteAccountDuringReadTest();String when="presses "+Integer.toBinaryString(presses)+" lasts "+lasts+" reading "+reading+" slipsIn "+slipsIn;
            if(!lasts)h.model.credentials=new NativeDeviceSignIn.Credentials("A","session","old","refresh",System.currentTimeMillis()+1000);
            if(reading)h.model.refresh();
            boolean pressed=false;
            for(int moment=0;moment<12;moment++){
                if((presses>>moment&1)==1){h.press();pressed=true;}
                if(pressed&&h.model.credentials!=null)assertTrue(when+": something is said from the press to the end",h.model.deletionOpen());
                if(!h.worker.tasks.isEmpty())h.worker.one();
                while(!h.ui.isEmpty()){if(slipsIn)h.model.refresh();h.ui.remove().run();}
                h.model.refresh();
            }
            assertEquals(when,1,h.calls.stream().filter(c->c.startsWith("DELETE")).count());assertEquals(when,1,h.deleted);
            assertNull(when,h.model.credentials);assertEquals(when,"",h.model.displayError());assertEquals(when,"계정을 삭제했어요.",h.model.notice);assertFalse(when,h.model.deletionOpen());
        }
    }
    @Test public void aRenewalThatFailsDeletesNothingAndSaysSo() {
        renews=false;model.credentials=new NativeDeviceSignIn.Credentials("A","session","old","refresh",System.currentTimeMillis()+1000);
        press();assertEquals(RUNS,model.deletion);finishOne();
        assertEquals(List.of("POST /auth/refresh null"),calls);assertEquals(0,deleted);assertFalse(model.deletionOpen());
        assertEquals("계정 연결을 다시 확인해 주세요. 저장된 글은 같은 계정으로 돌아오면 남아 있어요. 계정은 삭제되지 않았어요.",model.displayError());
    }
    @Test public void aConversationFileThatCannotBeReadDoesNotKeepTheAccount() {
        store.records.put("A","not a conversation");model.restore();assertTrue(model.readOnly);
        deletion=new NativeDeviceSignIn.Reply(403,Map.of("error","refused"));press();finishOne();
        assertEquals("not a conversation",store.records.get("A"));assertTrue(model.readOnly);
        assertTrue(model.displayError(),model.displayError().startsWith("계정을 삭제하지 못했어요.")&&model.displayError().contains("대화 파일을 읽지 못했어요."));
        deletion=new NativeDeviceSignIn.Reply(200,Map.of("ok",true));press();finishOne();
        assertEquals(1,deleted);assertFalse(store.records.containsKey("A"));assertEquals("계정을 삭제했어요.",model.notice);assertEquals("",model.displayError());
    }
    @Test public void aLostAnswerIsNotCalledARefusal() {
        for(NativeDeviceSignIn.Reply answer:new NativeDeviceSignIn.Reply[]{null,new NativeDeviceSignIn.Reply(401,Map.of("error","authentication_required")),
                new NativeDeviceSignIn.Reply(200,Map.of("ok",false)),new NativeDeviceSignIn.Reply(408,Map.of()),new NativeDeviceSignIn.Reply(500,Map.of("error","internal")),
                new NativeDeviceSignIn.Reply(502,Map.of()),new NativeDeviceSignIn.Reply(503,Map.of()),new NativeDeviceSignIn.Reply(504,Map.of())}){
            deletion=answer;press();finishOne();
            assertEquals("계정이 삭제됐는지 확인하지 못했어요. 인터넷을 확인하고, 아직 로그인되어 있으면 다시 눌러 주세요.",model.displayError());
            assertNotNull(model.credentials);assertEquals(0,deleted);assertFalse(model.deletionOpen());
        }
    }
    @Test public void aSignInThatEndsMeanwhileDeletesNothingAndSaysSo() {
        read=new NativeDeviceSignIn.Reply(401,Map.of("error","authentication_required"));
        model.refresh();press();finishOne();
        assertEquals(List.of("GET /me/reflection bearer"),calls);assertTrue(worker.tasks.isEmpty());assertEquals(0,deleted);
        assertEquals("",model.deletion);assertFalse(model.deletionOpen());
        assertEquals("같은 계정으로 다시 연결해 주세요. 저장한 글은 남아 있어요. 계정은 삭제되지 않았어요.",model.displayError());
    }
    @Test public void aWaitingDeletionNeverReachesAnotherAccount()throws Exception {
        model.refresh();press();model.logout();
        model.credentials=new NativeDeviceSignIn.Credentials("B","B-session","B-bearer","B-refresh",Long.MAX_VALUE);model.state=new ReflectionState("B");
        finishOne();model.refresh();finishOne();
        assertEquals(List.of("GET /me/reflection bearer","GET /me/reflection B-bearer"),calls);assertEquals(0,deleted);assertNotNull(model.credentials);
    }
    @Test public void aSignOutWhileTheDeletionIsOnItsWaySaysThatItsEndIsUnknownAndHoldsNothingUp()throws Exception {
        NativeDeviceSignIn.Credentials signedIn=model.credentials;
        deletion=new NativeDeviceSignIn.Reply(500,Map.of("error","unavailable"));press();assertEquals(RUNS,model.deletion);
        model.logout();finishOne();
        String words="계정이 삭제됐는지 확인하지 못했어요. 다시 연결하면 확인할 수 있어요.";
        assertNull(model.credentials);assertEquals(0,deleted);assertFalse(model.deletionOpen());assertEquals(words,model.displayError());
        // The same person signs in again: reading goes on, and a new press deletes.
        model.credentials=signedIn;model.state=new ReflectionState("A");calls.clear();
        model.refresh();finishOne();assertEquals(List.of("GET /me/reflection bearer"),calls);assertEquals("",model.displayError());
        deletion=new NativeDeviceSignIn.Reply(200,Map.of("ok",true));press();finishOne();
        assertEquals(List.of("GET /me/reflection bearer","DELETE /me bearer"),calls);assertEquals(1,deleted);assertNull(model.credentials);
    }
    @Test public void aDeletionThatIsConfirmedAfterTheSignOutIsStillSaid() {
        press();model.logout();assertEquals("계정이 삭제됐는지 확인하지 못했어요. 다시 연결하면 확인할 수 있어요.",model.displayError());
        finishOne();assertEquals(1,deleted);assertEquals("",model.displayError());assertEquals("계정을 삭제했어요.",model.notice);
    }
    @Test public void aRefusedDeletionKeepsTheAccountAndItsWordsStayThroughTheNextRead() {
        deletion=new NativeDeviceSignIn.Reply(409,Map.of("error","expected_account_mismatch"));
        model.refresh();press();finishOne();finishOne();
        String words="계정을 삭제하지 못했어요. 인터넷을 확인하고 다시 시도해 주세요. 계정은 그대로예요.";
        assertEquals(words,model.displayError());assertEquals("",model.deletion);assertNotNull(model.credentials);assertEquals(0,deleted);
        model.refresh();assertEquals(words,model.displayError());finishOne();assertEquals(words,model.displayError());
        assertEquals("a refused deletion is not repeated by itself",1,calls.stream().filter(c->c.startsWith("DELETE")).count());
        deletion=new NativeDeviceSignIn.Reply(200,Map.of("ok",true));press();assertEquals("",model.displayError());finishOne();assertEquals(1,deleted);
    }
    @Test public void aScreenThatIsClosedDeletesNothingLater() {
        model.refresh();press();model.close();finishOne();
        assertEquals(List.of("GET /me/reflection bearer"),calls);assertTrue(worker.tasks.isEmpty());assertEquals(0,deleted);
    }
}
