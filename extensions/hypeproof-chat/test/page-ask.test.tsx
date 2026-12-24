// REQ-STUDIO-PIECE-KEEPS-PAGE — the line with a ready sentence (pageAsk.ts): one calm line, one button that writes a sentence into the message field and sends nothing.
import { click, mountPoint } from "./fixtures/mini-dom.mjs";
import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { ChatPanel } from "../webview-ui/src/ChatPanel";
import { PIECE_ASK, type PageAsk } from "../src/pageAsk";
import type { PreviewSignals } from "../src/previewFailure";
import type { ChatConfig } from "../src/protocol";

const act: (fn: () => unknown) => Promise<void> = (React as unknown as { act: (fn: () => unknown) => Promise<void> }).act;
const posted = (globalThis as unknown as { __posted: Array<{ type: string; action?: string }> }).__posted;
let fail = 0;
const tests: [string, () => void | Promise<void>][] = [];
const t = (label: string, fn: () => void | Promise<void>) => tests.push([label, fn]);
const ok = (v: unknown, m: string) => { if (!v) throw new Error(m); };
const eq = (a: unknown, b: unknown, m = "") => { if (a !== b) throw new Error(`${m} ${JSON.stringify(a)} !== ${JSON.stringify(b)}`); };

const noop = () => {};
const UX = {
  coach: { naming_mode: "fixed" as const, fallback_name: "HypeProof", naming_prompt_md: "", personality_prompt_md: "" },
  suggestions: { initial: [], follow_up: [] },
  hints: { short_input: { enabled: false, min_chars: 0, message_md: "" }, roll_input_button: { enabled: false, label: "", probe_md: "" } },
  retry_button: { enabled: false, show_counter: false },
};
const classroom = {
  model: "claude-sonnet-5", hasToken: true, proxyUrl: "http://localhost:8787",
  coach: { name: "HypeProof", personality: "", configured: true },
  profile: { profile_id: "class-a", activity_kind: "classroom", observation: null, lesson: null, rehearsal: null, welcome: { greeting_md: "안녕하세요" }, model_selection: null, ux: UX },
  activity: { id: "a1", name: "수업", kind: "classroom", workspace: "/tmp/w", verified: true },
} as unknown as ChatConfig;
const personal = {
  ...classroom, profile: { ...(classroom as unknown as { profile: object }).profile, activity_kind: "personal" },
  activity: { id: "p1", name: "내 작업", kind: "personal", workspace: "/tmp/p", verified: true },
  taskWorkspace: { scope: "s", revision: 1, activeTaskId: "t1", tasks: [{ id: "t1", title: "작업", createdAt: 1, updatedAt: 1, messageCount: 0 }], sourceSelection: null },
} as unknown as ChatConfig;

type El = {
  getAttribute(n: string): string | null; textContent: string; localName: string;
  findAll(test: (e: El) => boolean): El[]; dispatchEvent(e: unknown): boolean;
};

const win = () => (globalThis as unknown as { window: { dispatchEvent(e: unknown): boolean } }).window;

const mounted: Root[] = [];
async function harness(config: ChatConfig, over: Record<string, unknown> = {}) {
  let sends = 0;
  const host = mountPoint() as unknown as El;
  const root = createRoot(host as unknown as HTMLElement);
  mounted.push(root);
  const props: Record<string, unknown> = {
    messages: [], streaming: false, streamingId: null, error: null, errorRequestId: null, errorRunbookUrl: null, canRetryLast: false,
    pageNotice: null, aiNotice: null, stopNotice: null, openWorldId: null, publish: null, incomingImage: null,
    onSend: () => { sends++; return true; }, onRetry: noop, onRetryLast: noop, onDismissError: noop, onCancel: noop, onClear: noop,
    onSetToken: noop, onSettings: noop, onRunCode: noop, onNamingRitual: noop, onSaveCoach: noop,
    onReportProblem: noop, onInstallUpdate: noop, onDismissUpdate: noop, onPublish: noop,
    config, instructor: false, ...over,
  };
  await act(async () => { root.render(<ChatPanel {...(props as React.ComponentProps<typeof ChatPanel>)} />); });
  const line = () => host.findAll((e) => e.getAttribute("data-testid") === "page-ask")[0];
  const area = () => host.findAll((e) => e.localName === "textarea")[0] as unknown as El & { value: string };
  const send = async (data: unknown) => act(async () => { win().dispatchEvent({ type: "message", bubbles: false, data } as unknown); });
  return {
    line, send, sends: () => sends, draft: () => area().value,
    type: async (text: string) => act(async () => { area().value = text; area().dispatchEvent({ type: "input", bubbles: true }); }),
    ask: (ask: PageAsk | null) => send({ type: "pageAsk", ask }),
    press: async () => act(async () => { click(line().findAll((e) => e.localName === "button")[0]); }),
    update: async (more: Record<string, unknown>) => act(async () => { root.render(<ChatPanel {...({ ...props, ...more } as React.ComponentProps<typeof ChatPanel>)} />); }),
  };
}

const ask = (id = "1"): PageAsk => ({ ...PIECE_ASK, id });
for (const [seat, config] of [["personal", personal], ["classroom", classroom]] as const) {
  t(`${seat}: one line, one button; the sentence lands in the message field and nothing is sent`, async () => {
    const h = await harness(config);
    eq(h.line(), undefined, "no line before the host says so");
    await h.ask(ask());
    eq(h.line().getAttribute("role"), "status", "announced politely");
    eq(h.line().textContent, PIECE_ASK.line + PIECE_ASK.action);
    eq(h.line().findAll((e) => e.localName === "button").length, 1, "one button");
    await h.press();
    eq(h.draft(), PIECE_ASK.sentence, "the ready sentence");
    eq(h.sends(), 0, "the learner sends it");
    eq(h.line(), undefined, "answered");
    await h.ask(ask());
    eq(h.line(), undefined, "an answered line does not come back");
    await h.ask(ask("2"));
    ok(h.line(), "a new one does");
    await h.ask(null);
    eq(h.line(), undefined, "taken away by the host");
  });
  t(`${seat}: what the learner was writing stays`, async () => {
    const h = await harness(config);
    await h.type("배경도 바꿔줘");
    await h.ask(ask()); await h.press();
    eq(h.draft(), "배경도 바꿔줘\n" + PIECE_ASK.sentence);
  });
  t(`${seat}: not while the coach answers, and not beside a preview that did not open`, async () => {
    const h = await harness(config);
    await h.ask(ask());
    await h.update({ streaming: true, streamingId: "s" });
    eq(h.line(), undefined, "the coach answers");
    await h.update({});
    ok(h.line(), "back afterwards");
    await h.send({ type: "previewRecovery", signals: { server: "stopped", status: null, path: "/", needsNetwork: false } satisfies PreviewSignals });
    eq(h.line(), undefined, "one notice at a time");
  });
}
t("another task does not show it", async () => {
  const h = await harness(personal);
  await h.ask(ask());
  const other = { ...personal, taskWorkspace: { ...(personal as unknown as { taskWorkspace: object }).taskWorkspace, activeTaskId: "t2", tasks: [{ id: "t2", title: "다른 작업", createdAt: 1, updatedAt: 1, messageCount: 0 }] } };
  await h.update({ config: other });
  eq(h.line(), undefined);
});

(async () => {
  for (const [label, fn] of tests) {
    try { await fn(); console.log(`  ok   ${label}`); } catch (e) { console.error(`  FAIL ${label}: ${(e as Error).message}`); fail++; }
  }
  for (const r of mounted) await act(async () => r.unmount());
  if (fail) { console.error(`\n${fail} page-ask check(s) failed`); process.exit(1); }
  console.log(`\n${tests.length} page-ask checks passed`);
  process.exit(0);
})();
