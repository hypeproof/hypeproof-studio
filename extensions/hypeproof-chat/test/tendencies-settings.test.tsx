// REQ-0648..0650 — 'Studio가 배운 나의 대화 방식' in settings, mounted on the minimal DOM with a recording webview
// bridge (`__posted`). The host's answers are dispatched as window messages, the way the real host sends them.
// Run: node scripts/run-tsx-tests.mjs tendencies-settings
import { act as reactAct, createElement } from "react";
import { click, mountPoint } from "./fixtures/mini-dom.mjs";
import "./fixtures/posted-bridge.mjs";
import { createRoot } from "react-dom/client";
import { TendenciesSettings } from "../webview-ui/src/TendenciesSettings";

type El = { tagName?: string; textContent: string; getAttribute(n: string): string | null; hasAttribute(n: string): boolean; findAll(f: (e: El) => boolean): El[] };
const act: (fn: () => unknown) => Promise<void> = (reactAct as unknown as (fn: () => unknown) => Promise<void>);
const g = globalThis as unknown as { __posted: Array<Record<string, any>>; window: { dispatchEvent(e: unknown): void } };

let fail = 0;
const tests: Array<[string, () => Promise<void>]> = [];
const t = (label: string, fn: () => Promise<void>) => tests.push([label, fn]);
const ok = (v: unknown, m: string) => { if (!v) throw new Error(m); };
const eq = (a: unknown, b: unknown, m = "") => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m} ${JSON.stringify(a)} !== ${JSON.stringify(b)}`); };

const host = mountPoint() as unknown as El;
const root = createRoot(host as unknown as HTMLElement);
const button = (text: string) => host.findAll((e) => e.tagName === "BUTTON" && e.textContent.trim() === text);
const text = () => host.textContent;
const posted = (action: string) => g.__posted.filter((m) => m.type === "tendencies" && m.action === action);
const hostSays = (data: Record<string, unknown>) => act(() => { g.window.dispatchEvent({ type: "message", data, bubbles: false }); });
const press = (b: El) => act(() => click(b as never));
const answer = (requestId: string, action: string, reply: Record<string, unknown>) => hostSays({ type: "tendenciesState", requestId, action, reply });

const VIEW = { items: [
  { key: "length", label: "답 길이", value: "짧게" },
  { key: "tone", label: "말투", value: "정중한 말투" },
  { key: "question_ratio", label: "질문 비율", value: "25%" },
], learning: "on" };

async function mount(reply: Record<string, unknown> = { state: "ready", view: VIEW }) {
  g.__posted.length = 0;
  await act(() => root.render(createElement(TendenciesSettings, { key: Math.random() })));
  const load = posted("load")[0];
  ok(load, "mounting asks the host for the tendencies");
  await answer(load.requestId, "load", reply);
}
const open = async () => { await press(button("Studio가 배운 나의 대화 방식")[0]); };

// TC-0648
t("TC-0648 opens from settings, shows the three items, and 배우기 멈추기 sends learning:off then says so", async () => {
  await mount();
  eq(button("Studio가 배운 나의 대화 방식").length, 1, "the entry is in settings");
  await open();
  for (const word of ["답 길이", "짧게", "말투", "정중한 말투", "질문 비율", "25%"]) ok(text().includes(word), `shows ${word}`);
  const pause = button("배우기 멈추기")[0];
  ok(pause && pause.getAttribute("aria-checked") === "false", "pause starts off");
  await press(pause);
  eq(posted("patch").length, 1, "one patch");
  eq(posted("patch")[0].patch, { learning: "off" });
  ok(!text().includes("배우기를 멈췄어요"), "nothing is claimed before the host answers");
  await answer(posted("patch")[0].requestId, "patch", { state: "ready", view: { ...VIEW, learning: "off" } });
  ok(text().includes("배우기를 멈췄어요"), "says learning stopped");
  eq(button("배우기 멈추기")[0].getAttribute("aria-checked"), "true");
});

t("TC-0648 a seat without an account draws nothing, and 503 not ready says 아직 배운 것이 없어요", async () => {
  await mount({ state: "unavailable" });
  eq(host.findAll((e) => e.tagName === "BUTTON").length, 0, "nothing drawn");
  await mount({ state: "empty", message: "아직 배운 것이 없어요" });
  await open();
  ok(text().includes("아직 배운 것이 없어요"), "empty copy");
});

// TC-0649
t("TC-0649 모두 지우기 asks once; 취소 sends nothing and keeps the list", async () => {
  await mount(); await open();
  await press(button("모두 지우기")[0]);
  eq(posted("delete").length, 0, "opening the confirm sends nothing");
  await press(button("취소")[0]);
  eq(posted("delete").length, 0, "cancel sends nothing");
  ok(text().includes("정중한 말투"), "list kept");
});

t("TC-0649 delete empties the list only after success; a failure shows an error, keeps the list, and retry works", async () => {
  await mount(); await open();
  await press(button("모두 지우기")[0]);
  await press(button("지우기")[0]);
  eq(posted("delete").length, 1, "one DELETE after one confirmation");
  ok(text().includes("정중한 말투"), "the list stays while the request is out");
  await press(button("지우기")[0]);
  eq(posted("delete").length, 1, "a repeated press while it is out sends nothing");
  await answer(posted("delete")[0].requestId, "delete", { state: "error", message: "지우지 못했어요. 다시 시도해 주세요." });
  ok(text().includes("지우지 못했어요"), "error shown");
  ok(!text().includes("모두 지웠어요"), "no success claimed");
  ok(text().includes("정중한 말투"), "list kept after failure");
  await press(button("모두 지우기")[0]);
  await press(button("지우기")[0]);
  eq(posted("delete").length, 2, "retry sends again");
  await answer(posted("delete")[1].requestId, "delete", { state: "deleted" });
  ok(!text().includes("정중한 말투") && !text().includes("지우지 못했어요"), "list emptied after success");
  ok(text().includes("모두 지웠어요") && text().includes("아직 배운 것이 없어요"), "says so");
});

t("TC-0649 a late answer to an older request does not change what is shown", async () => {
  await mount(); await open();
  await press(button("모두 지우기")[0]);
  await press(button("지우기")[0]);
  const id = posted("delete")[0].requestId;
  await answer("tendencies-stale", "delete", { state: "deleted" });
  ok(text().includes("정중한 말투"), "a stale success claims nothing");
  await answer(id, "delete", { state: "error", message: "지우지 못했어요. 다시 시도해 주세요." });
  await answer(id, "delete", { state: "deleted" });
  ok(text().includes("정중한 말투") && !text().includes("모두 지웠어요"), "a repeated answer to a finished request is ignored");
});

// TC-0650
t("TC-0650 the view handles codes and numbers only: extra words in an answer are never drawn, nothing is logged", async () => {
  const logged: unknown[][] = [];
  const saved = { log: console.log, warn: console.warn, error: console.error, info: console.info };
  console.log = console.warn = console.error = console.info = (...a: unknown[]) => { logged.push(a); };
  try {
    await mount({ state: "ready", view: { ...VIEW, items: [...VIEW.items, { key: "note", label: "메모", value: "private words" }], text: "private words" } });
    await open();
    ok(!text().includes("private words") && !text().includes("메모"), "only known items are drawn");
    await press(button("배우기 멈추기")[0]);
    eq(posted("patch")[0].patch, { learning: "off" });
    eq(Object.keys(posted("patch")[0]).sort(), ["action", "patch", "requestId", "type"], "the message carries a code, not words");
  } finally { Object.assign(console, saved); }
  eq(logged, [], "nothing logged");
});

void (async () => {
  for (const [label, fn] of tests) {
    try { await fn(); console.log(`  ok   ${label}`); } catch (e) { console.error(`  FAIL ${label}: ${(e as Error).message}`); fail++; }
  }
  await act(() => root.unmount());
  if (fail) { console.error(`tendencies settings: ${fail} failed`); process.exit(1); }
  console.log(`tendencies settings: ${tests.length} passed`);
  process.exit(0);
})();
