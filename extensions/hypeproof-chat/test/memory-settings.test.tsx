// REQ-0721, REQ-0723..0727 — 'Studio가 기억하는 나' in the chat settings dialog, opened the way the person does (대화 메뉴 → 설정)
// on the minimal DOM with a recording webview bridge (`__posted`). The host's answers are dispatched as window messages.
// Run: node scripts/run-tsx-tests.mjs memory-settings
import { act as reactAct, createElement } from "react";
import { click, mountPoint } from "./fixtures/mini-dom.mjs";
import "./fixtures/posted-bridge.mjs";
import { createRoot } from "react-dom/client";
import { ChatPanel } from "../webview-ui/src/ChatPanel";
import { TaskWorkspaceFrame } from "../webview-ui/src/TaskWorkspace";
import { runMemory } from "../src/memoryClient";
import type { ChatConfig } from "../src/protocol";

for (const name of ["Node", "Element"]) (globalThis as Record<string, unknown>)[name] ??= (globalThis.window as unknown as Record<string, unknown>)[name];
(globalThis as Record<string, unknown>).HTMLElement ??= (globalThis.window as unknown as Record<string, unknown>).Element;

type Shown = { localName: string; tagName?: string; textContent: string; open?: boolean; getAttribute(n: string): string | null; findAll(f: (e: Shown) => boolean): Shown[]; focus(): void };
const act: (fn: () => unknown) => Promise<void> = (reactAct as unknown as (fn: () => unknown) => Promise<void>);
const g = globalThis as unknown as { __posted: Array<Record<string, any>>; window: { dispatchEvent(e: unknown): void } };

let fail = 0;
const tests: Array<[string, () => Promise<void>]> = [];
const t = (label: string, fn: () => Promise<void>) => tests.push([label, fn]);
const ok = (v: unknown, m: string) => { if (!v) throw new Error(m); };
const eq = (a: unknown, b: unknown, m = "") => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m} ${JSON.stringify(a)} !== ${JSON.stringify(b)}`); };

const noop = () => {};
const PROPS = {
  streaming: false, streamingId: null, error: null, errorRequestId: null, errorRunbookUrl: null, canRetryLast: false,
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
const TASKS = { scope: "s", revision: 1, activeTaskId: "t1", tasks: [{ id: "t1", title: "첫 작업", createdAt: 1, updatedAt: 1, messageCount: 0 }], sourceSelection: null };
const PERSONAL = {
  model: "claude-sonnet-5", hasToken: true, proxyUrl: "http://localhost:8787",
  coach: { name: "HypeProof", personality: "", configured: true },
  profile: { profile_id: "p", activity_kind: "personal", observation: null, lesson: null, rehearsal: null, welcome: { greeting_md: "안녕하세요" }, model_selection: null, ux: UX, input: { image_paste: true } },
  activity: { id: "p1", name: "내 작업", kind: "personal", workspace: "/tmp/p", verified: true },
  taskWorkspace: TASKS, access: { status: "unknown" },
} as unknown as ChatConfig;

const posted = (action: string) => g.__posted.filter((m) => m.type === "memory" && m.action === action);
const hostSays = (data: Record<string, unknown>) => act(() => { g.window.dispatchEvent({ type: "message", data, bubbles: false }); });
const answer = (requestId: string, action: string, reply: Record<string, unknown>) => hostSays({ type: "memoryRecallState", requestId, action, reply });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 8)); });
const pressNode = async (el: Shown) => { el.focus(); await act(async () => { click(el as never); }); await settle(); };

const A = "책이 좋아요", B = "매일 아침 달리기";
const LIST = { state: "ready", enabled: true, items: [
  { id: "m1", original: A, interpretation: "독서를 선호함" },
  { id: "m2", original: B, interpretation: "운동 습관이 있음" },
] };
const DELETED_ONE = "지웠어요. 이 내용은 질문에 다시 쓰지 않아요";
const FAILED = "지우지 못했어요. 다시 시도해 주세요.";

/** Mounts the personal chat, opens 대화 메뉴 → 설정 and 'Studio가 기억하는 나', and answers the first read. */
async function openMemory(reply: Record<string, unknown> = LIST) {
  g.__posted.length = 0;
  const chatHost = mountPoint() as unknown as Shown;
  const chatRoot = createRoot(chatHost as unknown as HTMLElement);
  await act(async () => { chatRoot.render(createElement(TaskWorkspaceFrame, { view: TASKS as never, messages: [], busy: false, error: null, onDismissError: noop },
    createElement(ChatPanel as never, { ...PROPS, onEditResend: () => true, config: PERSONAL, instructor: false, messages: [] }))); });
  await settle();
  const all = (f: (e: Shown) => boolean) => chatHost.findAll(f as never) as Shown[];
  eq(posted("load").length, 0, "nothing is read before the person opens settings");
  await pressNode(all((e) => e.localName === "button" && e.getAttribute("aria-label") === "대화 메뉴")[0]);
  await pressNode(all((e) => e.localName === "button" && e.getAttribute("role") === "menuitem" && e.textContent.trim() === "설정")[0]);
  const dialog = all((e) => (e.getAttribute("class") ?? "").split(/\s+/).includes("hps-preferences"))[0];
  ok(dialog && dialog.open, "the settings dialog opened");
  const load = posted("load")[0];
  ok(load, "opening settings asks the host for the memory");
  await answer(load.requestId, "load", reply);
  const button = (label: string) => dialog.findAll((e) => e.tagName === "BUTTON" && e.textContent.trim() === label) as Shown[];
  const entry = button("Studio가 기억하는 나")[0];
  ok(entry, "the entry is in the settings dialog");
  await pressNode(entry);
  return { dialog, button, text: () => dialog.textContent, unmount: () => act(async () => chatRoot.unmount()) };
}
const classTexts = (m: Awaited<ReturnType<typeof openMemory>>, cls: string) =>
  m.dialog.findAll((e) => (e.getAttribute("class") ?? "").split(/\s+/).includes(cls)).map((e) => e.textContent);

// TC-0759
t("TC-0759 opens from settings and shows each item's own words apart from Studio's interpretation", async () => {
  const m = await openMemory();
  try {
    eq(classTexts(m, "hps-mem-original"), [A, B], "own words");
    eq(classTexts(m, "hps-mem-interpretation"), ["독서를 선호함", "운동 습관이 있음"], "interpretation, separately");
    ok(m.text().includes("내가 한 말") && m.text().includes("Studio의 해석"), "each part is labelled");
  } finally { await m.unmount(); }
});

// TC-0761
t("TC-0761 deleting A keeps [A, B] while the request is out and leaves [B] with the notice after the server confirms", async () => {
  const m = await openMemory();
  try {
    await pressNode(m.button("이 기억 지우기")[0]);
    eq(posted("deleteItem").length, 1, "one DELETE after one press");
    eq(posted("deleteItem")[0].itemId, "m1");
    eq(classTexts(m, "hps-mem-original"), [A, B], "[A, B] while the request is out");
    ok(!m.text().includes(DELETED_ONE), "nothing is claimed before the server answers");
    await answer(posted("deleteItem")[0].requestId, "deleteItem", { state: "deleted", id: "m1" });
    eq(classTexts(m, "hps-mem-original"), [B], "[B] after success");
    ok(!m.text().includes("독서를 선호함"), "A's interpretation left too");
    ok(m.text().includes(DELETED_ONE), "says it was deleted");
  } finally { await m.unmount(); }
});

// TC-0762
t("TC-0762 a failed delete of A keeps [A, B] and shows an error; a stale, repeated or late answer changes nothing; the retry removes it on success", async () => {
  const m = await openMemory();
  try {
    await pressNode(m.button("이 기억 지우기")[0]);
    await pressNode(m.button("이 기억 지우기")[0]);
    eq(posted("deleteItem").length, 1, "a repeated press while it is out sends nothing");
    await answer("memory-stale", "deleteItem", { state: "deleted", id: "m1" });
    eq(classTexts(m, "hps-mem-original"), [A, B], "a stale success removes nothing");
    const id = posted("deleteItem")[0].requestId;
    await answer(id, "deleteItem", { state: "error", message: FAILED });
    ok(m.text().includes("지우지 못했어요"), "error shown");
    eq(classTexts(m, "hps-mem-original"), [A, B], "list kept");
    ok(!m.text().includes(DELETED_ONE), "no success claimed");
    await answer(id, "deleteItem", { state: "deleted", id: "m1" });
    eq(classTexts(m, "hps-mem-original"), [A, B], "a repeated answer to a finished request is ignored");
    await pressNode(m.button("이 기억 지우기")[0]);
    eq(posted("deleteItem").length, 2, "retry sends again");
    await answer(posted("deleteItem")[1].requestId, "deleteItem", { state: "deleted", id: "m1" });
    eq(classTexts(m, "hps-mem-original"), [B]);
    ok(!m.text().includes("지우지 못했어요") && m.text().includes(DELETED_ONE), "removed after success");
  } finally { await m.unmount(); }
});

// TC-0762
t("TC-0762 the real client answers the posted delete: a 500 keeps the item, the retry removes it", async () => {
  const methods: string[] = [];
  const answers: Array<unknown | Error> = [Object.assign(new Error("http_500"), { code: "http_500" }), {}];
  const serve = async () => {
    const m = g.__posted.filter((p) => p.type === "memory").at(-1)!;
    const reply = await runMemory(async (method, path) => { methods.push(`${method} ${path}`); const next = answers.shift(); if (next instanceof Error) throw next; return next; }, m.action, m.itemId);
    await answer(m.requestId, m.action, reply as never);
  };
  const m = await openMemory();
  try {
    await pressNode(m.button("이 기억 지우기")[1]);
    await serve();
    ok(m.text().includes(B) && m.text().includes("지우지 못했어요"), "kept with an error");
    await pressNode(m.button("이 기억 지우기")[1]);
    await serve();
    eq(methods, ["DELETE /items/m2", "DELETE /items/m2"]);
    ok(!m.text().includes(B) && m.text().includes(DELETED_ONE), "removed after the 2xx");
  } finally { await m.unmount(); }
});

// TC-0763
t("TC-0763 delete all: cancel sends nothing, a failure keeps [A, B], success empties the list", async () => {
  const m = await openMemory();
  try {
    await pressNode(m.button("기억 모두 지우기")[0]);
    eq(posted("deleteAll").length, 0, "opening the confirm sends nothing");
    await pressNode(m.button("취소")[0]);
    eq(posted("deleteAll").length, 0, "cancel sends nothing");
    await pressNode(m.button("기억 모두 지우기")[0]);
    await pressNode(m.button("전부 지우기")[0]);
    eq(posted("deleteAll").length, 1);
    eq(classTexts(m, "hps-mem-original"), [A, B], "[A, B] while the request is out");
    await answer(posted("deleteAll")[0].requestId, "deleteAll", { state: "error", message: FAILED });
    ok(m.text().includes("지우지 못했어요"), "failed: error shown");
    eq(classTexts(m, "hps-mem-original"), [A, B], "failed: list kept");
    await pressNode(m.button("기억 모두 지우기")[0]);
    await pressNode(m.button("전부 지우기")[0]);
    eq(posted("deleteAll").length, 2);
    eq(classTexts(m, "hps-mem-original"), [A, B], "[A, B] while the retry is out");
    await answer(posted("deleteAll")[1].requestId, "deleteAll", { state: "erased" });
    eq(classTexts(m, "hps-mem-original"), [], "list emptied after success");
    ok(!m.text().includes(A) && !m.text().includes(B), "no item shown");
  } finally { await m.unmount(); }
});

// TC-0764
t("TC-0764 pause: active while the request is out, a failure claims nothing, paused only after the server confirmed", async () => {
  const m = await openMemory();
  try {
    await pressNode(m.button("기억 멈추기")[0]);
    eq(posted("pause").length, 1);
    ok(m.button("기억 멈추기")[0].getAttribute("aria-checked") === "false" && !m.text().includes("기억을 멈췄어요"), "still active while the request is out");
    await answer(posted("pause")[0].requestId, "pause", { state: "error", message: "바꾸지 못했어요. 다시 시도해 주세요." });
    ok(!m.text().includes("기억을 멈췄어요") && m.button("기억 멈추기")[0].getAttribute("aria-checked") === "false", "a failed pause claims nothing");
    ok(m.text().includes("바꾸지 못했어요"), "error shown");
    await pressNode(m.button("기억 멈추기")[0]);
    await answer(posted("pause")[1].requestId, "pause", { state: "paused" });
    ok(m.text().includes("기억을 멈췄어요") && m.button("기억 멈추기")[0].getAttribute("aria-checked") === "true", "paused after the server confirmed");
  } finally { await m.unmount(); }
});

// TC-0764
t("TC-0764 pause sends PUT settings {enabled:false} through the real client", async () => {
  const sent: Array<[string, string, unknown]> = [];
  const m = await openMemory();
  try {
    await pressNode(m.button("기억 멈추기")[0]);
    const req = posted("pause")[0];
    const reply = await runMemory(async (method, path, body) => { sent.push([method, path, body]); return {}; }, req.action);
    await answer(req.requestId, req.action, reply as never);
    eq(sent, [["PUT", "/settings", { enabled: false }]]);
    ok(m.text().includes("기억을 멈췄어요"), "paused state shown");
  } finally { await m.unmount(); }
});

// TC-0765
t("TC-0765 the view logs nothing and what it sends carries an id and a code, never the person's words", async () => {
  const logged: unknown[][] = [];
  const saved = { log: console.log, warn: console.warn, error: console.error, info: console.info };
  console.log = console.warn = console.error = console.info = (...a: unknown[]) => { logged.push(a); };
  try {
    const m = await openMemory();
    try {
      await pressNode(m.button("이 기억 지우기")[0]);
      await answer(posted("deleteItem")[0].requestId, "deleteItem", { state: "error", message: FAILED });
      await pressNode(m.button("기억 멈추기")[0]);
    } finally { await m.unmount(); }
    const sent = g.__posted.filter((p) => p.type === "memory");
    ok(sent.length >= 3, "requests were sent");
    ok(!JSON.stringify(sent).includes("책이") && !JSON.stringify(sent).includes("달리기"), "no words in what the view sends");
    eq(Object.keys(posted("pause")[0]).sort(), ["action", "requestId", "type"], "pause carries a code only");
  } finally { Object.assign(console, saved); }
  eq(logged, [], "nothing logged");
});

void (async () => {
  for (const [label, fn] of tests) {
    try { await fn(); console.log(`  ok   ${label}`); } catch (e) { console.error(`  FAIL ${label}: ${(e as Error).message}`); fail++; }
  }
  if (fail) { console.error(`memory settings: ${fail} failed`); process.exit(1); }
  console.log(`memory settings: ${tests.length} passed`);
  process.exit(0);
})();
