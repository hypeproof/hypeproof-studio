import { TURN_DELAY_STATUSES } from "./turnDelay.ts";
import { ACCOUNT_OR_PASS_CAUSES, type ActivityUnavailable, type FailureEvidence } from "./activityAvailability.ts";

/**
 * UX W4: may the learner simply send the same question again? True for a turn the Service refused
 * for the moment (502, 503, 504, 529), a timed-out or a stalled one; false for any account or pass reason, whatever the error text says.
 * A stalled turn stays retryable even when the retries it outlived saw a 429 (#751 U4 status).
 */
export function isRetryableStreamError(err: unknown, evidence: FailureEvidence, unavailable: ActivityUnavailable | null): boolean {
  if (unavailable && ACCOUNT_OR_PASS_CAUSES.includes(unavailable.cause)) return false;
  if (!err || typeof err !== "object") return false;
  const { status, name, message: raw } = err as { status?: unknown; name?: unknown; message?: unknown };
  if (name === "CoachStallError") return true;
  if (evidence.status === 401 || evidence.status === 403 || evidence.status === 429) return false;
  const message = typeof raw === "string" ? raw : "";
  if (TURN_DELAY_STATUSES.has(evidence.status ?? NaN) || (typeof status === "number" && TURN_DELAY_STATUSES.has(status)) || /\b529\b|overloaded/i.test(message)) return true;
  return name === "TimeoutError" || /timed? ?out|timeout|시간이 초과/i.test(message);
}
