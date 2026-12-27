// REQ-STUDIO-TRIAL-BUSY (#5316): the Service refuses a turn's requests with 502, 503, 504 or 529 and the CLI
// tries again by itself. Every seat then reads one line above the message box once the refusals have lasted
// TURN_DELAY_SHOW_MS, and the turn ends with a resend button after TURN_DELAY_MAX_MS.
//
// The clock never ends a request the Service has taken: a refusal comes back quickly, so a request that has been
// out for TURN_DELAY_QUIET_MS without one counts as taken, and the stall watchdog covers it from there.

/** HTTP answers that mean "not now", whatever the cause. 429 is not one: it can be a limit that waiting does not lift. */
export const TURN_DELAY_STATUSES: ReadonlySet<number> = new Set([502, 503, 504, 529]);
/** The refusals have lasted this long before the learner reads about them. */
export const TURN_DELAY_SHOW_MS = 5_000;
/** The turn stops trying after this long. */
export const TURN_DELAY_MAX_MS = 90_000;
/** A request out this long without a refusal counts as taken: before the line is shown, and once it is shown. */
export const TURN_DELAY_QUIET_MS = 4_000;
export const TURN_DELAY_QUIET_SHOWN_MS = 15_000;

export const TURN_DELAY_TEXT = "답이 늦어지고 있어요. 자동으로 다시 시도하는 중이니 잠시만 기다려 주세요.";
export const TURN_DELAY_END_TEXT =
  "AI 서비스가 지금 답하지 못하고 있어요. 만든 파일은 그대로 있어요. ‘다시 보내기’를 누르면 같은 말을 한 번 더 보내요.";

/** `refused`: the first refusal of an episode. `waiting`: it has lasted, show the line. `clear`: an answer is on its way. */
export type TurnDelayState = "refused" | "waiting" | "clear";

export interface TurnDelayPolicy {
  onState?: (state: TurnDelayState) => void;
  showMs?: number;
  maxMs?: number;
  quietMs?: number;
  quietShownMs?: number;
}

/** The end of a turn that was refused for the whole time. `status` is the last refusal. */
export class TurnDelayError extends Error {
  // A plain field: the smoke tests load this module under --experimental-strip-types.
  readonly status: number;
  constructor(status: number) {
    super(TURN_DELAY_END_TEXT);
    this.name = "TurnDelayError";
    this.status = status;
  }
}

/** One turn's refusals. The stream consumer reports them and asks how long it may wait. */
export class TurnDelayClock {
  private since: number | undefined;
  private sentAt = 0;
  private status = 503;
  private shown = false;
  private readonly policy: TurnDelayPolicy;
  constructor(policy: TurnDelayPolicy) { this.policy = policy; }

  private tell(state: TurnDelayState): void {
    // A screen that cannot be told must not end the turn.
    try { this.policy.onState?.(state); } catch { /* the turn goes on */ }
  }
  /** A refusal; the CLI sends the next request after `delayMs`. */
  refused(status: number, delayMs: unknown, now: number): void {
    this.status = status;
    if (this.since === undefined) { this.since = now; this.tell("refused"); }
    this.sentAt = now + (typeof delayMs === "number" && Number.isFinite(delayMs) && delayMs > 0 ? delayMs : 0);
  }
  /** The Service answers. */
  answered(): void {
    if (this.since === undefined) return;
    this.since = undefined;
    this.shown = false;
    this.tell("clear");
  }
  /** How long to wait before asking again (Infinity: no reason to), or the error that ends the turn. */
  next(now: number): number | TurnDelayError {
    if (this.since === undefined) return Number.POSITIVE_INFINITY;
    const { showMs = TURN_DELAY_SHOW_MS, maxMs = TURN_DELAY_MAX_MS, quietMs = TURN_DELAY_QUIET_MS, quietShownMs = TURN_DELAY_QUIET_SHOWN_MS } = this.policy;
    const showAt = this.since + showMs, endAt = this.since + maxMs;
    if (now >= this.sentAt + (this.shown ? quietShownMs : quietMs)) {
      // Taken. `since` stays, so one more refusal goes on with the same clock.
      if (this.shown) { this.shown = false; this.tell("clear"); }
      return Number.POSITIVE_INFINITY;
    }
    // Between two requests the end is exact; a request that is out gets its answer first.
    if (now >= endAt && now < this.sentAt) return new TurnDelayError(this.status);
    if (!this.shown && now >= showAt) { this.shown = true; this.tell("waiting"); }
    const quietAt = this.sentAt + (this.shown ? quietShownMs : quietMs);
    return Math.max(1, Math.min(...[quietAt, now < endAt ? endAt : quietAt, this.shown ? quietAt : showAt]) - now);
  }
}
