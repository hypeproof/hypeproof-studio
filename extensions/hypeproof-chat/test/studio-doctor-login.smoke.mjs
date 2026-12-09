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
const vscodeCalls = { picks: [], info: [] };
globalThis.__vscodeStub = {
  ProgressLocation: { Window: 10 },
  Uri: { parse: (s) => ({ toString: () => s }), file: (p) => ({ fsPath: p }) },
  env: { openExternal: async () => true },
  commands: { executeCommand: async () => undefined },
  workspace: { getConfiguration: () => ({ get: (key, dflt) => (key === "proxyUrl" ? proxyUrl : dflt) }) },
  window: {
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
    workFolder: () => tmp, sdkRequired: () => false, hasActiveStream: () => false, refreshProfile: async () => true, reseedSdk: async () => true,
    showNotice: async () => true,
    token: async () => tokenSlot.current(),
    reopenSignIn: () => accounts.reopenSignIn(),
  },
);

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

// TC-0653
await t("test_tc_0653_next_chat_request_is_answered_after_the_checkup_signin_fix", async () => {
  // The learner finishes Google sign-in in the browser.
  aw.approved = true; await accounts.poll();
  assert.equal(accounts.view().status, "signedIn");
  const token = await accounts.accessToken();
  assert.equal(token, "account-token-2");
  // The check-up now reads the new credential; the next chat request is answered with no reinstall and no code.
  storedToken = token;
  const again = await doctor.run();
  assert.equal(again.checks.find((c) => c.id === "login").code, "login_ok");
  const res = await fetch(`${proxyUrl}/chat`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: "{}" });
  assert.equal(res.status, 200); assert.equal((await res.json()).answer, "안녕하세요");
  assert.equal(world.chats.length, 1);
  // The old, rejected credential is still refused.
  assert.equal((await fetch(`${proxyUrl}/chat`, { method: "POST", headers: { authorization: "Bearer stale-token" }, body: "{}" })).status, 401);
});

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
