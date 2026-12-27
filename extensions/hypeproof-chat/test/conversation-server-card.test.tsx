// REQ-0713 / REQ-0714 / REQ-0716 / REQ-0719 — Studio's hps-card/1 question as its next message in an open
// conversation. ChatPanel mounts on a minimal DOM (fixtures/mini-dom.mjs); the host's serverCardState goes in, the
// person's presses come out as the messages the webview posts to the host.

import "./fixtures/vscode-api-capture.mjs";
import { click, mountPoint } from "./fixtures/mini-dom.mjs";
import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { ChatPanel } from "../webview-ui/src/ChatPanel";
import type { ChatConfig, ChatMessage } from "../src/protocol";

const act: (fn: () => unknown) => Promise<void> = (React as unknown as { act: (fn: () => unknown) => Promise<void> }).act;
let fail = 0;
const tests: [string, () => void | Promise<void>][] = [];
const t = (label: string, fn: () => void | Promise<void>) => tests.push([label, fn]);
const ok = (v: unknown, m: string) => { if (!v) throw new Error(m); };
const eq = (a: unknown, b: unknown, m: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`); };
const posted = () => (globalThis as unknown as { __hpsPosted: { type: string }[] }).__hpsPosted;

const noop = () => {};
const PROPS = {
  messages: [] as ChatMessage[], streaming: false, streamingId: null, error: null, errorRequestId: null, errorRunbookUrl: null, canRetryLast: false,
  pageNotice: null, aiNotice: null, stopNotice: null, openWorldId: null, publish: null, incomingImage: null,
  onSend: noop, onRetry: noop, onRetryLast: noop, onDismissError: noop, onCancel: noop, onClear: noop,
  onSetToken: noop, onSettings: noop, onRunCode: noop, onNamingRitual: noop, onSaveCoach: noop,
  onReportProblem: noop, onInstallUpdate: noop, onDismissUpdate: noop, onPublish: noop,
};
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
  // The card belongs to an open conversation: the task the person has open.
  taskWorkspace: { scope: "s", revision: 1, activeTaskId: "t1", tasks: [{ id: "t1", title: "작업", createdAt: 1, updatedAt: 1, messageCount: 2 }], sourceSelection: null },
} as unknown as ChatConfig;

const u = (id: string, content: string): ChatMessage => ({ id, role: "user", content, createdAt: 1 });
const a = (id: string, content: string): ChatMessage => ({ id, role: "assistant", content, createdAt: 1 });
const CONVO = [u("u1", "안녕"), a("m1", "반가워요. 오늘은 뭘 해 볼까요?")];

const CARD = {
  schema: "hps-card/1", key: "qe:question:one", kind: "qe:question", attempt: 1, urgency: "normal", expires_at: null, deliver_via: ["in_app"],
  title: "Studio의 질문", preface: "하나만 여쭤볼게요.", prompt: "요즘 가장 신경 쓰는 일이 뭐예요?",
  segments: [{ kind: "own_words", label: "지난번 내 말", text: "발표가 걱정돼요" }, { kind: "text", label: null, text: "<img src=x onerror=alert(1)>" }],
  choices: [], select: "pick", text: { label: "내 생각", placeholder: "짧게 적어도 좋아요", max: 2000, value: null },
  actions: [{ id: "continue", label: "답하기", primary: true, needs_answer: true }], skip: "나중에", note: "언제든 바꿀 수 있어요.",
};
const ERROR_LINE = "답변을 저장하지 못했어요. 다시 시도해 주세요.";
const state = (extra: object = {}) => ({ type: "serverCardState", view: { binding: "binding-1", card: CARD, busy: false, ...extra } });

type El = { localName: string; getAttribute(n: string): string | null; textContent: string; value: string; childNodes: El[]; parentNode: El | null; dispatchEvent(e: object): boolean; findAll(test: (e: El) => boolean): El[] };
const mounted: Root[] = [];
const fromHost = (data: object) => act(async () => {
  (globalThis.window as unknown as { dispatchEvent(e: object): boolean }).dispatchEvent({ type: "message", data, bubbles: false, cancelable: false, defaultPrevented: false, preventDefault() {}, stopPropagation() {} });
});
async function mount(messages: ChatMessage[] = CONVO) {
  const host = mountPoint() as unknown as El;
  const root = createRoot(host as unknown as HTMLElement);
  mounted.push(root);
  await act(async () => { root.render(<ChatPanel {...PROPS} config={personal} instructor={false} messages={messages} />); });
  const cards = () => host.findAll((e) => e.getAttribute("data-testid") === "conversation-server-card");
  const inCard = (test: (e: El) => boolean) => cards()[0]?.findAll(test) ?? [];
  const button = (label: string) => inCard((e) => e.localName === "button" && e.textContent === label)[0];
  const field = () => inCard((e) => e.localName === "textarea")[0];
  const type = (text: string) => act(async () => { const f = field(); f.value = text; f.dispatchEvent({ type: "input", bubbles: true, cancelable: true, defaultPrevented: false, preventDefault() {}, stopPropagation() {} }); });
  return { host, cards, inCard, button, field, type, unmount: () => act(async () => root.unmount()) };
}
const acts = () => posted().filter((m) => m.type === "serverCardAct").map((m) => ({ ...m }));

// TC-0804
t("test_tc_0751_a_server_card_is_drawn_in_the_open_conversation_after_the_last_message_and_only_one_at_a_time", async () => {
  posted().length = 0;
  const v = await mount();
  ok(posted().some((m) => m.type === "serverCardRequest"), "the conversation asks the host for its card");
  eq(v.cards().length, 0, "no card before the host sends one");
  await fromHost(state());
  eq(v.cards().length, 1, "one card");
  const text = v.host.textContent;
  ok(text.indexOf(CARD.prompt) > text.indexOf("오늘은 뭘 해 볼까요?"), "after the last message");
  await fromHost(state({ binding: "binding-2", card: { ...CARD, key: "qe:question:two", prompt: "두 번째 질문" } }));
  eq(v.cards().length, 1, "a second card does not add another");
  ok(v.host.textContent.includes("두 번째 질문") && !v.host.textContent.includes(CARD.prompt), "the newest card replaces the first");
  await fromHost({ type: "serverCardState", view: null });
  eq(v.cards().length, 0, "no card when the host has none for this conversation");
  await v.unmount();
});

// TC-0805
t("test_tc_0752_card_shows_the_servers_copy_quotes_own_words_and_does_not_submit_an_empty_needs_answer_action", async () => {
  posted().length = 0;
  const v = await mount();
  await fromHost(state());
  const text = v.cards()[0].textContent;
  for (const copy of [CARD.title, CARD.preface, CARD.prompt, "지난번 내 말", "발표가 걱정돼요", "내 생각", "답하기", "나중에", CARD.note]) ok(text.includes(copy), `server copy: ${copy}`);
  const quote = v.inCard((e) => e.localName === "blockquote");
  eq(quote.length, 1, "only the person's own words are quoted");
  ok(quote[0].textContent.includes("발표가 걱정돼요"), "own_words quoted as the person's words");
  eq(v.inCard((e) => e.localName === "img").length, 0, "server text is drawn as text");
  ok(v.button("답하기").getAttribute("disabled") !== null, "a needs_answer action is off with nothing chosen or typed");
  click(v.button("답하기") as never);
  eq(acts(), [], "nothing is submitted");
  await v.type("   ");
  click(v.button("답하기") as never);
  eq(acts(), [], "blank text does not count");
  await v.type("서버가 보낸 질문에 답해요");
  click(v.button("답하기") as never);
  eq(acts(), [{ type: "serverCardAct", binding: "binding-1", key: "qe:question:one", action: "answer", answer: { action: "continue", text: "서버가 보낸 질문에 답해요" } }], "one answer");
  click(v.button("나중에") as never);
  eq(acts().at(-1), { type: "serverCardAct", binding: "binding-1", key: "qe:question:one", action: "skip" }, "the skip link");
  await fromHost({ type: "serverCardState", view: { binding: "binding-2", card: { ...CARD, choices: [{ id: "one", label: "서버 선택지" }] }, busy: false } });
  ok(v.button("서버 선택지"), "the server's choice is visible");
  await act(async () => { click(v.button("서버 선택지") as never); });
  ok(v.button("서버 선택지").getAttribute("aria-pressed") === "true", "the chosen choice is marked");
  click(v.button("답하기") as never);
  eq(acts().at(-1), { type: "serverCardAct", binding: "binding-2", key: "qe:question:one", action: "answer", answer: { choice: "one", action: "continue", text: "" } }, "a choice satisfies the answer rule");
  await v.unmount();
});

t("test_tc_0754_failed_save_shows_one_error_line_and_retry_sends_the_value_the_card_shows_now", async () => {
  posted().length = 0;
  const v = await mount();
  await fromHost(state({ error: ERROR_LINE, value: { action: "continue", text: "첫 답변" } }));
  eq(v.field().value, "첫 답변", "the card keeps the current value");
  eq(v.inCard((e) => e.textContent === ERROR_LINE).length, 1, "one error line");
  await v.type("수정 답변");
  click(v.button("다시 시도") as never);
  eq(acts(), [{ type: "serverCardAct", binding: "binding-1", key: "qe:question:one", action: "answer", answer: { action: "continue", text: "수정 답변" } }], "retry sends the edited value");
  await v.unmount();
});

// TC-0811
t("test_tc_0757_edit_after_a_failed_save_then_leaving_returns_the_last_value_tried_with_the_error_and_retry", async () => {
  posted().length = 0;
  const v = await mount();
  await fromHost(state({ error: ERROR_LINE, value: { action: "continue", text: "첫 답변" } }));
  await v.type("수정 답변");
  await fromHost({ type: "serverCardState", view: null }); // the other conversation is open
  eq(v.cards().length, 0, "no card in the other conversation");
  await fromHost(state({ error: ERROR_LINE, value: { action: "continue", text: "첫 답변" } }));
  eq(v.field().value, "첫 답변", "the last value tried, not the unsent edit");
  eq(v.inCard((e) => e.textContent === ERROR_LINE).length, 1, "the error line");
  ok(v.button("다시 시도"), "the retry button");
  eq(acts(), [], "nothing was sent on its own");
  await v.unmount();
});

t("an empty conversation asks for no server card until its first message", async () => {
  posted().length = 0;
  const host = mountPoint() as unknown as El;
  const root = createRoot(host as unknown as HTMLElement);
  mounted.push(root);
  await act(async () => { root.render(<ChatPanel {...PROPS} config={personal} instructor={false} messages={[]} />); });
  eq(posted().filter((m) => m.type === "serverCardRequest").length, 0, "a new, empty task makes no card request");
  await act(async () => { root.render(<ChatPanel {...PROPS} config={personal} instructor={false} messages={CONVO} />); });
  eq(posted().filter((m) => m.type === "serverCardRequest").length, 1, "the conversation asks once it has a last message");
  await fromHost(state());
  eq(host.findAll((e) => e.getAttribute("data-testid") === "conversation-server-card").length, 1, "the card is drawn below it");
  await act(async () => root.unmount());
});

(async () => {
  for (const [label, fn] of tests) {
    try { await fn(); console.log(`  ok   ${label}`); } catch (e) { console.error(`  FAIL ${label}: ${(e as Error).message}`); if (process.env.HPS_TEST_STACK) console.error((e as Error).stack); fail++; }
  }
  for (const root of mounted) { try { root.unmount(); } catch { /* already unmounted */ } }
  if (fail) { console.error(`conversation-server-card: ${fail} failed`); process.exit(1); }
  console.log("conversation-server-card render OK");
  process.exit(0);
})();
