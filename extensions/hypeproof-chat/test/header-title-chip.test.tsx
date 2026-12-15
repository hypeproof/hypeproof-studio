// REQ-0901 — the personal chat header with a long task title and the 준비됨 chip, rendered through the real
// TaskWorkspaceFrame + ChatPanel on the minimal DOM. There is no layout here: the test checks that the title sits in the
// part that may shrink, the chip is a sibling after it that may not, and the shipped stylesheets say so.
// Run: node scripts/run-tsx-tests.mjs header-title-chip
import { act as reactAct, createElement } from "react";
import { readFileSync } from "node:fs";
import { mountPoint } from "./fixtures/mini-dom.mjs";
import "./fixtures/posted-bridge.mjs";
import { createRoot } from "react-dom/client";
import { ChatPanel } from "../webview-ui/src/ChatPanel";
import { TaskWorkspaceFrame } from "../webview-ui/src/TaskWorkspace";
import type { ChatConfig } from "../src/protocol";

for (const name of ["Node", "Element"]) (globalThis as Record<string, unknown>)[name] ??= (globalThis.window as unknown as Record<string, unknown>)[name];
(globalThis as Record<string, unknown>).HTMLElement ??= (globalThis.window as unknown as Record<string, unknown>).Element;

type Shown = { localName: string; textContent: string; children?: Shown[]; getAttribute(n: string): string | null; findAll(f: (e: Shown) => boolean): Shown[] };
const act: (fn: () => unknown) => Promise<void> = (reactAct as unknown as (fn: () => unknown) => Promise<void>);
const ok = (v: unknown, m: string) => { if (!v) throw new Error(m); };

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
const LONG = "아주 긴 작업 이름입니다 ".repeat(5).slice(0, 60);
const TASKS = { scope: "s", revision: 1, activeTaskId: "t1", tasks: [{ id: "t1", title: LONG, createdAt: 1, updatedAt: 1, messageCount: 0 }], sourceSelection: null };
const PERSONAL = {
  model: "claude-sonnet-5", hasToken: true, proxyUrl: "http://localhost:8787",
  coach: { name: "HypeProof", personality: "", configured: true },
  profile: { profile_id: "p", activity_kind: "personal", observation: null, lesson: null, rehearsal: null, welcome: { greeting_md: "안녕하세요" }, model_selection: null, ux: UX, input: { image_paste: true } },
  activity: { id: "p1", name: "내 작업", kind: "personal", workspace: "/tmp/p", verified: true },
  taskWorkspace: TASKS, access: { status: "unknown" },
} as unknown as ChatConfig;

const hasClass = (e: Shown, c: string) => (e.getAttribute("class") ?? "").split(/\s+/).includes(c);
const css = (f: string) => readFileSync(`${process.cwd()}/webview-ui/src/${f}`, "utf8");
const rule = (sheet: string, selector: string) => {
  const m = sheet.split("\n").filter((l) => l.trimStart().startsWith(`${selector} {`)).join(" ");
  ok(m, `a rule for ${selector}`);
  return m as string;
};

// TC-0928
async function test_tc_0928_long_title_sits_in_the_shrinking_part_and_the_chip_does_not_shrink() {
  const host = mountPoint() as unknown as Shown;
  const root = createRoot(host as unknown as HTMLElement);
  await act(async () => { root.render(createElement(TaskWorkspaceFrame, { view: TASKS as never, messages: [], busy: false, error: null, onDismissError: noop },
    createElement(ChatPanel as never, { ...PROPS, onEditResend: () => true, config: PERSONAL, instructor: false, messages: [] }))); });
  await act(async () => { await new Promise((r) => setTimeout(r, 8)); });
  try {
    const heading = host.findAll((e) => e.localName === "header" && hasClass(e, "tw-heading"))[0];
    ok(heading, "the task heading is drawn");
    const title = heading.findAll((e) => e.localName === "h1")[0];
    ok(title && title.textContent.includes(LONG), "the long title is in the heading's h1");
    const chip = heading.findAll((e) => hasClass(e, "hps-run-state"))[0];
    ok(chip && chip.textContent.trim() === "준비됨", "the 준비됨 chip is in the same heading");
    ok(!title.findAll((e) => e === chip).length, "the chip is not inside the title");
    const all = heading.findAll(() => true);
    ok(all.indexOf(title) < all.indexOf(chip), "the chip comes after the title");
    const sheet = css("taskWorkspace.css");
    ok(/flex:\s*1 1 0/.test(rule(sheet, ".tw-heading h1")) && /min-width/.test(rule(sheet, ".tw-heading h1")), "the title's part may shrink");
    ok(/overflow:\s*hidden/.test(rule(sheet, ".tw-title-button")) && /text-overflow:\s*ellipsis/.test(rule(sheet, ".tw-title-button")), "the title ends in an ellipsis");
    ok(/^\.hps-run-state \{[^}]*flex:\s*0 0 auto/m.test(css("coachRunState.css")), "the chip may not shrink");
    const stretched = css("coachRunState.css").split("\n").filter((l) => /\.hps-run-state\s*\{/.test(l) && /position:\s*absolute/.test(l) && !l.includes(":not(.tw-heading"));
    ok(stretched.length === 0, "in the task heading the chip stays in the row instead of stretching across a band");
  } finally { await act(async () => root.unmount()); }
}

void (async () => {
  try { await test_tc_0928_long_title_sits_in_the_shrinking_part_and_the_chip_does_not_shrink(); console.log("  ok   test_tc_0928_long_title_sits_in_the_shrinking_part_and_the_chip_does_not_shrink"); process.exit(0); }
  catch (e) { console.error(`  FAIL test_tc_0928: ${(e as Error).message}`); process.exit(1); }
})();
