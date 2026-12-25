package ai.hypeproof.studio;

import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import org.json.*;
import org.junit.Test;
import static org.junit.Assert.*;

/** Store policy behaviour: in-app account deletion, AI reply reports, and the AI provider consent. */
public class StorePolicyTest {
    private static final byte[] OK="{\"ok\":true}".getBytes(StandardCharsets.UTF_8);

    @Test public void accountDeletionSendsConfirmedBearerDeleteAndClearsOnlyAfterServerOK() throws Exception {
        ScheduledExecutorService deadlines=Executors.newSingleThreadScheduledExecutor();List<String> seen=Collections.synchronizedList(new ArrayList<>());
        String[] reply={"{\"ok\":false}"};int[] status={200};
        try(TestHttpServer server=new TestHttpServer(e->{
            seen.add(e.method+" "+e.path);assertEquals("Bearer bearer",e.headers.get("authorization"));assertNull(e.headers.get("cookie"));
            assertEquals("DELETE",new JSONObject(new String(e.body,StandardCharsets.UTF_8)).getString("confirmation"));
            assertEquals(1,new JSONObject(new String(e.body,StandardCharsets.UTF_8)).length());
            e.respond(status[0],"application/json",reply[0].getBytes(StandardCharsets.UTF_8),"");
        })){
            var target=NativeDeviceSignIn.Target.debugLoopback(true,server.url()+"/v1");var wire=new DeviceSignInHttp(target,deadlines);
            var store=new ReflectionModelTest.Store();var kept=new ReflectionState("A");kept.draft="서버에 지울 글";store.save(kept);
            var worker=new ReflectionModelTest.Queue();Deque<Runnable> ui=new ArrayDeque<>();int[] deleted={0};
            var model=new ReflectionModel(store,new NativeDeviceSignIn(target,wire,NativeDeviceSignIn.MONOTONIC),wire,worker,ui::add,()->{});
            model.restore();
            // ok:false confirms no deletion: the credentials and the records stay, and the app claims nothing about the account.
            model.deleteAccount(()->deleted[0]++);worker.one();while(!ui.isEmpty())ui.remove().run();
            assertNotNull(model.credentials);assertNotNull(store.loadCredentials());assertTrue(store.records.containsKey("A"));assertEquals(0,deleted[0]);
            assertEquals("계정이 삭제됐는지 확인하지 못했어요. 인터넷을 확인하고, 아직 로그인되어 있으면 다시 눌러 주세요.",model.error);assertFalse(model.busy);
            // A refused deletion keeps everything too.
            status[0]=401;reply[0]="{\"error\":\"authentication_required\"}";
            model.deleteAccount(()->deleted[0]++);worker.one();while(!ui.isEmpty())ui.remove().run();
            assertNotNull(model.credentials);assertTrue(store.records.containsKey("A"));assertEquals(0,deleted[0]);
            // ok:true erases the device copies and the sign-in.
            status[0]=200;reply[0]=new String(OK,StandardCharsets.UTF_8);
            model.deleteAccount(()->deleted[0]++);assertTrue(model.busy);worker.one();while(!ui.isEmpty())ui.remove().run();
            assertNull(model.credentials);assertNull(store.loadCredentials());assertFalse(store.records.containsKey("A"));assertEquals(1,deleted[0]);
            assertEquals("계정을 삭제했어요.",model.notice);assertFalse(model.busy);
            server.check();assertEquals(List.of("DELETE /v1/me","DELETE /v1/me","DELETE /v1/me"),seen);model.close();
        }finally{deadlines.shutdownNow();}
    }

    @Test public void deletionRouteRefusesAnythingButTheConfirmedAccountDelete() throws Exception {
        ScheduledExecutorService deadlines=Executors.newSingleThreadScheduledExecutor();
        try{
            var http=new DeviceSignInHttp(NativeDeviceSignIn.Target.debugLoopback(true,"http://127.0.0.1:9/v1"),deadlines);
            assertThrows(Exception.class,()->http.deleteAccount(null,new NativeDeviceSignIn.Cancel()));
            NativeDeviceSignIn.Transport fixture=(p,b,t,c)->{throw new AssertionError("no network");};
            assertThrows(Exception.class,()->fixture.deleteAccount("bearer",new NativeDeviceSignIn.Cancel()));
        }finally{deadlines.shutdownNow();}
    }

    @Test public void aiReplyReportQuotesTheReplyAndCutsAt3000UTF16Units() {
        assertEquals("[AI 답변 신고]\n신고한 답변:\n\"짧은 답\"\n\n신고 이유: ",ProductReport.aiReplyDraft("  짧은 답\n"));
        String draft=ProductReport.aiReplyDraft("가".repeat(3005));
        assertTrue(draft.contains("가".repeat(3000)+"…\""));assertFalse(draft.contains("가".repeat(3001)));
        // A surrogate pair is never split at the cut.
        String emoji=ProductReport.aiReplyDraft("a".repeat(2999)+"🙂"+"b");
        assertTrue(emoji.contains("a".repeat(2999)+"…\""));
    }

    @Test public void reportBodyMatchesTheServiceContractAndSendsNothingInvalid() throws Exception {
        JSONObject body=ProductReport.body(" 이상한 답 ","me@example.invalid","0.1.2","android 16");
        assertEquals("이상한 답",body.getString("description"));assertEquals("me@example.invalid",body.getString("contact"));
        assertFalse(body.getBoolean("include_recent_turns"));
        JSONObject attachments=body.getJSONObject("attachments");
        assertEquals("android_manual",attachments.getString("report_source"));assertEquals("0.1.2",attachments.getString("studio_version"));assertEquals("android 16",attachments.getString("os"));
        int[] sends={0};ProductReport.Sender sender=bytes->{sends[0]++;return "report-1";};
        assertThrows(ProductReport.Invalid.class,()->ProductReport.send(sender,"   ","","0.1.2","android"));
        assertThrows(ProductReport.Invalid.class,()->ProductReport.send(sender,"x".repeat(5001),"","0.1.2","android"));
        assertThrows(ProductReport.Invalid.class,()->ProductReport.send(sender,"ok","x".repeat(201),"0.1.2","android"));
        assertEquals(0,sends[0]);
        assertEquals("report-1",ProductReport.send(sender,"ok","","0.1.2","android"));assertEquals(1,sends[0]);
        assertEquals("r-9",ProductReport.receipt(new JSONObject().put("report_id","r-9")));
        assertThrows(Exception.class,()->ProductReport.receipt(new JSONObject().put("status","open")));
    }

    @Test public void aiProviderConsentNamesTheSameProvidersAndVersionAsIPhone() {
        assertTrue(AIProviderConsent.granted("2026-12-11"));assertFalse(AIProviderConsent.granted(null));assertFalse(AIProviderConsent.granted("2026-12-10"));
        assertEquals(List.of("Anthropic (Claude)","TypeSafe (Jev)","OpenAI"),AIProviderConsent.PROVIDERS.stream().map(AIProviderConsent.Provider::name).toList());
        for(var provider:AIProviderConsent.PROVIDERS)assertTrue(AIProviderConsent.explanation().contains(provider.name()));
        assertEquals("https://hypeproof-ai.xyz/privacy-policy#ai-providers",AIProviderConsent.POLICY_URL);
    }
}
