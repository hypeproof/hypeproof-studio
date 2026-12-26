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
const { ChatPanelProvider, PublishSession, newLinkRefusal, TEST_LINKS_OFF, PUBLISH_MINOR_REFUSAL, PUBLISH_RIGHTS_UNKNOWN, PUBLISH_RIGHTS_UNREAD } = mod.exports;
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
let refuse = null, requests = [], posted = [], atConfirm = () => {}, atSent = async () => {}, atRead = async () => {}, atToken = async () => {}, offline = false, projectId = "p";
const provider = new ChatPanelProvider(context, { setLabels() {} }, {});
provider.liveServer = { currentUrl: () => undefined, currentRoot: () => undefined };
Object.assign(provider, { post: async (m) => { posted.push(m); return true; }, postPageNotice() {}, postDenialNotice: async () => {} });
const own = { root: provider.publishSession.ports.root, entry: provider.publishSession.ports.entry };
const world = { liveServer: provider.liveServer, coachBrowserTabs: provider.coachBrowserTabs, annotationScope: provider.annotationScope, resolveCoachCwd: provider.resolveCoachCwd, liveProcessKey: provider.liveProcessKey };
// The provider's own session keeps its own `switchOn` and `newLinkRefusal`; only the outside world is scripted.
const ownTarget = provider.publishSession.ports.target; // back in place for the page cases below
Object.assign(provider.publishSession.ports, {
  target: () => ({ key: "fixture", page: "index.html" }),
  token: async () => { await atToken(); return "tok"; }, base: () => "https://api.invalid/v1/curriculum", scopeKey: () => "s", root: () => page, entry: () => "index.html", previewVisitor: async () => true,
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
  // A form is filled in for the page its panel shows; the cases about another page set their own.
  if (msg.type === "publishSubmit" && !("target" in msg.form)) msg = { ...msg, form: { ...msg.form, target: provider.publishSession.ports.target()?.key } };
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

// REQ-STUDIO-SHARE-FROM-PREVIEW, with the provider's own `target` and page choice.
provider.publishSession.ports.target = ownTarget;
const BASE = "http://127.0.0.1:43299/", tab = (path, title = path) => ({ url: BASE + path, title });
const demo = tab("demo.html"), index = tab("index.html"), other = { url: "http://127.0.0.1:3000/x.html", title: "x" };
let tabs = [demo], task = "a:1", folder = "/w";
Object.assign(provider, { coachBrowserTabs: () => tabs, annotationScope: () => task, resolveCoachCwd: () => folder, liveProcessKey: "live:7",
  liveServer: { currentUrl: () => BASE, currentRoot: () => "/w", servedBefore: () => true } });
const show = (active, onTop = []) => { vscode.window.activeBrowserTab = active; vscode.window.tabGroups = { all: onTop.map((label) => ({ activeTab: { label } })) }; };
provider.cachedProfile = ADULT;
for (const [name, open, active, top, page] of [
  ["the page in front", [index, demo], demo, [], "demo.html"], ["the only page", [demo, other], undefined, [], "demo.html"],
  ["the one on top beside the chat", [index, demo], undefined, ["코치", "demo.html"], "demo.html"], ["two and none on top", [index, demo], undefined, [], null],
  ["two on top", [index, demo], undefined, ["index.html", "demo.html"], null], ["another tool's tab in front", [demo, other], other, [], "demo.html"], ["no tab", [], undefined, [], "index.html"],
]) { tabs = open; show(active, top); assert.equal(provider.publishSession.ports.target()?.page ?? null, page, name); }
tabs = [index, demo]; show(undefined);
assert.match(provider.publishSession.ports.entryProblem(), /여러 개/);
ok("P1 the page is the one the learner looks at; when that is unclear none is chosen");

tabs = [index, demo]; show(demo);
const key = provider.publishSession.ports.target().key, submit = (target) => ({ ...SUBMIT, form: { ...SUBMIT.form, target } });
for (const [name, change, back] of [
  ["page", () => show(index), () => show(demo)], ["folder", () => { folder = "/other"; }, () => { folder = "/w"; }],
  ["preview", () => { provider.liveProcessKey = "live:8"; }, () => { provider.liveProcessKey = "live:7"; }],
]) {
  provider.publishPanelScope = null; change(); state = await act(ADULT, submit(key)); back();
  assert.deepEqual(sent(), [], `${name}: nothing is sent`); assert.match(state.error, /페이지가 바뀌어서/, name);
}
state = await act(ADULT, submit(null)); assert.match(state.error, /페이지가 바뀌어서/, "a submit that names no page");
state = await act(ADULT, submit(key)); assert.doesNotMatch(state.error ?? "", /페이지가 바뀌어서/, "control: the same page passes this check");
ok("P2 a form is sent only for the page, folder and preview it was filled in for");

const notices = []; provider.postPageNotice = (t) => { notices.push(t); };
assert.equal(await act(ADULT, { type: "publishOpen", preview: "live:3" }), undefined); assert.match(notices[0], /이미 꺼졌어요/);
state = await act(ADULT, { type: "publishOpen", preview: "live:7" }); assert.equal(state.view.target.page, "demo.html");
task = "a:2"; state = await act(ADULT, LINK); assert.equal(state.view, null); assert.deepEqual(requests, [], "an action from the former task");
task = "a:1";
ok("P3 the button opens its own preview only, and an open panel ends with its task");

for (const [name, profile, seat, offered] of [["links on", LINKS(true), {}, true], ["no answer about links (an older Service)", ADULT, {}, false], ["an answer that is no yes", LINKS("true"), {}, false], ["minor cohort", YOUNG, {}, false], ["not stated", UNSTATED, {}, false],
  ["real instructor seat", LINKS(true), { instructorSeat: true }, false], ["no profile", null, {}, false], ["switch off", { ...ADULT, curriculum_runtime: { enabled: false, test_links: true } }, {}, false]]) {
  Object.assign(provider, { instructorSeat: false }, seat); provider.cachedProfile = profile;
  assert.equal(provider.testLinksOffered(), offered, name);
}
provider.instructorSeat = false;
ok("P4 the button is offered by the same decision, and only on the Service's plain yes");
Object.assign(provider, world, { postPageNotice() {}, publishPanelScope: null, cachedProfile: ADULT });
provider.publishSession.ports.target = () => ({ key: "fixture", page: "index.html" });

for (const next of [YOUNG, LINKS(false), null]) {
  // The last thing awaited before the copy is the sign-in, after the link was read again.
  atRead = async () => { atToken = async () => { atToken = async () => {}; await seat(next); }; };
  const after = await act(ADULT, { type: "publishCopy", versionId: "v1" }); atRead = async () => {}; atToken = async () => {};
  assert.deepEqual(clipboard, [], "the seat changed after the link was read again: nothing is copied");
  if (next) assert.equal(after.view.new_link_refusal, newLinkRefusal(next), "and the panel says why");
}
ok("R9 the decision is asked again right before the copy");

// The profile of this seat has not arrived when the button is pressed. (An arriving profile may draw the panel once more, so the requests are read, not the last drawing.)
for (const [profile, expected] of [[ADULT, ["POST /v1/curriculum/experiments/e1/links"]], [YOUNG, []]]) {
  served = profile; provider.cachedProfile = null; provider.profileFetchPromise = null; requests = []; posted = [];
  await provider.handleMessage(LINK);
  assert.deepEqual(sent(), expected);
  assert.ok(!posted.some((m) => m.error === PUBLISH_RIGHTS_UNREAD), "it is waited for, not refused as unread");
}
ok("R10 before the profile is loaded the panel waits for it and then follows it");

// REQ-STUDIO-LINK-BUTTON — the button in the class header: who is told that it may be drawn, and which page it publishes.
for (const [name, profile, expected] of [
  ["no answer about links (an older Service)", ADULT, undefined], ["links on", LINKS(true), true], ["minor cohort", YOUNG, undefined], ["links on in a minors' class", { ...LINKS(true), minor_cohort: true }, undefined],
  ["child seat", { ...LINKS(true), child_profile: true }, undefined], ["links off", LINKS(false), undefined], ["age not stated", UNSTATED, undefined],
  ["no test links in this course", { ...ADULT, curriculum_runtime: { enabled: false, test_links: true } }, undefined],
]) {
  await seat(profile); posted = [];
  provider.preview = new Proxy({}, inert);
  await provider.postConfig();
  const config = posted.filter((m) => m.type === "config").at(-1)?.config;
  assert.ok(config, `${name}: the screen gets its settings`);
  assert.equal(config.testLinks, expected, name);
}
ok("R11 only a seat that may make a new link is told to draw the button");
// The Service's own answers, word for word, when a file with them is given: SERVICE_ANSWERS=<json: { profileId: GET /v1/profile body }>.
if (process.env.SERVICE_ANSWERS) {
  const answers = JSON.parse(fs.readFileSync(process.env.SERVICE_ANSWERS, "utf8"));
  const told = async (profile) => { await seat(profile); posted = []; await provider.postConfig(); return posted.filter((m) => m.type === "config").at(-1).config.testLinks; };
  for (const [id, answer] of Object.entries(answers)) {
    assert.equal(await told(answer), id === "template-founder-lane-s1" ? true : undefined, id);
    const { test_links: _, ...older } = answer.curriculum_runtime;
    assert.equal(await told({ ...answer, curriculum_runtime: older }), undefined, `${id}: an older Service, which does not say it`);
  }
  ok(`R11b the Service's own answers: ${Object.keys(answers).join(", ")}`);
}

fs.writeFileSync(path.join(page, "game.html"), "<h1>고친 화면</h1>");
fs.writeFileSync(path.join(page, "brief.md"), "# 예약 앱\n\n## 오늘 확인할 가설 (하나)\n정원이 6명일 때 남은 자리가 맞게 줄어든다.\n");
let preview = null, card = "t", told = [];
const PRESS = { type: "publishOpen", page: { turnId: "turn", path: "game.html" } };
Object.assign(provider, {
  liveServer: { currentRoot: () => preview ?? undefined, currentUrl: () => (preview ? "http://127.0.0.1:4100/" : undefined) },
  resolveCoachCwd: () => page, annotationScope: () => card, turnRestoreTaskKey: () => card, coachBrowserTabs: () => [], postPageNotice: (t) => { told.push(t); },
});
Object.assign(provider.publishSession.ports, own, { target: ownTarget }); provider.publishPanelScope = null;
provider.pageCards.add("t", fs.realpathSync(page), { turnId: "turn", anchorId: "a", pages: [{ path: "game.html", kind: "changed" }] });
state = await act(ADULT, PRESS);
assert.equal(state.opened, true); assert.equal(state.view.target.page, "game.html", "no preview is running and none is needed");
assert.equal(state.view.start.hypothesis, "정원이 6명일 때 남은 자리가 맞게 줄어든다."); assert.equal(state.view.start.source, "brief");
const pressed = state.view.version.id; assert.ok(pressed);
preview = page; // the preview serves index.html of the same folder
state = await act(ADULT, { type: "publishRefresh" });
assert.equal(state.view.version.id, pressed, "the form keeps the page the person pressed the button for"); assert.equal(state.opened, undefined, "a refresh does not move the screen");
fs.writeFileSync(path.join(page, "game.html"), "<h1>또 고친 화면</h1>");
state = await act(ADULT, { type: "publishRefresh" });
assert.equal(state.view.target.page, "game.html"); assert.notEqual(state.view.version.id, pressed, "a repair is a new version");
const filled = { ...SUBMIT, form: { ...SUBMIT.form, target: state.view.target.key } };
card = "other"; state = await act(ADULT, filled); card = "t";
assert.equal(state.view, null, "the form ends with the task it was opened in"); assert.deepEqual(sent(), [], "and sends nothing");
await act(ADULT, { type: "publishOpen" }); state = posted.filter((m) => m.type === "publishState").at(-1);
assert.equal(state.view.target.page, "index.html", "without a press the form publishes what the preview shows, as before");
preview = null;
for (const wrong of [{ turnId: "turn", path: "secret.html" }, { turnId: "none", path: "game.html" }, { turnId: "turn", path: "../game.html" }]) {
  told = []; assert.equal(await act(ADULT, { type: "publishOpen", page: wrong }), undefined, "no form for a page that is not on a card"); assert.equal(told.length, 1);
}
state = await act(YOUNG, PRESS);
assert.equal(state.view.new_link_refusal, PUBLISH_MINOR_REFUSAL, "a posted message opens no way to a link in a minors' class");
await act(YOUNG, SUBMIT); assert.deepEqual(sent(), []);
state = await act(ADULT, { type: "publishCopy", versionId: "v1", linkId: "a" });
assert.deepEqual(clipboard, ["https://test.invalid/l/a/"]); assert.equal(state.copied, "a");
state = await act(ADULT, { type: "publishCopy", versionId: "v1", linkId: "gone" });
assert.deepEqual(clipboard, [], "a link that is gone is not replaced by another"); assert.match(state.error, /복사할 수 없어요/); assert.equal(state.copied, undefined);
let focused = 0, revealed = 0; const run = vscode.commands.executeCommand;
vscode.commands.executeCommand = async (id) => { if (id === "hypeproof-chat.panel.focus") focused++; };
await seat(ADULT); provider.editorChat = { visible: true, reveal: () => { revealed++; }, webview: {} };
focused = 0; await provider.publishTestVersion(); assert.deepEqual([focused, revealed], [0, 1], "a chat open as a tab is used, no second one beside it");
provider.editorChat = undefined; await provider.publishTestVersion(); assert.deepEqual([focused, revealed], [1, 1], "without one the side panel opens as before");
vscode.commands.executeCommand = run;
ok("R12 the button publishes the page it stands for, also without a preview, and opens one form");

const ports = { ...provider.publishSession.ports }; delete ports.newLinkRefusal;
await seat(ADULT); requests = [];
assert.deepEqual({ ...await new PublishSession(ports).link("e1", { expires_in_days: 3 }) }, { ok: false, message: PUBLISH_RIGHTS_UNKNOWN });
assert.deepEqual(sent(), []);
ok("R6 a session without the decision wired refuses");
console.log(`PASS publish rights host: ${n} groups`);
fs.rmSync(page, { recursive: true, force: true });
process.exit(0);
