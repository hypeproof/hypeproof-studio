// REQ-STUDIO-TRIAL-BUSY (#5316) — the Service answers 502, 503, 504 or 529 (in a class also 429, the AI provider's own
// limit) and the CLI retries by itself. In the
// class seat, the children's seat and the trial seat alike:
// - refusals that have lasted 5 s: the screen is told once; a shorter one is never shown;
// - refusals for 90 s: the turn ends with TurnDelayError, in words that are true for every status;
// - a request the Service has taken is never cut, however long it thinks;
// - the first partial text ends the episode, so an answer that starts late is read to its end;
// - after 멈추기 nothing more is told, and one turn starts the CLI once.
// The clock is checked at its real times with a counted `now`; the stream reader and runSdkCoach run scaled 100 to 1.
// Run: node --experimental-strip-types test/turn-delay.smoke.mjs
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { registerHooks } from "node:module";
import * as os from "node:os";
import * as path from "node:path";

const stub = new URL("./fixtures/vscode-stub.mjs", import.meta.url).href;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "vscode") return { url: stub, shortCircuit: true };
    if (specifier.startsWith(".") && !/\.[a-z0-9]+$/i.test(specifier)) {
      try { return nextResolve(`${specifier}.ts`, context); } catch { return nextResolve(specifier, context); }
    }
    return nextResolve(specifier, context);
  },
});
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hps-turn-delay-")));
process.on("exit", () => fs.rmSync(scratch, { recursive: true, force: true }));
fs.mkdirSync(path.join(scratch, "home")); fs.mkdirSync(path.join(scratch, "ws"));
process.env.HOME = path.join(scratch, "home");

const D = await import("../src/turnDelay.ts");
const { consumeSdkStream, isAbortError } = await import("../src/sdkCoachHelpers.ts");
const { runSdkCoach } = await import("../src/sdkCoach.ts");
const { errorBannerPresentation } = await import("../webview-ui/src/errorBannerPresentation.ts");
const { namedRetrySeconds } = await import("../src/proxyClientHelpers.ts");

const STATUSES = [502, 503, 504, 529];
assert.deepEqual([...D.TURN_DELAY_STATUSES], STATUSES);
assert.deepEqual([D.TURN_DELAY_SHOW_MS, D.TURN_DELAY_MAX_MS], [5_000, 90_000]);
assert.equal(D.TURN_DELAY_TEXT, "답이 늦어지고 있어요. 자동으로 다시 시도하는 중이니 잠시만 기다려 주세요.");
// One sentence for every status, so it names no crowd, and it gets a title of its own.
assert.doesNotMatch(D.TURN_DELAY_TEXT + D.TURN_DELAY_END_TEXT, /많아|붐|바빠|30초/);
assert.deepEqual(errorBannerPresentation(D.TURN_DELAY_END_TEXT), { icon: "⚠️", title: "답을 받지 못했어요" });

// ── The clock at its real times ─────────────────────────────────────────────
/** The CLI's own waits, as measured on 2026-12-28: 0.5 s doubling to 32 s, each refusal back within 50 ms. */
function outage(seconds, policy = {}) {
  const log = [];
  let now = 0;
  const clock = new D.TurnDelayClock({ ...policy, onState: (s) => log.push([s, now]) });
  let refusals = 0, delay = 500, sent = 0;
  for (;;) {
    now = sent + 50;
    if (now >= seconds * 1000) { clock.answered(); return { log, now, refusals }; }
    clock.refused(503, delay, now); refusals++;
    sent = now + delay; delay = Math.min(delay * 2, 32_000);
    // The reader waits as long as the clock says, or until the next request is answered.
    while (now < sent + 50) {
      const wait = clock.next(now);
      if (typeof wait !== "number") return { log, now, refusals, err: wait };
      now = Math.min(now + wait, sent + 50);
    }
  }
}
{
  const blip = outage(2);
  assert.deepEqual(blip.log.map(([s]) => s), ["refused", "clear"], "a blip under 5 s is never shown");
  const ten = outage(10);
  assert.deepEqual(ten.log.map(([s]) => s), ["refused", "waiting", "clear"], "10 s: shown once, then gone");
  assert.equal(ten.log[1][1], 5_050, "…5 s after the first refusal");
  assert.equal(ten.err, undefined);
  const lasting = outage(3_600);
  assert.ok(lasting.err instanceof D.TurnDelayError);
  assert.equal(lasting.now, 90_050, "a lasting outage ends 90 s after the first refusal");
  assert.equal(lasting.err.status, 503);
  assert.deepEqual(lasting.log.map(([s]) => s), ["refused", "waiting"], "the line stays up for the whole wait");
  assert.ok(lasting.refusals <= 9, `${lasting.refusals} requests, fewer than the CLI's own 11`);
  // Taken: 30 s into the outage a request goes out and gets no refusal.
  const log = [], taken = new D.TurnDelayClock({ onState: (s) => log.push(s) });
  taken.refused(529, 1_000, 0); assert.equal(taken.next(5_000), Infinity, "a request out for 4 s without a refusal counts as taken"); assert.deepEqual(log, ["refused"], "…and the line is not shown");
  taken.refused(529, 1_000, 30_000); taken.next(30_000); assert.equal(log.at(-1), "waiting", "one more refusal goes on with the same clock");
  assert.ok(Number.isFinite(taken.next(45_999)));
  assert.equal(taken.next(46_000), Infinity, "15 s once the line is up"); assert.equal(log.at(-1), "clear");
  assert.equal(taken.next(200_000), Infinity, "a request the Service has taken is not cut at 90 s");
  // A screen that throws does not end the turn.
  const bad = new D.TurnDelayClock({ onState: () => { throw new Error("render"); } });
  bad.refused(503, 1, 0); assert.equal(typeof bad.next(0), "number");
}
console.log("✓ clock: blip unseen, line at 5 s, end at 90 s, a taken request is never cut");

// ── The stream reader and the three seats, scaled 100 to 1 ──────────────────
const FAST = { showMs: 50, maxMs: 900, quietMs: 40, quietShownMs: 150 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const retry = (status, delay) => ({ type: "system", subtype: "api_retry", error: "x", error_status: status, attempt: 1, max_retries: 10, retry_delay_ms: delay });
const answer = { type: "assistant", message: { id: "m", model: "claude-sonnet-5-5", content: [{ type: "text", text: "여기 있어요" }] } };
/** Refusals until `ms`, 20 ms apart, then `rest`. */
async function* refusedFor(status, ms, rest = []) {
  yield { type: "system", subtype: "init" };
  const end = Date.now() + ms;
  while (Date.now() < end) { yield retry(status, 20); await sleep(22); }
  yield* rest;
}
async function read(stream, over = {}) {
  const states = [], deltas = []; let aborted = 0, stop = false;
  const h = {
    isAborted: () => stop, makeAbortError: () => Object.assign(new Error("Aborted"), { name: "AbortError" }), abortQuery: () => { aborted++; },
    makeFatalAuthError: () => new Error("auth"), makeStallError: () => new Error("stall"), stallMs: 0,
    onDelta: (d) => deltas.push(d), delay: { ...FAST, onState: (s) => states.push(s) }, ...over,
  };
  const err = await consumeSdkStream(stream, h).then(() => undefined, (e) => e);
  return { err, states, deltas, aborted, stop: () => { stop = true; } };
}
for (const status of STATUSES) {
  const r = await read(refusedFor(status, 5_000));
  assert.ok(r.err instanceof D.TurnDelayError, `${status}: ends`); assert.equal(r.err.status, status);
  assert.equal(r.err.message, D.TURN_DELAY_END_TEXT); assert.equal(isAbortError(r.err), false);
  assert.equal(r.aborted, 1, `${status}: the CLI's retries are stopped`); assert.deepEqual(r.states, ["refused", "waiting"]);
  const back = await read(refusedFor(status, 200, [answer, { type: "result" }]));
  assert.equal(back.err, undefined, `${status}: a short outage ends in the answer`);
  assert.deepEqual(back.states, ["refused", "waiting", "clear"]); assert.deepEqual(back.deltas, ["여기 있어요"]);
}
// The answer begins just before the end: its partial text stops the clock, and it runs on past 90 s.
{
  const states = []; let atSecond;
  async function* late() {
    yield* refusedFor(503, 840);
    for (let i = 0; i < 12; i++) { if (i === 1) atSecond = states.at(-1); yield { type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "가" } } }; await sleep(30); }
    yield answer; yield { type: "result" };
  }
  const r = await read(late(), { delay: { ...FAST, onState: (s) => states.push(s) } });
  assert.equal(r.err, undefined, "an answer that has begun is not cut"); assert.equal(r.aborted, 0);
  assert.equal(atSecond, "clear", "the line leaves with the first partial text, not with the finished message");
}
// A class seat's 429 is the AI provider's own limit: same line, same end. A sentence of the Service is a limit of its own.
{
  const delay = (states) => ({ ...FAST, rateLimit: true, onState: (s) => states.push(s) });
  const cliLine = (text) => ({ type: "assistant", error: "rate_limit", message: { model: "<synthetic>", content: [{ type: "text", text }] } });
  const failed = { type: "result", subtype: "success", is_error: true };
  let states = [];
  const r = await read(refusedFor(429, 5_000), { delay: delay(states) });
  assert.ok(r.err instanceof D.TurnDelayError); assert.equal(r.err.status, 429); assert.equal(r.aborted, 1); assert.deepEqual(states, ["refused", "waiting"]);
  states = [];
  const back = await read(refusedFor(429, 200, [answer, { type: "result" }]), { delay: delay(states) });
  assert.equal(back.err, undefined); assert.deepEqual(states, ["refused", "waiting", "clear"]); assert.deepEqual(back.deltas, ["여기 있어요"]);
  // The CLI stops at once when the provider names a long wait: no retry event, only its own line.
  const atOnce = (text, rateLimit) => read((async function* () { yield cliLine(text); yield failed; })(), { delay: { ...FAST, rateLimit } });
  const long = await atOnce("API Error: Request rejected (429) · upstream error (status 429)", true);
  assert.ok(long.err instanceof D.TurnDelayError, "the CLI's own end reads the same"); assert.deepEqual(long.deltas, []);
  const own = await atOnce("API Error: Request rejected (429) · 사용 가능한 예산 또는 동시 실행 한도에 도달했거나 설정이 변경되었습니다.", true);
  assert.equal(own.err instanceof D.TurnDelayError, false, "the Service's own limit keeps its sentence"); assert.equal(own.err.status, 429);
  assert.equal((await atOnce("API Error: Request rejected (429) · upstream error (status 429)", false)).err instanceof D.TurnDelayError, false, "other seats: as before");
}
assert.equal(D.classRateLimit({ activityKind: "classroom", allowance: false }), true);
for (const seat of [{ activityKind: "classroom", allowance: true }, { activityKind: "trial", allowance: false }, { activityKind: "personal", allowance: false }, { allowance: false }]) assert.equal(D.classRateLimit(seat), false, JSON.stringify(seat));
// 500 and a missing answer are not "not now"; without `rateLimit` a 429 keeps its own rule.
{
  const r = await read((async function* () { yield retry(500, 1); yield retry(null, 1); yield retry(429, 1); await sleep(120); yield answer; yield { type: "result" }; })());
  assert.equal(r.err, undefined); assert.deepEqual(r.states, []);
}
// 멈추기 during the wait: the stop wins over the 90 s end, and the CLI is not asked again.
{
  let pulled = 0, stopped = false;
  async function* counted() { for await (const e of refusedFor(503, 5_000)) { pulled++; yield e; } }
  setTimeout(() => { stopped = true; }, 300);
  const r = await read(counted(), { isAborted: () => stopped });
  assert.equal(r.err?.name, "AbortError", "a stop is a stop, not a failure");
  const at = pulled; await sleep(120); assert.equal(pulled, at, "nothing is read after the stop");
}
console.log("✓ reader: 502, 503, 504 and 529 lasting and short, late answer kept, 멈추기 wins");

const SEATS = {
  class: { profile_id: "homepage-practice-s1", activity_kind: "classroom", game: { template_tier: "website" }, sdk_tools: { read: true, write: true } },
  children: { profile_id: "kids-class-s1", activity_kind: "classroom", audience: "child", game: { template_tier: "website" }, sdk_tools: { read: true, write: true } },
  trial: { profile_id: "studio-native-trial", activity_kind: "trial", game: { template_tier: "website" }, sdk_tools: { read: true, write: true }, orchestrator: { enabled: false, reason: "orchestrator_off" } },
};
/** One turn whose first six requests are refused with `status`. */
async function turn(profile, status, over = {}) {
  let queries = 0;
  const states = [], notices = [], deltas = []; let err;
  const sdk = {
    createSdkMcpServer: (o) => ({ name: o.name, tools: o.tools ?? [] }), tool: (name) => ({ name }),
    query() { queries++; return (async function* () {
      yield { type: "system", subtype: "init" };
      // More than three refusals: the trial seat used to end at the third.
      for (let i = 0; i < 6; i++) yield retry(status, 1);
      yield answer; yield { type: "result", subtype: "success", stop_reason: "end_turn" };
    })(); },
  };
  await runSdkCoach({
    gatewayUrl: "https://api.example.invalid/v1", token: "t", model: "claude-sonnet-5-5", turnId: "turn_delay", profile, systemPrompt: "", history: [], userText: "꽃 가게 페이지",
    signal: new AbortController().signal, cwd: path.join(scratch, "ws"), stallTimeoutMs: 0, binaryResolution: { available: true, source: "setting", path: "/opt/claude", reasons: [] }, sdk,
    onDelta: (d) => deltas.push(d), onCitations: () => {}, onAssetScore: () => {}, requestApproval: async () => ({ approved: true, actor: "policy" }),
    onNotice: (n) => notices.push(n), onDelay: (s) => states.push(s), ...over,
  }).catch((e) => { err = e; });
  return { states, notices, deltas, queries, err };
}
for (const [seat, profile] of Object.entries(SEATS)) for (const status of seat === "trial" ? [502, 503, 529] : [429, 502, 503, 529]) {
  const { states, notices, deltas, queries, err } = await turn(profile, status);
  assert.equal(err, undefined);
  assert.deepEqual(states, ["refused", "clear"], `${seat} ${status}: the host hears of it`);
  assert.deepEqual(notices, [], `${seat} ${status}: no second line in the conversation`);
  assert.deepEqual(deltas, ["여기 있어요"], `${seat} ${status}: the answer arrives`); assert.equal(queries, 1, `${seat} ${status}: one turn`);
}
// A 429 that can be the seat's own limit keeps today's rule: the trial seat's notice and third-refusal end, a class with an allowance waits in silence.
{
  const trial = await turn(SEATS.trial, 429);
  assert.deepEqual(trial.states, []); assert.equal(trial.notices.length, 1); assert.equal(trial.err?.name, "SdkBusyAbortError");
  for (const over of [{ fundingSource: "contract_1" }, { allowanceRequired: true }]) {
    const paid = await turn(SEATS.class, 429, over);
    assert.deepEqual([paid.states, paid.notices, paid.err], [[], [], undefined], JSON.stringify(over));
  }
}
console.log("✓ seats: class, children and trial read the same for 502, 503 and 529; a 429 only in a class without an allowance");

assert.equal(namedRetrySeconds("30", 0), 30);
assert.equal(namedRetrySeconds("Thu, 01 Jan 1970 00:01:00 GMT", 0), 60);
for (const v of [null, "", "0", "-3", "soon", "1.5", "99999999"]) assert.equal(namedRetrySeconds(v, 0), undefined, String(v));
console.log("✓ only a time the Service named counts");
