// Native help (2026-12-29) — which class seats are told to raise a hand. The Service serves `minor_cohort: isMinorCohort(profile)`
// and refuses every help route with the same function, so the flag is exactly the refused group: there is no minor seat with
// sharing allowed. The whole ChatPanel is mounted with the profile as served, and the host's "not connected" view arrives.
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

const SENTENCE = "여기에서는 선생님께 글을 보낼 수 없어요. 막히면 손을 들고 선생님이나 가까이 있는 어른을 불러 주세요.";
const NOT_PAIRED = "이 창은 아직 수업에 연결되지 않았습니다.";
const VIEW = { generation: 1, draft_key: null, seat: null, availability: { state: "unavailable", reason: "not_paired" }, draft: { question: "", turnId: null, duration: 30, updated_at: 0 }, turns: [], envelope: null, current: [], history: [], refresh: { state: "never", at: null }, note: null, audit: null };
const seat = (served: object) => ({
  model: "claude-sonnet-5", hasToken: true, proxyUrl: "http://localhost:8787", coach: { name: "HypeProof", personality: "", configured: true },
  profile: { profile_id: "class-a", activity_kind: "classroom", observation: null, lesson: null, rehearsal: null, welcome: { greeting_md: "안녕하세요" }, model_selection: null, ux: UX, ...served },
  activity: { id: "a1", name: "수업", kind: "classroom", workspace: "/tmp/w", verified: true },
}) as unknown as ChatConfig;
const SEATS: [string, object, boolean][] = [
  ["under 14 (served as a minor class)", { minor_cohort: true }, true],
  ["13 to 15 (served as a minor class by its age range; sharing is refused there too)", { minor_cohort: true, game: { template_tier: "teen" } }, true],
  ["adult", { minor_cohort: false }, false],
  ["a Service that does not say: today's card stays", {}, false],
];
type El = { localName: string; textContent: string; className?: string; findAll(test: (e: El) => boolean): El[]; hasAttribute(n: string): boolean };

(async () => {
  let fail = 0;
  for (const [name, served, child] of SEATS) {
    const host = mountPoint() as unknown as El, root = createRoot(host as never);
    try {
      posted().length = 0;
      await act(async () => { root.render(<ChatPanel {...PROPS} config={seat(served)} />); });
      await fromHost({ type: "helpState", help: VIEW });
      const cards = host.findAll((e) => e.hasAttribute("data-help-availability"));
      ok(cards.length === 1, `one help card, got ${cards.length}`);
      const text = cards[0].textContent, inputs = cards[0].findAll((e) => ["button", "input", "textarea", "select"].includes(e.localName));
      ok(text.includes(SENTENCE) === child && text.includes(NOT_PAIRED) === !child, "the sentence: " + text);
      if (child) ok(text === "강사에게 도움 요청" + SENTENCE && inputs.length === 0, "nothing but title and sentence: " + text);
      ok(!posted().some((m) => /^help(Preview|Send|Draft)$/.test(m.type)), "nothing is sent");
      console.log(`  ok   ${name}`);
    } catch (e) { console.error(`  FAIL ${name}: ${(e as Error).message}`); fail++; }
    await act(async () => { root.unmount(); });
  }
  if (fail) { console.error(`help-child-seat: ${fail} failed`); process.exit(1); }
  console.log("help-child-seat: all passed");
  process.exit(0);
})();
