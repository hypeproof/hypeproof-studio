import type { ActivityCause, ActivityUnavailable, FailureEvidence } from "./activityAvailability";

/** UX W4 — a busy (HTTP 529), timed-out or stalled turn can simply be sent again; nothing about the account is wrong. */
const TIMEOUT_TEXT = /timed? ?out|ETIMEDOUT/i;

/**
 * Whether the failed turn is an outage the learner can retry: overloaded (529), timeout or stalled.
 * An account or pass cause (`cause` other than `outage`) is never retryable, whatever the error says.
 */
export function isRetryableStreamFailure(err: unknown, evidence: FailureEvidence = {}, cause?: ActivityCause | null): boolean {
  // A stalled stream is retryable whatever status came last (529, 429 or none): only an account or pass cause stops it.
  if ((err as { name?: unknown } | null)?.name === "CoachStallError" && (!cause || cause === "outage" || cause === "limited" || cause === "unknown")) return true;
  if (cause && cause !== "outage") return false;
  // A real 529 body carries `error.type: "overloaded_error"`; that type names the busy service, not an account.
  if (evidence.status === 529 || evidence.type === "overloaded_error") return true;
  const e = err && typeof err === "object" ? err as { name?: unknown; code?: unknown; status?: unknown; message?: unknown } : undefined;
  if (e?.status === 529) return true;
  if (evidence.kind || evidence.code || evidence.type) return false;
  if (!e) return false;
  if (e.name === "CoachStallError") return e.status === undefined || (typeof e.status === "number" && e.status >= 500);
  if (e.status !== undefined && evidence.status !== undefined && evidence.status !== 529) return false;
  return e.name === "TimeoutError" || e.code === "ETIMEDOUT" || e.code === "ESOCKETTIMEDOUT" || (e.name !== "AbortError" && typeof e.message === "string" && TIMEOUT_TEXT.test(e.message));
}

export interface HostStreamErrorInput {
  streamId: string;
  /** The sentence the learner reads. */
  error: string;
  err: unknown;
  evidence?: FailureEvidence;
  unavailable?: ActivityUnavailable | null;
  requestId?: string;
}

/** The streamError the host posts for an activity failure: `retry` is true only for a retryable outage. */
export function hostStreamError(input: HostStreamErrorInput) {
  const retry = isRetryableStreamFailure(input.err, input.evidence ?? {}, input.unavailable?.cause);
  return {
    type: "streamError" as const,
    streamId: input.streamId,
    error: input.error,
    activityUnavailable: input.unavailable ?? undefined,
    requestId: input.requestId,
    retry,
  };
}
