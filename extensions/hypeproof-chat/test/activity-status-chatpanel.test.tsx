// REQ-KNOW-68 (CGP-KNOW-R-036) — the real ChatPanel on the minimal DOM: when the activity can no longer run
// AI the status is shown, the composer is held with the draft kept, 상태 다시 확인 asks the host, and the
// end-of-trial pass card is never drawn (retired 2026-11-13, REQ-L12 ①–④ removed). Deleting the status wiring in ChatPanel must fail this file.
// Bundled with esbuild and run with plain Node; the banner captures what the panel posts to the host.

import { click, mountPoint } from "./fixtures/mini-dom.mjs";
import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { ChatPanel } from "../webview-ui/src/ChatPanel";
import { App } from "../webview-ui/src/App";
import { ACTIVITY_CAUSE_COPY, ACTIVITY_CAUSE_HEADLINE, REOPENS_COPY, type ActivityCause, type ActivityUnavailable } from "../src/activityAvailability";
import { TURN_DELAY_END_TEXT, TURN_DELAY_TEXT } from "../src/turnDelay";
import type { ChatConfig, TrialEndCardView } from "../src/protocol";

const act: (fn: () => unknown) => Promise<void> = (React as unknown as { act: (fn: () => unknown) => Promise<void> }).act;
const posted = (globalThis as unknown as { __posted: Array<{ type: string; action?: string }> }).__posted;
let fail = 0;
const tests: [string, () => void | Promise<void>][] = [];
const t = (label: string, fn: () => void | Promise<void>) => tests.push([label, fn]);
const ok = (v: unknown, m: string) => { if (!v) throw new Error(m); };
const eq = (a: unknown, b: unknown, m = "") => { if (a !== b) throw new Error(`${m} ${JSON.stringify(a)} !== ${JSON.stringify(b)}`); };

const noop = () => {};
const UX = {
  coach: { naming_mode: "fixed" as const, fallback_name: "HypeProof", naming_prompt_md: "", personality_prompt_md: "" },
  suggestions: { initial: [], follow_up: [] },
  hints: { short_input: { enabled: false, min_chars: 0, message_md: "" }, roll_input_button: { enabled: false, label: "", probe_md: "" } },
  retry_button: { enabled: false, show_counter: false },
};
const classroom = {
  model: "claude-sonnet-5", hasToken: true, proxyUrl: "http://localhost:8787",
  coach: { name: "HypeProof", personality: "", configured: true },
  profile: { profile_id: "class-a", activity_kind: "classroom", observation: null, lesson: null, rehearsal: null, welcome: { greeting_md: "안녕하세요" }, model_selection: null, ux: UX },
  activity: { id: "a1", name: "수업", kind: "classroom", workspace: "/tmp/w", verified: true },
} as unknown as ChatConfig;
const personal = {
  ...classroom, profile: { ...(classroom as unknown as { profile: object }).profile, activity_kind: "personal" },
  activity: { id: "p1", name: "내 작업", kind: "personal", workspace: "/tmp/p", verified: true },
} as unknown as ChatConfig;
const card: TrialEndCardView = { ending: "exhausted", title: "무료 사용량을 모두 썼습니다", facts: ["사실 하나"], primary: "이용권 보기", escape: "닫기", productId: "pass-lite", text: "무료 사용량을 모두 썼습니다" };

type El = {
  getAttribute(n: string): string | null; hasAttribute(n: string): boolean; textContent: string; value: string; localName: string; parentElement: El | null;
  findAll(test: (e: El) => boolean): El[]; dispatchEvent(e: unknown): boolean;
};
const ev = (type: string, extra: Record<string, unknown> = {}) => ({
  type, bubbles: true, cancelable: true, defaultPrevented: false, timeStamp: Date.now(),
  preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...extra,
});

const mounted: Root[] = [];
// The access footer renders a <select>; the minimal DOM has no `options` list for it.
{
  const proto = Object.getPrototypeOf(mountPoint());
  if (!("options" in proto)) Object.defineProperty(proto, "options", { get(this: El) { return this.findAll((e) => e.localName === "option"); } });
}
async function harness(config: ChatConfig, extra: Record<string, unknown> = {}) {
  const sent: string[] = [];
  const calls = { dismiss: 0, passes: 0, report: 0 };
  const host = mountPoint() as unknown as El;
  const root = createRoot(host as unknown as HTMLElement);
  mounted.push(root);
  const props: Record<string, unknown> = {
    messages: [], streaming: false, streamingId: null, error: null, errorRequestId: null, errorRunbookUrl: null, canRetryLast: false,
    pageNotice: null, aiNotice: null, stopNotice: null, openWorldId: null, publish: null, incomingImage: null,
    onSend: (text: string) => { sent.push(text); }, onRetry: noop, onRetryLast: noop, onDismissError: () => { calls.dismiss++; }, onCancel: noop, onClear: noop,
    onSetToken: noop, onSettings: noop, onRunCode: noop, onNamingRitual: noop, onSaveCoach: noop,
    onReportProblem: () => { calls.report++; }, onInstallUpdate: noop, onDismissUpdate: noop, onPublish: noop,
    config, instructor: false, ...extra,
  };
  await act(async () => { root.render(<ChatPanel {...(props as React.ComponentProps<typeof ChatPanel>)} />); });
  const textarea = () => host.findAll((e) => e.localName === "textarea")[0];
  const button = (label: string) => host.findAll((e) => e.localName === "button" && e.textContent.trim() === label)[0];
  return {
    sent, calls, button,
    status: () => host.findAll((e) => e.getAttribute("aria-label") === "AI 이용 상태")[0],
    announcer: () => host.findAll((e) => e.getAttribute("data-testid") === "activity-status-announcer")[0],
    inputCard: () => host.findAll((e) => (e.getAttribute("class") ?? "").split(" ").includes("hps-input"))[0],
    cardTitle: () => host.findAll((e) => e.textContent === card.title && e.localName === "h3")[0],
    type: async (text: string) => { const ta = textarea(); await act(async () => { ta.value = text; ta.dispatchEvent(ev("input")); }); },
    enter: async () => act(async () => { textarea().dispatchEvent(ev("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, shiftKey: false, isComposing: false })); }),
    draft: () => textarea().value,
    press: async (el: El) => act(async () => { click(el); }),
    text: () => (host as unknown as { textContent: string }).textContent,
  };
}
const status = (cause: ActivityCause, audience: ActivityUnavailable["audience"] = "solo"): ActivityUnavailable => ({ cause, audience });

t("control: with no status the composer sends and nothing of the status is drawn", async () => {
  const h = await harness(personal);
  eq(h.status(), undefined, "no status");
  await h.type("안녕");
  await h.enter();
  eq(h.sent.length, 1, "the send goes out");
});

// UX W4: the support card is for account or pass reasons only; an outage, a temporary limit and an unknown cause
// are never one (see the outage tests and the limited/unknown test below).
t("every cause is shown with its own sentence, the composer is held and the draft is kept", async () => {
  const causes: ActivityCause[] = ["auth", "expired", "ended", "class_over", "class_closed", "paused", "exhausted", "forbidden", "not_started", "revoked"];
  for (const cause of causes) {
    const h = await harness(personal, { activityUnavailable: status(cause), error: "x" });
    ok(h.status(), `status drawn for ${cause}`);
    eq(h.announcer()?.getAttribute("role"), "status", "announced");
    ok(h.text().includes(cause.startsWith("class_") ? ACTIVITY_CAUSE_HEADLINE[cause] : ACTIVITY_CAUSE_COPY[cause]), `the ${cause} sentence`);
    ok(h.text().includes("내 파일을 계속") || h.text().includes("저장된 내 파일") || !!h.button("내 파일 열기"), "files stay");
    await h.type("고양이 그려 줘");
    await h.enter();
    eq(h.sent.length, 0, `send held for ${cause}`);
    eq(h.draft(), "고양이 그려 줘", `draft kept for ${cause}`);
  }
});

t("UX W4: a temporary limit or an unknown cause draws no support card; the composer stays and the send goes out", async () => {
  for (const cause of ["limited", "unknown"] as ActivityCause[]) {
    const h = await harness(personal, { activityUnavailable: status(cause), error: "x" });
    eq(h.status(), undefined, `${cause}: no support card after a failed turn`);
    eq(h.button("상태 다시 확인"), undefined, `${cause}: no support card button`);
    eq(h.inputCard().hasAttribute("hidden"), false, `${cause}: the composer card is shown`);
    await h.type("다시 물어볼게요"); await h.enter();
    eq(h.sent.length, 1, `${cause}: the send goes out`);
    const idle = await harness({ ...personal, activityUnavailable: status(cause) } as ChatConfig);
    eq(idle.status(), undefined, `${cause}: no support card without a failed turn`);
    ok(idle.text().includes("서비스가 바쁘거나 연결되지 않아요"), `${cause}: the short status line is shown`);
    await idle.type("질문"); await idle.enter();
    eq(idle.sent.length, 1, `${cause}: the send goes out without a failed turn`);
  }
});

t("the status also comes from the host config and from the selected access choice", async () => {
  let h = await harness({ ...personal, activityUnavailable: status("paused", "classroom") } as ChatConfig);
  ok(h.status() && h.text().includes(ACTIVITY_CAUSE_COPY.paused), "config.activityUnavailable");
  await h.type("질문"); await h.enter(); eq(h.sent.length, 0, "held from config too");
  const choice = (state: string) => ({ id: "pass-1", label: "이용권", mode: "included", source_kind: "class", can_request: false, active: true, available: true, state, ends_at: 0, allowed: { models: [], efforts: [], features: [], runtimes: [] }, resources: [] });
  const access = { status: "ready", selected: "pass-1", view: { schema: "hps-access-view/1", configured: true, as_of: "2026-10-20T00:00:00Z", choices: [choice("ended")] } };
  h = await harness({ ...classroom, access } as unknown as ChatConfig);
  ok(h.status() && h.text().includes(ACTIVITY_CAUSE_COPY.ended), "an ended funding choice is shown");
  h = await harness({ ...classroom, access: { ...access, view: { ...access.view, choices: [choice("active")] } } } as unknown as ChatConfig);
  eq(h.status(), undefined, "an active choice shows nothing (negative control)");
});

t("상태 다시 확인 clears the error and asks the host to re-read access; nothing is sent", async () => {
  // UX W4: an outage no longer holds the composer behind this card, so the recover press is proved on a pause.
  const h = await harness(personal, { activityUnavailable: status("paused"), error: "x" });
  await h.type("남겨 둘 글");
  posted.length = 0;
  await h.press(h.button("상태 다시 확인"));
  ok(posted.some((m) => m.type === "refreshAccess"), "refreshAccess posted");
  eq(h.calls.dismiss, 1, "the error is dismissed");
  eq(h.sent.length, 0, "recover never sends");
  eq(h.draft(), "남겨 둘 글", "draft untouched");
});

t("#3302: a used-up amount that comes back says when, without support in the line; class seats keep theirs", async () => {
  const seats: [ActivityUnavailable, keyof typeof REOPENS_COPY][] = [
    [{ cause: "exhausted", audience: "solo", reopens: "midnight" }, "free"],
    [{ cause: "exhausted", audience: "solo", reopens: "midnight", account: true }, "day"],
    [{ cause: "exhausted", audience: "solo", reopens: "next_month", account: true }, "month"],
  ];
  for (const [activityUnavailable, key] of seats) {
    const h = await harness(personal, { activityUnavailable, error: "x" }), copy = REOPENS_COPY[key];
    eq(h.status().findAll((e) => e.localName === "h3")[0].textContent, copy.headline, key);
    ok([...copy.headline].length <= 20, `${key}: one line`);
    ok(h.status().textContent.includes(copy.body), `${key}: when it comes back`);
    const line = h.status().findAll((e) => cls(e).includes("hps-activity-status-contact"))[0].textContent;
    eq(line, `다시 쓰려면 ${copy.again}`, key);
    ok(!/구매|결제|이용권|US\$/.test(h.status().textContent), `${key}: no price and no purchase`);
    ok(h.button("내 파일 열기") && h.button("상태 다시 확인") && h.button("HypeProof 지원 문의"), `${key}: the buttons stay`);
  }
  const unknown = await harness(personal, { activityUnavailable: status("exhausted"), error: "x" });
  ok(unknown.text().includes("HypeProof 지원팀에 이용 상태를 문의해 주세요."), "no known time: support, as before");
  const inClass = await harness(classroom, { activityUnavailable: { ...seats[0][0], audience: "classroom" }, error: "x" });
  eq(inClass.status().findAll((e) => e.localName === "h3")[0].textContent, ACTIVITY_CAUSE_HEADLINE.exhausted, "class seat unchanged");
});

t("#3302: when the time has passed the message box comes back by itself, once, and nothing is sent", async () => {
  const realNow = Date.now, realInterval = globalThis.setInterval;
  const ticks: (() => void)[] = [];
  const at = realNow() + 60_000;
  try {
    (globalThis as { setInterval: unknown }).setInterval = (fn: () => void, ms: number) => { if (ms === 15_000) ticks.push(fn); return realInterval(() => {}, 1e8).unref(); };
    const h = await harness(personal, { activityUnavailable: { cause: "exhausted", audience: "solo", reopens: "midnight", account: true, reopensAt: at }, error: "x" });
    await h.type("남겨 둘 글");
    posted.length = 0;
    await act(async () => { ticks.forEach((f) => f()); });
    eq(h.calls.dismiss, 0, "not before the time");
    Date.now = () => at + 59_000;
    await act(async () => { ticks.forEach((f) => f()); });
    eq(h.calls.dismiss, 0, "a clock that runs a little ahead does not ask too early");
    Date.now = () => at + 60_000;
    await act(async () => { ticks.forEach((f) => f()); ticks.forEach((f) => f()); });
    eq(h.calls.dismiss, 1, "the card goes once");
    ok(posted.some((m) => m.type === "refreshAccess"), "the host reads the state again");
    eq(h.sent.length, 0, "nothing is sent"); eq(h.draft(), "남겨 둘 글", "the draft stays");
  } finally { Date.now = realNow; globalThis.setInterval = realInterval; }
});

t("the file buttons ask the host, the token button only on auth and expired, support opens the report", async () => {
  let h = await harness(personal, { activityUnavailable: status("auth"), error: "x" });
  posted.length = 0;
  await h.press(h.button("내 파일 열기")); await h.press(h.button("내 파일 내보내기"));
  eq(posted.filter((m) => m.type === "activityLocalFile").map((m) => m.action).join(), "open,export");
  await h.press(h.button("참여 코드 확인")); ok(posted.some((m) => m.type === "setToken"), "setToken posted");
  await h.press(h.button("HypeProof 지원 문의")); eq(h.calls.report, 1);
  for (const cause of ["ended", "paused", "exhausted", "forbidden", "outage", "limited", "unknown", "revoked"] as ActivityCause[]) {
    h = await harness(personal, { activityUnavailable: status(cause), error: "x" });
    eq(h.button("참여 코드 확인"), undefined, `no token button for ${cause}`);
  }
  h = await harness(personal, { activityUnavailable: status("expired"), error: "x" });
  ok(h.button("참여 코드 확인"), "expired has it");
});

t("solo seat: the status is shown and a card from an older host draws no pass card (2026-11-13)", async () => {
  const h = await harness(personal, { activityUnavailable: status("exhausted"), error: "x", trialEndCard: card, onTrialEndCardPasses: () => { h.calls.passes++; } });
  ok(h.status(), "status"); eq(h.cardTitle(), undefined, "no trial card on a solo seat");
  ok(!h.text().includes("이용권 보기"), "no pass button");
  eq(h.calls.passes, 0);
});

t("classroom seat: no trial card and no purchase, even if the status says solo or the host sent a card", async () => {
  for (const audience of ["classroom", "solo"] as const) {
    const h = await harness(classroom, { activityUnavailable: status("exhausted", audience), error: "x", trialEndCard: card, onTrialEndCardPasses: noop });
    ok(h.status(), "status shown to the class seat");
    eq(h.cardTitle(), undefined, `no card (status audience ${audience})`);
    ok(!h.text().includes("이용권 보기"), "no purchase button");
    if (audience === "classroom") ok(h.text().includes("강사"), "names the instructor");
  }
  // And with no status at all a class seat's stray card is not drawn either.
  const h = await harness(classroom, { error: "x", trialEndCard: card, onTrialEndCardPasses: noop });
  eq(h.cardTitle(), undefined, "no card without a status");
  const solo = await harness(personal, { error: "x", trialEndCard: card, onTrialEndCardPasses: noop });
  eq(solo.cardTitle(), undefined, "a solo seat gets no card either (the pass card is retired)");
});

t("takeaway is opt-in and its class-ended button reaches the host", async () => {
  for (const config of [personal, classroom]) {
    const off = await harness(config, { activityUnavailable: status("ended"), error: "x" });
    eq(off.button("내 작업 가져가기"), undefined, "hidden by default");
    const on = await harness({ ...config, workTakeawayEnabled: true }, { activityUnavailable: status("ended"), error: "x" });
    posted.length = 0;
    await on.press(on.button("내 작업 가져가기"));
    ok(posted.some(m => m.type === "workTakeaway"), "takeaway request posted");
  }
});

t("takeaway is not offered for outage, limited, auth or other non-end causes", async () => {
  for (const config of [personal, classroom]) {
    for (const cause of ["limited", "auth", "forbidden", "paused", "exhausted", "expired", "not_started", "unknown", "revoked"]) {
      const on = await harness({ ...config, workTakeawayEnabled: true }, { activityUnavailable: status(cause as never), error: "x" });
      eq(on.button("내 작업 가져가기"), undefined, cause + " must not offer the takeaway");
      // UX W4: limited and unknown are not account or pass reasons, so they draw no status card at all.
      if (cause === "limited" || cause === "unknown") eq(on.button("상태 다시 확인"), undefined, "no status card for " + cause);
      else ok(on.button("상태 다시 확인"), "positive control: status card renders for " + cause);
    }
  }
});


// CGP-KNOW-D-036 — the status is a screen in the composer's place, not a banner in the message list.
const ancestors = (el: El) => { const out: El[] = []; for (let n = el.parentElement; n; n = n.parentElement) out.push(n); return out; };
const cls = (el: El) => (el.getAttribute("class") ?? "").split(" ");
t("D-036: the status screen takes the composer area; the input card is hidden and the draft survives", async () => {
  for (const config of [personal, classroom]) {
    const h = await harness(config, { activityUnavailable: status("ended"), error: "x" });
    const up = ancestors(h.status());
    ok(up.some((e) => e.localName === "footer" && cls(e).includes("hps-input-area")), "status sits in the composer footer");
    ok(!up.some((e) => cls(e).includes("hps-messages")), "not inside the message list");
    ok(h.inputCard().hasAttribute("hidden"), "the composer card is hidden while the screen shows");
    await h.type("남길 초안"); eq(h.draft(), "남길 초안", "the hidden draft keeps its text");
    const control = await harness(config);
    eq(control.inputCard().hasAttribute("hidden"), false, "negative control: no status, composer card shown");
  }
});

t("D-036: cause headline, 아직 할 수 있는 것 list with enabled own-file buttons, 다시 쓰려면 contact, announced", async () => {
  const causes: ActivityCause[] = ["auth", "expired", "ended", "class_over", "class_closed", "paused", "exhausted", "forbidden", "not_started", "outage", "limited", "unknown", "revoked"];
  ok(new Set(causes.map((c) => ACTIVITY_CAUSE_HEADLINE[c])).size === causes.length, "one headline per cause");
  // UX W4: the status screen is drawn only for account or pass causes.
  for (const cause of causes.filter((c) => c !== "outage" && c !== "limited" && c !== "unknown")) for (const config of [personal, classroom]) {
    const h = await harness(config, { activityUnavailable: status(cause, config === classroom ? "classroom" : "solo"), error: "x", trialEndCard: card, onTrialEndCardPasses: noop });
    eq(h.announcer().textContent, "", `${cause}: the live region starts empty so its later text is announced`);
    await act(async () => { await new Promise((r) => setTimeout(r, 150)); });
    const headline = h.status().findAll((e) => e.localName === "h3")[0];
    eq(headline?.textContent, ACTIVITY_CAUSE_HEADLINE[cause], `${cause}: headline names the cause`);
    ok([...headline.textContent].length <= 20, `${cause}: headline fits one line at 740px (<= 20 characters)`);
    eq(h.status().getAttribute("aria-describedby"), headline.getAttribute("id"), `${cause}: the region is described by its headline`);
    const sub = h.status().findAll((e) => e.localName === "h4")[0];
    const over = cause.startsWith("class_"); // no class now: no heading about what is still possible, no contact line
    eq(sub?.textContent, over ? undefined : "아직 할 수 있는 것", `${cause}: list heading`);
    const items = h.status().findAll((e) => e.localName === "li");
    for (const label of ["내 파일 열기", "내 파일 내보내기"]) {
      const li = items.find((e) => e.findAll((b) => b.localName === "button" && b.textContent === label).length === 1);
      ok(li, `${cause}: ${label} is a list item with its button`);
      ok(!li!.findAll((b) => b.localName === "button")[0].hasAttribute("disabled"), `${cause}: ${label} enabled`);
    }
    const contact = h.status().findAll((e) => cls(e).includes("hps-activity-status-contact"))[0];
    ok(over ? !contact : contact && contact.textContent.startsWith("다시 쓰려면"), `${cause}: contact line`);
    ok(over || contact.textContent.includes(config === classroom ? "강사" : "HypeProof 지원팀"), `${cause}: contact names the right person`);
    ok(h.announcer().textContent.includes(ACTIVITY_CAUSE_HEADLINE[cause]), `${cause}: the live region announces the headline`);
    const wayOn = cause === "class_closed" ? "수업이 다시 열리면 '상태 다시 확인'을 눌러 주세요." : undefined;
    eq(h.status().findAll((e) => cls(e).includes("hps-activity-status-way-on"))[0]?.textContent, wayOn, `${cause}: only a class that can open again names the way on`);
    ok(h.announcer().textContent.includes("다시 열리면") === !!wayOn, `${cause}: the live region says the way on too`);
    ok(!/구매|결제|이용권 보기/.test(h.status().textContent), `${cause}: no payment on any seat, even with a card sent`);
  }
});

// The press on a class that is not open: the screen stays, the press is answered, and only the host's yes opens the box.
t("상태 다시 확인 on a class that is not open keeps the screen until the host says that it is open", async () => {
  for (const cause of ["class_closed", "class_over"] as const) await withApp(classroom, async (a) => {
    const id = await a.ask("별을 더 크게 해 줘");
    // The turn's own refusal first; the host's answers to a press come as "activity".
    const refused = (extra?: Msg) => a.dispatch({ type: "streamError", streamId: extra ? "activity" : id, error: "x", retry: false, activityUnavailable: { cause, audience: "classroom", ...extra } });
    const sign = () => a.host.findAll((e) => e.getAttribute("data-testid") === "activity-status-checked")[0];
    const press = () => act(async () => { click(a.buttons("상태 다시 확인")[0]); });
    await refused();
    ok(a.supportCard() && !a.composerEnabled(), `${cause}: the screen is up (control)`);
    eq(sign()?.textContent, "", `${cause}: no sign before a press`);
    for (const at of [Date.UTC(2026, 11, 31, 1, 0), Date.UTC(2026, 11, 31, 1, 0, 20)]) {
      posted.length = 0; await press();
      eq((posted as unknown as Msg[]).find((m) => m.type === "refreshAccess")?.classClosed, cause, `${cause}: the host is asked`);
      ok(a.supportCard() && !a.composerEnabled(), `${cause}: the press alone opens nothing`);
      eq(sign().textContent, "확인하고 있어요.", `${cause}: the press is seen`);
      await refused({ checked: { at, reached: true } });
      ok(a.supportCard() && !a.composerEnabled(), `${cause}: still not open`);
      ok(/에 확인했어요\.$/.test(sign().textContent), `${cause}: ${sign().textContent}`);
      ok(!a.text().includes("준비됨"), `${cause}: the header does not say ready`);
    }
    await press(); await refused({ checked: { at: Date.UTC(2026, 11, 31, 1, 2), reached: false } });
    ok(sign().textContent.includes("확인하지 못했어요"), `${cause}: no answer is said as no answer`);
    await a.dispatch({ type: "config", config: classroom });
    ok(a.supportCard(), `${cause}: new settings alone open nothing`);
    await a.dispatch({ type: "activityOpen" });
    eq(a.supportCard(), undefined, `${cause}: open`); ok(a.composerEnabled(), `${cause}: the box is back`);
  });
});

// ── UX W4 — a failed turn keeps the composer and offers 다시 보내기 inside the turn; the support card is for account or pass reasons only.
// These tests drive the real App: the learner types, the host's messages arrive as window events, and what is on screen is asserted.
type Msg = Record<string, unknown>;
const g = globalThis as unknown as { window: { dispatchEvent(e: unknown): void } };
const style = (el: El) => (el as unknown as { style: { minHeight: string } }).style;
async function withApp(config: ChatConfig, run: (a: Awaited<ReturnType<typeof openApp>>) => Promise<void>) {
  const a = await openApp(config);
  try { await run(a); } finally { await act(async () => a.root.unmount()); }
}
async function openApp(config: ChatConfig) {
  const host = mountPoint() as unknown as El;
  const root = createRoot(host as unknown as HTMLElement);
  const dispatch = (data: Msg) => act(async () => { g.window.dispatchEvent({ type: "message", data }); });
  await act(async () => { root.render(<App />); });
  await dispatch({ type: "config", config });
  const textarea = () => host.findAll((e) => e.localName === "textarea")[0];
  const buttons = (label: string, within: El = host) => within.findAll((e) => e.localName === "button" && e.textContent.trim() === label);
  let n = 0;
  return {
    root, host, dispatch, textarea, buttons,
    /** The learner types a question and presses Enter; the host then opens its stream. */
    ask: async (text: string) => {
      const ta = textarea();
      await act(async () => { ta.value = text; ta.dispatchEvent(ev("input")); });
      await act(async () => { textarea().dispatchEvent(ev("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, shiftKey: false, isComposing: false })); });
      n++;
      await dispatch({ type: "streamStart", streamId: `s${n}`, messageId: `a${n}` });
      return `s${n}`;
    },
    failedTurn: () => host.findAll((e) => e.getAttribute("data-failed-turn") === "true")[0],
    inputCard: () => host.findAll((e) => (e.getAttribute("class") ?? "").split(" ").includes("hps-input"))[0],
    supportCard: () => host.findAll((e) => e.getAttribute("aria-label") === "AI 이용 상태")[0],
    outageLine: () => host.findAll((e) => e.getAttribute("data-testid") === "activity-outage-line")[0],
    runState: () => host.findAll((e) => e.getAttribute("data-run-state") !== null)[0]?.getAttribute("data-run-state"),
    text: () => (host as unknown as { textContent: string }).textContent,
    composerEnabled() {
      const ta = textarea(); const card = this.inputCard();
      return !!ta && !ta.hasAttribute("disabled") && !ta.hasAttribute("readonly") && !!card && !card.hasAttribute("hidden");
    },
  };
}
const OVERLOADED = "AI 서비스 오류로 응답을 받지 못했습니다. 작업 파일은 보존돼 있습니다. (529)";
const RETRYABLE: { kind: string; msg: Msg }[] = [
  // The exact shape the host sends for HTTP 529 (handleSendError: outage evidence, retry: true).
  { kind: "overloaded", msg: { error: OVERLOADED, activityUnavailable: { cause: "outage", audience: "classroom" }, retry: true } },
  // A timeout and a stalled stream reach the webview with no activityUnavailable at all.
  { kind: "timeout", msg: { error: "응답 시간이 초과되었어요. 잠시 뒤에 다시 보내 주세요.", retry: true } },
  { kind: "stalled", msg: { error: "HypeProof 응답이 너무 오래 걸려요. 다시 한 번 보내주세요. 🕐", retry: true } },
];

// TC-0491
t("tc_0491 overloaded, timeout and stalled streamError keep the composer enabled and draw no support card", async () => {
  for (const { kind, msg } of RETRYABLE) {
    await withApp(classroom, async (a) => {
      const id = await a.ask("안녕");
      await a.dispatch({ type: "streamError", streamId: id, ...msg });
      ok(a.text().includes(msg.error as string), `${kind}: the failed turn is on screen (control)`);
      ok(a.composerEnabled(), `${kind}: the .hps-input textarea stays enabled`);
      eq(a.supportCard(), undefined, `${kind}: no support card`);
      eq(a.buttons("상태 다시 확인").length, 0, `${kind}: no support card button`);
    });
  }
});

// TC-0492
t("tc_0492 timeout and stalled without activityUnavailable show one 다시 보내기 of 40px inside the failed turn and none outside", async () => {
  for (const { kind, msg } of RETRYABLE.filter((r) => r.kind !== "overloaded")) {
    await withApp(classroom, async (a) => {
      ok(!("activityUnavailable" in msg), `${kind}: the input has no activityUnavailable field`);
      const id = await a.ask("안녕");
      await a.dispatch({ type: "streamError", streamId: id, ...msg });
      const turn = a.failedTurn();
      ok(turn, `${kind}: a failed turn is drawn`);
      const inside = a.buttons("다시 보내기", turn);
      eq(inside.length, 1, `${kind}: one 다시 보내기 inside the failed turn`);
      eq(a.buttons("다시 보내기").length, 1, `${kind}: and none outside it`);
      ok(parseFloat(style(inside[0]).minHeight) >= 40 && String(style(inside[0]).minHeight).endsWith("px"), `${kind}: at least 40px high`);
    });
  }
});

// TC-0493
t("tc_0493 one click on 다시 보내기 posts retryMessage once with the failed prompt", async () => {
  await withApp(classroom, async (a) => {
    const id = await a.ask("안녕");
    await a.dispatch({ type: "streamError", streamId: id, ...RETRYABLE[1].msg });
    posted.length = 0;
    await act(async () => { click(a.buttons("다시 보내기", a.failedTurn())[0]); });
    const retries = (posted as unknown as Array<{ type: string; text?: string; prompt?: string }>).filter((m) => m.type === "retryMessage");
    eq(retries.length, 1, "retryMessage posted once");
    eq(retries[0].text, "안녕", "retryMessage text is the failed turn's prompt");
    eq(retries[0].prompt, "안녕", "and the host's prompt field carries the same question");
  });
});

// A message the host refused earlier, kept below the composer ("보내지 못한 메시지") from the saved draft.
const withKept = (config: ChatConfig) => ({ ...config, activityDraft: { text: "", images: [], queued: null, toolMode: "auto", recovered: [{ text: "보관한 질문", toolMode: "auto", images: [] }] } } as unknown as ChatConfig);

// TC-0492
t("tc_0492 with a kept message waiting, a 529, timeout or stalled failure still shows one 다시 보내기 of 40px in the failed turn and none outside", async () => {
  for (const { kind, msg } of RETRYABLE) {
    await withApp(withKept(classroom), async (a) => {
      ok(a.text().includes("보관한 질문"), `${kind}: the kept message is on screen (control)`);
      eq(a.buttons("다시 보내기").length, 1, `${kind}: the kept message offers 다시 보내기 before the failure (control)`);
      const id = await a.ask("안녕");
      await a.dispatch({ type: "streamError", streamId: id, ...msg });
      const turn = a.failedTurn();
      ok(turn, `${kind}: a failed turn is drawn`);
      const inside = a.buttons("다시 보내기", turn);
      eq(inside.length, 1, `${kind}: one 다시 보내기 inside the failed turn`);
      eq(a.buttons("다시 보내기").length, 1, `${kind}: and none outside it`);
      ok(parseFloat(style(inside[0]).minHeight) >= 40 && String(style(inside[0]).minHeight).endsWith("px"), `${kind}: at least 40px high`);
      ok(a.text().includes("보관한 질문"), `${kind}: the kept message itself stays`);
      ok(a.composerEnabled(), `${kind}: composer enabled`);
    });
  }
});

// TC-0493
t("tc_0493 with a kept message waiting, one click on 다시 보내기 posts retryMessage once with the failed prompt, not the kept one", async () => {
  for (const { kind, msg } of RETRYABLE) {
    await withApp(withKept(classroom), async (a) => {
      const id = await a.ask("안녕");
      await a.dispatch({ type: "streamError", streamId: id, ...msg });
      posted.length = 0;
      await act(async () => { click(a.buttons("다시 보내기", a.failedTurn())[0]); });
      const retries = (posted as unknown as Array<{ type: string; text?: string }>).filter((m) => m.type === "retryMessage");
      eq(retries.length, 1, `${kind}: retryMessage posted once`);
      eq(retries[0].text, "안녕", `${kind}: retryMessage text is the failed turn's prompt`);
      eq((posted as unknown as Msg[]).filter((m) => m.type === "sendMessage").length, 0, `${kind}: the kept message is not sent`);
    });
  }
});

type Internals = Record<string, new (...args: never[]) => Error>;
/**
 * The real extension host (ChatPanelProvider on the task harness, see stream-error-retry-host.test.mjs). Its config is
 * what the webview opens on (the host scopes every post to its activity and task); fail() runs the host's
 * handleSendError for the webview's live stream and returns what the host posted, exactly as the webview receives it.
 * Loaded at run time from the extension root (the runner's cwd), so this bundle does not pull in the host's build.
 */
async function openHost() {
  const fs = await import("node:fs"); const os = await import("node:os"); const path = await import("node:path"); const { pathToFileURL } = await import("node:url");
  const harnessUrl = pathToFileURL(path.join(process.cwd(), "test", "task-workspace-harness.mjs")).href;
  const { createTaskHarness } = await import(harnessUrl);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tc-0495-"));
  const f = await createTaskHarness(root);
  f.h.loadAccess = async () => {};
  f.vscode.window.showInformationMessage = async () => {}; f.vscode.window.showWarningMessage = async () => {};
  await f.h.postConfig();
  const hostConfig = (f.posts as Msg[]).filter((m) => m.type === "config").at(-1)!.config as Msg;
  return {
    config: { ...personal, activity: hostConfig.activity, taskWorkspace: hostConfig.taskWorkspace } as unknown as ChatConfig,
    async fail(make: (internals: Internals) => unknown, streamId: string): Promise<Msg> {
      f.posts.length = 0;
      await f.h.handleSendError(make(f.internals), streamId, { profile: { activity_kind: "personal" }, proxyUrl: "http://127.0.0.1:1/v1", token: "t" });
      const sent = (f.posts as Msg[]).filter((m) => m.type === "streamError").at(-1);
      ok(sent, "the host posted a streamError");
      return sent!;
    },
    close: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}

// TC-0495
t("tc_0495 the exact message the host sends for HTTP 529 shows 다시 보내기 in the failed turn", async () => {
  const cases: [string, (i: Internals) => unknown][] = [
    ["gateway 529", (i) => Object.assign(new (i.ProxyTransportError as unknown as new (m: string) => Error)("x"), { evidence: { status: 529 } })],
    ["SDK 529", () => Object.assign(new Error("Claude Code returned an error result: API Error: 529 overloaded"), { status: 529 })],
  ];
  for (const [kind, make] of cases) {
    const host = await openHost();
    try { await withApp(host.config, async (a) => {
      const id = await a.ask("안녕");
      // The host's message for this turn, unchanged.
      const hostMsg = await host.fail(make, id);
      eq(hostMsg.retry, true, `${kind}: the host marks the 529 retryable`);
      await a.dispatch(hostMsg);
      ok(a.failedTurn(), `${kind}: a failed turn is drawn (host sent ${JSON.stringify(hostMsg)})`);
      const shown = a.failedTurn().findAll((e) => cls(e).includes("hps-error-banner-msg"))[0]?.textContent;
      eq(shown, hostMsg.error, `${kind}: the host's sentence is in the failed turn`);
      const retry = a.buttons("다시 보내기", a.failedTurn());
      eq(retry.length, 1, `${kind}: 다시 보내기 button in the failed turn`);
      ok(parseFloat(style(retry[0]).minHeight) >= 40, `${kind}: at least 40px high`);
      ok(a.composerEnabled(), `${kind}: composer enabled`);
      eq(a.supportCard(), undefined, `${kind}: no support card`);
      posted.length = 0;
      await act(async () => { click(retry[0]); });
      const retries = (posted as unknown as Array<{ type: string; text?: string }>).filter((m) => m.type === "retryMessage");
      eq(retries.length, 1, `${kind}: one retryMessage`); eq(retries[0].text, "안녕", `${kind}: same question`);
    }); } finally { host.close(); }
  }
});

// TC-0496
t("tc_0496 account and pass reasons draw the support card; an outage with no failed turn draws a status line and an enabled composer", async () => {
  for (const cause of ["auth", "expired", "paused", "exhausted"] as ActivityCause[]) {
    await withApp(classroom, async (a) => {
      const id = await a.ask("안녕");
      await a.dispatch({ type: "streamError", streamId: id, error: "x", activityUnavailable: status(cause, "classroom"), retry: false });
      ok(a.supportCard(), `${cause}: the support card is drawn`);
      eq(a.failedTurn(), undefined, `${cause}: no inline retry`);
    });
  }
  await withApp({ ...personal, activityUnavailable: status("outage") } as ChatConfig, async (a) => {
    eq(a.supportCard(), undefined, "an outage with no failed turn draws no support card");
    ok(a.outageLine(), "a short status line is drawn");
    ok(a.outageLine().textContent.length > 0 && a.outageLine().textContent.length <= 60, "the line is short");
    ok(a.composerEnabled(), "the composer is enabled");
    eq(a.buttons("상태 다시 확인").length, 0, "no support card button");
  });
});

// TC-0497
t("tc_0497 a send made under the outage status line that fails with retry: true gets 다시 보내기 inside the failed turn", async () => {
  await withApp({ ...personal, activityUnavailable: status("outage") } as ChatConfig, async (a) => {
    ok(a.outageLine(), "the outage line is shown (control)");
    posted.length = 0;
    const id = await a.ask("안녕");
    ok((posted as unknown as Msg[]).some((m) => m.type === "sendMessage"), "the send went out");
    await a.dispatch({ type: "streamError", streamId: id, ...RETRYABLE[0].msg });
    eq(a.buttons("다시 보내기", a.failedTurn()).length, 1, "다시 보내기 inside the failed turn");
    ok(a.composerEnabled(), "composer still enabled");
    eq(a.supportCard(), undefined, "no support card");
  });
});

// TC-0498
t("tc_0498 a successful streamEnd after a failed turn clears the header status and the 오류 badge", async () => {
  // A personal activity with its task rail: the active task "고양이 페이지" carries the run-state badge.
  const taskWorkspace = { scope: "s", revision: 1, activeTaskId: "t1", sourceSelection: null, tasks: [{ id: "t1", title: "고양이 페이지", createdAt: 1, updatedAt: 1, messageCount: 2 }] };
  await withApp({ ...personal, taskWorkspace } as unknown as ChatConfig, async (a) => {
    const byClass = (name: string) => a.host.findAll((e) => (e.getAttribute("class") ?? "").split(" ").includes(name))[0];
    const header = () => byClass("hps-run-state");
    const badge = () => byClass("tw-task-state");
    const id = await a.ask("안녕");
    await a.dispatch({ type: "streamError", streamId: id, ...RETRYABLE[0].msg });
    eq(header()?.getAttribute("data-run-state"), "error", "the header shows the error state after the failure");
    eq(badge()?.getAttribute("data-run-state"), "error", "the task's 오류 badge is shown after the failure");
    ok(badge().textContent.includes("오류"), "the badge reads 오류");
    await act(async () => { click(a.buttons("다시 보내기", a.failedTurn())[0]); });
    await a.dispatch({ type: "streamStart", streamId: "retry-1", messageId: "r1" });
    await a.dispatch({ type: "streamChunk", streamId: "retry-1", delta: "안녕하세요" });
    await a.dispatch({ type: "streamEnd", streamId: "retry-1" });
    ok(header()?.getAttribute("data-run-state") !== "error", "the header error status is cleared");
    ok(!header() || !header().textContent.includes("오류"), "the header no longer reads 오류");
    ok(badge()?.getAttribute("data-run-state") !== "error", "the task's badge is no longer the error state");
    ok(!badge() || !badge().textContent.includes("오류"), "the task's 오류 badge is gone");
    eq(a.failedTurn(), undefined, "the failed turn is gone");
  });
});

// ── REQ-STUDIO-TRIAL-BUSY (#5316) — a turn the Service refuses: one line above the message box, then one button.
const trialSeat = { ...classroom, profile: { ...(classroom as unknown as { profile: object }).profile, activity_kind: "trial" }, activity: { id: "t1", name: "체험", kind: "trial", workspace: "/tmp/t", verified: true } } as unknown as ChatConfig;
const childSeat = { ...classroom, profile: { ...(classroom as unknown as { profile: object }).profile, audience: "child" } } as unknown as ChatConfig;
const delayLine = (a: Awaited<ReturnType<typeof openApp>>) => a.host.findAll((e) => e.getAttribute("data-testid") === "turn-delay");
const retriesOf = () => (posted as unknown as Array<{ type: string; text?: string; images?: string[] }>).filter((m) => m.type === "retryMessage");
const bubbles = (a: Awaited<ReturnType<typeof openApp>>) => a.host.findAll((e) => cls(e).includes("hps-msg-user")).length;

t("#5316 every seat: nothing at the first refusal, one line above the message box while it lasts, gone with the answer", async () => {
  for (const [seat, config] of [["class", classroom], ["children", childSeat], ["trial", trialSeat]] as const) await withApp(config, async (a) => {
    const id = await a.ask("꽃 가게 페이지");
    await a.dispatch({ type: "turnDelay", streamId: id, state: "refused" });
    eq(delayLine(a).length, 0, `${seat}: a blip is not shown`);
    await a.dispatch({ type: "turnDelay", streamId: "another", state: "waiting" });
    eq(delayLine(a).length, 0, `${seat}: another turn's word changes nothing`);
    await a.dispatch({ type: "turnDelay", streamId: id, state: "waiting" });
    // The Service status may say "busy" at the same time: one line, not two.
    await a.dispatch({ type: "serviceStatus", busy: true });
    eq(delayLine(a).length, 1, `${seat}: one line`);
    eq(delayLine(a)[0].textContent, TURN_DELAY_TEXT, `${seat}: its words`);
    eq(delayLine(a)[0].getAttribute("role"), "status", `${seat}: announced`);
    ok(ancestors(delayLine(a)[0]).some((e) => e.localName === "footer"), `${seat}: by the message box, not in the conversation`);
    eq(a.host.findAll((e) => e.getAttribute("data-testid") === "busy-banner").length, 0, `${seat}: not a second line`);
    await a.dispatch({ type: "turnDelay", streamId: id, state: "clear" });
    eq(delayLine(a).length, 0, `${seat}: gone when the Service answers`);
    await a.dispatch({ type: "turnDelay", streamId: id, state: "waiting" });
    await a.dispatch({ type: "streamEnd", streamId: id });
    eq(delayLine(a).length, 0, `${seat}: gone with the turn`);
  });
});

t("#5316 every seat: after 90 s one 다시 보내기; one press is one request and one question in the conversation", async () => {
  for (const [seat, config] of [["class", classroom], ["children", childSeat], ["trial", trialSeat]] as const) await withApp(config, async (a) => {
    const id = await a.ask("꽃 가게 페이지");
    const before = bubbles(a);
    await a.dispatch({ type: "turnDelay", streamId: id, state: "waiting" });
    await a.dispatch({ type: "streamError", streamId: id, error: TURN_DELAY_END_TEXT, activityUnavailable: status("outage", "classroom"), retry: true });
    eq(delayLine(a).length, 0, `${seat}: the waiting line is over`);
    ok(a.text().includes("답을 받지 못했어요") && a.text().includes(TURN_DELAY_END_TEXT), `${seat}: the words`);
    const button = a.buttons("다시 보내기");
    eq(button.length, 1, `${seat}: one button`); ok(!button[0].hasAttribute("disabled"), `${seat}: usable at once`);
    posted.length = 0;
    await act(async () => { click(button[0]); click(button[0]); });
    eq(retriesOf().length, 1, `${seat}: a double press is one request`); eq(retriesOf()[0].text, "꽃 가게 페이지", `${seat}: the same words`);
    eq((posted as unknown as Msg[]).filter((m) => m.type === "sendMessage").length, 0, `${seat}: and no other send`);
    await a.dispatch({ type: "streamStart", streamId: "again", messageId: "m2" });
    await a.dispatch({ type: "streamChunk", streamId: "again", delta: "여기 있어요" });
    await a.dispatch({ type: "streamEnd", streamId: "again" });
    eq(bubbles(a), before, `${seat}: the question stands once`);
    eq(a.buttons("다시 보내기").length, 0, `${seat}: the button is gone`);
  });
});

t("#5316 a wait the Service named locks the button and counts; it never sends by itself", async () => {
  await withApp(classroom, async (a) => {
    const id = await a.ask("안녕");
    await a.dispatch({ type: "streamError", streamId: id, error: TURN_DELAY_END_TEXT, activityUnavailable: status("outage", "classroom"), retry: true, retryAfterSeconds: 1 });
    const locked = a.buttons("다시 보내기 (1초)");
    eq(locked.length, 1, "the seconds are on the button"); ok(locked[0].hasAttribute("disabled"), "locked");
    posted.length = 0;
    await act(async () => { await new Promise((r) => setTimeout(r, 1700)); });
    const open = a.buttons("다시 보내기");
    eq(open.length, 1, "the plain label comes back"); ok(!open[0].hasAttribute("disabled"), "usable");
    eq(retriesOf().length, 0, "nothing was sent by itself");
  });
});

t("#5316 멈추기 while the Service refuses: the notice offers 다시 보내기; a normal stop and the instructor's stop do not", async () => {
  for (const [label, state, by, want] of [["refused", "refused", undefined, 1], ["shown", "waiting", undefined, 1], ["answering again", "clear", undefined, 0], ["instructor", "waiting", "instructor", 0]] as const) await withApp(classroom, async (a) => {
    const id = await a.ask("안녕");
    await a.dispatch({ type: "turnDelay", streamId: id, state: "waiting" });
    await a.dispatch({ type: "turnDelay", streamId: id, state });
    await a.dispatch({ type: "streamStopped", streamId: id, ...(by ? { by } : {}) });
    eq(delayLine(a).length, 0, `${label}: the line is over`);
    const button = a.host.findAll((e) => e.getAttribute("data-testid") === "stop-resend");
    eq(button.length, want, `${label}: buttons`);
    if (!want) return;
    posted.length = 0;
    await act(async () => { click(button[0]); });
    eq(retriesOf().length, 1, `${label}: one request`); eq(retriesOf()[0].text, "안녕", `${label}: the same words`);
  });
});

(async () => {
  for (const [label, fn] of tests) {
    try { await fn(); console.log(`  ok   ${label}`); } catch (e) { console.error(`  FAIL ${label}: ${(e as Error).message}`); if (process.env.HPS_TEST_STACK) console.error((e as Error).stack); fail++; }
  }
  for (const r of mounted) await act(async () => r.unmount());
  if (fail) { console.error(`\n${fail} activity-status-chatpanel check(s) failed`); process.exit(1); }
  console.log(`\n${tests.length} activity-status-chatpanel checks passed`);
  process.exit(0);
})();
