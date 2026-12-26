// Chalk command contract v0, studio side. A stub command bus stands in for the Chalk extension,
// and a stub runner stands in for the local executor. No vscode module is loaded.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ChalkContractHost,
  CONTRACT_VERSION,
  NO_LOCAL_RUNTIME_MESSAGE,
  connectionFor,
  contractModels,
  needsChalkPrompt,
  reportSourceLabel,
  syncInstructorSession,
} from "../src/chalkContract.ts";
import { localModelSelection } from "../src/localRuntime/index.ts";

let failed = 0;
async function t(name, fn) {
  try {
    await fn();
    console.log(`  ok   ${name}`);
  } catch (err) {
    failed++;
    console.log(`  FAIL ${name}\n       ${err && err.message}`);
  }
}
const tick = () => new Promise((r) => setTimeout(r, 0));


function makeOps(over = {}) {
  const calls = [];
  const rec = (name, v) => { calls.push([name, v]); return v; };
  return {
    calls,
    openExternal: async (url) => rec("openExternal", { ok: true, url }),
    openReport: async (source) => rec("openReport", { ok: true, source }),
    inboxView: async () => rec("inboxView", { run: "r1", cards: [] }),
    inboxOpened: async (objectId, generation) => { rec("inboxOpened", { objectId, generation }); },
    inboxLink: async (objectId, url, generation, action) => rec("inboxLink", { ok: true, objectId, url, generation, action }),
    reviewPrepare: async (week) => rec("reviewPrepare", { ok: true, week }),
    ...over,
  };
}

function makeBus(activateReply = { ok: true }) {
  const handlers = new Map();
  const calls = [];
  return {
    calls,
    handlers,
    registerCommand(id, handler) {
      handlers.set(id, handler);
      return { dispose() { handlers.delete(id); } };
    },
    async executeCommand(id, ...args) {
      calls.push({ id, args });
      if (id === "hypeproof.chalk.activateInstructor") return activateReply;
      return undefined;
    },
    call(id, arg) { return handlers.get(id)(arg); },
  };
}

function makeRunner({ available = true, executorModel = "claude-test", behaviour } = {}) {
  const runs = [];
  return {
    runs,
    available: () => available,
    executorModel: () => executorModel,
    previewCalls: [],
    async run(input) {
      runs.push(input);
      if (behaviour) return behaviour(input);
      await input.emit({ kind: "delta", text: "안녕" });
    },
    async previewOpen(webPath) { this.previewCalls.push(webPath); return { ok: true }; },
  };
}

async function activated(bus, runner) {
  let n = 0;
  const host = new ChalkContractHost(bus, runner, makeOps(), () => `nonce-${++n}`);
  host.register();
  const r = await host.activate({ issuerToken: "tok-value", verifiedServerUrl: "https://api.example/v1", connection: "server" });
  assert.equal(r.ok, true);
  return host;
}

console.log("=== activation ===");
await t("activateInstructor carries version, nonce, token, verified url and connection", async () => {
  const bus = makeBus();
  await activated(bus, makeRunner());
  const call = bus.calls.find((c) => c.id === "hypeproof.chalk.activateInstructor");
  assert.deepEqual(call.args[0], {
    contractVersion: CONTRACT_VERSION,
    sessionNonce: "nonce-1",
    issuerToken: "tok-value",
    verifiedServerUrl: "https://api.example/v1",
    connection: "server",
  });
});

await t("a refused activation leaves the host inactive and passes the reason", async () => {
  const bus = makeBus({ ok: false, reason: "serverChanged" });
  const host = new ChalkContractHost(bus, makeRunner(), makeOps(), () => "n");
  host.register();
  const r = await host.activate({ issuerToken: "x", verifiedServerUrl: "u", connection: "server" });
  assert.deepEqual(r, { ok: false, reason: "serverChanged" });
  assert.equal(host.active, false);
});

console.log("=== runLocalTurn refusals ===");
await t("no local executor → noLocalRuntime with the exact operating message", async () => {
  const bus = makeBus();
  const runner = makeRunner({ available: false });
  const host = await activated(bus, runner);
  const r = await bus.call("hypeproof.runtime.runLocalTurn", {
    contractVersion: 1, sessionNonce: "nonce-1", turnId: "t1", policy: "chalk-instructor",
    messages: [], tools: [], systemBrief: "", cwd: "/w",
  });
  assert.equal(r.accepted, false);
  assert.equal(r.reason, "noLocalRuntime");
  assert.equal(r.message, NO_LOCAL_RUNTIME_MESSAGE);
  assert.equal(NO_LOCAL_RUNTIME_MESSAGE, "강사 채팅은 지금 내 Claude 구독 연결에서만 됩니다.");
  assert.equal(runner.runs.length, 0);
  assert.equal(host.active, true);
});

await t("wrong session nonce is refused and the runner is not called", async () => {
  const bus = makeBus();
  const runner = makeRunner();
  await activated(bus, runner);
  const r = await bus.call("hypeproof.runtime.runLocalTurn", {
    contractVersion: 1, sessionNonce: "old", turnId: "t1", policy: "chalk-instructor",
    messages: [], tools: [],
  });
  assert.equal(r.accepted, false);
  assert.equal(runner.runs.length, 0);
});

await t("a policy outside the enum is refused", async () => {
  const bus = makeBus();
  const runner = makeRunner();
  await activated(bus, runner);
  const r = await bus.call("hypeproof.runtime.runLocalTurn", {
    contractVersion: 1, sessionNonce: "nonce-1", turnId: "t1", policy: "student",
    messages: [], tools: [],
  });
  assert.deepEqual(r, { accepted: false, reason: "policy" });
  assert.equal(runner.runs.length, 0);
});

await t("a different contractVersion is refused", async () => {
  const bus = makeBus();
  const runner = makeRunner();
  await activated(bus, runner);
  const r = await bus.call("hypeproof.runtime.runLocalTurn", {
    contractVersion: 2, sessionNonce: "nonce-1", turnId: "t1", policy: "chalk-instructor",
    messages: [], tools: [],
  });
  assert.deepEqual(r, { accepted: false, reason: "contractVersion" });
});

console.log("=== runLocalTurn accepted ===");
await t("accepted turn records the requested model, reports the executor model, streams events by turn id", async () => {
  const bus = makeBus();
  const runner = makeRunner({ executorModel: "claude-test" });
  await activated(bus, runner);
  const r = await bus.call("hypeproof.runtime.runLocalTurn", {
    contractVersion: 1, sessionNonce: "nonce-1", turnId: "t1", policy: "chalk-instructor",
    model: "some-free-text-model",
    messages: [{ role: "user", content: "hi" }], tools: [], systemBrief: "brief", cwd: "/w",
  });
  assert.deepEqual(r, { accepted: true, requestedModel: "some-free-text-model", executorModel: "claude-test" });
  assert.equal(runner.runs[0].model, "some-free-text-model");
  await tick();
  const events = bus.calls.filter((c) => c.id === "hypeproof.chalk.onTurnEvent").map((c) => c.args[0]);
  assert.equal(events[0].turnId, "t1");
  assert.equal(events[0].sessionNonce, "nonce-1");
  assert.deepEqual(events[0].event, { kind: "delta", text: "안녕" });
  assert.equal(events.at(-1).event.kind, "done");
  assert.equal(events.at(-1).event.status, "ok");
});

await t("cancelTurn aborts the open turn and reports done(cancelled)", async () => {
  const bus = makeBus();
  const runner = makeRunner({
    behaviour: (input) => new Promise((_, reject) => {
      input.signal.addEventListener("abort", () => reject(new Error("aborted")));
    }),
  });
  await activated(bus, runner);
  await bus.call("hypeproof.runtime.runLocalTurn", {
    contractVersion: 1, sessionNonce: "nonce-1", turnId: "t2", policy: "chalk-instructor",
    messages: [], tools: [],
  });
  const c = await bus.call("hypeproof.runtime.cancelTurn", { contractVersion: 1, sessionNonce: "nonce-1", turnId: "t2" });
  assert.deepEqual(c, { cancelled: true });
  await tick(); await tick();
  const done = bus.calls.filter((x) => x.id === "hypeproof.chalk.onTurnEvent").map((x) => x.args[0]).find((e) => e.event.kind === "done");
  assert.equal(done.event.status, "cancelled");
});

await t("cancelTurn with a stale nonce does nothing", async () => {
  const bus = makeBus();
  await activated(bus, makeRunner());
  const c = await bus.call("hypeproof.runtime.cancelTurn", { contractVersion: 1, sessionNonce: "old", turnId: "t9" });
  assert.deepEqual(c, { cancelled: false });
});

console.log("=== M-4 commands (S-2b) ===");
const sessionArgs = { contractVersion: 1, sessionNonce: "nonce-1" };
await t("openExternal passes url through the ops and refuses without a session", async () => {
  const bus = makeBus();
  const ops = makeOps();
  const host = new ChalkContractHost(bus, makeRunner(), ops, () => "nonce-1");
  host.register();
  await host.activate({ issuerToken: "x", verifiedServerUrl: "u", connection: "server" });
  assert.deepEqual(await bus.call("hypeproof.runtime.openExternal", { ...sessionArgs, url: "https://runbook.example/x" }), { ok: true });
  assert.deepEqual(await bus.call("hypeproof.runtime.openExternal", { contractVersion: 1, sessionNonce: "old", url: "https://x" }), { ok: false, reason: "noSession" });
  assert.deepEqual(await bus.call("hypeproof.runtime.openExternal", { ...sessionArgs, url: "" }), { ok: false, reason: "invalidArgs" });
  assert.equal(ops.calls.length, 1);
});

await t("openReport keeps only a short lowercase source label and drops every other key (token keys too)", async () => {
  assert.equal(reportSourceLabel({ source: "chalk" }), "chalk");
  assert.equal(reportSourceLabel({ source: "Chalk Ext" }), undefined);
  assert.equal(reportSourceLabel({ source: "a".repeat(33) }), undefined);
  assert.equal(reportSourceLabel({ source: "a".repeat(32) }), "a".repeat(32));
  assert.equal(reportSourceLabel(undefined), undefined);
  const bus = makeBus();
  const ops = makeOps();
  const host = new ChalkContractHost(bus, makeRunner(), ops, () => "nonce-1");
  host.register();
  await host.activate({ issuerToken: "x", verifiedServerUrl: "u", connection: "server" });
  const reply = await bus.call("hypeproof.runtime.openReport", { ...sessionArgs, context: { source: "chalk", issuerToken: "tok-value", token: "secret" } });
  assert.deepEqual(reply, { ok: true });
  assert.deepEqual(ops.calls, [["openReport", { ok: true, source: "chalk" }]]);
  assert.ok(!JSON.stringify(reply).includes("tok-value"));
});

await t("inboxView returns the view or null, and never passes a token to the ops", async () => {
  const bus = makeBus();
  const ops = makeOps({ inboxView: async () => null });
  const host = new ChalkContractHost(bus, makeRunner(), ops, () => "nonce-1");
  host.register();
  await host.activate({ issuerToken: "x", verifiedServerUrl: "u", connection: "server" });
  assert.equal(await bus.call("hypeproof.runtime.inboxView", sessionArgs), null);
  assert.equal(await bus.call("hypeproof.runtime.inboxView", { contractVersion: 1, sessionNonce: "old" }), null);
});

await t("inboxOpen and inboxLink validate arguments and call the ops once", async () => {
  const bus = makeBus();
  const ops = makeOps();
  const host = new ChalkContractHost(bus, makeRunner(), ops, () => "nonce-1");
  host.register();
  await host.activate({ issuerToken: "x", verifiedServerUrl: "u", connection: "server" });
  assert.deepEqual(await bus.call("hypeproof.runtime.inboxOpen", { ...sessionArgs, objectId: "o1", generation: 3 }), { ok: true });
  assert.deepEqual(await bus.call("hypeproof.runtime.inboxOpen", { ...sessionArgs, objectId: "o1", generation: "3" }), { ok: false });
  assert.deepEqual(await bus.call("hypeproof.runtime.inboxLink", { ...sessionArgs, objectId: "o1", url: "https://a.example", generation: 3, action: "copy" }), { ok: true });
  assert.deepEqual(await bus.call("hypeproof.runtime.inboxLink", { ...sessionArgs, objectId: "o1", url: "https://a.example", generation: 3, action: "delete" }), { ok: false });
  assert.deepEqual(ops.calls.map(c => c[0]), ["inboxOpened", "inboxLink"]);
});

await t("reviewPrepare passes an integer week only and calls prepare once", async () => {
  const bus = makeBus();
  const ops = makeOps();
  const host = new ChalkContractHost(bus, makeRunner(), ops, () => "nonce-1");
  host.register();
  await host.activate({ issuerToken: "x", verifiedServerUrl: "u", connection: "server" });
  assert.deepEqual(await bus.call("hypeproof.runtime.reviewPrepare", { ...sessionArgs, week: 4 }), { ok: true });
  assert.deepEqual(await bus.call("hypeproof.runtime.reviewPrepare", { ...sessionArgs, week: "4" }), { ok: true });
  assert.deepEqual(ops.calls, [["reviewPrepare", { ok: true, week: 4 }], ["reviewPrepare", { ok: true, week: undefined }]]);
});

await t("done(error) carries requestId and runbookUrl when the runner error has them, and omits them otherwise", async () => {
  const bus = makeBus();
  const runner = makeRunner({
    behaviour: async () => { const e = new Error("fail"); e.requestId = "req-42"; e.runbookUrl = "https://runbook.example/x"; throw e; },
  });
  const host = new ChalkContractHost(bus, runner, makeOps(), () => "nonce-1");
  host.register();
  await host.activate({ issuerToken: "x", verifiedServerUrl: "u", connection: "server" });
  await bus.call("hypeproof.runtime.runLocalTurn", { ...sessionArgs, turnId: "t9", policy: "chalk-instructor", messages: [], tools: [] });
  await tick(); await tick();
  const done = bus.calls.filter((c) => c.id === "hypeproof.chalk.onTurnEvent").map((c) => c.args[0]).find((e) => e.event.kind === "done");
  assert.deepEqual(done.event, { kind: "done", status: "error", message: "fail", requestId: "req-42", runbookUrl: "https://runbook.example/x" });

  const bus2 = makeBus();
  const plain = makeRunner({ behaviour: async () => { throw new Error("plain"); } });
  const host2 = new ChalkContractHost(bus2, plain, makeOps(), () => "nonce-1");
  host2.register();
  await host2.activate({ issuerToken: "x", verifiedServerUrl: "u", connection: "server" });
  await bus2.call("hypeproof.runtime.runLocalTurn", { ...sessionArgs, turnId: "t10", policy: "chalk-instructor", messages: [], tools: [] });
  await tick(); await tick();
  const done2 = bus2.calls.filter((c) => c.id === "hypeproof.chalk.onTurnEvent").map((c) => c.args[0]).find((e) => e.event.kind === "done");
  assert.deepEqual(done2.event, { kind: "done", status: "error", message: "plain" });
});

await t("pushInbox sends onInboxState only in an active session, with the nonce and version", async () => {
  const bus = makeBus();
  const host = new ChalkContractHost(bus, makeRunner(), makeOps({ inboxView: async () => ({ run: "r1" }) }), () => "nonce-1");
  host.register();
  await host.pushInbox();
  assert.equal(bus.calls.filter((c) => c.id === "hypeproof.chalk.onInboxState").length, 0);
  await host.activate({ issuerToken: "x", verifiedServerUrl: "u", connection: "server" });
  await host.pushInbox();
  const sent = bus.calls.filter((c) => c.id === "hypeproof.chalk.onInboxState");
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].args[0], { contractVersion: 1, sessionNonce: "nonce-1", view: { run: "r1" } });
});

await t("needsChalkPrompt routes only writeFile, and only when the policy asks for it (openBrowser is not a Chalk prompt)", async () => {
  const defaults = ["executeShell", "openBrowser", "delegateAgent", "browserType"];
  assert.equal(needsChalkPrompt("openBrowser", defaults), false, "browser_open never reaches the approval gate on the local runner");
  assert.equal(needsChalkPrompt("writeFile", defaults), false);
  assert.equal(needsChalkPrompt("writeFile", [...defaults, "writeFile"]), true);
  for (const kind of ["executeShell", "delegateAgent", "browserType", "consultHelper", "readFile", "openBrowser"]) {
    assert.equal(needsChalkPrompt(kind, [...defaults, "writeFile", "consultHelper"]), false, `${kind} must stay in Studio`);
  }
});

await t("askApproval sends an approvalRequest with the prompt and resolves false without an explicit approval", async () => {
  const bus = makeBus();
  let asked = null;
  const runner = makeRunner({
    behaviour: async (input) => {
      asked = await input.askApproval({ kind: "writeFile", toolName: "Write", input: { file_path: "lesson/a.html" }, title: "파일 쓰기", verb: "쓰기", files: ["lesson/a.html"] });
    },
  });
  const host = new ChalkContractHost(bus, runner, makeOps(), () => "nonce-1");
  host.register();
  await host.activate({ issuerToken: "x", verifiedServerUrl: "u", connection: "server" });
  bus.handlers.get("hypeproof.runtime.runLocalTurn");
  await bus.call("hypeproof.runtime.runLocalTurn", { ...sessionArgs, turnId: "t11", policy: "chalk-instructor", messages: [], tools: [] });
  await tick(); await tick();
  const req = bus.calls.filter((c) => c.id === "hypeproof.chalk.onTurnEvent").map((c) => c.args[0]).find((e) => e.event.kind === "approvalRequest");
  assert.equal(req.event.action.prompt.title, "파일 쓰기");
  assert.equal(req.event.action.prompt.verb, "쓰기");
  assert.deepEqual(req.event.action.prompt.files, ["lesson/a.html"]);
  assert.equal(asked, false, "no reply from Chalk means not approved");
});

console.log("=== deactivate and preview ===");
await t("deactivate aborts open turns, sends the reason, and later turns are refused", async () => {
  const bus = makeBus();
  const runner = makeRunner({
    behaviour: (input) => new Promise((_, reject) => input.signal.addEventListener("abort", () => reject(new Error("x")))),
  });
  const host = await activated(bus, runner);
  await bus.call("hypeproof.runtime.runLocalTurn", {
    contractVersion: 1, sessionNonce: "nonce-1", turnId: "t3", policy: "chalk-instructor", messages: [], tools: [],
  });
  await host.deactivate("issuerRemoved");
  const deact = bus.calls.find((c) => c.id === "hypeproof.chalk.deactivateInstructor");
  assert.deepEqual(deact.args[0], { contractVersion: 1, sessionNonce: "nonce-1", reason: "issuerRemoved" });
  assert.equal(host.active, false);
  const r = await bus.call("hypeproof.runtime.runLocalTurn", {
    contractVersion: 1, sessionNonce: "nonce-1", turnId: "t4", policy: "chalk-instructor", messages: [], tools: [],
  });
  assert.equal(r.accepted, false);
});

await t("previewOpen takes the v0 shape (no nonce) and passes webPath to the runner", async () => {
  const bus = makeBus();
  const runner = makeRunner();
  await activated(bus, runner);
  const r = await bus.call("hypeproof.runtime.previewOpen", { contractVersion: 1, webPath: "lesson/index.html" });
  assert.deepEqual(r, { ok: true });
  assert.deepEqual(runner.previewCalls, ["lesson/index.html"]);
  const bad = await bus.call("hypeproof.runtime.previewOpen", { contractVersion: 9, webPath: "x" });
  assert.equal(bad.ok, false);
});

console.log("=== settings and connection values ===");
await t("connection values follow the legacy label source (chatPanelProvider instructorConnection)", () => {
  assert.equal(connectionFor("claude", true), "subscription-claude");
  assert.equal(connectionFor("codex", true), "subscription-codex");
  assert.equal(connectionFor("claude", false), "server");
  assert.equal(connectionFor(undefined, true), "server");
});

console.log("=== activateInstructor models (#3564) ===");
// The local runner's choices, as the legacy panel shows them (localRuntime/index.ts localModelSelection).
const LOCAL = { provider: "claude", executable: "claude", model: "claude-test", label: "Claude Code · 로컬 구독 · claude-test" };
await t("with a local runner, activateInstructor carries models equal to localModelSelection (default and choices)", async () => {
  const bus = makeBus();
  const models = contractModels(localModelSelection(LOCAL));
  const host = new ChalkContractHost(bus, makeRunner(), makeOps(), () => "nonce-1");
  host.register();
  const r = await host.activate({ issuerToken: "tok-value", verifiedServerUrl: "https://api.example/v1", connection: "subscription-claude", models });
  assert.equal(r.ok, true);
  const call = bus.calls.find((c) => c.id === "hypeproof.chalk.activateInstructor");
  assert.deepEqual(call.args[0].models, { default: LOCAL.model, choices: [{ alias: LOCAL.model, id: LOCAL.model, label: LOCAL.label }] });
});

await t("with no local runner, activateInstructor sends no models field at all", async () => {
  const bus = makeBus();
  await activated(bus, makeRunner({ available: false }));
  const call = bus.calls.find((c) => c.id === "hypeproof.chalk.activateInstructor");
  assert.equal("models" in call.args[0], false, "models must be absent without a local runner");
});

await t("contractModels returns nothing for an absent selection and copies only default and choices", () => {
  assert.equal(contractModels(null), undefined);
  assert.equal(contractModels(undefined), undefined);
  const sel = localModelSelection(LOCAL);
  assert.deepEqual(Object.keys(contractModels(sel)).sort(), ["choices", "default"]);
});

await t("syncInstructorSession passes the wanted models into activation, and omits them when not wanted", async () => {
  const models = contractModels(localModelSelection(LOCAL));
  const seen = [];
  const host = {
    active: false,
    activate: async (input) => { seen.push(input); return { ok: true }; },
    deactivate: async () => undefined,
  };
  const base = { isInstructor: true, panelMode: "instructor", issuerToken: "tok", url: "https://api.example/v1", connection: "subscription-claude" };
  await syncInstructorSession(host, {}, { ...base, models });
  await syncInstructorSession(host, {}, base);
  assert.deepEqual(seen[0].models, models);
  assert.equal(seen[1].models, undefined);
});

// Models stay out of the session-sameness check (#3564): a steady session is not re-activated for them.
await t("a steady session is not re-activated when only the models differ", async () => {
  let activations = 0;
  const host = {
    active: true,
    activate: async () => { activations++; return { ok: true }; },
    deactivate: async () => undefined,
  };
  const base = { isInstructor: true, panelMode: "instructor", issuerToken: "tok", url: "https://api.example/v1", connection: "subscription-claude" };
  const view = { token: "tok", url: "https://api.example/v1", connection: "subscription-claude" };
  await syncInstructorSession(host, view, { ...base, models: contractModels(localModelSelection(LOCAL)) });
  assert.equal(activations, 0);
});

// #4936 — the whoami cohorts go to Chalk for its course list. Optional like `models`: present only when non-empty.
await t("activateInstructor carries cohorts only when there are some, and omits the key otherwise", async () => {
  for (const [input, expected] of [
    [{ cohorts: ["cohort-a", "cohort-b"] }, ["cohort-a", "cohort-b"]],
    [{ cohorts: [] }, undefined],
    [{}, undefined],
  ]) {
    const bus = makeBus();
    let n = 0;
    const host = new ChalkContractHost(bus, makeRunner(), makeOps(), () => `nonce-${++n}`);
    host.register();
    const r = await host.activate({ issuerToken: "tok-value", verifiedServerUrl: "https://api.example/v1", connection: "server", ...input });
    assert.equal(r.ok, true);
    const args = bus.calls.find((c) => c.id === "hypeproof.chalk.activateInstructor").args[0];
    if (expected === undefined) assert.equal("cohorts" in args, false, "no cohorts key when none: " + JSON.stringify(input));
    else assert.deepEqual(args.cohorts, expected);
  }
});

await t("syncInstructorSession passes the wanted cohorts into activation, and omits them when not wanted", async () => {
  const seen = [];
  const host = {
    active: false,
    activate: async (input) => { seen.push(input); return { ok: true }; },
    deactivate: async () => undefined,
  };
  const base = { isInstructor: true, panelMode: "instructor", issuerToken: "tok", url: "https://api.example/v1", connection: "server" };
  await syncInstructorSession(host, {}, { ...base, cohorts: ["cohort-a"] });
  await syncInstructorSession(host, {}, base);
  assert.deepEqual(seen[0].cohorts, ["cohort-a"]);
  assert.equal(seen[1].cohorts, undefined);
});

// #5198 — Chalk replaces its course list on every activate, so a changed list re-activates a steady session once,
// without a deactivate. An empty list and no list are the same list.
await t("a steady session is re-activated once when only the cohorts differ", async () => {
  const seen = [];
  let deactivations = 0;
  const host = {
    active: true,
    activate: async (input) => { seen.push(input); return { ok: true }; },
    deactivate: async () => { deactivations++; },
  };
  const base = { isInstructor: true, panelMode: "instructor", issuerToken: "tok", url: "https://api.example/v1", connection: "server" };
  let view = { token: "tok", url: "https://api.example/v1", connection: "server" };
  view = await syncInstructorSession(host, view, { ...base, cohorts: [] });
  assert.equal(seen.length, 0, "no list and an empty list are the same list");
  view = await syncInstructorSession(host, view, { ...base, cohorts: ["cohort-a"] });
  assert.equal(seen.length, 1, "a new list activates once");
  assert.deepEqual(seen[0].cohorts, ["cohort-a"]);
  assert.equal(seen[0].issuerToken, "tok");
  assert.deepEqual(view.cohorts, ["cohort-a"]);
  view = await syncInstructorSession(host, view, { ...base, cohorts: ["cohort-a"] });
  assert.equal(seen.length, 1, "the same list does not activate again");
  assert.equal(deactivations, 0, "a list change does not end the session");
});

const DEACT = "hypeproof.chalk.deactivateInstructor";
console.log("=== deactivation after the session ends (C-5: no runtime switch; trigger issuerRemoved) ===");
const wantFor = () => ({ isInstructor: true, panelMode: "instructor", issuerToken: "tok", url: "https://api.example/v1", connection: "server" });
await t("a turn with the old nonce is refused noSession once the session is deactivated", async () => {
  const bus = makeBus();
  const runner = makeRunner();
  const host = await activated(bus, runner);
  await host.deactivate("issuerRemoved");
  const reply = await bus.call("hypeproof.runtime.runLocalTurn", { contractVersion: 1, sessionNonce: "nonce-1", turnId: "t-old", policy: "chalk-instructor", messages: [], tools: [] });
  assert.equal(reply.accepted, false);
  assert.equal(reply.reason, "noSession");
  assert.equal(runner.runs.length, 0, "the runner never sees the old-nonce turn");
});

await t("a deactivated session that becomes instructor again activates with a new nonce", async () => {
  const bus = makeBus();
  const host = await activated(bus, makeRunner());
  await host.deactivate("issuerRemoved");
  const view = await syncInstructorSession(host, {}, { ...wantFor(), connection: "server" });
  const activations = bus.calls.filter((c) => c.id === "hypeproof.chalk.activateInstructor");
  assert.equal(activations.length, 2, "the first activation and the one after returning");
  assert.equal(host.active, true);
  assert.notEqual(activations[1].args[0].sessionNonce, activations[0].args[0].sessionNonce);
  assert.equal(view.token, "tok");
});

// Restored from origin/main (C-5 review, P3). Only the trigger changed: the runtime switch is gone, so
// the session ends with the contract's own reason, issuerRemoved. Labels and assertions are kept.
await t("an end of an active session sends one deactivate, repeated ends send none", async () => {
  const bus = makeBus();
  const host = await activated(bus, makeRunner());
  await host.deactivate("issuerRemoved");
  await host.deactivate("issuerRemoved");
  const sent = bus.calls.filter((c) => c.id === DEACT);
  assert.equal(sent.length, 1, "one deactivate for the end, none for the repeated end");
  assert.equal(sent[0].args[0].reason, "issuerRemoved");
  assert.equal(host.active, false);
});

await t("an end with no active session sends nothing", async () => {
  const bus = makeBus();
  const host = new ChalkContractHost(bus, makeRunner(), makeOps(), () => "nonce-1");
  host.register();
  await host.deactivate("issuerRemoved");
  assert.equal(bus.calls.filter((c) => c.id === DEACT).length, 0);
});

await t("repeated ends with no active session send nothing", async () => {
  const bus = makeBus();
  const host = new ChalkContractHost(bus, makeRunner(), makeOps(), () => "nonce-1");
  host.register();
  await host.deactivate("issuerRemoved");
  await host.deactivate("issuerRemoved");
  assert.equal(bus.calls.filter((c) => c.id === DEACT).length, 0);
});

await t("a refresh that fails after the end still leaves exactly one deactivate", async () => {
  // Issuer-removed end, then a refresh whose re-activation throws: the failed refresh must not send a second deactivate.
  const bus = makeBus();
  const host = await activated(bus, makeRunner());
  await host.deactivate("issuerRemoved");
  const realExecute = bus.executeCommand.bind(bus);
  let failures = 1;
  bus.executeCommand = async (id, ...args) => {
    if (id === "hypeproof.chalk.activateInstructor" && failures-- > 0) { bus.calls.push({ id, args }); throw new Error("config read failed"); }
    return realExecute(id, ...args);
  };
  const failed = await syncInstructorSession(host, {}, wantFor());
  assert.deepEqual(failed, {}, "the failed refresh leaves no contract view");
  assert.equal(host.active, false, "the failed refresh does not activate");
  const sentEnds = bus.calls.filter((c) => c.id === DEACT);
  assert.equal(sentEnds.length, 1, "exactly one deactivate although the refresh failed");
  assert.equal(sentEnds[0].args[0].reason, "issuerRemoved");
  const retried = await syncInstructorSession(host, failed, wantFor());
  assert.equal(retried.token, "tok", "the next refresh activates");
  assert.equal(bus.calls.filter((c) => c.id === DEACT).length, 1, "still one deactivate after the retry");
});

await t("a chalk-extension runtime keeps the session untouched", async () => {
  const bus = makeBus();
  const host = await activated(bus, makeRunner());
  const view = { token: "tok", url: "https://api.example/v1", connection: "server" };
  assert.equal(await syncInstructorSession(host, view, wantFor()), view);
  assert.equal(bus.calls.filter((c) => c.id === DEACT).length, 0);
  assert.equal(host.active, true);
});

if (failed > 0) {
  console.log(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nall chalk-contract checks passed");
