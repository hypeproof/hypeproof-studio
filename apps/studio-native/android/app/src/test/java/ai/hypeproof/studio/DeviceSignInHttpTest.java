package ai.hypeproof.studio;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;
import org.json.*;
import org.junit.Test;
import static org.junit.Assert.*;

public class DeviceSignInHttpTest {
    // #4935: sign-in polling retries only a request that got no HTTP answer.
    private static byte[] json(JSONObject v){return v.toString().getBytes(StandardCharsets.UTF_8);}
    private static void signInRoutes(TestHttpServer.Request r,String site,AtomicInteger polls,int answerFrom)throws Exception{
        if(r.path.equals("/v1/auth/device/start")){r.respond(200,"application/json",json(new JSONObject().put("device_code","c".repeat(64)).put("user_code","ABCD-EFGH").put("verification_uri",site+"/studio/connect").put("verification_uri_complete",site+"/studio/connect?code=ABCD-EFGH").put("expires_in",120).put("interval",3)),"");return;}
        if(r.path.equals("/v1/auth/device/poll")){if(polls.incrementAndGet()<answerFrom){Thread.sleep(1500);return;}
            r.respond(200,"application/json",json(new JSONObject().put("access_token","synthetic-access").put("refresh_token","synthetic-refresh").put("expires_in",3600).put("session_id","ses_1").put("account",new JSONObject().put("id","acct_1").put("status","active"))),"");return;}
        assertEquals("/v1/me",r.path);r.respond(200,"application/json",json(new JSONObject().put("session_id","ses_1").put("account",new JSONObject().put("id","acct_1").put("status","active"))),"");
    }
    @Test public void aPollThatGetsAStatusEndsSignInOnTheFirstPollEvenWithoutAJsonBody() throws Exception {
        record Case(int status,String type,String body) {}
        for(var sample:List.of(new Case(403,"text/html","<html><body>Forbidden</body></html>"),new Case(502,"text/html","<html><body>Bad gateway</body></html>"),new Case(200,"application/json","{\"access_token\":"))) {
            ScheduledExecutorService deadlines=Executors.newSingleThreadScheduledExecutor();AtomicInteger polls=new AtomicInteger();List<String> paths=Collections.synchronizedList(new ArrayList<>());String[] site=new String[1];
            try(TestHttpServer server=new TestHttpServer(r->{paths.add(r.path);
                if(r.path.equals("/v1/auth/device/poll")){polls.incrementAndGet();r.respond(sample.status(),sample.type(),sample.body().getBytes(StandardCharsets.UTF_8),"");}
                else signInRoutes(r,site[0],new AtomicInteger(),1);
            })) {
                site[0]=server.url();var target=NativeDeviceSignIn.Target.debugLoopback(true,server.url()+"/v1");Exception failure=null;
                try{new NativeDeviceSignIn(target,new DeviceSignInHttp(target,deadlines),new NativeDeviceSignInTest.Time()).run(new NativeDeviceSignIn.Cancel(),ch->{});}catch(Exception e){failure=e;}
                server.check();
                assertNotNull(sample+" must end sign-in",failure);
                assertFalse(sample+" is an answer, not a missing one: "+failure,failure instanceof NativeDeviceSignIn.NoResponse);
                assertEquals(sample+": the first poll ends sign-in",1,polls.get());
                assertEquals(List.of("/v1/auth/device/start","/v1/auth/device/poll"),paths);
            } finally {deadlines.shutdownNow();}
        }
    }
    @Test public void aPollWithNoAnswerBeforeTheDeadlineIsRetriedUntilApproval() throws Exception {
        ScheduledExecutorService deadlines=Executors.newSingleThreadScheduledExecutor();AtomicInteger polls=new AtomicInteger();String[] site=new String[1];
        int closed;try(ServerSocket s=new ServerSocket(0,1,InetAddress.getByName("127.0.0.1"))){closed=s.getLocalPort();}
        try(TestHttpServer server=new TestHttpServer(r->signInRoutes(r,site[0],polls,2))) {
            site[0]=server.url();var target=NativeDeviceSignIn.Target.debugLoopback(true,server.url()+"/v1");
            var live=new DeviceSignInHttp(target,deadlines);var refused=new DeviceSignInHttp(NativeDeviceSignIn.Target.debugLoopback(true,"http://127.0.0.1:"+closed+"/v1"),deadlines);
            List<Throwable> unanswered=Collections.synchronizedList(new ArrayList<>());List<Long> took=Collections.synchronizedList(new ArrayList<>());AtomicInteger attempts=new AtomicInteger();
            NativeDeviceSignIn.Transport wire=(path,body,bearer,cancel)->{
                if(!path.equals("/auth/device/poll"))return live.call(path,body,bearer,cancel);
                int n=attempts.getAndIncrement();long t0=System.nanoTime();
                // 1: connection refused. 2: the server holds the poll past this request's 300 ms bound. 3: approved.
                try{return n==0?refused.call(path,body,bearer,cancel):live.call(path,body,bearer,cancel,300);}
                catch(NativeDeviceSignIn.NoResponse e){unanswered.add(e.getCause());took.add((System.nanoTime()-t0)/1_000_000);throw e;}
            };
            var signedIn=new NativeDeviceSignIn(target,wire,new NativeDeviceSignInTest.Time()).run(new NativeDeviceSignIn.Cancel(),ch->{});
            server.check();
            assertEquals("acct_1",signedIn.account());assertEquals(3,attempts.get());assertEquals("held poll + approved poll",2,polls.get());
            assertEquals(String.valueOf(unanswered),2,unanswered.size());assertTrue(String.valueOf(unanswered.get(0)),unanswered.get(0) instanceof ConnectException);
            assertTrue("the 300 ms bound ended the held poll, not the server: "+took,took.get(1)<1200);
        } finally {deadlines.shutdownNow();}
    }
    @Test public void aPollThatCannotResolveTheHostIsRetriedUntilApproval() throws Exception {
        String host="hps-sign-in-4935.invalid";boolean resolves;
        try{InetAddress.getByName(host);resolves=true;}catch(UnknownHostException expected){resolves=false;}
        org.junit.Assume.assumeFalse("this resolver answers for the reserved .invalid name",resolves);
        var make=NativeDeviceSignIn.Target.class.getDeclaredConstructor(String.class,String.class);make.setAccessible(true);
        ScheduledExecutorService deadlines=Executors.newSingleThreadScheduledExecutor();AtomicInteger polls=new AtomicInteger();String[] site=new String[1];
        try(TestHttpServer server=new TestHttpServer(r->signInRoutes(r,site[0],polls,1))) {
            site[0]=server.url();var target=NativeDeviceSignIn.Target.debugLoopback(true,server.url()+"/v1");
            var live=new DeviceSignInHttp(target,deadlines);var unresolved=new DeviceSignInHttp(make.newInstance("http://"+host+"/v1","http://"+host),deadlines);
            List<Throwable> unanswered=Collections.synchronizedList(new ArrayList<>());AtomicInteger attempts=new AtomicInteger();
            NativeDeviceSignIn.Transport wire=(path,body,bearer,cancel)->{
                if(!path.equals("/auth/device/poll")||attempts.getAndIncrement()>=2)return live.call(path,body,bearer,cancel);
                try{return unresolved.call(path,body,bearer,cancel);}catch(NativeDeviceSignIn.NoResponse e){unanswered.add(e.getCause());throw e;}
            };
            var signedIn=new NativeDeviceSignIn(target,wire,new NativeDeviceSignInTest.Time()).run(new NativeDeviceSignIn.Cancel(),ch->{});
            server.check();
            assertEquals("acct_1",signedIn.account());assertEquals(3,attempts.get());assertEquals(1,polls.get());
            assertEquals(String.valueOf(unanswered),2,unanswered.size());for(Throwable cause:unanswered)assertTrue(String.valueOf(cause),cause instanceof UnknownHostException);
        } finally {deadlines.shutdownNow();}
    }
    @Test public void typedAdmissionErrorsCrossActualHTTPWithoutLosingAccountOutboxOrDraft() throws Exception {
        record Case(int status,String code,String message) {}
        for(var sample:List.of(
            new Case(429,"reflection_monthly_limit","이번 달 이용 한도에 닿았습니다. 다음 달에 다시 쓸 수 있습니다. 만든 파일과 대화는 그대로 남아 있습니다."),
            new Case(503,"reflection_admission_unavailable","AI 이용 상태를 확인하지 못했어요. 잠시 뒤 다시 확인해 주세요. 보낸 이야기와 기록은 남아 있어요."),
            new Case(429,"reflection_budget_limit","AI 이용 한도에 도달했어요. 기록은 그대로 남아 있어요."),
            new Case(429,"provider_quota","이용 한도에 도달했어요. 잠시 후 대화를 확인해 주세요."),
            new Case(403,"reflection_access_required","이 계정의 AI 이용 권한을 확인해 주세요. 글과 대화는 보존돼요.")
        )) {
            ScheduledExecutorService deadlines=Executors.newSingleThreadScheduledExecutor();List<JSONObject> received=Collections.synchronizedList(new ArrayList<>());
            try(TestHttpServer server=new TestHttpServer(e->{
                assertEquals("/v1/me/reflection/turns",e.path);assertEquals("Bearer bearer",e.headers.get("authorization"));
                received.add(new JSONObject(new String(e.body,StandardCharsets.UTF_8)));
                e.respond(sample.status(),"application/json",new JSONObject().put("error",sample.code()).toString().getBytes(StandardCharsets.UTF_8),"");
            })) {
                var target=NativeDeviceSignIn.Target.debugLoopback(true,server.url()+"/v1");var wire=new DeviceSignInHttp(target,deadlines);
                var store=new ReflectionModelTest.Store();var originalAccount=store.token;var worker=new ReflectionModelTest.Queue();Deque<Runnable> ui=new ArrayDeque<>();
                var model=new ReflectionModel(store,new NativeDeviceSignIn(target,wire,NativeDeviceSignIn.MONOTONIC),wire,worker,ui::add,()->{});
                model.restore();model.edit("보낸 생각 🙂");assertTrue(model.send());
                String id=model.state.request.getString("id");model.edit("응답을 기다리며 쓰는 다른 초안");
                worker.one();
                // The real HTTP call posts an observation and then its result.
                // Consume both in FIFO order before asserting the terminal state.
                while(!ui.isEmpty())ui.remove().run();
                server.check();assertFalse("the HTTP result must be consumed",model.busy);
                assertEquals(sample.code(),sample.message(),model.error);
                assertEquals(originalAccount,model.credentials);assertEquals(originalAccount,store.loadCredentials());
                var saved=store.load("A");assertEquals(id,saved.request.getString("id"));assertEquals("local",saved.status());
                assertEquals("보낸 생각 🙂",saved.request.getString("text"));assertEquals("응답을 기다리며 쓰는 다른 초안",saved.draft);assertEquals(saved.draft,model.draft);
                assertEquals(1,received.size());assertEquals(id,received.get(0).getString("id"));assertTrue(received.get(0).get("revision") instanceof Number);
                assertTrue(worker.tasks.isEmpty());assertTrue(ui.isEmpty());assertFalse(model.busy);model.close();
            } finally {deadlines.shutdownNow();}
        }
    }
    @Test public void unauthorizedHistoryHTTPKeepsAccountRecordsButStillClearsLogin() throws Exception {
        ScheduledExecutorService deadlines=Executors.newSingleThreadScheduledExecutor();CountDownLatch logout=new CountDownLatch(1);List<String> paths=Collections.synchronizedList(new ArrayList<>());
        try(TestHttpServer server=new TestHttpServer(e->{
            paths.add(e.path);assertEquals("Bearer bearer",e.headers.get("authorization"));
            if(e.path.equals("/v1/me/reflection"))e.respond(401,"application/json","{\"error\":\"session_revoked\"}".getBytes(StandardCharsets.UTF_8),"");
            else {assertEquals("/v1/auth/logout",e.path);e.respond(200,"application/json","{\"ok\":true}".getBytes(StandardCharsets.UTF_8),"");logout.countDown();}
        })) {
            var target=NativeDeviceSignIn.Target.debugLoopback(true,server.url()+"/v1");var wire=new DeviceSignInHttp(target,deadlines);
            var store=new ReflectionModelTest.Store();var worker=new ReflectionModelTest.Queue();Deque<Runnable> ui=new ArrayDeque<>();
            var pending=new ReflectionState("A");pending.draft="로그인이 만료되어도 남길 글";pending.enqueue();store.save(pending);String id=pending.request.getString("id");
            var model=new ReflectionModel(store,new NativeDeviceSignIn(target,wire,NativeDeviceSignIn.MONOTONIC),wire,worker,ui::add,()->{});
            model.restore();model.refresh();model.edit("아직 쓰고 있는 글");worker.one();ui.remove().run();
            assertTrue(logout.await(2,TimeUnit.SECONDS));server.check();
            assertNull(model.credentials);assertNull(store.loadCredentials());assertEquals("같은 계정으로 다시 연결해 주세요. 저장한 글은 남아 있어요.",model.error);
            assertEquals(id,store.load("A").request.getString("id"));assertEquals("아직 쓰고 있는 글",store.load("A").draft);
            assertEquals(List.of("/v1/me/reflection","/v1/auth/logout"),paths);assertTrue(worker.tasks.isEmpty());model.close();
        } finally {deadlines.shutdownNow();}
    }
    @Test public void actualJSONWireKeepsNumericRevisionAndRejectsRedirectsAndInvalidBodies() throws Exception {
        ScheduledExecutorService deadlines=Executors.newSingleThreadScheduledExecutor();List<String> paths=new ArrayList<>();
        TestHttpServer server=new TestHttpServer(e->{switch(e.path){
            case "/v1/me/reflection/turns":
                assertEquals("Bearer synthetic",e.headers.get("authorization"));JSONObject body=new JSONObject(new String(e.body,StandardCharsets.UTF_8));assertTrue(body.get("revision") instanceof Number);assertEquals(7,body.getLong("revision"));e.respond(200,"application/json",ReflectionStateTest.reply(8,new JSONArray(),null).toString().getBytes(StandardCharsets.UTF_8),"");break;
            case "/v1/me":paths.add("redirect");e.respond(302,"application/json","{}".getBytes(StandardCharsets.UTF_8),"Location: /stolen\r\n");break;
            case "/stolen":paths.add("stolen");e.respond(200,"application/json","{}".getBytes(StandardCharsets.UTF_8),"");break;
            case "/v1/auth/device/start":e.respond(200,"application/json",new byte[]{(byte)0xc3,0x28},"");break;
            default:throw new AssertionError("unexpected route");
        }});
        try{
            var target=NativeDeviceSignIn.Target.debugLoopback(true,server.url()+"/v1");var http=new DeviceSignInHttp(target,deadlines);
            var answer=http.call("/me/reflection/turns",Map.of("id","turn","text","hi","revision","7"),"synthetic",new NativeDeviceSignIn.Cancel());assertEquals(200,answer.status());assertTrue(answer.body().get("state") instanceof JSONObject);
            var redirect=http.call("/me",null,"synthetic",new NativeDeviceSignIn.Cancel());assertEquals(302,redirect.status());assertEquals(List.of("redirect"),paths);
            assertThrows(Exception.class,()->http.call("/auth/device/start",Map.of(),null,new NativeDeviceSignIn.Cancel()));assertThrows(Exception.class,()->http.call("/../stolen",null,"synthetic",new NativeDeviceSignIn.Cancel()));
        }finally{server.close();deadlines.shutdownNow();}
    }
    // TC-0113
    @Test public void tendenciesReadKeepsCodesAndNumbersAndPatchRefusesOtherFields() throws Exception {
        ScheduledExecutorService deadlines=Executors.newSingleThreadScheduledExecutor();AtomicInteger reads=new AtomicInteger();
        try(TestHttpServer server=new TestHttpServer(e->{
            assertEquals("/v1/me/tendencies",e.path);assertEquals("Bearer synthetic",e.headers.get("authorization"));
            if(reads.incrementAndGet()==1)e.respond(503,"application/json","{\"error\":\"tendencies_not_ready\"}".getBytes(StandardCharsets.UTF_8),"");
            else e.respond(200,"application/json","{\"length\":\"short\",\"tone\":\"warm\",\"question_ratio\":0.25,\"learning\":\"on\",\"note\":\"ignored\"}".getBytes(StandardCharsets.UTF_8),"");
        })) {
            var target=NativeDeviceSignIn.Target.debugLoopback(true,server.url()+"/v1");var http=new DeviceSignInHttp(target,deadlines);
            var notReady=http.tendencies("GET",null,"synthetic",new NativeDeviceSignIn.Cancel());
            assertEquals(503,notReady.status());assertEquals("tendencies_not_ready",notReady.body().get("error"));
            var read=http.tendencies("GET",null,"synthetic",new NativeDeviceSignIn.Cancel());
            assertEquals(200,read.status());assertEquals("short",read.body().get("length"));assertEquals(0.25,((Number)read.body().get("question_ratio")).doubleValue(),0.0001);assertFalse(read.body().containsKey("note"));
            assertThrows(Exception.class,()->http.tendencies("PATCH",Map.of("learning","off","text","내 말"),"synthetic",new NativeDeviceSignIn.Cancel()));
            assertThrows(Exception.class,()->http.tendencies("PATCH",Map.of(),"synthetic",new NativeDeviceSignIn.Cancel()));
            assertThrows(Exception.class,()->http.tendencies("DELETE",Map.of("learning","off"),"synthetic",new NativeDeviceSignIn.Cancel()));
            assertThrows(Exception.class,()->http.call("/me/tendencies",Map.of("learning","off"),"synthetic",new NativeDeviceSignIn.Cancel()));
            assertEquals(2,reads.get());
        } finally {deadlines.shutdownNow();}
    }
    @Test public void rotatedSessionMustBelongToOriginalAccountAndBeRevokedOnMismatch() throws Exception {
        List<String> calls=new ArrayList<>();NativeDeviceSignIn.Transport wire=(p,b,t,c)->{calls.add(p);if(p.equals("/auth/refresh"))return new NativeDeviceSignIn.Reply(200,Map.of("access_token","rotated","refresh_token","new-refresh","session_id","new-session","expires_in",3600));if(p.equals("/me"))return new NativeDeviceSignIn.Reply(200,Map.of("account_id","wrong-account","session_id","new-session","account_status","active"));return new NativeDeviceSignIn.Reply(200,Map.of("ok",true));};
        var auth=new NativeDeviceSignIn(NativeDeviceSignIn.Target.production(),wire,NativeDeviceSignIn.MONOTONIC);
        assertThrows(Exception.class,()->auth.refresh(new NativeDeviceSignIn.Credentials("account","session","access","refresh",0),new NativeDeviceSignIn.Cancel()));assertEquals(List.of("/auth/refresh","/me","/auth/logout"),calls);
    }
}
