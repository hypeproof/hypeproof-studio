package ai.hypeproof.studio;

import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import org.junit.Test;
import static org.junit.Assert.*;

public class NativeTendenciesTest {
    private static final NativeDeviceSignIn.Credentials ACCOUNT=new NativeDeviceSignIn.Credentials("A","session","bearer","refresh",System.currentTimeMillis()+3600000);

    private static final class Rig {
        final ReflectionModelTest.Queue worker=new ReflectionModelTest.Queue();final Deque<Runnable> ui=new ArrayDeque<>();
        final List<String> calls=new ArrayList<>();final List<Map<String,String>> bodies=new ArrayList<>();
        final Deque<NativeDeviceSignIn.Reply> replies=new ArrayDeque<>();
        final NativeTendencies model=new NativeTendencies(()->ACCOUNT,(method,body,bearer,cancel)->{calls.add(method);bodies.add(body);assertEquals("bearer",bearer);
            var next=replies.remove();if(next.status()==0)throw new java.io.IOException("offline");return next;},worker,ui::add,()->{});
        void settle(){while(!worker.tasks.isEmpty())worker.one();while(!ui.isEmpty())ui.remove().run();}
        static NativeDeviceSignIn.Reply ok(Map<String,Object> body){return new NativeDeviceSignIn.Reply(200,body);}
        static NativeDeviceSignIn.Reply down(){return new NativeDeviceSignIn.Reply(0,Map.of());}
    }

    // TC-0113
    @Test public void knownCodesBecomeKoreanItemsAndUnknownCodesStayHidden() {
        var rig=new Rig();
        rig.replies.add(Rig.ok(Map.of("length","short","tone","mystery-tone","question_ratio",0.3,"learning","on")));
        rig.model.refresh(ACCOUNT);rig.settle();
        assertEquals(List.of(new NativeTendencies.Item("답 길이","짧게"),new NativeTendencies.Item("질문 비율","30%")),rig.model.items);
        assertEquals("",rig.model.status);assertFalse(rig.model.learningOff);
        rig.replies.add(Rig.ok(Map.of("length","long","tone","warm","question_ratio",0.5)));
        rig.model.refresh(ACCOUNT);rig.settle();
        assertEquals(List.of("답 길이: 길게","말투: 따뜻한 말투","질문 비율: 50%"),rig.model.items.stream().map(i->i.label()+": "+i.value()).toList());
    }

    // TC-0113
    @Test public void notReadyReadShowsNothingLearnedYet() {
        var rig=new Rig();
        rig.replies.add(new NativeDeviceSignIn.Reply(503,Map.of("error","tendencies_not_ready")));
        rig.model.refresh(ACCOUNT);rig.settle();
        assertTrue(rig.model.items.isEmpty());assertEquals("아직 배운 것이 없어요",rig.model.status);
    }

    // TC-0113
    @Test public void learningOffPatchesOnlyTheLearningFieldAndFailureIsNotShownAsSuccess() {
        var rig=new Rig();
        rig.replies.add(Rig.ok(Map.of("length","short")));rig.model.refresh(ACCOUNT);rig.settle();
        rig.replies.add(Rig.down());rig.model.setLearning(ACCOUNT,false);rig.settle();
        assertFalse(rig.model.learningOff);assertEquals("배우기를 멈추지 못했어요. 다시 시도해 주세요.",rig.model.status);
        assertFalse(rig.model.writing);
        rig.replies.add(Rig.ok(Map.of("ok",true)));rig.model.setLearning(ACCOUNT,false);rig.settle();
        assertTrue(rig.model.learningOff);assertEquals("배우기를 멈췄어요",rig.model.status);
        assertEquals(List.of("GET","PATCH","PATCH"),rig.calls);
        assertEquals(Map.of("learning","off"),rig.bodies.get(1));assertEquals(Map.of("learning","off"),rig.bodies.get(2));
        assertTrue(NativeTendencies.PATCH_FIELDS.containsAll(rig.bodies.get(2).keySet()));
    }

    // TC-0115
    @Test public void deleteFailureKeepsItemsAndSuccessEmptiesThemOnlyAfterTheReply() {
        var rig=new Rig();
        rig.replies.add(Rig.ok(Map.of("length","short","tone","warm")));rig.model.refresh(ACCOUNT);rig.settle();
        assertEquals(2,rig.model.items.size());
        rig.replies.add(new NativeDeviceSignIn.Reply(500,Map.of("error","unavailable")));rig.model.deleteAll(ACCOUNT);
        assertEquals("the visible items wait for the Service",2,rig.model.items.size());rig.settle();
        assertEquals(2,rig.model.items.size());assertTrue(rig.model.status.startsWith("지우지 못했어요"));
        rig.replies.add(Rig.ok(Map.of("ok",true)));rig.model.deleteAll(ACCOUNT);
        assertEquals(2,rig.model.items.size());rig.settle();
        assertTrue(rig.model.items.isEmpty());assertEquals(List.of("GET","DELETE","DELETE"),rig.calls);assertNull(rig.bodies.get(2));
    }

    // TC-0115
    @Test public void readThatArrivesAfterASuccessfulDeleteCannotBringItemsBack() {
        var rig=new Rig();
        rig.replies.add(Rig.ok(Map.of("length","short")));rig.replies.add(Rig.ok(Map.of("ok",true)));
        rig.model.refresh(ACCOUNT);rig.model.deleteAll(ACCOUNT);
        rig.worker.one();Runnable lateRead=rig.ui.remove();// the read answered, but its result is delivered last
        rig.worker.one();rig.ui.remove().run();
        assertTrue(rig.model.items.isEmpty());assertEquals("모두 지웠어요. 아직 배운 것이 없어요",rig.model.status);
        lateRead.run();
        assertTrue(rig.model.items.isEmpty());assertEquals("모두 지웠어요. 아직 배운 것이 없어요",rig.model.status);
        assertEquals(List.of("GET","DELETE"),rig.calls);
    }
}
