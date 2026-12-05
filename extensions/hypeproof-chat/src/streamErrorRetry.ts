import type { ActivityUnavailable, FailureEvidence } from "./activityAvailability.ts";

/** Causes that name the learner's account or pass; sending the same question again cannot fix these. */
const ACCOUNT_OR_PASS: readonly ActivityUnavailable["cause"][] = ["auth", "expired", "ended", "paused", "exhausted", "forbidden", "not_started", "revoked"];

/**
 * UX W4: may the learner simply send the same question again? True for an overloaded (HTTP 529),
 * timed-out or stalled turn; false for any account or pass reason, whatever the error text says.
 */
export function isRetryableStreamError(err: unknown, evidence: FailureEvidence, unavailable: ActivityUnavailable | null): boolean {
  if (unavailable && ACCOUNT_OR_PASS.includes(unavailable.cause)) return false;
  if (evidence.status === 401 || evidence.status === 403 || evidence.status === 429) return false;
  if (!err || typeof err !== "object") return false;
  const { status, name, message: raw } = err as { status?: unknown; name?: unknown; message?: unknown };
  const message = typeof raw === "string" ? raw : "";
  if (evidence.status === 529 || status === 529 || /\b529\b|overloaded/i.test(message)) return true;
  if (name === "CoachStallError") return true;
  return name === "TimeoutError" || /timed? ?out|timeout|시간이 초과/i.test(message);
}
