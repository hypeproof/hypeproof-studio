// UX W4 — the host tells the webview which failed turns may be retried: an overloaded (HTTP 529),
// timed-out or stalled turn goes out as streamError with retry: true; account and pass errors stay retry: false.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createTaskHarness} from './task-workspace-harness.mjs';
import {TURN_DELAY_END_TEXT} from '../src/turnDelay.ts';

async function harness(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stream-error-retry-')); t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const f = await createTaskHarness(root); f.h.loadAccess = async () => {};
  f.vscode.window.showInformationMessage = async () => {}; f.vscode.window.showWarningMessage = async () => {}; return f;
}
async function fail(f, err, profile = {activity_kind: 'personal'}) {
  f.posts.length = 0;
  await f.h.handleSendError(err, 'turn', {profile, proxyUrl: 'http://127.0.0.1:1/v1', token: 't'});
  return f.posts.filter((m) => m.type === 'streamError').at(-1);
}
const transport = (f, status, code) => { const e = new f.internals.ProxyTransportError('x'); e.evidence = {status, code}; return e; };

// TC-0494
test('test_tc_0494_host_sends_529_timeout_and_stalled_as_retry_true_and_account_errors_as_retry_false', async (t) => {
  const f = await harness(t);
  // HTTP 529 from the gateway (transport error) and from the SDK (plain error carrying the status).
  const gateway = await fail(f, transport(f, 529));
  assert.equal(gateway.retry, true, '529 through the gateway is retryable');
  const sdk = Object.assign(new Error('Claude Code returned an error result: API Error: 529 overloaded'), {status: 529});
  assert.equal((await fail(f, sdk)).retry, true, '529 through the SDK is retryable');
  // A timeout and a stalled stream carry no activityUnavailable evidence at all.
  const timeout = Object.assign(new Error('The operation timed out'), {name: 'TimeoutError'});
  const timedOut = await fail(f, timeout);
  assert.equal(timedOut.retry, true, 'a timeout is retryable');
  const stalled = Object.assign(new Error('HypeProof 응답이 너무 오래 걸려요. 다시 한 번 보내주세요. 🕐'), {name: 'CoachStallError'});
  const stall = await fail(f, stalled);
  assert.equal(stall.retry, true, 'a stalled stream is retryable');
  // The SDK's stall watchdog fires after its retries saw HTTP 429 (#751 U4): the real error carries status 429.
  const rateStall = new f.internals.CoachStallError(f.internals.rateLimitStallText('solo'), 429);
  assert.equal(rateStall.name, 'CoachStallError'); assert.equal(rateStall.status, 429);
  const stalledAfter429 = await fail(f, rateStall);
  assert.equal(stalledAfter429.type, 'streamError', 'the stall after a 429 is sent as a streamError');
  assert.equal(stalledAfter429.retry, true, 'a stalled stream that saw a 429 is retryable');
  const stalledAfter529 = await fail(f, new f.internals.CoachStallError('HypeProof 응답이 너무 오래 걸려요.', 529));
  assert.equal(stalledAfter529.retry, true, 'a stalled stream that saw a 529 is retryable');
  // #5316 — every "not now" answer may be sent again, on both paths, with the Service's own wait when it named one.
  for (const status of [502, 503, 504, 529]) {
    assert.equal((await fail(f, transport(f, status))).retry, true, `${status} through the gateway is retryable`);
    const raw = Object.assign(new Error(`Claude Code returned an error result: API Error: ${status}`), {status});
    assert.equal((await fail(f, raw)).retry, true, `${status} through the SDK is retryable`);
    const ended = await fail(f, new f.internals.TurnDelayError(status), {activity_kind: 'classroom'});
    assert.equal(ended.retry, true, `the 90 s end after ${status} is retryable`);
    assert.equal(ended.error, TURN_DELAY_END_TEXT, `…and ${status} keeps its words`);
    assert.equal('retryAfterSeconds' in ended, false, 'no wait is invented');
    const named = transport(f, status); named.retryAfterSeconds = 30;
    assert.equal((await fail(f, named)).retryAfterSeconds, 30, "the Service's own wait reaches the screen");
  }
  // In a class the AI provider's own 429 reads the same; a limit of the Service (it has a code) and other seats do not.
  const classroom = {activity_kind: 'classroom'};
  const limited = (code) => { const e = transport(f, 429, code); e.evidence.type = 'rate_limit_error'; return e; };
  for (const err of [new f.internals.TurnDelayError(429), limited()]) {
    const shown = await fail(f, err, classroom);
    assert.deepEqual([shown.retry, shown.error, shown.activityUnavailable.cause], [true, TURN_DELAY_END_TEXT, 'outage']);
  }
  for (const [err, profile] of [[limited('model_usage_limit'), classroom], [limited('trial_busy'), {activity_kind: 'trial'}], [limited(), {activity_kind: 'trial'}]]) {
    const shown = await fail(f, err, profile);
    assert.equal(shown.retry, false); assert.notEqual(shown.error, TURN_DELAY_END_TEXT);
  }
  assert.equal((await fail(f, transport(f, 500))).retry, false, 'a 500 is a fault, not a "not now"');
  const blocked = transport(f, 403, 'cohort_paused'); blocked.retryAfterSeconds = 30;
  assert.equal('retryAfterSeconds' in (await fail(f, blocked)), false, 'no countdown without the button');
  // Account and pass errors are not retryable.
  const auth = await fail(f, new f.internals.ProxyAuthError('missing', '참여 코드를 확인해 주세요.'));
  assert.equal(auth.retry, false, 'an auth error is not retryable');
  const expired = await fail(f, transport(f, 401, 'expired'));
  assert.equal(expired.retry, false, 'an expired code is not retryable');
  const paused = await fail(f, transport(f, 403, 'cohort_paused'));
  assert.equal(paused.retry, false, 'a paused activity is not retryable');
  const spent = await fail(f, transport(f, 429, 'budget_exhausted'));
  assert.equal(spent.retry, false, 'a spent budget is not retryable');
  const pass = await fail(f, new Error('API Error: Request rejected (429) · 개인 체험의 총 요청 한도에 도달했습니다.'), {activity_kind: 'trial', profile_id: 'studio-open-trial'});
  assert.equal(pass.retry, false, 'an ended trial or pass is not retryable');
});
