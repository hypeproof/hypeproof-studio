package ai.hypeproof.studio;

import java.util.*;
import java.util.concurrent.ExecutorService;
import java.util.function.*;

/** What Studio learned about how a person likes to talk. Codes and numbers only; never the person's words. */
final class NativeTendencies {
    interface Wire {NativeDeviceSignIn.Reply call(String method,Map<String,String> body,String bearer,NativeDeviceSignIn.Cancel cancel)throws Exception;}
    record Item(String label,String value) {}
    static final String NOT_READY="아직 배운 것이 없어요";
    static final Set<String> PATCH_FIELDS=Set.of("length","tone","sharing","learning");
    private static final Map<String,String> LENGTH=Map.of("short","짧게","medium","보통","long","길게");
    private static final Map<String,String> TONE=Map.of("casual","편한 말투","polite","공손한 말투","warm","따뜻한 말투");
    private final Supplier<NativeDeviceSignIn.Credentials> current;private final Wire wire;private final ExecutorService worker;private final Consumer<Runnable> ui;private final Runnable changed;
    private long generation;private NativeDeviceSignIn.Cancel operation;
    List<Item> items=List.of();String status="";boolean loading,writing,learningOff;
    NativeTendencies(Supplier<NativeDeviceSignIn.Credentials> current,Wire wire,ExecutorService worker,Consumer<Runnable> ui,Runnable changed){this.current=current;this.wire=wire;this.worker=worker;this.ui=ui;this.changed=changed;}
    /** Known codes become Korean items; unknown codes and out-of-range numbers are hidden. */
    static List<Item> items(Map<String,Object> body){
        List<Item> rows=new ArrayList<>();
        if(LENGTH.containsKey(String.valueOf(body.get("length"))))rows.add(new Item("답 길이",LENGTH.get(String.valueOf(body.get("length")))));
        if(TONE.containsKey(String.valueOf(body.get("tone"))))rows.add(new Item("말투",TONE.get(String.valueOf(body.get("tone")))));
        if(body.get("question_ratio") instanceof Number n&&n.doubleValue()>=0&&n.doubleValue()<=1)rows.add(new Item("질문 비율",Math.round(n.doubleValue()*100)+"%"));
        return List.copyOf(rows);
    }
    void invalidate(){generation++;if(operation!=null)operation.cancel();loading=writing=learningOff=false;items=List.of();status="";}
    private boolean live(long g,NativeDeviceSignIn.Credentials c){return generation==g&&NativeTeamModel.same(c,current.get());}
    void refresh(NativeDeviceSignIn.Credentials c){
        if(loading||writing||c==null||!NativeTeamModel.same(c,current.get()))return;
        long g=generation;loading=true;status="";var cancel=new NativeDeviceSignIn.Cancel();changed.run();
        worker.execute(()->{NativeDeviceSignIn.Reply reply=null;try{reply=wire.call("GET",null,c.bearer(),cancel);}catch(Exception ignored){}
            NativeDeviceSignIn.Reply r=reply;ui.accept(()->{if(!live(g,c))return;loading=false;
                if(r==null)status="배운 내용을 불러오지 못했어요. 다시 시도해 주세요.";
                else if(r.status()==503&&"tendencies_not_ready".equals(r.body().get("error"))){items=List.of();status=NOT_READY;}
                else if(r.status()<200||r.status()>=300||r.body().containsKey("error"))status="배운 내용을 불러오지 못했어요. 다시 시도해 주세요.";
                else{items=items(r.body());learningOff="off".equals(r.body().get("learning"));status=items.isEmpty()?NOT_READY:"";}
                changed.run();});});
    }
    /** Sends only the learning field; the visible state changes only after the Service accepts it. */
    void setLearning(NativeDeviceSignIn.Credentials c,boolean on){
        if(writing||c==null||!NativeTeamModel.same(c,current.get()))return;
        write(c,"PATCH",Map.of("learning",on?"on":"off"),()->{learningOff=!on;status=on?"다시 배우기 시작했어요":"배우기를 멈췄어요";},on?"배우기를 다시 켜지 못했어요. 다시 시도해 주세요.":"배우기를 멈추지 못했어요. 다시 시도해 주세요.");
    }
    /** Items disappear only after the Service confirms the delete; an older read can no longer bring them back. */
    void deleteAll(NativeDeviceSignIn.Credentials c){
        if(writing||c==null||!NativeTeamModel.same(c,current.get()))return;
        write(c,"DELETE",null,()->{items=List.of();status="모두 지웠어요. "+NOT_READY;},"지우지 못했어요. 기존 항목은 그대로 남아 있어요. 다시 시도해 주세요.");
    }
    private void write(NativeDeviceSignIn.Credentials c,String method,Map<String,String> body,Runnable success,String failure){
        generation++;loading=false;long g=generation;writing=true;status="";var cancel=new NativeDeviceSignIn.Cancel();operation=cancel;changed.run();
        worker.execute(()->{boolean ok=false;try{var reply=wire.call(method,body,c.bearer(),cancel);ok=reply.status()>=200&&reply.status()<300&&!reply.body().containsKey("error");}catch(Exception ignored){}
            boolean done=ok;ui.accept(()->{if(!live(g,c))return;writing=false;if(done)success.run();else status=failure;changed.run();});});
    }
}
