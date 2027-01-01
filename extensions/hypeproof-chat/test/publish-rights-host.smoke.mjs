// REQ-STUDIO-PUBLISH-RIGHTS — the one publishing decision through the REAL ChatPanelProvider (constructed, bundled with
// esbuild), its own profile loading and its own PublishSession. Only VS Code I/O, the sign-in token and the network are
// replaced; what GET /profile answers is the input. Removing the port wiring in the provider or any of the checks in the session fails here.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const require = createRequire(import.meta.url);
const ext = fileURLToPath(new URL("..", import.meta.url));
const bundle = await build({
  stdin: { contents: "export { ChatPanelProvider } from './src/chatPanelProvider.ts'; export * from './src/publishRights.ts'; export { PublishSession } from './src/publishSession.ts'; export { TEST_LINKS_OFF } from './src/galleryPublish.ts';", resolveDir: ext, loader: "ts" },
  bundle: true, platform: "node", format: "cjs", external: ["vscode"], write: false, logLevel: "error",
});
const inert = { get: (t, k) => (k in t ? t[k] : typeof k === "symbol" ? undefined : new Proxy(function () {}, inert)), apply: () => new Proxy(function () {}, inert), construct: () => new Proxy({}, inert) };
const clipboard = [];
let served = null; // what the Service answers for the seat's profile; null = the sign-in is refused
const vscode = new Proxy({
  window: { createOutputChannel: () => ({ appendLine() {} }), tabGroups: { all: [] }, onDidCloseBrowserTab: () => ({ dispose() {} }) },
  workspace: { getConfiguration: () => ({ get: (_k, fallback) => fallback }), workspaceFolders: [] },
  env: { clipboard: { writeText: async (t) => { clipboard.push(t); } } },
  Uri: { joinPath: () => ({ fsPath: "/ext" }), file: (p) => ({ fsPath: p }) },
  commands: { executeCommand: async () => undefined, registerCommand: () => ({ dispose() {} }) },
  EventEmitter: class { event = () => ({ dispose() {} }); fire() {} dispose() {} },
}, inert);
const unref = (fn) => (...a) => { const t = fn(...a); t?.unref?.(); return t; };
const mod = { exports: {} };
vm.runInNewContext(bundle.outputFiles[0].text, {
  module: mod, exports: mod.exports, require: (id) => (id === "vscode" ? vscode : require(id)), console, Buffer, process,
  setTimeout: unref(setTimeout), clearTimeout, setInterval: unref(setInterval), clearInterval, AbortSignal, AbortController,
  URL, TextEncoder, TextDecoder, Response, fetch: async (url) => {
    if (!String(url).endsWith("/v1/profile")) throw new Error(`no network in this test: ${url}`);
    return served ? new Response(JSON.stringify(served), { status: 200 }) : new Response(JSON.stringify({ error: { code: "expired" } }), { status: 401 });
  }, crypto: globalThis.crypto, structuredClone, performance,
});
const { ChatPanelProvider, PublishSession, newLinkRefusal, TEST_LINKS_OFF, PUBLISH_MINOR_REFUSAL, PUBLISH_RIGHTS_UNKNOWN, PUBLISH_RIGHTS_UNREAD, PUBLISH_SCOPE_CHANGED } = mod.exports;
const memento = () => ({ get: () => undefined, update: async () => {}, keys: () => [] });
const context = {
  subscriptions: [], extensionUri: { fsPath: "/ext" }, extensionPath: "/ext", extension: { packageJSON: {} },
  globalState: memento(), workspaceState: memento(), globalStorageUri: { fsPath: "/tmp/hps-none" }, storageUri: { fsPath: "/tmp/hps-none" },
  secrets: { get: async (k) => (/workshopToken/.test(k) ? "tok" : undefined), store: async () => {}, delete: async () => {}, onDidChange: () => ({ dispose() {} }) },
};

const ADULT = { game: { template_tier: "website" }, curriculum_runtime: { enabled: true }, minor_cohort: false };
const YOUNG = { ...ADULT, minor_cohort: true };
const { minor_cohort: _omitted, ...UNSTATED } = ADULT;
const PERSONAL = { ...ADULT, activity_kind: "personal" }, PASS = { ...ADULT, activity_kind: "trial", pass: { request_limit: 10, requests_used: 1 } };

const LINKS = (test_links) => ({ ...ADULT, curriculum_runtime: { enabled: true, test_links } });

const DAY = 86_400_000;
const service = () => ({
  project: { id: "p", title: "page", members: ["a"] }, test_origin: "https://test.invalid",
  versions: [{ id: "v1", files: [{ path: "index.html", bytes: 4 }] }], hypotheses: [],
  experiments: [{ id: "e1", week: 1, question: "q", method: "task_test", success_criteria: ["c"], product_version_id: "v1", status: "running" }],
  links: [{ id: "a", experiment_id: "e1", channel: null, state: "live", expires_at: Date.now() + DAY, share_url: "https://test.invalid/l/a/" }],
});
const page = fs.mkdtempSync(path.join(os.tmpdir(), "hps-rights-")); fs.writeFileSync(path.join(page, "index.html"), "<h1>내 화면</h1>");
let refuse = null, requests = [], posted = [], atConfirm = () => {}, atSent = async () => {}, atRead = async () => {}, atToken = async () => {}, offline = false, projectId = "p", account = "s";
const provider = new ChatPanelProvider(context, { setLabels() {} }, {});
Object.assign(provider, { post: async (m) => { posted.push(m); return true; }, postPageNotice() {}, postDenialNotice: async () => {} });
// The provider's own session keeps its own `switchOn` and `newLinkRefusal`; only the outside world is scripted.
Object.assign(provider.publishSession.ports, {
  token: async () => { await atToken(); return "tok"; }, base: () => "https://api.invalid/v1/curriculum", scopeKey: () => account, root: () => page, entry: () => "index.html", previewVisitor: async () => true,
  projectId: () => projectId, setProjectId: async (id) => { projectId = id; }, events: async () => [], qr: () => "data:,",
  publishNotice: { acknowledged: () => true, record: async () => true },
  statsChanged() {}, // the background count read would draw the panel again at any moment
  confirmOutbound: async () => { await atConfirm(); return true; },
  fetchImpl: async (url, init) => {
    const method = init?.method ?? "GET"; requests.push(`${method} ${new URL(String(url)).pathname}`);
    if (offline) throw new Error("offline");
    if (method !== "GET") await atSent(sent().length);
    else await atRead();
    if (refuse && method !== "GET") return new Response(JSON.stringify(refuse.body), { status: refuse.status });
    if (/\/projects$/.test(String(url)) && method === "POST") return new Response(JSON.stringify({ project: { id: "p" } }), { status: 200 });
    if (method === "GET") return new Response(JSON.stringify(service()), { status: 200 });
    if (/\/experiments$/.test(String(url))) return new Response(JSON.stringify({ experiment: { id: "e2" } }), { status: 200 });
    return new Response(JSON.stringify({ share_url: "https://test.invalid/l/new/", test_origin: "https://test.invalid" }), { status: 200 });
  },
});
const sent = () => requests.filter((r) => !r.startsWith("GET"));
// The seat's profile, read again from the Service through the provider's own loading.
const seat = async (profile) => { served = profile; await provider.ensureProfile(true); };
const act = async (profile, msg, confirm = () => {}) => {
  await seat(profile); atConfirm = confirm; requests = []; posted = []; clipboard.length = 0;
  provider.publishReadGate.open(); // the panel is open; a closed one draws nothing
  await provider.handleMessage(msg);
  return posted.filter((m) => m.type === "publishState").at(-1);
};
const LINK = { type: "publishLink", experimentId: "e1", expiresInDays: 3 };
const SUBMIT = { type: "publishSubmit", form: { expires_in_days: 3, question: "q", method: "task_test", success_criteria: ["c"] } };
let n = 0; const ok = (name) => { n++; console.log(`  ok   ${name}`); };

for (const [name, profile, expected] of [
  ["adult", ADULT, null], ["minor cohort", YOUNG, PUBLISH_MINOR_REFUSAL], ["child seat", { ...ADULT, child_profile: true }, PUBLISH_MINOR_REFUSAL],
  ["children's tier", { ...ADULT, game: { template_tier: "kids-quest" } }, PUBLISH_MINOR_REFUSAL],
  ["age not stated", UNSTATED, PUBLISH_RIGHTS_UNKNOWN], ["age not a boolean", { ...ADULT, minor_cohort: "no" }, PUBLISH_RIGHTS_UNKNOWN],
  ["no profile", null, PUBLISH_RIGHTS_UNREAD],
  ["links off", LINKS(false), TEST_LINKS_OFF], ["links on", LINKS(true), null], ["older Service", LINKS(undefined), null],
  ["links on never opens a minors' class", { ...LINKS(true), minor_cohort: true }, PUBLISH_MINOR_REFUSAL],
]) assert.equal(newLinkRefusal(profile), expected, name);
ok("R1 the decision: only a profile that states an adult cohort may; unknown is a no");

let state = await act(ADULT, LINK);
assert.deepEqual(sent(), ["POST /v1/curriculum/experiments/e1/links"], "control: an adult seat still makes a link");
assert.equal(state.shareUrl, "https://test.invalid/l/new/");
assert.equal(state.view.new_link_refusal, null);
for (const [name, profile] of [["class", ADULT], ["own account", PERSONAL], ["pass", PASS]]) {
  state = await act(profile, SUBMIT);
  assert.equal(state.error, undefined, `${name}: ${state.error}`);
  assert.equal(sent().at(-1), "POST /v1/curriculum/experiments/e2/links", `${name}: a first publication ends with its link`);
  assert.equal(state.shareUrl, "https://test.invalid/l/new/", name);
}
ok("R2 control: an adult in a class, on an own account and on a pass publishes and adds links as before");

for (const [profile, refusal] of [[YOUNG, PUBLISH_MINOR_REFUSAL], [LINKS(false), TEST_LINKS_OFF], [UNSTATED, PUBLISH_RIGHTS_UNKNOWN], [null, PUBLISH_RIGHTS_UNREAD]]) {
  for (const msg of [LINK, SUBMIT]) {
    state = await act(profile, msg);
    assert.deepEqual(sent(), [], `${msg.type}: nothing sent`);
    if (refusal) assert.equal(state.error, refusal, msg.type); else assert.ok(!state?.shareUrl, "a refused sign-in gives no link");
  }
  state = await act(profile, { type: "publishCopy", versionId: "v1" });
  assert.deepEqual(clipboard, []); if (refusal) assert.equal(state.error, refusal);
}
await act(ADULT, { type: "publishCopy", versionId: "v1" });
assert.deepEqual(clipboard, ["https://test.invalid/l/a/"], "control: an adult seat copies its live link");
ok("R3 a message posted without the screen is refused on the host: submit, link and copy");

for (const msg of [LINK, SUBMIT]) for (const next of [YOUNG, null]) {
  state = await act(ADULT, msg, () => seat(next));
  assert.deepEqual(sent(), [], `${msg.type}: the seat changed while the last question was open`);
  assert.ok(!state?.shareUrl, msg.type);
}
ok("R4 the decision is asked again right before sending");

state = await act(YOUNG, { type: "publishOpen" });
assert.equal(state.view.available, true);
assert.equal(state.view.new_link_refusal, PUBLISH_MINOR_REFUSAL);
assert.equal(state.view.experiments[0].links[0].state, "live", "the existing link stays visible");
await act(YOUNG, { type: "publishRevoke", linkId: "a" });
assert.equal(sent().length, 1, "and can be switched off");
state = await act(LINKS(false), { type: "publishOpen" });
assert.equal(state.view.new_link_refusal, TEST_LINKS_OFF);
assert.equal(state.view.experiments[0].links[0].state, "live");
await act(LINKS(false), { type: "publishRevoke", linkId: "a" });
assert.equal(sent().length, 1, "links off: an existing link can still be switched off");
refuse = { status: 403, body: { error: { code: "test_links_off", message: "x" } } };
state = await act(ADULT, LINK); refuse = null;
assert.equal(state.error, TEST_LINKS_OFF, "the Service's own refusal has the same words");
ok("R5 existing links stay visible and can be switched off");

// Every sending request of a first publication, with and without a project: the seat changes right after one, the next is not sent.
for (const start of [undefined, "p"]) {
  projectId = start; atSent = async () => {};
  state = await act(ADULT, SUBMIT); const whole = sent();
  assert.equal(state.shareUrl, "https://test.invalid/l/new/", String(state.error));
  assert.equal(whole.includes("POST /v1/curriculum/projects"), !start); assert.ok(whole.length >= (start ? 3 : 4), String(whole));
  for (let k = 1; k < whole.length; k++) for (const next of [YOUNG, null]) {
    projectId = start; atSent = async (i) => { if (i === k) await seat(next); };
    state = await act(ADULT, SUBMIT);
    assert.deepEqual(sent(), whole.slice(0, k), `the seat changed after ${whole[k - 1]}`);
    assert.ok(!state?.shareUrl);
  }
}
projectId = "p"; atSent = async () => {};
ok("R7 each sending request asks again: a seat that changes on the way sends nothing more");

await act(ADULT, { type: "publishOpen" }); posted = [];
await seat(YOUNG); for (let i = 0; i < 40 && !posted.some((m) => m.type === "publishState"); i++) await new Promise((r) => setTimeout(r, 5));
assert.equal(posted.filter((m) => m.type === "publishState").at(-1)?.view.new_link_refusal, PUBLISH_MINOR_REFUSAL, "the open panel is drawn again");
await act(ADULT, { type: "publishOpen" }); provider.publishReadGate.close(); await seat(YOUNG); provider.publishReadGate.open();
offline = true; posted = []; await provider.handleMessage({ type: "publishRefresh" }); offline = false;
state = posted.filter((m) => m.type === "publishState").at(-1);
assert.equal(state.view.read_failed, true); assert.equal(state.view.experiments.length, 1, "the old rows stay");
assert.equal(state.view.new_link_refusal, PUBLISH_MINOR_REFUSAL, "under the decision of now");
ok("R8 an open panel and an old reading follow the seat's present decision");

// Off, then allowed while the sharing read fails, then off again: the panel is compared with what it was last given, not with the last good read.
const drawn = () => posted.filter((m) => m.type === "publishState");
const until = async (count) => { for (let i = 0; i < 40 && drawn().length < count; i++) await new Promise((r) => setTimeout(r, 5)); return drawn().at(-1); };
await act(LINKS(false), { type: "publishOpen" });
assert.equal(drawn().at(-1).view.new_link_refusal, TEST_LINKS_OFF);
posted = []; offline = true; await seat(ADULT); state = await until(1); offline = false;
assert.equal(state.view.read_failed, true); assert.equal(state.view.new_link_refusal, null, "the old rows are drawn as allowed");
posted = []; await seat(LINKS(false)); state = await until(1);
assert.equal(state?.view.new_link_refusal, TEST_LINKS_OFF, "off again: the panel is drawn again");
assert.equal(state.view.experiments[0].links[0].state, "live", "the link stays in the list and can be switched off");
await act(LINKS(false), { type: "publishRevoke", linkId: "a" }); assert.equal(sent().length, 1);
posted = []; await seat(LINKS(false)); await new Promise((r) => setTimeout(r, 30));
assert.equal(drawn().length, 0, "the same decision draws nothing again");
ok("R11 off, allowed with a failed read, off: the open panel ends under the present decision");

for (const next of [YOUNG, LINKS(false), null]) {
  await act(ADULT, { type: "publishOpen" }); // the seat is drawn as allowed, so no redraw takes the hooks below
  // The last thing awaited before the copy is the sign-in, after the link was read again.
  atRead = async () => { atToken = async () => { atToken = async () => {}; await seat(next); }; };
  await act(ADULT, { type: "publishCopy", versionId: "v1" }); atRead = async () => {}; atToken = async () => {};
  const after = await until(1); // a redraw for the changed seat may take the place of the action's own drawing
  assert.deepEqual(clipboard, [], "the seat changed after the link was read again: nothing is copied");
  if (next) assert.equal(after?.view.new_link_refusal, newLinkRefusal(next), "and the panel says why");
}
ok("R9 the decision is asked again right before the copy");

// Another drawing starts while the action's own last one is read, and replaces it: what the action has to say goes with it.
const again = () => { void provider.handleMessage({ type: "publishRefresh" }); };
for (const [name, msg, overtake, refusal, says] of [
  ["a refused copy", { type: "publishCopy", versionId: "none" }, () => seat(YOUNG), PUBLISH_MINOR_REFUSAL, (m) => assert.ok(m.error, "its reason is shown")],
  ["a new link", LINK, again, null, (m) => assert.equal(m.shareUrl, "https://test.invalid/l/new/", "it is shown")],
  ["a new link, the seat may make none by now", LINK, () => seat(YOUNG), PUBLISH_MINOR_REFUSAL, (m) => assert.equal(m.shareUrl, undefined, "a refused seat is not handed the address")],
  ["a new link, another account by now", LINK, () => { account = "s2"; again(); }, null, (m) => assert.equal(m.shareUrl, undefined, "another account is not shown the address")],
  ["a refused copy, another account by now", { type: "publishCopy", versionId: "none" }, () => { account = "s2"; again(); }, null, (m) => assert.equal(m.error, PUBLISH_SCOPE_CHANGED, "a fixed sentence: a reason can name a file")],
]) {
  await act(ADULT, { type: "publishOpen" }); // the seat is drawn as allowed, so no redraw is under way
  requests = []; posted = [];
  let overtaken = false;
  atRead = async () => {
    const reads = requests.filter((r) => r === "GET /v1/curriculum/projects/p").length; // not the counts read in the background
    if (overtaken || (msg === LINK ? !sent().length : reads !== 2)) return;
    overtaken = true; await overtake();
  };
  await provider.handleMessage(msg); await until(1); atRead = async () => {};
  assert.ok(overtaken, `${name}: control, the last read was overtaken`);
  assert.equal(drawn().length, 1, `${name}: one drawing`);
  assert.equal(drawn()[0].view.new_link_refusal, refusal, name); says(drawn()[0]);
  posted = []; await provider.handleMessage({ type: "publishRefresh" });
  assert.ok(!drawn()[0].error && !drawn()[0].shareUrl, `${name}: said once`);
  account = "s";
}
// The account changes while the last sending request is on its way: the action belongs to the account that began it.
for (const msg of [LINK, SUBMIT]) {
  await act(ADULT, { type: "publishOpen" }); requests = []; posted = [];
  let changed = false;
  atSent = async () => { if (/\/links$/.test(sent().at(-1))) { changed = true; account = "s2"; } };
  await provider.handleMessage(msg); await until(1); atSent = async () => {};
  assert.ok(changed, `${msg.type}: control, the account changed during the link request`);
  assert.equal(drawn().at(-1).view.new_link_refusal, null);
  assert.ok(!drawn().some((m) => m.shareUrl), `${msg.type}: the next account is not shown the address`);
  account = "s";
}
ok("R12 a redraw that overtakes an action's drawing says its reason, and its link where the seat may have it");

// The profile of this seat has not arrived when the button is pressed. (An arriving profile may draw the panel once more, so the requests are read, not the last drawing.)
for (const [profile, expected] of [[ADULT, ["POST /v1/curriculum/experiments/e1/links"]], [YOUNG, []]]) {
  served = profile; provider.cachedProfile = null; provider.profileFetchPromise = null; requests = []; posted = [];
  await provider.handleMessage(LINK);
  assert.deepEqual(sent(), expected);
  assert.ok(!posted.some((m) => m.error === PUBLISH_RIGHTS_UNREAD), "it is waited for, not refused as unread");
}
ok("R10 before the profile is loaded the panel waits for it and then follows it");

const ports = { ...provider.publishSession.ports }; delete ports.newLinkRefusal;
await seat(ADULT); requests = [];
assert.deepEqual({ ...await new PublishSession(ports).link("e1", { expires_in_days: 3 }) }, { ok: false, message: PUBLISH_RIGHTS_UNKNOWN });
assert.deepEqual(sent(), []);
ok("R6 a session without the decision wired refuses");
console.log(`PASS publish rights host: ${n} groups`);
fs.rmSync(page, { recursive: true, force: true });
process.exit(0);
