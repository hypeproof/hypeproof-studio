// REQ-STUDIO-PUBLISH-RIGHTS — the one publishing decision through the REAL ChatPanelProvider (constructed, bundled with
// esbuild) and its own PublishSession. Only VS Code I/O, the sign-in token and the network are replaced; the served profile
// is the input. Removing the port wiring in the provider or any of the checks in the session fails here.
import assert from "node:assert/strict";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const require = createRequire(import.meta.url);
const ext = fileURLToPath(new URL("..", import.meta.url));
const bundle = await build({
  stdin: { contents: "export { ChatPanelProvider } from './src/chatPanelProvider.ts'; export * from './src/publishRights.ts'; export { PublishSession } from './src/publishSession.ts';", resolveDir: ext, loader: "ts" },
  bundle: true, platform: "node", format: "cjs", external: ["vscode"], write: false, logLevel: "error",
});
const inert = { get: (t, k) => (k in t ? t[k] : typeof k === "symbol" ? undefined : new Proxy(function () {}, inert)), apply: () => new Proxy(function () {}, inert), construct: () => new Proxy({}, inert) };
const clipboard = [];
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
  URL, TextEncoder, TextDecoder, Response, fetch: async () => { throw new Error("no network in this test"); }, crypto: globalThis.crypto, structuredClone, performance,
});
const { ChatPanelProvider, PublishSession, newLinkRefusal, PUBLISH_MINOR_REFUSAL, PUBLISH_RIGHTS_UNKNOWN } = mod.exports;
const memento = () => ({ get: () => undefined, update: async () => {}, keys: () => [] });
const context = {
  subscriptions: [], extensionUri: { fsPath: "/ext" }, extensionPath: "/ext", extension: { packageJSON: {} },
  globalState: memento(), workspaceState: memento(), globalStorageUri: { fsPath: "/tmp/hps-none" }, storageUri: { fsPath: "/tmp/hps-none" },
  secrets: { get: async () => undefined, store: async () => {}, delete: async () => {}, onDidChange: () => ({ dispose() {} }) },
};

const ADULT = { game: { template_tier: "website" }, curriculum_runtime: { enabled: true }, minor_cohort: false };
const YOUNG = { ...ADULT, minor_cohort: true };
const { minor_cohort: _omitted, ...UNSTATED } = ADULT;

const DAY = 86_400_000;
const service = () => ({
  project: { id: "p", title: "page", members: ["a"] }, test_origin: "https://test.invalid",
  versions: [{ id: "v1", files: [{ path: "index.html", bytes: 4 }] }], hypotheses: [],
  experiments: [{ id: "e1", week: 1, question: "q", method: "task_test", success_criteria: ["c"], product_version_id: "v1", status: "running" }],
  links: [{ id: "a", experiment_id: "e1", channel: null, state: "live", expires_at: Date.now() + DAY, share_url: "https://test.invalid/l/a/" }],
});
let requests = [], posted = [], atConfirm = () => {};
const provider = new ChatPanelProvider(context, {}, {});
Object.assign(provider, { post: async (m) => { posted.push(m); return true; }, postPageNotice() {}, postDenialNotice: async () => {} });
// The provider's own session keeps its own `switchOn` and `newLinkRefusal`; only the outside world is scripted.
Object.assign(provider.publishSession.ports, {
  token: async () => "tok", base: () => "https://api.invalid/v1/curriculum", scopeKey: () => "s", root: () => null, entry: () => null,
  projectId: () => "p", setProjectId: async () => {}, events: async () => [], qr: () => "data:,",
  publishNotice: { acknowledged: () => true, record: async () => true },
  statsChanged() {}, // the background count read would draw the panel again at any moment
  confirmOutbound: async () => { atConfirm(); return true; },
  fetchImpl: async (url, init) => {
    const method = init?.method ?? "GET"; requests.push(`${method} ${new URL(String(url)).pathname}`);
    if (method === "GET") return new Response(JSON.stringify(service()), { status: 200 });
    return new Response(JSON.stringify({ share_url: "https://test.invalid/l/new/", test_origin: "https://test.invalid" }), { status: 200 });
  },
});
const sent = () => requests.filter((r) => !r.startsWith("GET"));
const act = async (profile, msg, confirm = () => {}) => {
  provider.cachedProfile = profile; atConfirm = confirm; requests = []; posted = []; clipboard.length = 0;
  provider.publishReadGate.open(); // the panel is open; a closed one draws nothing
  await provider.handlePublishMessage(msg);
  return posted.filter((m) => m.type === "publishState").at(-1);
};
const LINK = { type: "publishLink", experimentId: "e1", expiresInDays: 3 };
const SUBMIT = { type: "publishSubmit", form: { expires_in_days: 3, question: "q", method: "task_test", success_criteria: ["c"] } };
let n = 0; const ok = (name) => { n++; console.log(`  ok   ${name}`); };

for (const [name, profile, expected] of [
  ["adult", ADULT, null], ["minor cohort", YOUNG, PUBLISH_MINOR_REFUSAL], ["child seat", { ...ADULT, child_profile: true }, PUBLISH_MINOR_REFUSAL],
  ["children's tier", { ...ADULT, game: { template_tier: "kids-quest" } }, PUBLISH_MINOR_REFUSAL],
  ["age not stated", UNSTATED, PUBLISH_RIGHTS_UNKNOWN], ["age not a boolean", { ...ADULT, minor_cohort: "no" }, PUBLISH_RIGHTS_UNKNOWN],
  ["no profile", null, PUBLISH_RIGHTS_UNKNOWN],
]) assert.equal(newLinkRefusal(profile), expected, name);
ok("R1 the decision: only a profile that states an adult cohort may; unknown is a no");

let state = await act(ADULT, LINK);
assert.deepEqual(sent(), ["POST /v1/curriculum/experiments/e1/links"], "control: an adult seat still makes a link");
assert.equal(state.shareUrl, "https://test.invalid/l/new/");
assert.equal(state.view.new_link_refusal, null);
ok("R2 control: the adult path is unchanged");

for (const [profile, refusal] of [[YOUNG, PUBLISH_MINOR_REFUSAL], [UNSTATED, PUBLISH_RIGHTS_UNKNOWN]]) {
  for (const msg of [LINK, SUBMIT]) {
    state = await act(profile, msg);
    assert.deepEqual(sent(), [], `${msg.type}: nothing sent`);
    assert.equal(state.error, refusal, msg.type);
  }
  state = await act(profile, { type: "publishCopy", versionId: "v1" });
  assert.deepEqual(clipboard, []); assert.equal(state.error, refusal);
}
await act(ADULT, { type: "publishCopy", versionId: "v1" });
assert.deepEqual(clipboard, ["https://test.invalid/l/a/"], "control: an adult seat copies its live link");
ok("R3 a message posted without the screen is refused on the host: submit, link and copy");

state = await act(ADULT, LINK, () => { provider.cachedProfile = YOUNG; });
assert.deepEqual(sent(), [], "the seat changed while the last question was open");
assert.equal(state.shareUrl, undefined);
ok("R4 the decision is asked again right before sending");

state = await act(YOUNG, { type: "publishOpen" });
assert.equal(state.view.available, true);
assert.equal(state.view.new_link_refusal, PUBLISH_MINOR_REFUSAL);
assert.equal(state.view.experiments[0].links[0].state, "live", "the existing link stays visible");
await act(YOUNG, { type: "publishRevoke", linkId: "a" });
assert.equal(sent().length, 1, "and can be switched off");
ok("R5 existing links stay visible and can be switched off");

const ports = { ...provider.publishSession.ports }; delete ports.newLinkRefusal;
provider.cachedProfile = ADULT; requests = [];
assert.deepEqual({ ...await new PublishSession(ports).link("e1", { expires_in_days: 3 }) }, { ok: false, message: PUBLISH_RIGHTS_UNKNOWN });
assert.deepEqual(requests, []);
ok("R6 a session without the decision wired refuses");
console.log(`PASS publish rights host: ${n} groups`);
process.exit(0);
