package ai.hypeproof.studio;

import org.json.*;
import java.util.*;

/** Account-scoped durable transcript + outbox. Mutate a copy, persist, then adopt. */
final class ReflectionState {
    static final String OPENING="요즘 어떤 일에 시간을 많이 쓰세요?";
    static final String HINT="일, 공부, 돌봄, 쉬는 시간까지 어떤 이야기든 좋아요. 아직 정리되지 않아도 괜찮아요.";
    final String account;
    long revision;
    String draft="",opening=OPENING,hint=HINT;
    JSONArray messages=new JSONArray();
    JSONObject request;
    private String failureID,failureCode;
    private static final Map<String,String> ADMISSION_MESSAGES=Map.of(
        "reflection_access_required","이 계정의 AI 이용 권한을 확인해 주세요. 글과 대화는 보존돼요.",
        "reflection_monthly_limit","이번 달 이용 한도에 닿았습니다. 다음 달에 다시 쓸 수 있습니다. 만든 파일과 대화는 그대로 남아 있습니다.",
        "reflection_budget_limit","AI 이용 한도에 도달했어요. 기록은 그대로 남아 있어요.",
        "reflection_admission_unavailable","AI 이용 상태를 확인하지 못했어요. 잠시 뒤 다시 확인해 주세요. 보낸 이야기와 기록은 남아 있어요.");
    boolean earlier;
    /** Ids of transcript rows this device no longer shows: replies it asked again and the repeated questions. */
    JSONArray hidden=new JSONArray();
    /** The re-ask in flight: its repeated question id and the reply it will replace. */
    JSONObject regen;
    /** Earlier rows this device already showed that the server's recent window pushed out only because hidden rows still take room in it. */
    JSONArray kept=new JSONArray();
    ReflectionState(String account) throws Exception {if(!account.matches("[A-Za-z0-9_-]{1,128}"))throw new Exception("invalid_account");this.account=account;}
    ReflectionState(String account,String encoded) throws Exception {
        this(account);JSONObject v=new JSONObject(encoded);
        if(integer(v,"version")!=1 || !account.equals(string(v,"account",128)))throw new Exception("invalid_cache");
        revision=integer(v,"revision");draft=string(v,"draft",4000);opening=string(v,"opening",500);hint=string(v,"hint",1000);
        messages=v.getJSONArray("messages");validateMessages(messages);earlier=bool(v,"has_earlier");
        request=v.isNull("request")?null:v.getJSONObject("request");validateRequest(request,true);
        JSONArray h=v.optJSONArray("hidden");if(h!=null){for(int i=0;i<h.length();i++)if(!h.getString(i).matches("[A-Za-z0-9._:-]{1,128}"))throw new Exception("invalid_cache");hidden=h;}
        JSONObject r=v.optJSONObject("regen");if(r!=null){id(r,"id");id(r,"replaces");regen=r;}
        JSONArray k=v.optJSONArray("kept");if(k!=null){validateMessages(k);kept=k;}
        if(v.has("request_failure")&&!v.isNull("request_failure")){
            JSONObject failure=v.getJSONObject("request_failure");failureID=id(failure,"request_id");failureCode=string(failure,"code",64);
            if(!ADMISSION_MESSAGES.containsKey(failureCode)||(request!=null&&(!failureID.equals(request.optString("id"))||Set.of("completed","cancelled").contains(status()))))throw new Exception("invalid_cache");
        }
    }
    static String decode(byte[] bytes) throws Exception {return java.nio.charset.StandardCharsets.UTF_8.newDecoder().onMalformedInput(java.nio.charset.CodingErrorAction.REPORT).onUnmappableCharacter(java.nio.charset.CodingErrorAction.REPORT).decode(java.nio.ByteBuffer.wrap(bytes)).toString();}
    static byte[] encode(String value) throws Exception {java.nio.ByteBuffer buffer=java.nio.charset.StandardCharsets.UTF_8.newEncoder().onMalformedInput(java.nio.charset.CodingErrorAction.REPORT).onUnmappableCharacter(java.nio.charset.CodingErrorAction.REPORT).encode(java.nio.CharBuffer.wrap(value));byte[] bytes=new byte[buffer.remaining()];buffer.get(bytes);return bytes;}
    ReflectionState copy() throws Exception {return new ReflectionState(account,json().toString());}
    JSONObject json() throws Exception {JSONObject value=new JSONObject().put("version",1).put("account",account).put("revision",revision).put("draft",draft).put("opening",opening).put("hint",hint).put("messages",messages).put("has_earlier",earlier).put("request",request==null?JSONObject.NULL:request).put("hidden",hidden).put("regen",regen==null?JSONObject.NULL:regen).put("kept",kept);if(failureID!=null)value.put("request_failure",new JSONObject().put("request_id",failureID).put("code",failureCode));return value;}
    static String admissionMessage(String code){return code==null?null:ADMISSION_MESSAGES.get(code);}
    String failureMessage(){return failureID==null?"":ADMISSION_MESSAGES.get(failureCode);}
    boolean canRememberFailure(String id,String text,String code){return code!=null&&ADMISSION_MESSAGES.containsKey(code)&&request!=null&&id.equals(request.optString("id"))&&text.equals(request.optString("text"))&&!Set.of("completed","cancelled").contains(status());}
    void rememberFailure(String id,String text,String code){if(canRememberFailure(id,text,code)){failureID=id;failureCode=code;}}
    private void clearFailure(){failureID=null;failureCode=null;}
    static String string(JSONObject v,String key,int limit) throws Exception {Object s=v.get(key);if(!(s instanceof String)||((String)s).length()>limit||((String)s).indexOf('\0')>=0)throw new Exception("invalid_response");return (String)s;}
    static long integer(JSONObject v,String key) throws Exception {Object n=v.get(key);if(!(n instanceof Number)||!Double.isFinite(((Number)n).doubleValue())||((Number)n).doubleValue()!=((Number)n).longValue()||((Number)n).longValue()<0||((Number)n).doubleValue()>9007199254740991d)throw new Exception("invalid_response");return ((Number)n).longValue();}
    private static boolean bool(JSONObject v,String key) throws Exception {if(!(v.get(key) instanceof Boolean))throw new Exception("invalid_response");return v.getBoolean(key);}
    private static String id(JSONObject v,String key) throws Exception {String id=string(v,key,128);if(!id.matches("[A-Za-z0-9._:-]{1,128}"))throw new Exception("invalid_response");return id;}
    private static void validateMessages(JSONArray messages) throws Exception {
        if(messages.length()>80)throw new Exception("invalid_response");Set<String> ids=new HashSet<>();
        for(int i=0;i<messages.length();i++){JSONObject m=messages.getJSONObject(i);if(!ids.add(id(m,"id"))||!Set.of("user","assistant").contains(string(m,"role",9)))throw new Exception("invalid_response");string(m,"content",32000);integer(m,"created_at");}
    }
    private static void validateRequest(JSONObject r,boolean local) throws Exception {
        if(r==null)return;id(r,"id");string(r,"text",4000);integer(r,"created_at");integer(r,"updated_at");
        String status=string(r,"status",20);if(!Set.of("pending","running","completed","failed","unknown","cancelled").contains(status)&&!(local&&status.equals("local")))throw new Exception("invalid_response");
        if(status.equals("local")){if(string(r,"text",4000).trim().isEmpty())throw new Exception("invalid_response");integer(r,"expected_revision");}
    }
    String status(){return request==null?"":request.optString("status");}
    boolean outstanding(){return Set.of("local","pending","running").contains(status());}
    /** Only a server-confirmed terminal failure can become a new draft. */
    String failedDraftText(){
        if(!status().equals("failed")||regenerating())return null;
        String text=request.optString("text");
        return text.trim().isEmpty()||text.length()>4000||text.indexOf('\0')>=0?null:text;
    }
    boolean restoreFailedDraft(){
        String text=failedDraftText();if(!draft.isEmpty()||text==null)return false;
        // Keep the failed request and transcript. Only a later explicit Send allocates a new ID.
        draft=text;return true;
    }
    void enqueue() throws Exception {
        String text=draft.trim();if(outstanding()||text.isEmpty()||text.length()>4000||text.indexOf('\0')>=0)throw new Exception("invalid_turn");
        long now=System.currentTimeMillis();request=new JSONObject().put("id",UUID.randomUUID().toString()).put("text",text).put("status","local").put("created_at",now).put("updated_at",now).put("expected_revision",revision);draft="";clearFailure();
    }
    Map<String,String> submission() throws Exception {
        if(!status().equals("local"))throw new Exception("invalid_turn");
        return Map.of("id",request.getString("id"),"text",request.getString("text"),"revision",String.valueOf(integer(request,"expected_revision")));
    }
    void apply(JSONObject reply) throws Exception {
        JSONObject state=reply.getJSONObject("state");long next=integer(state,"revision");
        if(!"personal-reflection".equals(string(state,"id",128))||next<revision)throw new Exception("stale_response");
        JSONArray transcript=state.getJSONArray("messages");validateMessages(transcript);
        JSONObject turn=state.isNull("turn")?null:state.getJSONObject("turn");validateRequest(turn,false);
        if(request!=null&&turn!=null&&request.optString("id").equals(turn.optString("id"))&&!request.optString("text").equals(turn.optString("text")))throw new Exception("conflicting_turn");
        String nextOpening=string(reply,"opening",500),nextHint=string(reply,"hint",1000);boolean nextEarlier=bool(state,"has_earlier");
        boolean acknowledged=request!=null&&request.optString("id").equals(reply.optString("acknowledged_id"));
        if(request!=null)for(int i=0;i<transcript.length();i++){JSONObject m=transcript.getJSONObject(i);if(request.optString("id").equals(m.getString("id"))&&"user".equals(m.getString("role"))&&request.optString("text").equals(m.getString("content")))acknowledged=true;}
        if(!status().equals("local")||(turn!=null&&request.optString("id").equals(turn.optString("id")))||acknowledged)request=turn;
        JSONArray before=new JSONArray();for(int i=0;i<kept.length();i++)before.put(kept.get(i));for(int i=0;i<messages.length();i++)before.put(messages.get(i));
        // An empty read does not prove that a rejected request completed.
        if(failureID!=null&&request!=null&&(!failureID.equals(request.optString("id"))||Set.of("completed","cancelled").contains(status())))clearFailure();
        messages=transcript;revision=next;opening=nextOpening;hint=nextHint;earlier=nextEarlier;
        settleRegen();keepPushedOut(before);
    }
    private Set<String> hiddenIds()throws Exception{
        Set<String> hide=new HashSet<>();for(int i=0;i<hidden.length();i++)hide.add(hidden.getString(i));
        if(regen!=null)hide.add(regen.getString("id"));
        return hide;
    }
    /** Keep as many earlier shown rows as the window spends on hidden rows, so a re-ask never drops earlier turns from this screen. */
    private void keepPushedOut(JSONArray before)throws Exception{
        Set<String> hide=hiddenIds(),inWindow=new HashSet<>();int room=0;
        for(int i=0;i<messages.length();i++){String id=messages.getJSONObject(i).getString("id");inWindow.add(id);if(hide.contains(id))room++;}
        int start=-1;
        if(messages.length()>0){String first=messages.getJSONObject(0).getString("id");for(int i=0;i<before.length();i++)if(before.getJSONObject(i).getString("id").equals(first)){start=i;break;}}
        LinkedList<JSONObject> out=new LinkedList<>();
        for(int i=start-1;i>=0&&out.size()<room;i--){JSONObject m=before.getJSONObject(i);String id=m.getString("id");if(!hide.contains(id)&&!inWindow.contains(id))out.addFirst(m);}
        kept=new JSONArray(out);
    }
    private int indexOf(String id,String role)throws Exception{
        for(int i=0;i<messages.length();i++){JSONObject m=messages.getJSONObject(i);if(m.getString("id").equals(id)&&m.getString("role").equals(role))return i;}
        return -1;
    }
    /** Once the new reply is in the transcript, the old reply and the repeated question stay hidden for good. */
    private void settleRegen()throws Exception{
        if(regen==null)return;
        int at=indexOf(regen.getString("id"),"user");
        if(at>=0&&at+1<messages.length()&&messages.getJSONObject(at+1).getString("role").equals("assistant")){hidden.put(regen.getString("id")).put(regen.getString("replaces"));regen=null;}
    }
    /** What this device shows: kept earlier rows, then the transcript without the replaced reply and the repeated question. */
    JSONArray visibleMessages()throws Exception{
        Set<String> hide=hiddenIds();
        JSONArray out=new JSONArray();
        for(int i=0;i<kept.length();i++)out.put(kept.getJSONObject(i));
        for(int i=0;i<messages.length();i++){JSONObject m=messages.getJSONObject(i);if(!hide.contains(m.getString("id")))out.put(m);}
        return out;
    }
    /** The last visible user question and coach reply, when they end the conversation; otherwise null. */
    private JSONObject[] lastPair()throws Exception{
        JSONArray v=visibleMessages();int n=v.length();
        if(n<2)return null;
        JSONObject question=v.getJSONObject(n-2),reply=v.getJSONObject(n-1);
        return question.getString("role").equals("user")&&reply.getString("role").equals("assistant")?new JSONObject[]{question,reply}:null;
    }
    /** The current request is a re-ask of the last question, not a new one. */
    boolean regenerating(){return regen!=null&&request!=null&&regen.optString("id").equals(request.optString("id"));}
    /** The service refused the re-ask: the shown reply stays, and 다시 답하기 can be tried again. */
    void regenerateFailed()throws Exception{
        if(!regenerating()||!status().equals("local"))throw new Exception("invalid_turn");
        request.put("status","failed").put("updated_at",System.currentTimeMillis());
    }
    boolean canRegenerate(){
        try{
            if(outstanding()||lastPair()==null)return false;
            String status=status();
            return request==null||status.equals("completed")||(regen!=null&&request.optString("id").equals(regen.optString("id")));
        }catch(Exception e){return false;}
    }
    /** Queue the last question again under a new id. The draft the person is writing stays untouched. */
    void regenerate()throws Exception{
        if(!canRegenerate())throw new Exception("invalid_turn");
        JSONObject[] pair=lastPair();String text=pair[0].getString("content");
        if(text.trim().isEmpty()||text.length()>4000||text.indexOf('\0')>=0)throw new Exception("invalid_turn");
        if(regen!=null)hidden.put(regen.getString("id"));
        long now=System.currentTimeMillis();String id=UUID.randomUUID().toString();
        request=new JSONObject().put("id",id).put("text",text).put("status","local").put("created_at",now).put("updated_at",now).put("expected_revision",revision);
        regen=new JSONObject().put("id",id).put("replaces",pair[1].getString("id"));
    }
    /** Voice may read only the answer attached to its own user turn. */
    String voiceAnswer(String id) throws Exception {
        if(request==null||!id.equals(request.optString("id"))||!status().equals("completed"))return null;
        boolean found=false;String answer=null;
        for(int i=0;i<messages.length();i++){JSONObject m=messages.getJSONObject(i);if(found){if(m.getString("role").equals("user"))break;answer=m.getString("content");}else if(m.getString("id").equals(id)&&m.getString("role").equals("user"))found=true;}
        return answer;
    }
}
