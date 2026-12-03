// UX W4 (REQ-0411..REQ-0414, REQ-0416) — a failed turn that can be retried keeps the composer and offers
// 다시 시도 inside the failed turn; the support card is for account or pass reasons only. The real App,
// ChatPanel and task rail on the minimal DOM (fixtures/mini-dom.mjs): the learner types, the host's
// streamError arrives as the host really sends it, and the visible result is asserted.
// Bundled with esbuild and run with plain Node; the banner captures what the webview posts to the host.

import { click, mountPoint } from "./fixtures/mini-dom.mjs";
import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "../webview-ui/src/App";
import { activityFailure, responseEvidence } from "../src/activityAvailability";
import { sdkErrorDisplayText, sdkProviderErrorFriendly, SDK_STALL_FRIENDLY } from "../src/sdkCoachHelpers";
import { hostStreamError } from "../src/streamErrorMessage";
import { rateLimitStallText } from "../src/seatVocabulary";
import type { ChatConfig } from "../src/protocol";

const act: (fn: () => unknown) => Promise<void> = (React as unknown as { act: (fn: () => unknown) => Promise<void> }).act;
const posted = (globalThis as unknown as { __posted: Array<{ type: string; prompt?: string; text?: string }> }).__posted;
let fail = 0;
const tests: [string, () => void | Promise<void>][] = [];
const t = (label: string, fn: () => void | Promise<void>) => tests.push([label, fn]);
const ok = (v: unknown, m: string) => { if (!v) throw new Error(m); };
const eq = (a: unknown, b: unknown, m = "") => { if (a !== b) throw new Error(`${m} ${JSON.stringify(a)} !== ${JSON.stringify(b)}`); };

const UX = {
  coach: { naming_mode: "fixed" as const, fallback_name: "HypeProof", naming_prompt_md: "", personality_prompt_md: "" },
  suggestions: { initial: [], follow_up: [] },
  hints: { short_input: { enabled: false, min_chars: 0, message_md: "" }, roll_input_button: { enabled: false, label: "", probe_md: "" } },
  retry_button: { enabled: false, show_counter: false },
};
const personal = {
  model: "claude-sonnet-5", hasToken: true, proxyUrl: "http://localhost:8787",
  coach: { name: "HypeProof", personality: "", configured: true },
  profile: { profile_id: "p", activity_kind: "personal", observation: null, lesson: null, rehearsal: null, welcome: { greeting_md: "안녕하세요" }, model_selection: null, ux: UX },
  activity: { id: "p1", name: "내 작업", kind: "personal", workspace: "/tmp/p", verified: true },
  taskWorkspace: { scope: "s", revision: 1, activeTaskId: "t1", tasks: [{ id: "t1", title: "작업", createdAt: 1, updatedAt: 1, messageCount: 2 }], sourceSelection: null },
} as unknown as ChatConfig;
const view = { scope: "s", revision: 1, activeTaskId: "t1", sourceSelection: null, tasks: [{ id: "t1", title: "우리 반 고양이 갤러리", createdAt: 1, updatedAt: 1, messageCount: 2 }] };

type El = {
  getAttribute(n: string): string | null; hasAttribute(n: string): boolean; textContent: string; value: string; localName: string; parentElement: El | null;
  style: Record<string, string>; findAll(test: (e: El) => boolean): El[]; dispatchEvent(e: unknown): boolean;
};
const ev = (type: string, extra: Record<string, unknown> = {}) => ({
  type, bubbles: true, cancelable: true, defaultPrevented: false, timeStamp: Date.now(),
  preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...extra,
});
const cls = (el: El) => (el.getAttribute("class") ?? "").split(" ");
const ancestors = (el: El) => { const out: El[] = []; for (let n = el.parentElement; n; n = n.parentElement) out.push(n); return out; };

const mounted: Root[] = [];
async function hostMsg(data: Record<string, unknown>) {
  await act(async () => {
    const w = (globalThis as unknown as { window: { dispatchEvent(e: unknown): boolean } }).window;
    w.dispatchEvent({ type: "message", bubbles: false, data });
  });
}
async function app(config: ChatConfig = personal) {
  const host = mountPoint() as unknown as El;
  const root = createRoot(host as unknown as HTMLElement);
  mounted.push(root);
  await act(async () => { root.render(<App />); });
  await hostMsg({ type: "config", config });
  await hostMsg({ type: "taskWorkspaceState", view, activityId: "p1", taskId: "t1" });
  const textarea = () => host.findAll((e) => e.localName === "textarea")[0];
  const h = {
    host, textarea,
    inputCard: () => host.findAll((e) => cls(e).includes("hps-input"))[0],
    retryButtons: () => host.findAll((e) => e.localName === "button" && e.textContent.trim() === "다시 시도"),
    resendButtons: () => host.findAll((e) => e.localName === "button" && e.textContent.trim() === "다시 보내기"),
    supportCard: () => host.findAll((e) => e.getAttribute("aria-label") === "AI 이용 상태")[0],
    supportButton: () => host.findAll((e) => e.localName === "button" && e.textContent.trim() === "HypeProof 지원 문의")[0],
    runStates: () => host.findAll((e) => e.hasAttribute("data-run-state")).map((e) => e.getAttribute("data-run-state")),
    type: async (text: string) => { const ta = textarea(); await act(async () => { ta.value = text; ta.dispatchEvent(ev("input")); }); },
    enter: async () => act(async () => { textarea().dispatchEvent(ev("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, shiftKey: false, isComposing: false })); }),
    press: async (el: El) => act(async () => { click(el); }),
    text: () => host.textContent,
    /** Sends the prompt, opens the turn and lets the host fail it with `error`. */
    failTurn: async (prompt: string, error: Record<string, unknown>, streamId = "s1") => {
      await h.type(prompt);
      await h.enter();
      await hostMsg({ type: "streamStart", streamId, messageId: `a-${streamId}` });
      await hostMsg({ type: "streamError", streamId, ...error });
    },
  };
  return h;
}
const sent = (type: string) => posted.filter((m) => m.type === type);

const OVERLOADED = "AI 서비스가 지금 많이 바빠요. 잠시 뒤에 다시 시도해 주세요.";
const TIMEOUT = "응답 시간이 초과됐어요. 다시 보내 주세요.";
const STALLED = SDK_STALL_FRIENDLY;
const SESSION_TIMEOUT = "세션 시간이 초과됐어요. 다시 보내 주세요.";

// TC-0456
t("test_tc_0456_a_retryable_overloaded_failure_keeps_the_composer_enabled_and_typable", async () => {
  const h = await app();
  await h.failTurn("안녕", { error: OVERLOADED, activityUnavailable: { cause: "outage", audience: "solo" }, retry: true });
  ok(h.retryButtons().length === 1, "the failed turn offers 다시 시도");
  const ta = h.textarea();
  ok(ta, "the composer textarea is drawn");
  eq(ta.hasAttribute("disabled"), false, "textarea is not disabled");
  eq(ta.hasAttribute("readonly"), false, "textarea is not read-only");
  eq(h.inputCard().hasAttribute("hidden"), false, "the composer card is not hidden");
  eq(h.supportCard(), undefined, "no support card replaces the composer");
  await h.type("이어서 질문할게요");
  eq(h.textarea().value, "이어서 질문할게요", "the learner can keep typing");
});

// TC-0457
t("test_tc_0457_retry_button_is_inside_the_failed_turn_at_least_40px_and_posts_one_retryMessage", async () => {
  const cases: [string, Record<string, unknown>][] = [
    ["timeout with activityUnavailable", { error: TIMEOUT, activityUnavailable: { cause: "outage", audience: "solo" }, retry: true }],
    ["timeout without activityUnavailable", { error: TIMEOUT }],
    ["stalled without activityUnavailable", { error: STALLED }],
    ["stalled without activityUnavailable and with retry:true", { error: STALLED, retry: true }],
    // The host's retry:true decides: a timeout sentence that says 세션 is still a timeout, not a login problem.
    ["session timeout with retry:true", { error: SESSION_TIMEOUT, retry: true }],
    ["session timeout with retry:true and activityUnavailable", { error: SESSION_TIMEOUT, activityUnavailable: { cause: "outage", audience: "solo" }, retry: true }],
  ];
  for (const [label, error] of cases) {
    const h = await app();
    posted.length = 0;
    await h.failTurn("안녕", error);
    const buttons = h.retryButtons();
    eq(buttons.length, 1, `${label}: one 다시 시도`);
    const button = buttons[0];
    const up = ancestors(button);
    ok(up.some((e) => cls(e).includes("hps-failed-turn")), `${label}: the button sits inside the failed turn`);
    ok(up.some((e) => cls(e).includes("hps-messages")), `${label}: the failed turn is part of the conversation`);
    ok(!up.some((e) => e.localName === "footer"), `${label}: not in the composer footer`);
    eq(h.resendButtons().length, 0, `${label}: no separate 다시 보내기 outside the failed turn`);
    ok(parseFloat(button.style.minWidth || button.style.width) >= 40, `${label}: at least 40 px wide`);
    ok(parseFloat(button.style.minHeight || button.style.height) >= 40, `${label}: at least 40 px high`);
    posted.length = 0;
    await h.press(button);
    const retries = sent("retryMessage");
    eq(retries.length, 1, `${label}: exactly one retryMessage`);
    eq(retries[0].prompt, "안녕", `${label}: the same prompt goes again`);
  }
});

// TC-0458
t("test_tc_0458_support_card_only_for_account_or_pass_reasons", async () => {
  const retryable: [string, Record<string, unknown>][] = [
    ["overloaded", { error: OVERLOADED, activityUnavailable: { cause: "outage", audience: "solo" }, retry: true }],
    ["timeout", { error: TIMEOUT }],
    ["stalled", { error: STALLED }],
  ];
  for (const [label, error] of retryable) {
    const h = await app();
    await h.failTurn("안녕", error);
    eq(h.supportCard(), undefined, `${label}: no support card`);
    eq(h.supportButton(), undefined, `${label}: no support button`);
    eq(h.retryButtons().length, 1, `${label}: the retry is offered instead`);
    eq(h.inputCard().hasAttribute("hidden"), false, `${label}: composer shown`);
  }
  // A rate limit or an unproven cause is neither an account nor a pass reason: no support card, composer kept.
  const notAccount: [string, Record<string, unknown>][] = [
    ["요청 제한", { error: "AI 요청이 일시적으로 제한되었습니다. 잠시 후 다시 시도해 주세요. 자원 소진 여부는 확인되지 않았습니다.", activityUnavailable: { cause: "limited", audience: "solo" }, retry: false }],
    ["원인 미상", { error: "AI 실행을 완료하지 못했습니다. 원인이 확인되지 않아 담당자의 확인이 필요합니다.", activityUnavailable: { cause: "unknown", audience: "solo" } }],
  ];
  for (const [label, error] of notAccount) {
    const h = await app();
    await h.failTurn("안녕", error);
    eq(h.supportCard(), undefined, `${label}: no support card`);
    eq(h.supportButton(), undefined, `${label}: no support button`);
    eq(h.inputCard().hasAttribute("hidden"), false, `${label}: composer shown`);
    eq(h.textarea().hasAttribute("disabled"), false, `${label}: composer enabled`);
  }
  for (const cause of ["limited", "unknown"]) {
    const h = await app({ ...personal, activityUnavailable: { cause, audience: "solo" } } as ChatConfig);
    eq(h.supportCard(), undefined, `${cause} in the config: no support card`);
    ok(h.host.findAll((e) => e.getAttribute("data-testid") === "outage-line").length === 1, `${cause} in the config: the short status line instead`);
    eq(h.inputCard().hasAttribute("hidden"), false, `${cause} in the config: composer shown`);
  }
  const account: [string, Record<string, unknown>][] = [
    ["로그인 필요", { error: "참여 인증을 확인하지 못해 AI를 실행할 수 없습니다. 참여 코드를 확인해 주세요.", activityUnavailable: { cause: "auth", audience: "solo" }, retry: false }],
    ["만료", { error: "참여 인증의 이용 기간이 끝나 AI를 실행할 수 없습니다.", activityUnavailable: { cause: "expired", audience: "solo" }, retry: false }],
    ["패스 만료", { error: "이용권 기간이 끝났어요.", activityUnavailable: { cause: "expired", audience: "solo" } }],
    ["패스 소진", { error: "이 활동에 배정된 AI 자원을 모두 사용했습니다.", activityUnavailable: { cause: "exhausted", audience: "solo" } }],
  ];
  for (const [label, error] of account) {
    const h = await app();
    await h.failTurn("안녕", error);
    ok(h.supportCard(), `${label}: the support card is shown`);
    ok(h.supportButton(), `${label}: HypeProof 지원 문의 is offered`);
    eq(h.retryButtons().length, 0, `${label}: no inline retry`);
    ok(h.inputCard().hasAttribute("hidden"), `${label}: the composer is held`);
    await h.type("남길 글");
    eq(h.textarea().value, "남길 글", `${label}: the draft is still kept`);
  }
});

// A busy service known before any turn failed: a short line, no support card, and the next send fails into the inline retry.
t("an outage already in the config shows a short busy line, no support card, and the next send can fail into the inline retry", async () => {
  const h = await app({ ...personal, activityUnavailable: { cause: "outage", audience: "solo" } } as ChatConfig);
  eq(h.supportCard(), undefined, "no support card before any failure");
  ok(h.text().includes("서비스가 지금 바쁘거나 연결되지 않아요"), "a short status line says the service is busy or unavailable");
  eq(h.inputCard().hasAttribute("hidden"), false, "composer shown");
  eq(h.textarea().hasAttribute("readonly"), false, "composer writable");
  posted.length = 0;
  await h.failTurn("안녕", { error: OVERLOADED, retry: true });
  eq(sent("sendMessage").length, 1, "the send went out");
  eq(sent("sendMessage")[0].text, "안녕", "with the typed text");
  eq(h.retryButtons().length, 1, "the failure shows the inline retry");
  eq(h.supportCard(), undefined, "still no support card");
});

// TC-0459
t("test_tc_0459_the_next_successful_streamEnd_clears_the_header_error_and_the_task_badge", async () => {
  const h = await app();
  await h.failTurn("안녕", { error: TIMEOUT, retry: true }, "s1");
  ok(h.runStates().includes("error"), "while failed: the header and the task show 오류");
  ok(h.runStates().filter((s) => s === "error").length >= 2, "both the header status and the task badge show it");
  posted.length = 0;
  await h.press(h.retryButtons()[0]);
  eq(sent("retryMessage").length, 1, "retry posted");
  await hostMsg({ type: "streamStart", streamId: "s2", messageId: "a-s2" });
  // The old turn's late events never decide the state of the current turn.
  await hostMsg({ type: "streamError", streamId: "s1", error: TIMEOUT, retry: true });
  eq(h.retryButtons().length, 0, "a late error of the old turn is ignored while the new turn runs");
  await hostMsg({ type: "streamEnd", streamId: "s2" });
  ok(!h.runStates().includes("error"), "no 오류 in the header or on the task after a successful end");
  eq(h.retryButtons().length, 0, "the failed turn's retry is gone");
  ok(!h.text().includes(TIMEOUT), "the error text is gone");
  await hostMsg({ type: "streamError", streamId: "s1", error: TIMEOUT, retry: true });
  ok(!h.runStates().includes("error"), "a late error of the finished old turn changes nothing");
});

// TC-0461
t("test_tc_0461_the_exact_529_message_the_host_sends_shows_the_retry_and_an_enabled_composer", async () => {
  const err = Object.assign(new Error("Claude Code returned an error result: API Error: 529 overloaded"), { status: 529 });
  const evidence = { status: 529 };
  const message = hostStreamError({
    streamId: "s1", err, evidence, error: sdkErrorDisplayText(err, "solo"),
    unavailable: activityFailure(evidence, "solo"), requestId: "req-529",
  });
  eq(message.retry, true, "the host marks a 529 retryable");
  eq(message.error, sdkProviderErrorFriendly(529), "the copy the host really shows for a 529");
  const h = await app();
  await h.type("안녕");
  await h.enter();
  await hostMsg({ type: "streamStart", streamId: "s1", messageId: "a1" });
  await hostMsg(message as unknown as Record<string, unknown>);
  eq(h.retryButtons().length, 1, "the 다시 시도 button is shown");
  eq(h.supportCard(), undefined, "no support card");
  eq(h.textarea().hasAttribute("disabled"), false, "composer enabled");
  eq(h.textarea().hasAttribute("readonly"), false, "composer writable");
  eq(h.inputCard().hasAttribute("hidden"), false, "composer card shown");
  posted.length = 0;
  await h.press(h.retryButtons()[0]);
  eq(sent("retryMessage").length, 1, "retry posts once");
  eq(sent("retryMessage")[0].prompt, "안녕", "same prompt");

  // The real 529 body names its type: {"type":"error","error":{"type":"overloaded_error",...}}.
  const typedEvidence = responseEvidence(529, JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } }));
  eq(typedEvidence.type, "overloaded_error", "the host reads the body's type");
  const typed = hostStreamError({
    streamId: "s2", err, evidence: typedEvidence, error: sdkErrorDisplayText(err, "solo"),
    unavailable: activityFailure(typedEvidence, "solo"), requestId: "req-529b",
  });
  eq(typed.retry, true, "a 529 with overloaded_error is retryable too");
  const h2 = await app();
  await h2.type("안녕");
  await h2.enter();
  await hostMsg({ type: "streamStart", streamId: "s2", messageId: "a2" });
  await hostMsg(typed as unknown as Record<string, unknown>);
  eq(h2.retryButtons().length, 1, "typed 529: the 다시 시도 button is shown");
  eq(h2.supportCard(), undefined, "typed 529: no support card");
  eq(h2.textarea().hasAttribute("disabled"), false, "typed 529: composer enabled");
  eq(h2.inputCard().hasAttribute("hidden"), false, "typed 529: composer card shown");
});

// A stream that stalled behind a 429: the host's exact message retries inside the failed turn, no support card.
t("a stall whose last status was 429 reaches the webview retryable and shows 다시 시도 in the failed turn", async () => {
  for (const audience of ["solo", "classroom"] as const) {
    const err = Object.assign(new Error(rateLimitStallText(audience)), { name: "CoachStallError", status: 429 });
    const evidence = { status: 429 };
    const message = hostStreamError({ streamId: "s1", err, evidence, error: err.message, unavailable: activityFailure(evidence, audience) });
    eq(message.retry, true, `${audience}: the host marks a 429 stall retryable`);
    const h = await app();
    posted.length = 0;
    await h.type("안녕");
    await h.enter();
    await hostMsg({ type: "streamStart", streamId: "s1", messageId: "a1" });
    await hostMsg(message as unknown as Record<string, unknown>);
    const buttons = h.retryButtons();
    eq(buttons.length, 1, `${audience}: one 다시 시도`);
    ok(ancestors(buttons[0]).some((e) => cls(e).includes("hps-failed-turn")), `${audience}: inside the failed turn`);
    eq(h.supportCard(), undefined, `${audience}: no support card`);
    eq(h.textarea().hasAttribute("disabled"), false, `${audience}: composer enabled`);
    posted.length = 0;
    await h.press(buttons[0]);
    eq(sent("retryMessage").length, 1, `${audience}: retry posts once`);
    eq(sent("retryMessage")[0].prompt, "안녕", `${audience}: same prompt`);
  }
});

(async () => {
  for (const [label, fn] of tests) {
    try { await fn(); console.log(`  ok   ${label}`); } catch (e) { console.error(`  FAIL ${label}: ${(e as Error).message}`); if (process.env.HPS_TEST_STACK) console.error((e as Error).stack); fail++; }
  }
  for (const r of mounted) await act(async () => r.unmount());
  if (fail) { console.error(`\n${fail} failed-turn-retry check(s) failed`); process.exit(1); }
  console.log(`\n${tests.length} failed-turn-retry checks passed`);
  process.exit(0);
})();
