package ai.hypeproof.studio;

import java.util.*;
import java.util.concurrent.ExecutorService;
import java.util.function.*;

/** What Studio remembers about a person. Held in memory only while the screen is open (dropped on close and on a failed read); never stored or logged. */
final class NativeMemory {
    interface Wire {NativeDeviceSignIn.Reply call(String method,String suffix,Map<String,String> body,String bearer,NativeDeviceSignIn.Cancel cancel)throws Exception;}
    record Item(String id,String said,String interpretation) {}
    static final String NOT_READY="아직 기억하는 내용이 없어요";
    static final String ERASED="지웠어요. 이 내용은 질문에 다시 쓰지 않아요";
    private static final String LOAD_FAILED="기억한 내용을 불러오지 못했어요. 다시 시도해 주세요.";
    private final Supplier<NativeDeviceSignIn.Credentials> current;private final Wire wire;private final ExecutorService worker;private final Consumer<Runnable> ui;private final Runnable changed;
    private long generation;private NativeDeviceSignIn.Cancel operation;
    List<Item> items=List.of();String status="";boolean loading,writing,enabled=true;
    NativeMemory(Supplier<NativeDeviceSignIn.Credentials> current,Wire wire,ExecutorService worker,Consumer<Runnable> ui,Runnable changed){this.current=current;this.wire=wire;this.worker=worker;this.ui=ui;this.changed=changed;}
    /** The only four calls the app makes under /me/memory. */
    static boolean allowed(String method,String suffix,Map<String,String> body){
        if(method==null||suffix==null)return false;
        if(suffix.isEmpty())return (method.equals("GET")||method.equals("DELETE"))&&body==null;
        if(suffix.startsWith("/items/")){String id=suffix.substring(7);return method.equals("DELETE")&&body==null&&id.matches("[A-Za-z0-9._:-]{1,128}")&&!id.equals(".")&&!id.equals("..");}
        return suffix.equals("/settings")&&method.equals("PUT")&&body!=null&&body.size()==1&&Set.of("true","false").contains(body.get("enabled"));
    }
    static List<Item> items(Map<String,Object> body){
        List<Item> rows=new ArrayList<>();
        if(body.get("items") instanceof List<?> list)for(Object o:list)
            if(o instanceof Map<?,?> m&&m.get("id") instanceof String id&&id.matches("[A-Za-z0-9._:-]{1,128}")&&m.get("said") instanceof String said&&!said.isBlank())
                rows.add(new Item(id,said,m.get("interpretation") instanceof String s?s:""));
        return List.copyOf(rows);
    }
    void invalidate(){generation++;if(operation!=null)operation.cancel();loading=writing=false;enabled=true;items=List.of();status="";}
    private boolean live(long g,NativeDeviceSignIn.Credentials c){return generation==g&&NativeTeamModel.same(c,current.get());}
    void refresh(NativeDeviceSignIn.Credentials c){
        if(loading||writing||c==null||!NativeTeamModel.same(c,current.get()))return;
        long g=generation;loading=true;status="";var cancel=new NativeDeviceSignIn.Cancel();changed.run();
        worker.execute(()->{NativeDeviceSignIn.Reply reply=null;try{reply=wire.call("GET","",null,c.bearer(),cancel);}catch(Exception ignored){}
            NativeDeviceSignIn.Reply r=reply;ui.accept(()->{if(!live(g,c))return;loading=false;
                if(r==null||r.status()<200||r.status()>=300||r.body().containsKey("error")){items=List.of();status=LOAD_FAILED;}
                else{items=items(r.body());enabled=!Boolean.FALSE.equals(r.body().get("enabled"));status=items.isEmpty()?NOT_READY:"";}
                changed.run();});});
    }
    /** The item leaves the list only after the Service confirms; an older read can no longer bring it back. */
    void deleteItem(NativeDeviceSignIn.Credentials c,String id){
        if(id==null||!allowed("DELETE","/items/"+id,null))return;
        write(c,"DELETE","/items/"+id,null,()->{List<Item> rest=new ArrayList<>(items);rest.removeIf(i->i.id().equals(id));items=List.copyOf(rest);status=ERASED;},"지우지 못했어요. 이 내용은 그대로 남아 있어요. 다시 시도해 주세요.");
    }
    void deleteAll(NativeDeviceSignIn.Credentials c){
        write(c,"DELETE","",null,()->{items=List.of();status="모두 지웠어요. 이 내용은 질문에 다시 쓰지 않아요";},"지우지 못했어요. 기존 항목은 그대로 남아 있어요. 다시 시도해 주세요.");
    }
    void stop(NativeDeviceSignIn.Credentials c){setEnabled(c,false);}
    void setEnabled(NativeDeviceSignIn.Credentials c,boolean on){
        write(c,"PUT","/settings",Map.of("enabled",String.valueOf(on)),()->{enabled=on;status=on?"다시 기억하기 시작했어요":"기억하기를 멈췄어요";},on?"기억하기를 다시 켜지 못했어요. 다시 시도해 주세요.":"기억하기를 멈추지 못했어요. 다시 시도해 주세요.");
    }
    private void write(NativeDeviceSignIn.Credentials c,String method,String suffix,Map<String,String> body,Runnable success,String failure){
        if(writing||c==null||!NativeTeamModel.same(c,current.get()))return;
        generation++;loading=false;long g=generation;writing=true;status="";var cancel=new NativeDeviceSignIn.Cancel();operation=cancel;changed.run();
        worker.execute(()->{boolean ok=false;try{var reply=wire.call(method,suffix,body,c.bearer(),cancel);ok=reply.status()>=200&&reply.status()<300&&!reply.body().containsKey("error");}catch(Exception ignored){}
            boolean done=ok;ui.accept(()->{if(!live(g,c))return;writing=false;if(done)success.run();else status=failure;changed.run();});});
    }
}
