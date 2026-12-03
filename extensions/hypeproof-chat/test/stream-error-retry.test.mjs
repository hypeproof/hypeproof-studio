// REQ-0415 — the host's stream-error message: an HTTP 529 (overloaded), a timeout and a stalled
// stream go to the webview with retry: true; account and pass errors stay retry: false.
import test from "node:test";
import assert from "node:assert/strict";
import { hostStreamError } from "../src/streamErrorMessage.ts";
import { activityFailure, responseEvidence } from "../src/activityAvailability.ts";
import { rateLimitStallText } from "../src/seatVocabulary.ts";

const message = (err, evidence, audience = "solo") =>
  hostStreamError({ streamId: "s1", err, evidence, error: "표시 문장", unavailable: activityFailure(evidence, audience), requestId: "req-1" });
const named = (name, text, extra = {}) => Object.assign(new Error(text), { name, ...extra });

// TC-0460
test("test_tc_0460_529_timeout_and_stalled_are_sent_retryable_account_and_pass_errors_are_not", () => {
  const overloaded = message(Object.assign(new Error("API Error: 529"), { status: 529 }), { status: 529 });
  assert.equal(overloaded.type, "streamError");
  assert.equal(overloaded.streamId, "s1");
  assert.equal(overloaded.retry, true, "HTTP 529");
  assert.equal(overloaded.requestId, "req-1", "the request id still travels");
  assert.deepEqual(overloaded.activityUnavailable, { cause: "outage", audience: "solo" });

  // The real 529 body carries its type; the host reads it with responseEvidence.
  const typedEvidence = responseEvidence(529, JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } }));
  assert.equal(typedEvidence.type, "overloaded_error");
  const typed = message(Object.assign(new Error("API Error: 529"), { status: 529 }), typedEvidence);
  assert.equal(typed.retry, true, "HTTP 529 with error.type overloaded_error");
  assert.deepEqual(typed.activityUnavailable, { cause: "outage", audience: "solo" });
  assert.equal(message(new Error("Overloaded"), { type: "overloaded_error" }).retry, true, "overloaded_error without a status");

  assert.equal(message(named("TimeoutError", "The operation timed out"), {}).retry, true, "timeout by name");
  assert.equal(message(Object.assign(new Error("connect ETIMEDOUT"), { code: "ETIMEDOUT" }), {}).retry, true, "timeout by code");
  assert.equal(message(named("CoachStallError", "응답이 너무 오래 걸려요"), {}).retry, true, "stalled");
  assert.equal(message(named("CoachStallError", "AI 서비스 오류 (529)", { status: 529 }), { status: 529 }).retry, true, "stalled behind a 529");
  // A stall whose last status was a 429 (the host's evidence then reads `limited`) is still a stalled stream.
  for (const audience of ["solo", "classroom"]) {
    const stall429 = message(named("CoachStallError", rateLimitStallText(audience), { status: 429 }), { status: 429 }, audience);
    assert.equal(stall429.retry, true, `${audience}: stalled behind a 429`);
    assert.deepEqual(stall429.activityUnavailable, { cause: "limited", audience });
  }
  assert.equal(message(named("CoachStallError", "AI 서비스 오류 (500)", { status: 500 }), { status: 500 }).retry, true, "stalled behind a 500");
  assert.equal(message(named("CoachStallError", "멈춤"), { kind: "expired" }).retry, false, "an account cause wins over a stall");
  assert.equal(message(named("CoachStallError", "멈춤", { status: 401 }), { status: 401 }).retry, false, "a login cause wins over a stall");

  // Account and pass errors stay retry:false, whatever else they say.
  assert.equal(message(Object.assign(new Error("401"), { status: 401 }), { status: 401 }).retry, false, "login needed");
  assert.equal(message(new Error("expired"), { kind: "expired" }).retry, false, "participation expired");
  assert.equal(message(new Error("forbidden"), { status: 403 }).retry, false, "not allowed");
  assert.equal(message(new Error("budget"), { code: "budget_exhausted", status: 402 }).retry, false, "pass spent");
  assert.equal(message(new Error("trial"), { code: "trial_exhausted" }).retry, false, "trial spent");
  assert.equal(message(named("TimeoutError", "timed out"), { kind: "expired" }).retry, false, "an account cause wins over a timeout word");
  assert.equal(message(Object.assign(new Error("rate"), { status: 429 }), { status: 429 }).retry, false, "rate limit is not an outage retry");
  assert.equal(message(Object.assign(new Error("boom"), { status: 500 }), { status: 500 }).retry, false, "an ordinary 500 keeps the old behaviour");
});
