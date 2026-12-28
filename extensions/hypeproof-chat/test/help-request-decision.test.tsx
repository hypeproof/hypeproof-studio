// #5294 — the web sharing page's decision, view record and withdrawal confirmation, now in the Studio help card. Rendered
// from the real HelpRequest with react-dom/client on fixtures/mini-dom.mjs (loaded first) so state and clicks run.
//   W1  공유 철회 asks inside the card first; 취소 sends nothing, 확인 sends exactly one helpWithdraw for that share.
//   D1  the decision form is drawn only where the Service offers it and the feedback may still be answered (controls both ways).
//   D2  결정 남기기 shows what leaves and to whom before anything is posted; 취소 posts nothing; 확인하고 보내기 posts once.
//   C1  a children's class: two sentences, no code, consent, field or button, no request; the same view in an adult seat is unchanged.
//   A1  누가 열람했는지 확인 asks the host; the record is drawn for its own share only, and an empty one says so.

import { click, mountPoint } from "./fixtures/mini-dom.mjs";
import React from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { HelpRequest } from "../webview-ui/src/HelpRequest";

const act: (fn: () => unknown) => Promise<void> = (React as unknown as { act: (fn: () => unknown) => Promise<void> }).act;
let fail = 0;
const tests: [string, () => void | Promise<void>][] = [];
const t = (label: string, fn: () => void | Promise<void>) => tests.push([label, fn]);
const ok = (v: unknown, m: string) => { if (!v) throw new Error(m); };
const bytes = (s: string) => new TextEncoder().encode(s).byteLength;

type El = { localName: string; findAll(test: (e: El) => boolean): El[]; hasAttribute(n: string): boolean; getAttribute(n: string): string | null; textContent: string; value: string; checked?: boolean; dispatchEvent(e: object): void };
const withAttr = (root: El, attr: string, value?: string) => root.findAll((e) => e.hasAttribute(attr) && (value === undefined || e.getAttribute(attr) === value));
const press = async (el: El | undefined, what: string) => { ok(el, "missing: " + what); await act(async () => { click(el); }); };
const type = async (el: El | undefined, text: string) => { ok(el, "missing text field"); await act(async () => { el!.value = text; el!.dispatchEvent({ type: "input", bubbles: true, cancelable: true, preventDefault() {}, stopPropagation() {} }); }); };
// mini-dom has no `type` property; React reads it to treat the input as a radio.
const choose = async (el: El | undefined) => { ok(el, "missing choice"); await act(async () => { (el as unknown as { type: string }).type = "radio"; el!.checked = true; click(el); }); };

const card = (o: object = {}) => ({ id: "s1", status: "answered", label: "강사 답변 도착 · 내 확인 전", revision: 4, recipient_id: "teacher-x", created_at: 1, expires_at: 4_000_000_000,
  content: [{ field: "question", label: "내가 쓴 질문", text: "q" }], feedback: "버튼 위치를 바꿔 보세요", next_action: "n", can_confirm: true,
  decision_offered: true, decision: null, can_decide: true, ...o });
const view = (cards: object[], extra: object = {}) => ({
  generation: 1, draft_key: "c|p|u|run", seat: "A1",
  availability: { state: "ready", assignment: { recipient_id: "teacher-x", seat_id: "A1" } },
  draft: { question: "", turnId: null, duration: 30, updated_at: 1 }, turns: [], envelope: null,
  current: cards, history: [], refresh: { state: "ok", at: 1 }, note: null, audit: null, ...extra,
}) as never;
// The mounted cases draw the cards without the new-request form: mini-dom has no <select> options, which that form uses. A class
// that is no longer active is such a view in the app too — its shares stay listed with their actions.
const noForm = { availability: { state: "unavailable", reason: "no_active_class" } };
function mount(v: never) {
  const host = mountPoint() as unknown as El, root = createRoot(host as never), posts: Array<Record<string, unknown>> = [];
  const post = (m: Record<string, unknown>) => { if (m.type !== "helpRequest" && m.type !== "helpDraft") posts.push(m); };
  return { host, posts, render: (next: never = v) => act(async () => { root.render(<HelpRequest view={next} post={post} />); }), done: () => act(async () => { root.unmount(); }) };
}

t("C1 a children's class: raise your hand, whatever the host read; an adult seat keeps its card", async () => {
  const SENTENCE = "여기에서는 선생님께 글을 보낼 수 없어요. 막히면 손을 들고 선생님이나 가까이 있는 어른을 불러 주세요.";
  const views = { "not connected": view([], { draft_key: null, availability: { state: "unavailable", reason: "not_paired" }, refresh: { state: "never", at: null } }), refused: view([], { availability: { state: "unavailable", reason: "sharing_unavailable" } }), unknown: view([], { availability: { state: "unknown" } }), ready: view([card()]) };
  for (const [name, v] of Object.entries(views)) {
    const draw = (child: boolean) => renderToStaticMarkup(<HelpRequest view={v} post={() => {}} child={child} />), html = draw(true), text = html.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");
    ok(text === `|강사에게 도움 요청|${SENTENCE}|`, `${name}: a child reads the title and the sentence only: ${text}`);
    ok(!/<(textarea|input|select|button)|코드|연결|동의/.test(html), `${name}: no field, button, code or consent`);
    const adult = draw(false); ok(!adult.includes(SENTENCE) && adult === renderToStaticMarkup(<HelpRequest view={v} post={() => {}} />), `${name}: an adult seat does not get it`);
  }
  ok(renderToStaticMarkup(<HelpRequest view={views["not connected"]} post={() => {}} />).includes("‘수업 연결’ 코드로 연결하면"), "control: an adult who is not connected is still told about the code");
  for (const child of [true, false]) {
    const host = mountPoint() as unknown as El, root = createRoot(host as never), asked: unknown[] = [];
    await act(async () => { root.render(<HelpRequest view={views["not connected"]} post={(m) => { asked.push(m); }} child={child} />); });
    const d = host.findAll((e) => e.localName === "details")[0]; await act(async () => { (d as unknown as { open: boolean }).open = true; d.dispatchEvent({ type: "toggle", bubbles: false, cancelable: false, preventDefault() {}, stopPropagation() {} }); });
    ok(child ? asked.length === 0 : asked.length > 0, `opened ${child ? "by a child: asks nothing" : "by an adult: reads again"}: ${JSON.stringify(asked)}`);
    await act(async () => { root.unmount(); });
  }
});

t("W1 공유 철회: asked inside the card first; 취소 sends nothing, 확인 sends one helpWithdraw for that share", async () => {
  const m = mount(view([card()], noForm)); await m.render();
  ok(withAttr(m.host, "data-help-withdraw-confirm").length === 0, "fixture: no confirmation before the press");
  await press(withAttr(m.host, "data-help-withdraw")[0], "withdraw");
  const box = withAttr(m.host, "data-help-withdraw-confirm")[0];
  ok(box && box.textContent.includes("공유를 철회하고 삭제할까요?") && box.textContent.includes("강사 쪽 공유 기록도 삭제되며 되돌릴 수 없습니다."), "the web page's question and warning: " + box?.textContent);
  ok(m.posts.length === 0, "the press alone sent " + JSON.stringify(m.posts));
  await press(withAttr(m.host, "data-help-withdraw-cancel")[0], "cancel");
  ok(withAttr(m.host, "data-help-withdraw-confirm").length === 0 && m.posts.length === 0, "취소 closes it and sends nothing");
  await press(withAttr(m.host, "data-help-withdraw")[0], "withdraw again");
  await press(withAttr(m.host, "data-help-withdraw-ok")[0], "confirm");
  ok(JSON.stringify(m.posts) === JSON.stringify([{ type: "helpWithdraw", key: "c|p|u|run", id: "s1" }]), "exactly one withdraw: " + JSON.stringify(m.posts));
  await m.done();
});

t("D1 decision form: drawn only when offered and still answerable; an earlier answer is shown as such", () => {
  const html = (o: object) => renderToStaticMarkup(<HelpRequest view={view([card(o)])} post={() => {}} />);
  ok(html({}).includes("data-help-decision-form"), "positive control: offered + answerable → the form");
  ok(html({}).includes("이 피드백에 대한 내 결정 (선택)") && html({}).includes("고치기") && html({}).includes("그대로 두기") && html({}).includes("보류"), "the web page's legend and choices");
  ok(!/<input[^>]*data-help-decision-choice[^>]*checked/.test(html({})), "nothing pre-selected");
  ok(!html({ decision_offered: false, can_decide: false }).includes("data-help-decision"), "not offered → no decision box at all");
  ok(!html({ can_decide: false }).includes("data-help-decision-form"), "not answerable → no form");
  const own = html({ can_decide: false, decision: { decision: "keep", reason: "지금 버전이 좋아요", answers_current_feedback: true } });
  ok(own.includes("내 결정: 그대로 두기 — 지금 버전이 좋아요") && !own.includes("data-help-decision-form"), "the answer is shown, no second form");
  const earlier = html({ can_decide: true, decision: { decision: "revise", reason: "r", answers_current_feedback: false } });
  ok(earlier.includes("(이전 피드백에 대한 결정)") && earlier.includes("data-help-decision-form"), "an answer to an earlier text is marked and the new text can be answered");
});

t("D2 결정 남기기: the outbound check comes first; 취소 posts nothing; 확인하고 보내기 posts once with what was shown", async () => {
  const m = mount(view([card()], noForm)); await m.render();
  await press(withAttr(m.host, "data-help-decision-submit")[0], "submit empty");
  ok(withAttr(m.host, "data-help-decision-hint")[0]?.textContent === "결정과 이유를 함께 적어 주세요." && withAttr(m.host, "data-help-decision-outbound").length === 0, "an empty form is stopped here");
  await choose(withAttr(m.host, "data-help-decision-choice", "revise")[0]);
  const reason = "위치를 바꿔 볼게요";
  await type(withAttr(m.host, "data-help-decision-reason")[0], reason);
  await press(withAttr(m.host, "data-help-decision-submit")[0], "submit");
  const out = withAttr(m.host, "data-help-decision-outbound")[0];
  ok(out, "the outbound check is shown"); ok(m.posts.length === 0, "nothing posted before 확인하고 보내기: " + JSON.stringify(m.posts));
  ok(withAttr(m.host, "data-help-decision-recipient")[0]?.textContent === "teacher-x", "the recipient is named");
  const size = (k: string) => withAttr(m.host, "data-help-decision-size", k)[0]?.textContent;
  ok(size("expected_revision") === "피드백 버전 · 1 바이트" && size("decision") === `내 결정 · ${bytes("revise")} 바이트` && size("reason") === `이유 · ${bytes(reason)} 바이트`, "sizes: " + [size("expected_revision"), size("decision"), size("reason")].join(" / "));
  ok(withAttr(m.host, "data-help-decision-excluded")[0]?.textContent === "포함하지 않는 것: AI 기억, 개인 메모", "the exclusion line");
  await press(withAttr(m.host, "data-help-decision-cancel")[0], "cancel");
  ok(m.posts.length === 0 && withAttr(m.host, "data-help-decision-reason")[0]?.value === reason, "취소 posts nothing and keeps the reason");
  await press(withAttr(m.host, "data-help-decision-submit")[0], "submit again");
  await press(withAttr(m.host, "data-help-decision-send")[0], "send");
  ok(JSON.stringify(m.posts) === JSON.stringify([{ type: "helpDecide", key: "c|p|u|run", id: "s1", revision: 4, decision: "revise", reason }]), "one decision: " + JSON.stringify(m.posts));
  await m.done();
});

t("A1 누가 열람했는지 확인: asks the host; the record is drawn for its own share only; an empty one says so", async () => {
  const m = mount(view([card(), card({ id: "s2" })], noForm)); await m.render();
  await press(withAttr(m.host, "data-help-audit")[1], "audit s2");
  ok(JSON.stringify(m.posts) === JSON.stringify([{ type: "helpAudit", key: "c|p|u|run", id: "s2" }]), "asked for s2: " + JSON.stringify(m.posts));
  await m.render(view([card(), card({ id: "s2" })], { ...noForm, audit: { id: "s2", entries: [] } }));
  const shown = withAttr(m.host, "data-help-audit-result");
  ok(shown.length === 1 && shown[0].textContent === "열람 기록이 없습니다.", "only s2 shows its empty record: " + shown.map((x) => x.textContent).join("|"));
  const s1 = withAttr(m.host, "data-help-share", "s1")[0];
  ok(s1 && withAttr(s1, "data-help-audit-result").length === 0, "s1 shows no record");
  await m.render(view([card(), card({ id: "s2" })], { ...noForm, audit: { id: "s2", entries: [{ actor_id: "teacher-x", action: "view", at: 1_900_000_000 }] } }));
  ok(withAttr(m.host, "data-help-audit-result")[0]?.textContent.startsWith("teacher-x · "), "a view names who opened it: " + withAttr(m.host, "data-help-audit-result")[0]?.textContent);
  await m.done();
});

(async () => {
  for (const [label, fn] of tests) { try { await fn(); console.log(`  ok   ${label}`); } catch (e) { console.error(`  FAIL ${label}: ${(e as Error).message}`); fail++; } }
  if (fail) { console.error(`${fail} help decision render check(s) failed`); process.exit(1); }
  console.log(`${tests.length} help decision render checks passed`);
  process.exit(0); // the mounted components leave timers behind, as in outbound-consent-render.test.tsx
})();
