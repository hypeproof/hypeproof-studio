// #5484 — the help card in a rehearsal seat: the rehearsal sentence only (no form, no button, no code named). A class seat
// that is not connected keeps today's card (the not_paired sentence and its intro). The whole ChatPanel is mounted with an
// adult class profile, and the host's view arrives as helpState.
import "./fixtures/vscode-api-capture.mjs";
import { mountPoint } from "./fixtures/mini-dom.mjs";
import React from "react";
import { createRoot } from "react-dom/client";
import { ChatPanel } from "../webview-ui/src/ChatPanel";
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

const REHEARSAL = "리허설에서는 도움 요청을 강사에게 보내지 않습니다. 실제 수업에서는 여기에서 강사에게 도움을 요청할 수 있습니다.";
const NOT_PAIRED = "이 창은 아직 수업에 연결되지 않았습니다.";
const view = (reason: string) => ({ generation: 1, draft_key: null, seat: null, availability: { state: "unavailable", reason }, draft: { question: "", turnId: null, duration: 30, updated_at: 0 }, turns: [], envelope: null, current: [], history: [], refresh: { state: "never", at: null }, note: null, audit: null });
const config = {
  model: "claude-sonnet-5", hasToken: true, proxyUrl: "http://localhost:8787", coach: { name: "HypeProof", personality: "", configured: true },
  profile: { profile_id: "class-a", activity_kind: "classroom", observation: null, lesson: null, rehearsal: null, welcome: { greeting_md: "안녕하세요" }, model_selection: null, ux: UX, minor_cohort: false },
  activity: { id: "a1", name: "수업", kind: "classroom", workspace: "/tmp/w", verified: true },
} as unknown as ChatConfig;
type El = { localName: string; textContent: string; className?: string; findAll(test: (e: El) => boolean): El[]; hasAttribute(n: string): boolean };

(async () => {
  let fail = 0;
  for (const [name, reason, rehearsal] of [["rehearsal seat", "rehearsal", true], ["class seat, not connected (control)", "not_paired", false]] as const) {
    const host = mountPoint() as unknown as El, root = createRoot(host as never);
    try {
      posted().length = 0;
      await act(async () => { root.render(<ChatPanel {...PROPS} config={config} />); });
      await fromHost({ type: "helpState", help: view(reason) });
      const cards = host.findAll((e) => e.hasAttribute("data-help-availability"));
      ok(cards.length === 1, `one help card, got ${cards.length}`);
      const text = cards[0].textContent, inputs = cards[0].findAll((e) => ["button", "input", "textarea", "select"].includes(e.localName));
      ok(text.includes(REHEARSAL) === rehearsal && text.includes(NOT_PAIRED) === !rehearsal, "the sentence: " + text);
      if (rehearsal) ok(text === "강사에게 도움 요청" + REHEARSAL && inputs.length === 0, "nothing but title and sentence: " + text);
      else ok(text.includes("보내기 전에 받는 강사와 보낼 내용을 먼저 보여 드립니다."), "the class card keeps its intro: " + text);
      ok(!posted().some((m) => /^help(Preview|Send|Draft)$/.test(m.type)), "nothing is sent");
      console.log(`  ok   ${name}`);
    } catch (e) { console.error(`  FAIL ${name}: ${(e as Error).message}`); fail++; }
    await act(async () => { root.unmount(); });
  }
  if (fail) { console.error(`help-rehearsal-seat: ${fail} failed`); process.exit(1); }
  console.log("help-rehearsal-seat: all passed");
  process.exit(0);
})();
