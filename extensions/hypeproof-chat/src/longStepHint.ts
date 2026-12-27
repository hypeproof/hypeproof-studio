// REQ-STUDIO-LONG-STEP-HINT (CGP-ART-R-019, design CGP-ART-D-019).
// ChatPanel uses idleTurnHint with the active turn's last visible-progress clock:
// after 20 quiet seconds, offer Stop; after 60, add a safe running-tool phrase.
// Accepted text/tool events reset that clock. Approval waits and the stall watchdog
// suppress the hint. Announcements change by phase, never on each timer tick.
// Legacy tool-duration helpers remain below for existing host-clock consumers/tests.

import { DOWNLOAD_WAIT_TEXT } from './downloadQuestion.ts';

/** First hint after one step has run this long. */
export const LONG_STEP_HINT_MS = 20_000;
/** The hint offers stopping after this long. */
export const LONG_STEP_OFFER_MS = 60_000;

const FALLBACK_DOING = "작업하는 중이에요";

export interface LongStepLine {
  id: string;
  role: string;
  content: string;
  tool?: { state: string; step?: string; since?: number };
}

export interface ActiveLongStep {
  id: string;
  step: string;
  since: number;
}

/**
 * The step the hint may speak about: of the running tool lines with a step after the last spoken
 * text (and after the last user message), the one that has run longest. A newer parallel call
 * that is still short never takes the hint (and 멈추기) away from a long one.
 */
export function activeLongStep(messages: readonly LongStepLine[]): ActiveLongStep | null {
  let found: ActiveLongStep | null = null;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === "user") break;
    if (m.role === "assistant" && m.content.trim()) break;
    const t = m.role === "tool" ? m.tool : undefined;
    if (t?.state === "running" && typeof t.step === "string" && t.step && typeof t.since === "number") {
      if (!found || t.since < found.since) found = { id: m.id, step: t.step, since: t.since };
    }
  }
  return found;
}

export interface StepLineEntry {
  id: string;
  icon: string;
  label: string;
  state: "running";
  step: string;
  since: number;
  at?: number;
}

/**
 * Host side, detailed cohorts: when a tool's clock starts. Every SDK call passes `canUseTool`,
 * which reports an `approval` activity (allowed or denied) once the learner or the policy has
 * decided. The tool_use line is drawn at once with no clock; the clock starts at the approval,
 * so the seconds a learner spends reading the approve/deny modal never count as running time.
 * The order of tool_use and approval is not assumed.
 */
export class StepLines {
  private readonly waiting = new Map<string, { lineId: string; icon: string; label: string; step: string; at?: number }>();
  private readonly approvedEarly = new Map<string, number>();
  private readonly closed = new Set<string>();

  /** tool_use. Returns the line with its clock only when the approval already came. */
  begin(toolId: string, line: { lineId: string; icon: string; label: string; at?: number }, step: string): StepLineEntry | null {
    if (this.closed.has(toolId)) return null;
    const early = this.approvedEarly.get(toolId);
    if (early !== undefined) {
      this.approvedEarly.delete(toolId);
      this.closed.add(toolId);
      return entry(line, step, early);
    }
    this.waiting.set(toolId, { ...line, step });
    return null;
  }

  /** approval allowed: the tool starts now. Returns the line to re-post with step + since. */
  approved(toolId: string, at: number): StepLineEntry | null {
    if (this.closed.has(toolId)) return null;
    const line = this.waiting.get(toolId);
    if (!line) { this.approvedEarly.set(toolId, at); return null; }
    this.waiting.delete(toolId);
    this.closed.add(toolId);
    return entry(line, line.step, at);
  }

  /** Denied, or its result arrived: it never (re)starts. */
  end(toolId: string): void {
    this.waiting.delete(toolId);
    this.approvedEarly.delete(toolId);
    this.closed.add(toolId);
  }
}

function entry(line: { lineId: string; icon: string; label: string; at?: number }, step: string, since: number): StepLineEntry {
  return { id: line.lineId, icon: line.icon, label: line.label, state: "running", step, since, ...(line.at ? { at: line.at } : {}) };
}

/**
 * "홈페이지를 고치는 중…" → "홈페이지를 고치는 중이에요". Anything that does not end in "중"
 * after trimming, or that looks like a raw tool call (ASCII identifiers, parentheses, mcp
 * prefixes), becomes the neutral line: the hint never echoes a tool name or its input.
 */
export function learnerDoing(step: string): string {
  const s = (step ?? "").trim().replace(/(…|\.\.\.)+$/u, "").trim();
  if (!s || /[()]|mcp__|^[\x21-\x7e]+$/.test(s) || !/중$/u.test(s)) return FALLBACK_DOING;
  return `${s}이에요`;
}

export interface LongStepHint {
  phase: "wait" | "offer";
  /** One line: what is happening and for how long. */
  text: string;
  /** The offer sentence (empty before 60 s). */
  choice: string;
  offerStop: boolean;
  /** What the live region says; changes once at 20 s and once at 60 s. */
  announce: string;
}

function duration(ms: number): string {
  const sec = Math.floor(ms / 1000);
  // Seconds before a minute; whole minutes after it, so the line does not tick every second.
  return sec < 60 ? `${sec}초째` : `${Math.floor(sec / 60)}분째`;
}

export function longStepHint(args: {
  step: string;
  since: number;
  now: number;
  streaming: boolean;
  stalled: boolean;
}): LongStepHint | null {
  // In App a stall (#403) reaches the panel as streamError, which also ends `streaming`, so the
  // first test is what clears the hint there. `stalled` is kept on purpose: ChatPanel is also
  // mounted by other surfaces and tests with their own state, and an error banner beside a
  // "keep waiting" hint would contradict it. The stall message always wins.
  if (!args.streaming || args.stalled) return null;
  const elapsed = args.now - args.since;
  if (!Number.isFinite(elapsed) || elapsed < LONG_STEP_HINT_MS) return null;
  const doing = learnerDoing(args.step);
  const text = `${doing} · ${duration(elapsed)}`;
  if (elapsed < LONG_STEP_OFFER_MS) {
    return { phase: "wait", text, choice: "", offerStop: false, announce: `${doing}. 조금 오래 걸리고 있어요.` };
  }
  const choice = "더 기다려도 되고, 지금 멈춰도 돼요.";
  return { phase: "offer", text, choice, offerStop: true, announce: `${doing}. 1분 넘게 걸리고 있어요. ${choice}` };
}

/** The quiet interval belongs to visible turn progress, not to a tool's original start. */
export function idleTurnHint(args: {
  since: number;
  now: number;
  streaming: boolean;
  stalled: boolean;
  approvalPending: boolean;
  step?: string | null;
  /** The runtime download question is open: say so from the first second, whatever the elapsed time. */
  downloadPending?: boolean;
}): LongStepHint | null {
  if (args.downloadPending && args.streaming && !args.stalled) {
    return { phase: 'wait', text: DOWNLOAD_WAIT_TEXT, choice: '', offerStop: true, announce: DOWNLOAD_WAIT_TEXT };
  }
  if (!args.streaming || args.stalled || args.approvalPending) return null;
  const elapsed = args.now - args.since;
  if (!Number.isFinite(elapsed) || elapsed < LONG_STEP_HINT_MS) return null;
  const quiet = '평소보다 오래 걸리고 있어요';
  const detail = elapsed >= LONG_STEP_OFFER_MS
    ? (args.step ? learnerDoing(args.step) : '아직 답변을 기다리고 있어요') : '';
  const text = detail ? `${quiet} · ${detail}` : quiet;
  return { phase: elapsed >= LONG_STEP_OFFER_MS ? 'offer' : 'wait', text,
    choice: '', offerStop: true, announce: text };
}

/** Spoken text resets the idle clock but does not imply an outstanding tool has stopped. */
export function runningProgressStep(messages: readonly LongStepLine[]): ActiveLongStep | null {
  let found: ActiveLongStep | null = null;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === 'user') break;
    const tool = m.role === 'tool' ? m.tool : undefined;
    if (tool?.state === 'running' && typeof tool.step === 'string' && tool.step && typeof tool.since === 'number' && Number.isFinite(tool.since)) {
      if (!found || tool.since < found.since) found = { id: m.id, step: tool.step, since: tool.since };
    }
  }
  return found;
}
