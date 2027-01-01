// REQ-STUDIO-DOCTOR — an expired or rejected sign-in comes back with one tap from the check-up.
// Run: node --experimental-strip-types test/studio-doctor-login.smoke.mjs
// The real check-up (StudioDoctorHost.showList → runDoctor → fix) and the real AccountSession run against a fake
// Studio server; only `vscode` and the network are replaced.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { AccountSession } from "../src/accountSession.ts";

let fail = 0;
const t = async (name, fn) => { try { await fn(); console.log(`✅ ${name}`); } catch (e) { fail++; console.log(`❌ ${name}\n   ${e?.stack ?? e}`); } };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hps-doctor-login-"));

// The host file, bundled with a `vscode` that the test drives.
const out = path.join(tmp, "doctorHost.cjs");
await build({
  entryPoints: [fileURLToPath(new URL("../src/studioDoctorHost.ts", import.meta.url))], outfile: out, bundle: true, platform: "node", format: "cjs", logLevel: "silent",
  external: ["@anthropic-ai/claude-agent-sdk", "zod"],
  plugins: [{ name: "vscode-stub", setup(b) { b.onResolve({ filter: /^vscode$/ }, () => ({ path: "vscode", namespace: "stub" })); b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "module.exports=globalThis.__vscodeStub;", loader: "js" })); } }],
});

// A fake Studio server: /health always answers; /profile and /chat accept only the credential the world currently trusts.
const world = { good: new Set(), chats: [] };
const server = http.createServer((req, res) => {
  const auth = req.headers.authorization ?? "";
  const ok = [...world.good].some((tok) => auth === `Bearer ${tok}`);
  res.setHeader("content-type", "application/json");
  if (req.url === "/v1/health") { res.end("{}"); return; }
  if (req.url === "/v1/profile") { if (!ok) { res.statusCode = 401; res.end(JSON.stringify({ error: { code: "invalid" } })); return; } res.end(JSON.stringify({ trial: null, pass: null })); return; }
  if (req.url === "/v1/chat") { if (!ok) { res.statusCode = 401; res.end("{}"); return; } world.chats.push(auth); res.end(JSON.stringify({ answer: "안녕하세요" })); return; }
  res.statusCode = 404; res.end("{}");
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const proxyUrl = `http://127.0.0.1:${server.address().port}/v1`;

// The account service (device sign-in), in-process.
const SERVICE = "http://127.0.0.1:8793/v1", SITE = "http://localhost:3193";
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
function accountWorld(good = new Set()) {
  const w = { good, store: new Map(), calls: [], opened: [], revoked: false, approved: false, bundleN: 0, now: 1_000_000 };
  const secrets = { get: async (k) => w.store.get(k), store: async (k, v) => { w.store.set(k, v); }, delete: async (k) => { w.store.delete(k); } };
  const fetch = async (url, init = {}) => {
    const u = new URL(url); w.calls.push(u.pathname);
    if (u.pathname.endsWith("/device/start")) return reply(200, { device_code: "device-one", user_code: "HPDX-4K7Q", verification_uri_complete: SITE + "/studio/connect?code=HPDX-4K7Q", expires_in: 600, interval: 3 });
    if (u.pathname.endsWith("/device/poll")) {
      if (!w.approved) return reply(202, { status: "pending" });
      w.bundleN++; const token = `account-token-${w.bundleN}`; w.good.add(token);
      return reply(200, { access_token: token, refresh_token: `refresh-${w.bundleN}`, session_id: `session-${w.bundleN}`, expires_in: 3600 });
    }
    if (u.pathname.endsWith("/auth/logout")) return reply(200, { ok: true });
    if (w.revoked && new Headers(init.headers).get("authorization") === "Bearer account-token-1") return reply(401, { error: "session_revoked" });
    if (u.pathname.endsWith("/me")) return reply(200, { account: { id: "account-one", email: "invitee@example.test", display_name: "초대 계정" } });
    if (u.pathname.endsWith("/me/passes")) return reply(200, { passes: [] });
    throw new Error("Unexpected request " + u.pathname);
  };
  const client = new AccountSession({ service: SERVICE, site: SITE, secrets, label: "Test Studio", fetch, now: () => w.now, openBrowser: async (u) => { w.opened.push(u); return true; } });
  return { w, client };
}
// The world's `good` set is shared by the fake Studio server and the account service.
const { w: aw, client: accounts } = accountWorld(world.good);

// Drive the real check-up: the learner presses 진단하기, sees the list, taps the row that has a fix.
const vscodeCalls = { picks: [], info: [], panels: [], posted: [] };
const settings = { proxyUrl, siteBase: SITE, accountsEnabled: true, folders: [] };
// A start-page tab: what it is sent is recorded; nothing else happens.
const startTab = () => ({
  webview: { html: "", onDidReceiveMessage: () => ({ dispose() {} }), postMessage: async (m) => { vscodeCalls.posted.push(m); return true; }, asWebviewUri: (u) => u, cspSource: "" },
  onDidChangeViewState: () => ({ dispose() {} }), onDidDispose: () => ({ dispose() {} }), reveal() {}, dispose() {}, viewColumn: 1,
});
globalThis.__vscodeStub = {
  ProgressLocation: { Window: 10 },
  ConfigurationTarget: { Global: 1 },
  ViewColumn: { One: 1 },
  Uri: { parse: (s) => ({ toString: () => s }), file: (p) => ({ fsPath: p }), joinPath: (u, ...parts) => ({ fsPath: path.join(u.fsPath, ...parts) }) },
  env: { openExternal: async () => true, clipboard: { writeText: async () => undefined } },
  commands: { executeCommand: async () => undefined },
  workspace: {
    get workspaceFolders() { return settings.folders; },
    getConfiguration: () => ({ get: (key, dflt) => (key in settings ? settings[key] : dflt), update: async () => undefined }),
  },
  window: {
    createWebviewPanel: () => { const tab = startTab(); vscodeCalls.panels.push(tab); return tab; },
    withProgress: async (_o, fn) => fn(),
    showInformationMessage: async (m) => { vscodeCalls.info.push(m); },
    showQuickPick: async (items, opts) => { vscodeCalls.picks.push({ items, title: opts?.title }); return items.find((i) => i.fix === "reopen_signin"); },
  },
};
const { StudioDoctorHost } = createRequire(import.meta.url)(out);

let storedToken = "stale-token";
const tokenSlot = { current: () => storedToken };
const doctor = new StudioDoctorHost(
  { globalState: { get: () => undefined, update: async () => undefined }, extension: { packageJSON: { version: "0.0.0" } } },
  {
    workFolder: () => tmp, sdkRequired: () => false, classSeat: () => false, hasActiveStream: () => false, refreshProfile: async () => true, reseedSdk: async () => true,
    showNotice: async () => true,
    token: async () => tokenSlot.current(),
    reopenSignIn: () => accounts.reopenSignIn(),
  },
);

await t("a class seat whose profile is refused gets no Google line and no button; a personal seat keeps both", async () => {
  // A Studio server that answers a class before its start.
  const early = http.createServer((req, res) => { res.setHeader("content-type", "application/json"); if (req.url === "/v1/health") return res.end("{}"); res.statusCode = 403; res.end(JSON.stringify({ error: { type: "session_window", code: "opening_not_started", starts_at: "2099-01-24T01:00:00.000Z" } })); });
  await new Promise((r) => early.listen(0, "127.0.0.1", r));
  const before = settings.proxyUrl; settings.proxyUrl = `http://127.0.0.1:${early.address().port}/v1`;
  try {
    for (const classLogin of [true, false]) {
      const lines = [];
      const seat = new StudioDoctorHost({ globalState: { get: (_k, d) => d, update: async () => undefined }, extension: { packageJSON: { version: "0.0.0" } } }, {
        workFolder: () => tmp, sdkRequired: () => false, classSeat: () => false, classLogin: () => classLogin, hasActiveStream: () => false, refreshProfile: async () => true, reseedSdk: async () => true,
        showNotice: async (n) => { lines.push(n); return true; }, token: async () => "class-code", reopenSignIn: async () => true,
      });
      const r = await seat.autoRun(), login = r.checks.find((c) => c.id === "login");
      assert.equal(login.code, classLogin ? "class_not_now" : "login_rejected");
      assert.equal(JSON.stringify(lines).includes("Google"), lines.some((n) => n?.check === "login"));
      if (classLogin) assert.equal(lines.some((n) => n?.check === "login"), false); else assert.equal(login.fix, "reopen_signin");
      seat.dispose();
    }
  } finally { settings.proxyUrl = before; early.close(); }
});

// TC-0652
await t("test_tc_0652_signed_in_screen_with_rejected_session_checks_session_and_starts_google_signin_on_first_tap", async () => {
  // The screen is signedIn: the person signed in, the server trusts the session.
  aw.approved = true; world.good.add(storedToken);
  await accounts.start(); await accounts.poll(); await accounts.refreshView();
  assert.equal(accounts.view().status, "signedIn");
  // Then the server rejects the stored session while the screen still shows signedIn.
  aw.revoked = true; world.good.delete(storedToken); world.good.delete("account-token-1"); aw.approved = false;
  assert.equal(accounts.view().status, "signedIn");
  aw.calls.length = 0; aw.opened.length = 0;

  const result = await doctor.run();
  const login = result.checks.find((c) => c.id === "login");
  assert.deepEqual(login, { id: "login", status: "fail", code: "login_rejected", fix: "reopen_signin" });

  await doctor.showList();
  const login_row = vscodeCalls.picks.at(-1).items.find((i) => i.fix === "reopen_signin");
  assert.ok(login_row, "the list offers the reopen-sign-in row");
  assert.ok(!login_row.detail.includes("참여 코드") && !login_row.detail.includes("이용권"), login_row.detail);
  assert.match(login_row.detail, /Google/);
  assert.ok(aw.calls.some((p) => p.endsWith("/me")), "the session check ran on the first tap");
  assert.ok(aw.calls.some((p) => p.endsWith("/auth/device/start")), "Google sign-in started on the first tap");
  assert.equal(aw.opened.length, 1, "the browser opened once");
  assert.equal(accounts.view().status, "waiting");
});

await t("the automatic line of a broken tool: a class seat gets the teacher sentence and no button, another seat gets the fix", async () => {
  const broken = path.join(tmp, process.platform === "win32" ? "tool.cmd" : "tool"); fs.writeFileSync(broken, process.platform === "win32" ? "@exit /b 1" : "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  settings.sdkBinaryPath = broken;
  const lineFor = async (classSeat) => {
    const shown = [];
    const host = new StudioDoctorHost(
      { globalState: { get: () => undefined, update: async () => undefined }, extension: { packageJSON: { version: "0.0.0" } } },
      { workFolder: () => tmp, sdkRequired: () => false, classSeat: () => classSeat, hasActiveStream: () => false, refreshProfile: async () => true, reseedSdk: async () => true,
        showNotice: async (n) => { shown.push(n); return true; }, token: async () => undefined, reopenSignIn: async () => true },
    );
    await host.autoRun(); host.dispose();
    return shown;
  };
  try {
    const [inClass] = await lineFor(true), [alone] = await lineFor(false);
    assert.equal(inClass.check, "sdk"); assert.match(inClass.text, /선생님께/); assert.equal(inClass.fix, undefined);
    assert.equal(alone.check, "sdk"); assert.equal(alone.fix.id, "reseed_sdk");
  } finally { delete settings.sdkBinaryPath; }
});

await t("the line follows the seat: withdrawn with it, written again in the next seat's words, gone after an answer", async () => {
  const broken = path.join(tmp, process.platform === "win32" ? "tool2.cmd" : "tool2"); fs.writeFileSync(broken, process.platform === "win32" ? "@exit /b 1" : "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  settings.sdkBinaryPath = broken;
  const shown = []; let inClass = false;
  const host = new StudioDoctorHost(
    { globalState: { get: () => undefined, update: async () => undefined }, extension: { packageJSON: { version: "0.0.0" } } },
    { workFolder: () => tmp, sdkRequired: () => false, classSeat: () => inClass, hasActiveStream: () => false, refreshProfile: async () => true, reseedSdk: async () => true,
      showNotice: async (n) => { shown.push(n); return true; }, token: async () => undefined, reopenSignIn: async () => true },
  );
  try {
    host.withdrawLine(); host.syncSeat(); assert.equal(shown.length, 0, "no line, nothing to do");
    await host.autoRun(); assert.equal(shown.at(-1).fix.id, "reseed_sdk");
    host.syncSeat(); assert.equal(shown.length, 1, "the same kind of seat: the line stays as it is");
    const old = shown.at(-1).id;
    host.withdrawLine(); assert.equal(shown.at(-1), null, "the old seat's button is gone");
    inClass = true; await new Promise((r) => setTimeout(r, 2)); host.syncSeat();
    assert.match(shown.at(-1).text, /선생님께/); assert.equal(shown.at(-1).fix, undefined); assert.notEqual(shown.at(-1).id, old, "a late press on the old button fits nothing");
    inClass = false; host.syncSeat(); assert.equal(shown.at(-1).fix.id, "reseed_sdk", "an instructor recognised later gets the fix back");
    host.lineAnswered(); const n = shown.length; host.withdrawLine(); inClass = true; host.syncSeat(); assert.equal(shown.length, n, "an answered line does not come back");
  } finally { host.dispose(); delete settings.sdkBinaryPath; }
});

await t("who gets the class words: a learner on a seat the Service named a class, nobody else", () => {
  const src = fs.readFileSync(new URL("../src/chatPanelProvider.ts", import.meta.url), "utf8");
  const body = src.match(/private classLearnerSeat\(\): boolean \{([\s\S]*?)\n  \}/)?.[1]; assert.ok(body);
  const ask = (profile, closed = false) => new Function("ChatPanelProvider", body).call({ cachedProfile: profile }, { learnerClosed: () => closed });
  assert.equal(ask({ activity_kind: "classroom" }), true);
  assert.equal(ask({ activity_kind: "classroom" }, true), false, "instructor");
  for (const p of [null, {}, { activity_kind: "trial" }, { activity_kind: "personal" }, { activity_kind: "classroom", pass: {} }]) assert.equal(ask(p), false, JSON.stringify(p));
  for (const call of ["withdrawLine?.()", "syncSeat?.()", "lineAnswered?.()"]) assert.ok(src.includes(`this.doctor?.${call}`), call);
});

await t("a repair button is asked again at the press: a seat that became a class one repairs nothing", async () => {
  const src = fs.readFileSync(new URL("../src/chatPanelProvider.ts", import.meta.url), "utf8");
  const body = src.match(/case "doctorNoticeAnswer": \{([\s\S]*?)\n      \}\n/)?.[1]; assert.ok(body);
  const press = new Function("msg", `return (async () => {${body}\n})()`);
  const notice = { id: "d1", check: "sdk", text: "t", fix: { id: "reseed_sdk", label: "l" } };
  const go = async ({ shown = notice, next, during = () => {} }) => {
    const log = [], self = { doctorShown: shown, seat: null, ensureProfile: async () => { self.seat = next; during(self); }, classLearnerSeat: () => self.seat === "class", post: async () => true,
      doctor: { syncSeat: () => log.push("sync"), lineAnswered: () => log.push("answered"), fix: async (id) => log.push(id) } };
    await press.call(self, { id: "d1", fix: true }); return log;
  };
  assert.deepEqual(await go({ next: "class" }), ["sync"], "the seat is still being read and turns out to be a class one: no repair, the class words instead");
  assert.deepEqual(await go({ next: "own" }), ["answered", "reseed_sdk"]);
  assert.deepEqual(await go({ next: "own", during: (s) => { s.doctorShown = null; } }), [], "the line went away while the seat was read");
  assert.deepEqual(await go({ next: "class", shown: { ...notice, fix: { id: "reconnect", label: "l" } } }), ["answered", "reconnect"], "other fixes are not asked");
});

// The real Studio runtime for TC-0653: start page, activity connections (the SecretStorage read every chat turn
// uses), account session, check-up host and the proxy chat request, in one bundle against one fake Studio service.
const runtimeOut = path.join(tmp, "runtime.cjs");
await build({
  stdin: { contents: "export * from './src/startPage.ts';export * from './src/activityConnections.ts';export * from './src/accountSession.ts';export * from './src/studioDoctorHost.ts';export { proxyChat } from './src/proxyClient.ts';", resolveDir: fileURLToPath(new URL("..", import.meta.url)), loader: "ts" },
  outfile: runtimeOut, bundle: true, platform: "node", format: "cjs", logLevel: "silent",
  external: ["@anthropic-ai/claude-agent-sdk", "zod"],
  plugins: [{ name: "vscode-stub", setup(b) { b.onResolve({ filter: /^vscode$/ }, () => ({ path: "vscode", namespace: "stub" })); b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "module.exports=globalThis.__vscodeStub;", loader: "js" })); } }],
});
const runtime = createRequire(import.meta.url)(runtimeOut);

// The learner's whole path: signed in and chatting, the server refuses the credential, the check-up's one tap,
// Google sign-in in the browser, the next chat. `refuseAccount` false: only the activity (pass) token is refused
// while the account session itself is still accepted.
async function checkupSignInFix({ folder, refuseAccount }) {
  const root = path.join(tmp, folder); fs.mkdirSync(root);
  const profile = { activity_id: "b".repeat(64), activity_kind: "trial", profile_id: "adult", display_name: "초대 이용", workspace_root: root, pass: { request_limit: 100, requests_used: 1, expires_at: Date.now() + 30 * 86_400_000 }, ux: { coach: { naming_mode: "fixed", fallback_name: "Coach" } }, welcome: {}, series_index: 1, series_total: 1 };
  // The fake Studio service: account sessions, the invite grant ("super"), pass tokens, profile and chat.
  const svc = { accounts: new Set(["account-secret-1"]), passes: new Set(), sessionOf: new Map([["account-secret-1", "session-1"]]), approved: false, n: 1, passN: 0, opened: [], calls: [], chats: [] };
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const router = async (url, init = {}) => {
    const p = new URL(String(url)).pathname, auth = (new Headers(init.headers).get("authorization") ?? "").replace(/^Bearer /, "");
    svc.calls.push(p);
    if (p === "/v1/health") return json(200, {});
    if (p === "/v1/auth/device/start") return json(200, { device_code: "device-two", user_code: "HPDX-7M2P", verification_uri_complete: SITE + "/studio/connect?code=HPDX-7M2P", expires_in: 600, interval: 3 });
    if (p === "/v1/auth/device/poll") {
      if (!svc.approved) return json(202, { status: "pending" });
      svc.n++; const token = `account-secret-${svc.n}`; svc.accounts.add(token); svc.sessionOf.set(token, `session-${svc.n}`);
      return json(200, { access_token: token, refresh_token: `refresh-${svc.n}`, session_id: `session-${svc.n}`, expires_in: 3600 });
    }
    if (p === "/v1/auth/logout") return json(200, { ok: true });
    if (p.startsWith("/v1/me")) {
      if (!svc.accounts.has(auth)) return json(401, { error: "session_revoked" });
      if (p === "/v1/me") return json(200, { account: { id: "acc_invited", email: "invitee@example.test", display_name: "초대 계정" }, session_id: svc.sessionOf.get(auth) });
      if (p === "/v1/me/passes") return json(200, { passes: [{ id: "super", product_name: "초대 이용", status: "active", requests_used: 1, requests_limit: 100, requests_remaining: 99, amount: 0 }] });
      if (p === "/v1/me/passes/super/activate") { svc.passN++; const token = `pass-${svc.sessionOf.get(auth)}-${svc.passN}`; svc.passes.add(token); return json(200, { access_token: token, expires_in: 3600 }); }
    }
    if (p === "/v1/profile") return svc.passes.has(auth) ? json(200, profile) : json(401, { error: { code: "invalid" } });
    if (p === "/v1/activity") return svc.passes.has(auth) ? json(200, { activity_id: profile.activity_id }) : json(401, { error: { code: "invalid" } });
    if (p === "/v1/chat/completions") {
      if (!svc.passes.has(auth)) return json(401, { error: { code: "invalid" } });
      svc.chats.push(auth);
      return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: "안녕하세요" } }] })}\n\ndata: [DONE]\n\n`, { status: 200, headers: { "content-type": "text/event-stream" } });
    }
    throw new Error("Unexpected request " + p);
  };
  const realFetch = globalThis.fetch;
  globalThis.fetch = router;
  const saved = { ...settings };
  Object.assign(settings, { proxyUrl: SERVICE, siteBase: SITE, folders: [{ name: "invited-work", uri: { fsPath: root } }] });
  let session;
  try {
    const secrets = new Map(), workspace = new Map(), global = new Map();
    const ctx = {
      globalStorageUri: { fsPath: path.join(tmp, "storage") }, extensionUri: { fsPath: tmp }, extension: { packageJSON: { version: "0.0.0" } }, subscriptions: [],
      workspaceState: { keys: () => [...workspace.keys()], get: (k, d) => workspace.get(k) ?? d, update: async (k, v) => { workspace.set(k, v); } },
      globalState: { keys: () => [...global.keys()], get: (k, d) => global.get(k) ?? d, update: async (k, v) => { global.set(k, v); } },
      secrets: { keys: async () => [...secrets.keys()], get: async (k) => secrets.get(k), store: async (k, v) => { secrets.set(k, v); }, delete: async (k) => { secrets.delete(k); } },
    };
    const connections = new runtime.ActivityConnections(ctx, () => settings.proxyUrl, () => root, async () => profile), scoped = connections.wrap();
    let page;
    // As extension.ts wires it: a forgotten session ends its activity connection; a finished device sign-in continues on the start page.
    session = new runtime.AccountSession({
      service: SERVICE, site: SITE, secrets: scoped.secrets, label: "Test Studio", fetch: router, now: () => 1_000_000,
      openBrowser: async (u) => { svc.opened.push(u); return true; },
      signedIn: async () => { await page.finishAccountSignIn(); },
      invalidated: async (id) => { await connections.forgetAccount(id); },
    });
    connections.accountToken = (b) => session.resolvePass(b);
    const chat = { ensureProfile: async () => (connections.current ? profile : null), profileFailure: () => null, coachDisplayName: () => "Coach", coachNameIsChosen: () => true, hasActiveStream: () => false, setConnectionChanging: async () => {}, invalidateProfile() {}, refreshConfig() {}, openInEditor: async () => {}, renderHtml: () => "<html></html>" };
    const posted = vscodeCalls.posted;
    page = new runtime.StartPage(scoped, chat, async (_p, commit) => { await commit(root); return false; }, undefined, session);
    await page.show();
    // As chatPanelProvider wires the check-up: the work folder, the activity token every turn reads, and the start page's sign-in.
    const checkup = new runtime.StudioDoctorHost(
      { globalState: ctx.globalState, extension: ctx.extension },
      { workFolder: () => root, sdkRequired: () => false, classSeat: () => false, hasActiveStream: () => false, refreshProfile: async () => true, reseedSdk: async () => true, showNotice: async () => true,
        token: () => scoped.secrets.get("hypeproofChat.workshopToken"),
        reopenSignIn: async () => { await page.reopenSignInFromCheckup(); return true; } },
    );
    const ask = async (text) => {
      let answer = "";
      await runtime.proxyChat({ proxyUrl: settings.proxyUrl, model: "test-model", token: await scoped.secrets.get("hypeproofChat.workshopToken"), history: [], userText: text, signal: AbortSignal.timeout(5000), onDelta: (d) => { answer += d; } });
      return answer;
    };

    // Existing data: the invited account is signed in and works in its granted activity, with the learner's file in the folder.
    secrets.set(runtime.ACCOUNT_SECRET_KEY, JSON.stringify({ service: SERVICE, accessToken: "account-secret-1", refreshToken: "refresh-1", sessionId: "session-1", expiresAt: 1_000_000 + 3_600_000 }));
    await session.refreshView();
    assert.equal(session.view().status, "signedIn");
    await page.handle({ type: "accountActivate", passId: "super" });
    assert.equal(connections.current?.accountPass?.sessionId, "session-1");
    fs.writeFileSync(path.join(root, "learner.txt"), "my work");
    assert.equal(await ask("첫 질문"), "안녕하세요");

    // The server rejects the pass (and, in the first case, the session too) while the screen still shows signedIn.
    if (refuseAccount) svc.accounts.clear();
    svc.passes.clear();
    assert.equal(session.view().status, "signedIn");
    await assert.rejects(ask("거절된 질문"), "the rejected credential is refused before the fix");

    // The check-up: login_rejected with one reopen-sign-in row; the learner taps it.
    const result = await checkup.run();
    assert.deepEqual(result.checks.find((c) => c.id === "login"), { id: "login", status: "fail", code: "login_rejected", fix: "reopen_signin" });
    svc.calls.length = 0;
    const tabsBefore = vscodeCalls.panels.length;
    await checkup.showList();
    assert.equal(vscodeCalls.panels.length, tabsBefore + 1, "the start page opens to show the sign-in wait");
    const row = vscodeCalls.picks.at(-1).items.find((i) => i.fix === "reopen_signin");
    assert.ok(row && !row.detail.includes("참여 코드") && !row.detail.includes("이용권"), row?.detail);
    assert.ok(svc.calls.includes("/v1/me") && svc.calls.includes("/v1/auth/device/start"), "the first tap checked the session and started Google sign-in");
    assert.equal(svc.opened.length, 1, "the browser opened once");
    assert.equal(session.view().status, "waiting");
    assert.equal(connections.current, undefined, "the rejected session's activity connection is gone");
    if (!refuseAccount) assert.ok(svc.calls.includes("/v1/auth/logout"), "the still-accepted session with the refused pass is ended");

    // The learner finishes Google sign-in in the browser; Studio's poll picks it up.
    svc.approved = true;
    await session.poll();
    assert.equal(session.view().status, "signedIn");
    assert.equal(connections.current?.accountPass?.passId, "super", "the invite grant is entered again with no code");
    assert.equal(connections.current?.accountPass?.sessionId, "session-2");
    assert.equal(fs.realpathSync(connections.current.workspace), fs.realpathSync(root), "same work folder, no reinstall");
    assert.equal(fs.readFileSync(path.join(root, "learner.txt"), "utf8"), "my work");
    assert.ok(!posted.some((m) => JSON.stringify(m).includes("account-secret") || JSON.stringify(m).includes("pass-session")), "no credential reaches the screen");

    // The next chat request, through the same token read and request every proxy turn uses, is answered.
    const chatsBefore = svc.chats.length;
    assert.equal(await ask("다음 질문"), "안녕하세요");
    assert.equal(svc.chats.length, chatsBefore + 1);
    assert.match(svc.chats.at(-1), /^pass-session-2-/, "answered on the new session's grant");
    assert.equal((await checkup.run()).checks.find((c) => c.id === "login").code, "login_ok");
  } finally {
    session?.dispose(); globalThis.fetch = realFetch; Object.assign(settings, saved);
  }
}

// TC-0653
await t("test_tc_0653_next_chat_request_is_answered_after_the_checkup_signin_fix", () => checkupSignInFix({ folder: "invited-work", refuseAccount: true }));

// TC-0653
await t("test_tc_0653_next_chat_is_answered_after_the_fix_when_only_the_activity_token_was_refused", () => checkupSignInFix({ folder: "invited-work-pass", refuseAccount: false }));

await t("a sign-in cancelled after the fix started is not completed by a late approval", async () => {
  const { w, client } = accountWorld();
  await client.start(); w.approved = true;
  client.cancel(); await client.poll();
  assert.notEqual(client.view().status, "signedIn");
  assert.equal(w.store.size, 0, "no session is installed from a cancelled sign-in");
  client.dispose();
});

accounts.dispose(); server.close(); fs.rmSync(tmp, { recursive: true, force: true });
if (fail) { console.log(`\n${fail} failed`); process.exit(1); }
console.log("\nPASS studio-doctor-login");
