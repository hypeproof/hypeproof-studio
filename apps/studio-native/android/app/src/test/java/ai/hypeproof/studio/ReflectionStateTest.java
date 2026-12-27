package ai.hypeproof.studio;
import org.junit.Test;
import org.json.*;
import java.util.Map;
import static org.junit.Assert.*;

public class ReflectionStateTest {
    static JSONObject reply(long revision,JSONArray messages,JSONObject turn) throws Exception {return new JSONObject().put("state",new JSONObject().put("id","personal-reflection").put("revision",revision).put("messages",messages).put("turn",turn==null?JSONObject.NULL:turn).put("has_earlier",false)).put("opening",ReflectionState.OPENING).put("hint",ReflectionState.HINT);}
    static JSONObject message(String id,String role,String text) throws Exception {return new JSONObject().put("id",id).put("role",role).put("content",text).put("created_at",1000);}
    private static java.util.List<String> shownIds(ReflectionState state) throws Exception {
        java.util.List<String> ids=new java.util.ArrayList<>();JSONArray v=state.visibleMessages();for(int i=0;i<v.length();i++)ids.add(v.getJSONObject(i).getString("id"));return ids;
    }
    private static JSONArray recent(JSONArray all) throws Exception {JSONArray out=new JSONArray();for(int i=Math.max(0,all.length()-80);i<all.length();i++)out.put(all.get(i));return out;}
    @Test public void reAskInAFullWindowKeepsEarlierTurnsInOrderAcrossRestart() throws Exception {
        JSONArray all=new JSONArray();java.util.List<String> expected=new java.util.ArrayList<>();
        for(int i=0;i<40;i++){all.put(message("q"+i,"user","질문 "+i)).put(message("a"+i,"assistant","답변 "+i));expected.add("q"+i);expected.add("a"+i);}
        ReflectionState state=new ReflectionState("account-A");state.apply(reply(1,recent(all),null));assertEquals(expected,shownIds(state));
        for(int n=1;n<=3;n++){
            state.regenerate();String id=state.request.getString("id");
            all.put(message(id,"user","질문 39"));state.apply(reply(n*2,recent(all),new JSONObject(state.request.toString()).put("status","running")));
            assertEquals(expected,shownIds(state));
            all.put(message(id+"-answer","assistant","새 답변 "+n));
            JSONObject done=new JSONObject(state.request.toString()).put("status","completed");state.apply(reply(n*2+1,recent(all),done));
            expected.set(79,id+"-answer");
            assertEquals(expected,shownIds(state));assertTrue(state.canRegenerate());
            state=new ReflectionState("account-A",state.json().toString());assertEquals(expected,shownIds(state));
        }
    }
    @Test public void pendingWordsSurviveProcessDeathAndUnacknowledgedPoll() throws Exception {
        ReflectionState original=new ReflectionState("account-A");original.revision=9;original.draft="내가 본 장면";original.enqueue();Map<String,String> turn=original.submission();
        ReflectionState restored=new ReflectionState("account-A",original.json().toString());restored.apply(reply(10,new JSONArray(),null));
        assertEquals(turn,restored.submission());assertEquals("9",restored.submission().get("revision"));assertEquals("",restored.draft);
        assertThrows(Exception.class,()->new ReflectionState("account-B",original.json().toString()));
    }
    @Test public void acknowledgementReconcilesExactWordsAndVoiceNeverReadsAnotherTurn() throws Exception {
        ReflectionState state=new ReflectionState("A");state.draft="나의 선택";state.enqueue();String id=state.request.getString("id");
        JSONObject completed=new JSONObject(state.request.toString()).put("status","completed");JSONArray messages=new JSONArray().put(message(id,"user","나의 선택")).put(message(id+"-answer","assistant","무엇이 중요했나요?"));
        state.apply(reply(2,messages,completed));assertFalse(state.outstanding());assertEquals("무엇이 중요했나요?",state.voiceAnswer(id));assertNull(state.voiceAnswer("other"));
        completed.put("id","other");state.apply(reply(3,messages,completed));assertNull(state.voiceAnswer(id));
    }
    @Test public void staleMalformedOrDuplicateSnapshotCannotChangeTheRecord() throws Exception {
        ReflectionState state=new ReflectionState("A");state.revision=4;state.draft="남겨 둘 초안";String before=state.json().toString();
        assertThrows(Exception.class,()->state.apply(reply(3,new JSONArray(),null)));
        JSONArray duplicates=new JSONArray().put(message("x","user","one")).put(message("x","assistant","two"));assertThrows(Exception.class,()->state.apply(reply(5,duplicates,null)));
        JSONObject bad=reply(5,new JSONArray(),null);bad.getJSONObject("state").put("revision",5.5);assertThrows(Exception.class,()->state.apply(bad));assertEquals(before,state.json().toString());
    }
    @Test public void draftsAndOutboxRejectOversizeAndCorruptionInsteadOfStartingFresh() throws Exception {
        ReflectionState state=new ReflectionState("A");state.draft="x".repeat(4001);assertThrows(Exception.class,state::enqueue);
        state.draft="valid";state.enqueue();assertThrows(Exception.class,state::enqueue);
        JSONObject encoded=state.json();encoded.getJSONObject("request").remove("expected_revision");assertThrows(Exception.class,()->new ReflectionState("A",encoded.toString()));assertThrows(Exception.class,()->new ReflectionState("A","{broken"));
    }
    @Test public void malformedUTF8AndUnpairedDraftSurrogatesNeverBecomeReplacementText() throws Exception {
        ReflectionState state=new ReflectionState("A");state.draft="kept";byte[] encoded=ReflectionState.encode(state.json().toString());
        for(int i=0;i<encoded.length-4;i++)if(encoded[i]=='k'&&encoded[i+1]=='e'&&encoded[i+2]=='p'&&encoded[i+3]=='t'){encoded[i]=(byte)0xc3;encoded[i+1]=0x28;break;}
        assertThrows(Exception.class,()->ReflectionState.decode(encoded));
        state.draft="\uD800";assertThrows(Exception.class,()->ReflectionState.encode(state.json().toString()));
        state.draft="한글과 🙂";assertEquals(state.draft,new ReflectionState("A",ReflectionState.decode(ReflectionState.encode(state.json().toString()))).draft);
    }

    @Test public void onlyConfirmedFailedTextRestoresWithoutReplacingItsIdentity() throws Exception {
        ReflectionState state=new ReflectionState("A");state.revision=7;state.draft="보존할 실패 질문";state.enqueue();String id=state.request.getString("id");
        for(String status:new String[]{"local","pending","running","unknown","cancelled","completed"}){state.request.put("status",status);assertFalse(status,state.restoreFailedDraft());assertEquals("",state.draft);assertEquals(id,state.request.getString("id"));}
        state.request.put("status","failed");String request=state.request.toString();
        state.draft=" ";assertFalse(state.restoreFailedDraft());assertEquals(" ",state.draft);
        state.draft="";assertTrue(state.restoreFailedDraft());assertEquals("보존할 실패 질문",state.draft);assertEquals(request,state.request.toString());assertFalse(state.restoreFailedDraft());
        ReflectionState restored=new ReflectionState("A",state.json().toString());assertEquals("보존할 실패 질문",restored.draft);assertEquals(id,restored.request.getString("id"));
        restored.enqueue();assertNotEquals(id,restored.request.getString("id"));assertEquals("7",restored.submission().get("revision"));
    }

}
