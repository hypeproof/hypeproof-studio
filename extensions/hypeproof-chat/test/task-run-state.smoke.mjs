import { TaskNotifier } from '../src/taskNotice.ts';
// REQ-STUDIO-TASK-RUN-STATE (AE-03, CGP-AGENT-R-022 recast) — the active task's run state, derived
// from what the webview already knows, plus the host's approval-wait signal (chatPanelProvider bundled
// with a scripted `vscode`, as clear-history.smoke.mjs does). The rail render is test/task-run-state.test.tsx.
//
// .claude/rules/verification.md §2: every state has a positive control (its inputs produce it) and the
// precedence rows are negative controls (a lower-priority input must NOT win over a higher one).
// Run: node --experimental-strip-types test/task-run-state.smoke.mjs

import assert from "node:assert/strict";
import { build } from "esbuild";
import vm from "node:vm";
import { createRequire } from "node:module";

const { deriveTaskRunState, TASK_RUN_STATE_LABELS, taskRunAccessibleName } = await import("../src/taskRunState.ts");
const { TaskCommandAllows, taskCommandExact } = await import("../src/taskCommandAllow.ts");

let n = 0;
const t = (label, fn) => { fn(); n++; console.log(`  ok   ${label}`); };
const idle = { preparing: false, running: false, approvalPending: false, lastOutcome: null };

t("no evidence → no state (negative control: nothing is guessed)", () => {
  assert.equal(deriveTaskRunState(idle), null);
});
t("each state from its own input (positive controls)", () => {
  assert.equal(deriveTaskRunState({ ...idle, preparing: true }), "preparing");
  assert.equal(deriveTaskRunState({ ...idle, running: true }), "running");
  assert.equal(deriveTaskRunState({ ...idle, approvalPending: true }), "approval");
  assert.equal(deriveTaskRunState({ ...idle, lastOutcome: "stopped" }), "stopped");
  assert.equal(deriveTaskRunState({ ...idle, lastOutcome: "error" }), "error");
  assert.equal(deriveTaskRunState({ ...idle, lastOutcome: "access" }), "access");
  assert.equal(deriveTaskRunState({ ...idle, lastOutcome: "access_today" }), "access_today");
  assert.equal(deriveTaskRunState({ ...idle, lastOutcome: "done" }), "done");
});
t("precedence: approval > running > preparing", () => {
  assert.equal(deriveTaskRunState({ ...idle, approvalPending: true, running: true, preparing: true }), "approval");
  assert.equal(deriveTaskRunState({ ...idle, approvalPending: true, running: true }), "approval");
  assert.equal(deriveTaskRunState({ ...idle, running: true, preparing: true }), "running");
});
t("a live turn outranks the previous turn's outcome (negative controls: an old 오류/멈춤/끝남 never shows during a run)", () => {
  for (const lastOutcome of ["done", "stopped", "access", "access_today", "error"]) {
    assert.equal(deriveTaskRunState({ ...idle, lastOutcome, preparing: true }), "preparing");
    assert.equal(deriveTaskRunState({ ...idle, lastOutcome, running: true }), "running");
    assert.equal(deriveTaskRunState({ ...idle, lastOutcome, approvalPending: true }), "approval");
  }
});
t("labels: one short Korean label and a symbol per state", () => {
  assert.deepEqual(Object.fromEntries(Object.entries(TASK_RUN_STATE_LABELS).map(([k, v]) => [k, v.label])), {
    preparing: "응답 준비 중", running: "작업 중", approval: "승인 기다리는 중", stopped: "멈춤", access: "이용권 확인 필요", access_today: "오늘 이용 끝남", error: "오류", done: "끝남",
  });
  // REQ-STUDIO-STROKE-ICONS: each state names a stroke icon (a ChatIcon kind), not a Unicode symbol.
  for (const { label, icon } of Object.values(TASK_RUN_STATE_LABELS)) {
    assert.ok(label.split(" ").length <= 3, `${label} is longer than three words`);
    assert.match(icon ?? "", /^[a-z-]+$/, `${label} has no icon`);
  }
  const icons = Object.values(TASK_RUN_STATE_LABELS).map((v) => v.icon);
  assert.equal(new Set(icons).size, icons.length, "two states share an icon");
});
t("accessible name: title then state; none without a state", () => {
  assert.equal(taskRunAccessibleName("고양이 페이지", "approval"), "고양이 페이지, 승인 기다리는 중");
  assert.equal(taskRunAccessibleName("고양이 페이지", null), undefined);
});

// The host half: resolveActionApprovalTracked reports a wait only while a modal it raised is open.
const require = createRequire(import.meta.url);
const bundle = await build({ entryPoints: [new URL("../src/chatPanelProvider.ts", import.meta.url).pathname], bundle: true, platform: "node", format: "cjs", external: ["vscode"], write: false, logLevel: "error" });
let release, modals = 0;
const vscode = {
  window: { showWarningMessage: async () => { modals++; return new Promise((r) => { release = r; }); } },
  workspace: { getConfiguration: () => ({ get: (_key, fallback) => fallback }) },
};
const module = { exports: {} };
vm.runInNewContext(bundle.outputFiles[0].text, { module, exports: module.exports, require: (id) => (id === "vscode" ? vscode : require(id)), console, Buffer, process, setTimeout, clearTimeout, AbortSignal, URL, TextEncoder, TextDecoder, crypto: globalThis.crypto });
const P = module.exports.ChatPanelProvider.prototype;
const posts = [];
// Commands are approved in the in-panel dialog (CGP-AGENT-D-003); the stub counts it as a raised modal.
const commandApprovalRequest = { confirm: async () => { modals++; return new Promise((r) => { release = (v) => r(v === "실행" ? "allow" : v); }); } };
const notices = [], cancelledNotices = [];
const finishNotifier = new TaskNotifier({show: request => { notices.push(request); return new Promise(() => {}); }, hide: id => cancelledNotices.push(id), reveal: () => { throw new Error("unanswered notice must not reveal"); }});
const host = { turnRequestScope: () => JSON.stringify(["activity-1", "task-1"]), cachedProfile: {activity_kind: "personal"}, finishNotifier, approvalWaits: 0, commandApprovalRequest, post: async (m) => { posts.push(m); }, taskCommandAllows: new TaskCommandAllows(), taskCommandAllowState: () => ({ key: "task-1", refusal: null }), approvedBrowserOrigins: new Set(), coachDisplayName: () => "코치", resolveActionApproval: P.resolveActionApproval };
const waits = () => posts.filter((m) => m.type === "approvalWait").map((m) => m.waiting);
const tick = () => new Promise((r) => setTimeout(r, 0));

{
  const pending = P.resolveActionApprovalTracked.call(host, { requestId: "r1", kind: "executeShell", description: "", payload: { command: "rm -rf build" }, destructive: true });
  await tick();
  t("host: a raised modal reports 승인 기다리는 중 while it is open (positive control)", () => {
    assert.equal(modals, 1);
    assert.equal(notices.length, 1);
    assert.equal(notices[0].kind, "approval");
    assert.deepEqual(waits(), [true]);
  });
  release("실행");
  const approved = await pending;
  t("host: answering the modal clears the wait and keeps the answer", () => {
    assert.equal(approved, true);
    assert.deepEqual(waits(), [true, false]);
    assert.equal(host.approvalWaits, 0);
    assert.deepEqual(cancelledNotices, [notices[0].id], "settled approval dismisses its notice");
  });
}
{
  posts.length = 0;
  const before = modals;
  const allowed = await P.resolveActionApprovalTracked.call(host, { requestId: "r2", kind: "writeFile", description: "", payload: {} });
  host.taskCommandAllows.remember("task-1", taskCommandExact("git status").key);
  const remembered = await P.resolveActionApprovalTracked.call(host, { requestId: "r3", kind: "executeShell", description: "", payload: { command: "git status" } });
  t("host: an auto-allowed or remembered request raises no modal and reports no wait (negative controls)", () => {
    assert.equal(allowed, true);
    assert.equal(modals, before, "a modal was raised");
    assert.deepEqual(waits(), [], "a wait was reported without a modal");
    assert.equal(remembered, true, "a kind allowed for this task runs without a modal");
  });
}
{
  posts.length = 0;
  const failing = { ...host, approvalWaits: 0, resolveActionApproval: async (_req, onPrompted) => { onPrompted(); throw new Error("modal failed"); } };
  await assert.rejects(P.resolveActionApprovalTracked.call(failing, { requestId: "r4", kind: "openBrowser", description: "", payload: {} }));
  t("host: a modal that throws still clears the wait", () => {
    assert.deepEqual(waits(), [true, false]);
    assert.equal(failing.approvalWaits, 0);
  });
}

console.log(`task-run-state: ${n} checks passed`);
