// #5485 — the rehearsal band asks once in the panel (not in a fading notification) before a return with no report sent.
// The whole ChatPanel is mounted on a rehearsal seat; the host's "rehearsalLeaveConfirm" arrives as a host message.
import "./fixtures/vscode-api-capture.mjs";
import { click, mountPoint } from "./fixtures/mini-dom.mjs";
import React from "react";
import { createRoot } from "react-dom/client";
import { ChatPanel, BAND_LEAVE_TEXT, BAND_LEAVE_GO, BAND_LEAVE_CANCEL } from "../webview-ui/src/ChatPanel";
import { LEAVE_WITHOUT_TEXT } from "../src/rehearsalSeat";
import type { ChatConfig, ChatMessage } from "../src/protocol";

const act: (fn: () => unknown) => Promise<void> = (React as unknown as { act: (fn: () => unknown) => Promise<void> }).act;
const ok = (v: unknown, m: string) => { if (!v) throw new Error(m); };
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
const fromHost = (data: object) => act(async () => {
  (globalThis.window as unknown as { dispatchEvent(e: object): boolean }).dispatchEvent({ type: "message", data, bubbles: false, cancelable: false, defaultPrevented: false, preventDefault() {}, stopPropagation() {} });
});

const config = {
  model: "claude-sonnet-5", hasToken: true, proxyUrl: "http://localhost:8787", coach: { name: "HypeProof", personality: "", configured: true },
  profile: { profile_id: "class-a", activity_kind: "classroom", observation: null, lesson: null, rehearsal: null, welcome: { greeting_md: "안녕하세요" }, model_selection: null, ux: UX, minor_cohort: false },
  activity: { id: "a1", name: "수업", kind: "classroom", workspace: "/tmp/w", verified: true },
  rehearsalSeat: true,
} as unknown as ChatConfig;
type El = { localName: string; textContent: string; findAll(test: (e: El) => boolean): El[]; hasAttribute(n: string): boolean };
const buttons = (host: El, label: string) => host.findAll((e) => e.localName === "button" && e.textContent === label);

(async () => {
  let fail = 0;
  const step = async (name: string, fn: () => Promise<void>) => { try { await fn(); console.log(`  ok   ${name}`); } catch (e) { console.error(`  FAIL ${name}: ${(e as Error).message}`); fail++; } };
  await step("L0 the panel copy is the host's approved sentence and buttons", async () => {
    ok(BAND_LEAVE_TEXT === LEAVE_WITHOUT_TEXT && BAND_LEAVE_GO === "돌아가기" && BAND_LEAVE_CANCEL === "취소", "copy drifted");
  });
  const host = mountPoint() as unknown as El, root = createRoot(host as never);
  let ends = 0;
  await act(async () => { root.render(<ChatPanel {...PROPS} config={config} onEndRehearsalSeat={() => { ends++; }} />); });
  await step("L1 the band shows its button; pressing it asks the host once", async () => {
    const b = buttons(host, "끝내고 돌아가기"); ok(b.length === 1, `buttons=${b.length}`);
    await act(async () => click(b[0] as never));
    ok(ends === 1, `ends=${ends}`);
    ok(!host.textContent.includes(BAND_LEAVE_TEXT), "no question before the host asks");
  });
  await step("L2 the host asks: the band shows the question with 돌아가기 and 취소, in place of its button", async () => {
    await fromHost({ type: "rehearsalLeaveConfirm" });
    ok(host.textContent.includes(BAND_LEAVE_TEXT), "question missing");
    ok(buttons(host, BAND_LEAVE_GO).length === 1 && buttons(host, BAND_LEAVE_CANCEL).length === 1, "buttons missing");
    ok(buttons(host, "끝내고 돌아가기").length === 0, "the band button is replaced");
  });
  await step("L3 취소: the question goes, the button comes back, nothing is posted", async () => {
    posted().length = 0;
    await act(async () => click(buttons(host, BAND_LEAVE_CANCEL)[0] as never));
    ok(!host.textContent.includes(BAND_LEAVE_TEXT) && buttons(host, "끝내고 돌아가기").length === 1, "not restored");
    ok(!posted().some((m) => m.type === "rehearsalSeatEnd"), "posted on cancel");
  });
  await step("L4 돌아가기: the panel posts the confirmed return once and the question goes", async () => {
    await fromHost({ type: "rehearsalLeaveConfirm" });
    posted().length = 0;
    await act(async () => click(buttons(host, BAND_LEAVE_GO)[0] as never));
    const sent = posted().filter((m) => m.type === "rehearsalSeatEnd") as unknown as { confirmed?: boolean }[];
    ok(sent.length === 1 && sent[0].confirmed === true, "posted: " + JSON.stringify(sent));
    ok(!host.textContent.includes(BAND_LEAVE_TEXT), "question still shown");
  });
  await act(async () => { root.unmount(); });
  if (fail) { console.error(`rehearsal-band-leave: ${fail} failed`); process.exit(1); }
  console.log("rehearsal-band-leave: all passed");
  process.exit(0);
})();
