// Webview render test of the one chat view. The instructor seat has no view of its own here (#5155): it is the notice of
// the Chalk tab with its band (instructor-notice-return.test.tsx). This file keeps the learner's side: without a config or
// without a profile and an activity the start card is shown, and a lesson, the message box and the help panel are drawn.
// Bundled with esbuild (JSX + CSS stripped) and run with plain Node.

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ChatPanel } from "../webview-ui/src/ChatPanel";
import { HelpRequest } from "../webview-ui/src/HelpRequest";
import { MarkdownText } from "../webview-ui/src/MarkdownText";
import type { ChatConfig } from "../src/protocol";
import type { HelpView } from "../src/classroomHelp";

// ── stubs ────────────────────────────────────────────────────────────────────
// vscode.ts checks window.acquireVsCodeApi at module load time.
(globalThis as unknown as Record<string, unknown>).window = { acquireVsCodeApi: undefined };

const noop = () => {};
const noopStr = (_: string) => {};
const noopTwo = (_: string, __: string) => {};

const BASE_PROPS = {
  messages: [],
  streaming: false,
  streamingId: null,
  error: null,
  errorRequestId: null,
  errorRunbookUrl: null,
  canRetryLast: false,
  pageNotice: null,
  aiNotice: null,
  stopNotice: null,
  openWorldId: null,
  publish: null,
  incomingImage: null,
  onSend: noop,
  onRetry: noopStr,
  onRetryLast: noop,
  onDismissError: noop,
  onCancel: noop,
  onClear: noop,
  onSetToken: noop,
  onSettings: noop,
  onRunCode: noopStr,
  onNamingRitual: noop,
  onSaveCoach: noopTwo,
  onReportProblem: noop,
  onInstallUpdate: noop,
  onDismissUpdate: noopStr,
  onPublish: noop,
};

const STUB_UX = {
  coach: {
    naming_mode: "fixed" as const,
    fallback_name: "HypeProof",
    naming_prompt_md: "",
    personality_prompt_md: "",
  },
  suggestions: { initial: [], follow_up: [] },
  hints: {
    short_input: { enabled: false, min_chars: 0, message_md: "" },
    roll_input_button: { enabled: false, label: "", probe_md: "" },
  },
  retry_button: { enabled: false, show_counter: false },
};

// Minimal lesson fixture with one step — enough to render hp-mission-foot.
const STUB_LESSON = {
  course_id: "test", version: "1", sha256: "abc",
  content: {
    schema: "hps-session-design/1" as const,
    title: "Test lesson", audience: "", duration_minutes: 60,
    objective: "", prerequisites: "", starter: "",
    steps: [{ id: "s1", title: "Step 1", instructions: "Do it", hint: "", acceptance: "Done" }],
  },
};

const BASE_CONFIG: ChatConfig = {
  model: "claude-opus-4-5",
  hasToken: true,
  proxyUrl: "http://localhost:8787",
  coach: { name: "HypeProof", personality: "", configured: true },
  profile: null,
};

const CONFIG_WITH_PROFILE: ChatConfig = {
  ...BASE_CONFIG,
  profile: {
    profile_id: "test",
    observation: null,
    lesson: null,
    rehearsal: null,
    welcome: { greeting_md: "안녕하세요" },
    model_selection: null,
    ux: STUB_UX,
  } as unknown as NonNullable<ChatConfig["profile"]>,
};

// Profile with lesson — drives hp-mission-foot.
const CONFIG_WITH_LESSON: ChatConfig = {
  ...BASE_CONFIG,
  profile: {
    ...CONFIG_WITH_PROFILE.profile,
    lesson: STUB_LESSON,
  } as unknown as NonNullable<ChatConfig["profile"]>,
};

// Mock HelpView — drives hp-help.
const MOCK_HELP_VIEW: HelpView = {
  generation: 1,
  draft_key: "c|p|u|run",
  seat: "seat1",
  availability: { state: "unavailable", reason: "no_binding" },
  draft: { question: "", turnId: null, duration: 30, updated_at: 0 },
  turns: [],
  envelope: null,
  current: [],
  history: [],
  refresh: { state: "ok", at: null },
  note: null,
};

// ── test harness ─────────────────────────────────────────────────────────────
let pass = 0;
let fail = 0;

function t(label: string, fn: () => void) {
  try {
    fn();
    console.log(`  ok   ${label}`);
    pass++;
  } catch (e) {
    console.error(`  FAIL ${label}: ${(e as Error).message}`);
    fail++;
  }
}

function assertContains(html: string, selector: string, msg: string) {
  if (!html.includes(selector)) throw new Error(`${msg} — expected "${selector}" in HTML`);
}

function assertAbsent(html: string, selector: string, msg: string) {
  if (html.includes(selector)) throw new Error(`${msg} — unexpected "${selector}" found in HTML`);
}

// ── (a) no config yet ────────────────────────────────────────────────────────
console.log("=== (a) config null → DisconnectedChat ===");
t("config null → studio-disconnected present (postConfig not yet received)", () => {
  assertContains(renderToStaticMarkup(<ChatPanel {...BASE_PROPS} config={null} />), "studio-disconnected", "DisconnectedChat must be shown when config is null");
});

// ── (b) config present, no profile/activity → DisconnectedChat ──
console.log("=== (b) config present, no profile/activity → DisconnectedChat ===");
t("student without profile/activity → studio-disconnected", () => {
  const html = renderToStaticMarkup(
    <ChatPanel {...BASE_PROPS} config={BASE_CONFIG} />
  );
  assertContains(html, "studio-disconnected", "student without profile must see DisconnectedChat");
});

// ── (c) lesson and message box ───────────────────────────────────────────────
console.log("=== (c) lesson and message box ===");
t("[positive] student with lesson → hp-mission-foot present", () => {
  const html = renderToStaticMarkup(
    <ChatPanel {...BASE_PROPS} config={CONFIG_WITH_LESSON} />
  );
  assertContains(html, "hp-mission-foot", "student with lesson must see the mission header");
});

t("student with profile → studio-disconnected absent, textarea present", () => {
  const html = renderToStaticMarkup(
    <ChatPanel {...BASE_PROPS} config={CONFIG_WITH_PROFILE} />
  );
  assertAbsent(html, "studio-disconnected", "student with profile must NOT see DisconnectedChat");
  assertContains(html, "<textarea", "message textarea must be present");
});

// ── (d) HelpRequest ──────────────────────────────────────────────────────────
console.log("=== (d) HelpRequest ===");
t("[positive] HelpRequest with mock view → hp-help present", () => {
  const html = renderToStaticMarkup(
    <HelpRequest view={MOCK_HELP_VIEW} post={noop as unknown as Parameters<typeof HelpRequest>[0]["post"]} />
  );
  assertContains(html, "hp-help", "HelpRequest with a view must render hp-help element");
});

// ── (e) MarkdownText singleTilde:false (#1487) ────────────────────────────────
// Confirms remark-gfm singleTilde:false: ~text~ must NOT produce <del>, ~~text~~ must.
console.log("=== (e) MarkdownText singleTilde:false ===");

t("single tilde ~s-1~s-4~ → no <del> (plain text only)", () => {
  const html = renderToStaticMarkup(<MarkdownText text="s-1~s-4" />);
  assertAbsent(html, "<del>", "single tilde must NOT produce <del> with singleTilde:false");
  assertContains(html, "s-1~s-4", "single tilde text must pass through unchanged");
});

t("double tilde ~~x~~ → <del>x</del>", () => {
  const html = renderToStaticMarkup(<MarkdownText text="~~x~~" />);
  assertContains(html, "<del>x</del>", "double tilde must still produce <del> element");
});

t("[positive control] double tilde present → single tilde absent confirms non-vacuous", () => {
  const htmlDouble = renderToStaticMarkup(<MarkdownText text="~~ok~~" />);
  const htmlSingle = renderToStaticMarkup(<MarkdownText text="~ok~" />);
  assertContains(htmlDouble, "<del>ok</del>", "double tilde must produce <del>");
  assertAbsent(htmlSingle, "<del>", "single tilde must NOT produce <del>");
});

// ── summary ───────────────────────────────────────────────────────────────────
const total = pass + fail;
console.log(`\n${total} render tests: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
