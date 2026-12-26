// REQ-STUDIO-TASK-RUN-STATE (AE-03, CGP-AGENT-R-022 recast) — the personal task rail draws the active
// task's run state in words plus a symbol, and the App reducer records how this view's last turn ended.
// Bundled with esbuild and run with plain Node, like answer-verdict.test.tsx.

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TaskWorkspace } from "../webview-ui/src/TaskWorkspace";
import { chatPanelReducer, chatPanelInitialState } from "../webview-ui/src/App";
import { TASK_RUN_STATE_LABELS, deriveTaskRunState, type TaskRunState } from "../src/taskRunState";
import type { TaskWorkspaceView } from "../src/taskWorkspaceContract";
import { TASK_RUN_CHIPS } from "../webview-ui/src/statusChipLogic";

(globalThis as unknown as Record<string, unknown>).window = { acquireVsCodeApi: undefined, innerWidth: 1280, addEventListener() {}, removeEventListener() {} };
// SSR cannot run layout effects; that React warning is not what this test measures.
const consoleError = console.error;
console.error = (...args: unknown[]) => { if (typeof args[0] === "string" && args[0].startsWith("Warning: useLayoutEffect does nothing on the server")) return; consoleError(...args); };
let fail = 0;
const t = (label: string, fn: () => void) => { try { fn(); console.log(`  ok   ${label}`); } catch (e) { console.error(`  FAIL ${label}: ${(e as Error).message}`); fail++; } };
const ok = (v: unknown, m: string) => { if (!v) throw new Error(m); };

const view: TaskWorkspaceView = {
  scope: "s", revision: 1, activeTaskId: "t1", sourceSelection: null,
  tasks: [
    { id: "t1", title: "고양이 페이지", createdAt: 1, updatedAt: 1_700_000_000_000, messageCount: 4 },
    { id: "t2", title: "강아지 페이지", createdAt: 1, updatedAt: 1_700_000_000_000, messageCount: 2 },
  ],
};
const render = (runState: TaskRunState | null, busy = false) =>
  renderToStaticMarkup(<TaskWorkspace view={view} messages={[]} busy={busy} error={null} runState={runState} onDismissError={() => {}}><div /></TaskWorkspace>);
const taskButton = (html: string, id: string) => {
  const meta = html.indexOf(`id="tw-task-meta-${id}"`);
  const start = html.lastIndexOf("<button", meta);
  return html.slice(start, html.indexOf("</button>", meta));
};
const ALL: TaskRunState[] = ["preparing", "running", "approval", "stopped", "access", "access_today", "error", "done"];

t("each state: words and a symbol on the active task, accessible name 'title, state' (positive controls)", () => {
  for (const state of ALL) {
    const html = render(state, state === "running" || state === "approval" || state === "preparing");
    const active = taskButton(html, "t1");
    const { label, icon } = TASK_RUN_STATE_LABELS[state];
    ok(active.includes(`aria-label="고양이 페이지, ${label}"`), `${state}: accessible name missing`);
    ok(active.includes(`aria-describedby="tw-task-meta-t1"`), `${state}: count/date not described`);
    ok(active.includes(`data-run-state="${state}"`), `${state}: state element missing`);
    // REQ-STUDIO-STROKE-ICONS: the symbol is a hidden stroke icon, then the visible words, drawn as the
    // status chip of the state's named intent (CGP-DS-R-006).
    ok(new RegExp(`<span data-run-state="${state}" class="hp-status-chip tw-task-state" data-status="${state}" data-intent="${TASK_RUN_CHIPS[state].intent}"><svg [^>]*data-icon="${icon}"[^>]*aria-hidden="true">(?:(?!</svg>)[\\s\\S])*</svg><span class="hp-status-chip-label">${label}</span></span>`).test(active), `${state}: icon + visible words missing`);
  }
});
t("no colour-only state: every state element carries its words as text", () => {
  for (const state of ALL) {
    const html = render(state);
    const at = html.indexOf(`data-run-state="${state}"`);
    const element = html.slice(at, html.indexOf("</span></span>", at));
    ok(element.includes(TASK_RUN_STATE_LABELS[state].label), `${state}: text missing from its element`);
  }
});
t("inactive tasks show no state and keep their plain accessible name (negative control)", () => {
  for (const state of ALL) {
    const other = taskButton(render(state), "t2");
    ok(!other.includes("data-run-state") && !other.includes("aria-label=") && !other.includes("aria-describedby"), `${state}: leaked onto the inactive task`);
  }
});
t("no evidence → no state anywhere (negative control)", () => {
  const html = render(null);
  ok(!html.includes("data-run-state") && !html.includes("aria-describedby=\"tw-task-meta"), "a state drawn without evidence");
});
t("busy line: approval says 승인 기다리는 중, otherwise the existing 작업 중 copy (the words close the heading's status chip, CGP-DS-R-006)", () => {
  const waiting = render("approval", true);
  ok(waiting.includes("승인 기다리는 중</span></span><span class=\"tw-run-help\">입니다. 화면에 뜬 확인 창에서 골라 주세요.</span>"), "approval busy line missing");
  const running = render("running", true);
  ok(running.includes("작업 중</span></span><span class=\"tw-run-help\">입니다. 다른 작업의 대화를 읽을 수 있습니다.</span>"), "existing busy line changed");
  ok(!render("done", false).includes("tw-run-help"), "busy line shown while idle");
});
// TC-0882
// TC-0911
t("tc_0911 other tasks stay selectable during a run and approval wait; only new work is disabled", () => {
  const html = render("approval", true);
  ok(!taskButton(html, "t2").includes("disabled"), "another task must remain readable while approval is pending");
  ok(!taskButton(render("running", true), "t2").includes("disabled"), "another task must remain readable while streaming");
  ok(/class="tw-new" disabled/.test(html), "new work must remain blocked during a run");
  ok(!taskButton(render("done", false), "t2").includes("disabled"), "switching blocked while idle");
});

// The reducer half: how this view's last turn ended.
type S = typeof chatPanelInitialState;
const run = (actions: Parameters<typeof chatPanelReducer>[1][]) => actions.reduce((s: S, a) => chatPanelReducer(s, a), chatPanelInitialState);
const outcome = (s: S) => deriveTaskRunState({ preparing: false, running: !!s.streamId, approvalPending: false, lastOutcome: s.lastOutcome });
const start = { type: "streamStart" as const, streamId: "s1", messageId: "m1" };
t("reducer: completed → 끝남, stopped → 멈춤, error → 오류, failed result → 오류", () => {
  ok(outcome(run([start, { type: "streamEnd" }])) === "done", "completed");
  ok(outcome(run([start, { type: "streamStopped" }])) === "stopped", "stopped");
  ok(outcome(run([start, { type: "streamStopped", by: "instructor" }])) === "stopped", "instructor stop");
  ok(outcome(run([start, { type: "streamError", error: "x" }])) === "error", "error");
  ok(outcome(run([start, { type: "streamEnd", failed: true }])) === "error", "failed result shown as 끝남");
});
t("reducer: a live turn and a new send clear the old outcome; dismissing the error keeps 오류 (negative controls)", () => {
  ok(outcome(run([start, { type: "streamError", error: "x" }, start])) === "running", "old error during a new run");
  ok(run([start, { type: "streamStopped" }, { type: "userSent", text: "다시" }]).lastOutcome === null, "old stop after a new send");
  ok(outcome(run([start, { type: "streamError", error: "x" }, { type: "streamEnd", dismissed: true }])) === "error", "dismissing the banner turned 오류 into 끝남");
  ok(outcome(chatPanelInitialState) === null, "fresh view guessed an outcome");
});

t("#2442: typed allowance endings are neutral pass checks; real errors remain errors", () => {
  for (const cause of ["exhausted", "expired"] as const) {
    const state = run([start, { type: "streamError", error: "이용권 확인", activityUnavailable: { cause, audience: "solo" } }]);
    ok(outcome(state) === "access", `${cause}: rail outcome`);
    const button = taskButton(render(outcome(state)), "t1");
    ok(button.includes('aria-label="고양이 페이지, 이용권 확인 필요"'), "accessible reason");
    ok(button.includes('data-intent="neutral"') && button.includes('data-icon="ticket"'), "neutral ticket icon");
    ok(!button.includes('data-icon="alert"'), "no failure icon");
  }
  for (const cause of ["exhausted", "expired"] as const) {
    const today = run([start, { type: "streamError", error: "오늘 무료 사용량을 다 썼어요.", activityUnavailable: { cause, audience: "solo", reopens: "midnight" } }]);
    ok(outcome(today) === "access_today", `${cause}: free use that reopens at midnight`);
    const button = taskButton(render(outcome(today)), "t1");
    ok(button.includes('aria-label="고양이 페이지, 오늘 이용 끝남"') && button.includes('data-intent="neutral"') && !button.includes("이용권"), "waiting for midnight names no pass");
  }
  // A class seat has no pass: the rail keeps its state from before, even if a reopening time came along.
  for (const cause of ["exhausted", "expired"] as const) for (const extra of [{}, { reopens: "midnight" as const }]) {
    const seat = run([start, { type: "streamError", error: "강사에게 알려 주세요.", activityUnavailable: { cause, audience: "classroom", ...extra } }]);
    ok(outcome(seat) === "error", `class ${cause}: rail outcome`);
    const button = taskButton(render(outcome(seat)), "t1");
    ok(button.includes('aria-label="고양이 페이지, 오류"') && !/이용권|오늘 이용/.test(button), `class ${cause}: no pass and no "today" at the rail`);
  }
  const card = { ending: "exhausted" as const, title: "이용권 확인", facts: [], primary: "이용권 확인", escape: "닫기", text: "이용권 확인" };
  const ended = run([start, { type: "streamError", error: card.text, trialEndCard: card }]);
  ok(outcome(ended) === "access", "typed end card without availability also classified");
  ok(outcome(chatPanelReducer(ended, { type: "streamEnd", dismissed: true })) === "access", "dismissal preserves reason");
  ok(chatPanelReducer(ended, { type: "userSent", text: "새 질문" }).lastOutcome === null, "new turn clears access state");
  ok(outcome(run([start, { type: "streamError", error: "이용권 확인이라는 문구가 있는 네트워크 오류" }])) === "error", "never classify by error prose");
  ok(outcome(run([start, { type: "streamError", error: "서버 오류" }])) === "error", "real failure preserved");
});

if (fail) { console.error(`task-run-state render: ${fail} failed`); process.exit(1); }
console.log("task-run-state render: all passed");
