package ai.hypeproof.studio;

import java.util.*;
import org.junit.Test;
import static org.junit.Assert.*;

public class NativeMemoryTest {
    private static final NativeDeviceSignIn.Credentials ACCOUNT=new NativeDeviceSignIn.Credentials("A","session","bearer","refresh",System.currentTimeMillis()+3600000);
    private static final String ERASED="지웠어요. 이 내용은 질문에 다시 쓰지 않아요";

    private static final class Rig {
        final ReflectionModelTest.Queue worker=new ReflectionModelTest.Queue();final Deque<Runnable> ui=new ArrayDeque<>();
        final List<String> calls=new ArrayList<>();final List<Map<String,String>> bodies=new ArrayList<>();
        final Deque<NativeDeviceSignIn.Reply> replies=new ArrayDeque<>();
        final NativeMemory model=new NativeMemory(()->ACCOUNT,(method,suffix,body,bearer,cancel)->{calls.add(method+" "+suffix);bodies.add(body);assertEquals("bearer",bearer);
            var next=replies.remove();if(next.status()==0)throw new java.io.IOException("offline");return next;},worker,ui::add,()->{});
        void settle(){while(!worker.tasks.isEmpty())worker.one();while(!ui.isEmpty())ui.remove().run();}
        static NativeDeviceSignIn.Reply ok(Map<String,Object> body){return new NativeDeviceSignIn.Reply(200,body);}
        static NativeDeviceSignIn.Reply down(){return new NativeDeviceSignIn.Reply(0,Map.of());}
        static Map<String,Object> item(String id,String said,String meaning){return Map.of("id",id,"said",said,"interpretation",meaning);}
        static NativeDeviceSignIn.Reply list(){return ok(Map.of("enabled",true,"items",List.of(item("m1","저는 밤에 공부해요","밤 시간대를 선호함"),item("m2","발표가 떨려요","발표 불안을 느낌"))));}
    }

    // TC-0117
    @Test public void eachItemKeepsThePersonsWordsApartFromStudiosReading() {
        var rig=new Rig();rig.replies.add(Rig.list());
        rig.model.refresh(ACCOUNT);rig.settle();
        assertEquals(List.of(new NativeMemory.Item("m1","저는 밤에 공부해요","밤 시간대를 선호함"),new NativeMemory.Item("m2","발표가 떨려요","발표 불안을 느낌")),rig.model.items);
        assertEquals(List.of("GET "),rig.calls);assertTrue(rig.model.enabled);
    }

    // TC-0117
    @Test public void routesAreOnlyTheFourMemoryCalls() {
        assertTrue(NativeMemory.allowed("GET","",null));
        assertTrue(NativeMemory.allowed("DELETE","",null));
        assertTrue(NativeMemory.allowed("DELETE","/items/m1",null));
        assertTrue(NativeMemory.allowed("PUT","/settings",Map.of("enabled","false")));
        assertFalse(NativeMemory.allowed("DELETE","/items/../x",null));
        assertFalse(NativeMemory.allowed("PUT","/settings",Map.of("enabled","maybe")));
        assertFalse(NativeMemory.allowed("PUT","/settings",null));
        assertFalse(NativeMemory.allowed("POST","",null));
    }

    // TC-0119
    @Test public void deletingOneItemFailsFirstKeepsItAndShowsErrorThenRetrySucceeds() {
        var rig=new Rig();rig.replies.add(Rig.list());rig.model.refresh(ACCOUNT);rig.settle();
        rig.replies.add(new NativeDeviceSignIn.Reply(500,Map.of("error","unavailable")));rig.model.deleteItem(ACCOUNT,"m1");
        assertEquals("the list waits for the Service",2,rig.model.items.size());rig.settle();
        assertEquals(2,rig.model.items.size());assertTrue(rig.model.status.startsWith("지우지 못했어요"));assertFalse(rig.model.writing);
        rig.replies.add(Rig.down());rig.model.deleteItem(ACCOUNT,"m1");rig.settle();
        assertEquals(2,rig.model.items.size());assertTrue(rig.model.status.startsWith("지우지 못했어요"));
        rig.replies.add(Rig.ok(Map.of("ok",true)));rig.model.deleteItem(ACCOUNT,"m1");
        assertEquals(2,rig.model.items.size());rig.settle();
        assertEquals(List.of("m2"),rig.model.items.stream().map(NativeMemory.Item::id).toList());
        assertEquals(ERASED,rig.model.status);
        assertEquals(List.of("GET ","DELETE /items/m1","DELETE /items/m1","DELETE /items/m1"),rig.calls);
    }

    // TC-0119
    @Test public void readThatStartedBeforeASuccessfulDeleteCannotBringTheItemBack() {
        var rig=new Rig();rig.replies.add(Rig.list());rig.model.refresh(ACCOUNT);rig.settle();
        rig.replies.add(Rig.list());rig.replies.add(Rig.ok(Map.of("ok",true)));
        rig.model.refresh(ACCOUNT);rig.model.deleteItem(ACCOUNT,"m1");
        rig.worker.one();Runnable lateRead=rig.ui.remove();
        rig.worker.one();rig.ui.remove().run();
        assertEquals(List.of("m2"),rig.model.items.stream().map(NativeMemory.Item::id).toList());
        lateRead.run();
        assertEquals(List.of("m2"),rig.model.items.stream().map(NativeMemory.Item::id).toList());assertEquals(ERASED,rig.model.status);
    }

    // TC-0117
    @Test public void deleteAllSendsDeleteOnTheCollectionAndEmptiesOnlyAfterTheReply() {
        var rig=new Rig();rig.replies.add(Rig.list());rig.model.refresh(ACCOUNT);rig.settle();
        rig.replies.add(Rig.ok(Map.of("ok",true)));rig.model.deleteAll(ACCOUNT);
        assertEquals(2,rig.model.items.size());rig.settle();
        assertTrue(rig.model.items.isEmpty());assertEquals("DELETE ",rig.calls.get(1));assertNull(rig.bodies.get(1));
        assertEquals("모두 지웠어요. 이 내용은 질문에 다시 쓰지 않아요",rig.model.status);
    }

    // TC-0117
    @Test public void stoppingMemorySendsEnabledFalseAndFailureIsNotShownAsStopped() {
        var rig=new Rig();rig.replies.add(Rig.list());rig.model.refresh(ACCOUNT);rig.settle();
        rig.replies.add(Rig.down());rig.model.stop(ACCOUNT);rig.settle();
        assertTrue(rig.model.enabled);assertTrue(rig.model.status.startsWith("기억하기를 멈추지 못했어요"));
        rig.replies.add(Rig.ok(Map.of("ok",true)));rig.model.stop(ACCOUNT);rig.settle();
        assertFalse(rig.model.enabled);assertEquals("기억하기를 멈췄어요",rig.model.status);
        assertEquals("PUT /settings",rig.calls.get(2));assertEquals(Map.of("enabled","false"),rig.bodies.get(2));
    }

    // TC-0120
    @Test public void invalidateForgetsEverythingInMemoryAndAFreshOpenReadsAgain() {
        var rig=new Rig();rig.replies.add(Rig.list());rig.model.refresh(ACCOUNT);rig.settle();
        rig.model.invalidate();
        assertTrue(rig.model.items.isEmpty());assertEquals("",rig.model.status);
        rig.replies.add(Rig.ok(Map.of("enabled",true,"items",List.of())));rig.model.refresh(ACCOUNT);rig.settle();
        assertTrue(rig.model.items.isEmpty());assertEquals(List.of("GET ","GET "),rig.calls);
    }

    // TC-0120
    @Test public void failedReadDropsItemsShownBeforeInsteadOfKeepingThem() {
        var rig=new Rig();rig.replies.add(Rig.list());rig.model.refresh(ACCOUNT);rig.settle();
        rig.replies.add(Rig.down());rig.model.refresh(ACCOUNT);rig.settle();
        assertTrue(rig.model.items.isEmpty());assertTrue(rig.model.status.startsWith("기억한 내용을 불러오지 못했어요"));
        rig.replies.add(new NativeDeviceSignIn.Reply(503,Map.of("error","unavailable")));rig.model.refresh(ACCOUNT);rig.settle();
        assertTrue(rig.model.items.isEmpty());
    }

    // TC-0120
    @Test public void readStillInFlightWhenTheScreenClosesIsDropped() {
        var rig=new Rig();rig.replies.add(Rig.list());rig.model.refresh(ACCOUNT);
        rig.worker.one();Runnable lateRead=rig.ui.remove();
        rig.model.invalidate();lateRead.run();
        assertTrue(rig.model.items.isEmpty());assertFalse(rig.model.loading);assertEquals("",rig.model.status);
    }
}
