// SX-02 — in a class seat one press on any step name starts that step: it becomes the current step and its text is in the
// box. No press moves a name, so a second press on the same spot cannot start the next step. The names move on when the
// learner's message goes out. Two seats keep "look, then start": the recorded task flow and an instructor's rehearsal.
// The real ChatPanel on the minimal DOM (fixtures/mini-dom.mjs), with the real buttons and the real box.

import { click, mountPoint } from "./fixtures/mini-dom.mjs";
import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { ChatPanel } from "../webview-ui/src/ChatPanel";
import { namesFrom, oneStepPress } from "../webview-ui/src/missionHeaderLogic";

const act = (React as unknown as { act: (fn: () => unknown) => Promise<void> }).act;
const posted = (globalThis as unknown as { __posted: { type: string; stepId?: string; status?: string }[] }).__posted;
let fail = 0;
const tests: [string, () => void | Promise<void>][] = [];
const t = (label: string, fn: () => void | Promise<void>) => tests.push([label, fn]);
const eq = (a: unknown, b: unknown, m = "") => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m} ${JSON.stringify(a)} !== ${JSON.stringify(b)}`); };

const UX = {
  coach: { naming_mode: "fixed", fallback_name: "코치", naming_prompt_md: "", personality_prompt_md: "" },
  suggestions: { initial: [], follow_up: [] },
  hints: { short_input: { enabled: false, min_chars: 0, message_md: "" }, roll_input_button: { enabled: false, label: "", probe_md: "" } },
  retry_button: { enabled: false, show_counter: false },
};
/** Seven steps, as in the children's lessons. */
const steps = [1, 2, 3, 4, 5, 6, 7].map((n) => ({ id: `s${n}`, title: `이름 ${n}`, instructions: `할 일 ${n}`, hint: "", acceptance: `끝 ${n}` }));
const seat = (extra: Record<string, unknown> = {}, learning?: unknown) => ({
  model: "m", hasToken: true, proxyUrl: "http://localhost:8787", coach: { name: "코치", personality: "", configured: true },
  profile: {
    profile_id: "p", activity_kind: "classroom", observation: null, rehearsal: null, welcome: { greeting_md: "안녕하세요" }, model_selection: null, ux: UX,
    lesson: { course_id: "c1", version: "m1", sha256: "a".repeat(64), content: { schema: "hps-session-design/1", title: "수업", audience: "초등", duration_minutes: 40, objective: "", prerequisites: "", starter: "", steps, ...(learning ? { learning } : {}) } },
    ...extra,
  },
  activity: { id: "a1", name: "수업", kind: "classroom", workspace: "/tmp/w", verified: true },
});
const FLOW = seat({ observation: { format: "hps-observation/2" } }, { week: 1, mission: "미션", completion: [] });
const TEXT = (n: number) => `수업: 수업 (m1)\n과제: 할 일 ${n}\n확인 기준: 끝 ${n}\n현재 작업을 보존하면서 이 과제를 도와주세요.`;

type El = { getAttribute(n: string): string | null; textContent: string; localName: string; value: string; disabled?: boolean; dispatchEvent(e: unknown): unknown; findAll(test: (e: El) => boolean): El[] };
const mounted: Root[] = [];
async function harness(config: unknown) {
  const host = mountPoint() as unknown as El;
  const root = createRoot(host as unknown as HTMLElement);
  mounted.push(root);
  const props: Record<string, unknown> = { messages: [], streaming: false, streamingId: null, error: null, canRetryLast: false, config, instructor: false };
  for (const k of ["onSend", "onRetry", "onRetryLast", "onDismissError", "onCancel", "onClear", "onSetToken", "onSettings", "onRunCode", "onNamingRitual", "onSaveCoach", "onReportProblem", "onInstallUpdate", "onDismissUpdate", "onPublish", "onVerdict"]) props[k] = () => {};
  const draw = (extra: Record<string, unknown> = {}) => act(async () => { root.render(<ChatPanel {...(Object.assign(props, extra) as never)} />); });
  await draw();
  const buttons = () => host.findAll((e) => e.localName === "button" && /^이름 \d$/.test(e.textContent));
  const area = () => host.findAll((e) => e.localName === "textarea")[0];
  return {
    draw,
    /** The names in order; the current step carries a star. Exactly one star is part of every comparison below. */
    names: () => buttons().map((b) => b.textContent.slice(3) + ((b.getAttribute("class") ?? "").includes("hp-cta-primary") ? "*" : "")).join(" "),
    /** Presses the name at a place, 1 to 3: the finger knows a place, not a step. */
    press: (place: number) => act(async () => { click(buttons()[place - 1] as never); }),
    box: () => area().value,
    type: (text: string) => act(async () => { const a = area(); a.value = text; a.dispatchEvent({ type: "input", bubbles: true, cancelable: true, preventDefault() {}, stopPropagation() {} }); }),
  };
}
const user = (id: string) => ({ id, role: "user", content: "보낸 말", createdAt: 1 });
const coach = (id: string) => ({ id, role: "assistant", content: "답", createdAt: 1 });
const started = (from: number) => posted.slice(from).filter((m) => m.type === "lessonStep").map((m) => `${m.stepId} ${m.status}`);

t("one press on each of the three names starts that step and fills the box; no name moves", async () => {
  for (const place of [1, 2, 3]) {
    const h = await harness(seat()), from = posted.length;
    eq(h.names(), "1* 2 3", "before");
    await h.press(place);
    eq(h.names(), ["1* 2 3", "1 2* 3", "1 2 3*"][place - 1], `place ${place}`);
    eq(h.box(), TEXT(place), `place ${place}: box`);
    eq(started(from), [`s${place} in_progress`], `place ${place}: reported once`);
    eq(posted.slice(from).filter((m) => m.type === "lessonFocus").at(-1)?.stepId ?? `s${place}`, `s${place}`, "the coach is told this step");
  }
});

t("the same spot pressed again stays on that step and does not double the text", async () => {
  const h = await harness(seat());
  for (let i = 0; i < 3; i++) { await h.press(2); eq(h.names(), "1 2* 3", `press ${i + 1}`); eq(h.box(), TEXT(2), `press ${i + 1}: box`); }
});

t("the learner's own words stay, before and after a step's text", async () => {
  const h = await harness(seat());
  await h.type("내가 쓴 말");
  await h.press(2);
  eq(h.box(), `내가 쓴 말\n${TEXT(2)}`, "written before");
  await h.press(3);
  eq(h.box(), `내가 쓴 말\n${TEXT(3)}`, "another step replaces only the step's text");
  await h.press(1);
  eq([h.names(), h.box()], ["1* 2 3", `내가 쓴 말\n${TEXT(1)}`], "a step pressed by mistake can be left again");
  await h.type(`${TEXT(1)} 그리고 내 말`);
  await h.press(2);
  eq(h.box(), `${TEXT(1)} 그리고 내 말\n${TEXT(2)}`, "written after");
});

t("the names move on when the learner's message goes out, not when the coach answers; every step is reached", async () => {
  const h = await harness(seat());
  await h.press(2);
  await h.draw({ messages: [user("u1")], streaming: true });
  eq(h.names(), "2* 3 4", "sent");
  await h.press(2);
  eq(h.names(), "2 3* 4", "a name also starts its step while the coach answers");
  await h.draw({ messages: [user("u1"), coach("a1")], streaming: false });
  eq(h.names(), "2 3* 4", "the answer moves nothing");
  const sent = [user("u1"), coach("a1")];
  for (const [i, want] of ["3* 4 5", "4* 5 6", "5* 6 7", "6* 7", "7*"].entries()) {
    sent.push(user(`u${i + 2}`));
    await h.draw({ messages: [...sent] });
    eq(h.names(), want, `message ${i + 2}`);
    if (i < 4) await h.press(2);
  }
});

t("the recorded task flow and a rehearsal keep looking apart from starting", async () => {
  for (const [label, config] of [["task flow", FLOW], ["rehearsal", seat({ rehearsal: { id: "r1" } })]] as const) {
    const h = await harness(config), from = posted.length;
    await h.press(2);
    eq([h.names(), h.box(), started(from)], ["2* 3 4", "", []], label);
  }
  eq([oneStepPress(null), oneStepPress(seat().profile as never), oneStepPress(FLOW.profile as never)], [true, true, false]);
});

t("names kept from another lesson are never drawn: they start from the current step", () => {
  eq(namesFrom(steps, "s1", "s3").map((s) => s.id), ["s1", "s2", "s3"], "kept");
  eq(namesFrom(steps, "s1", "s5").map((s) => s.id), ["s5", "s6", "s7"], "the current step left the names");
  eq(namesFrom(steps, "gone", "s4").map((s) => s.id), ["s4", "s5", "s6"], "unknown front");
  eq(namesFrom([], "s1", "s1"), [], "no steps");
});

(async () => {
  for (const [label, fn] of tests) {
    try { await fn(); console.log(`  ok   ${label}`); } catch (e) { console.error(`  FAIL ${label}: ${(e as Error).message}`); fail++; }
  }
  for (const r of mounted) await act(async () => r.unmount());
  if (fail) { console.error(`\n${fail} lesson-step-one-press check(s) failed`); process.exit(1); }
  console.log(`\n${tests.length} lesson-step-one-press checks passed`);
  process.exit(0);
})();
