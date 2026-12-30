// Smoke tests for #381 — first-run token entry must name the cause.
//
// Before this, fetchProfile() returned `null` for every failure, so the toast
// said one sentence for five different problems: an expired token, an
// instructor token in the participant box, a cohort the server doesn't know,
// a dead server, and no network at all. A brand-new participant could not act
// on any of it — the only recovery was to interrupt an instructor.
//
// Pure — no vscode, no fetch.
// Run: node --experimental-strip-types test/profile-failure.smoke.mjs

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const {
  classifyProfileFailure,
  classStartWords,
  profileNetworkFailure,
  PROFILE_ISSUER_TOKEN_FRIENDLY,
  PROFILE_REJECTED_FRIENDLY,
  PROFILE_UNKNOWN_COHORT_FRIENDLY,
  PROFILE_SERVER_FRIENDLY,
  PROFILE_LESSON_UNAVAILABLE_FRIENDLY,
  PROFILE_NETWORK_FRIENDLY,
  TOKEN_EXPIRED_FRIENDLY,
} = await import("../src/proxyClientHelpers.ts");

const { looksLikeIssuerTokenUnverified, decodeTokenPayloadUnverified } = await import(
  "../src/chatPanelHelpers.ts"
);

const b64u = (obj) => Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
const tokenFor = (payload) => `${b64u(payload)}.c2ln`;

const errBody = (code, type = "auth") =>
  JSON.stringify({ error: { message: "nope", type, code, request_id: "0e1f2a3b" } });

// ─── each server-side cause gets its own sentence ────────────────────────────
{
  const expired = classifyProfileFailure(401, errBody("expired"));
  assert.equal(expired.reason, "expired");
  assert.equal(expired.friendly, TOKEN_EXPIRED_FRIENDLY, "reuses the ONE expiry sentence");

  const issuer = classifyProfileFailure(401, errBody("wrong_role"));
  assert.equal(issuer.reason, "issuer_token");
  assert.equal(issuer.friendly, PROFILE_ISSUER_TOKEN_FRIENDLY);

  const rejected = classifyProfileFailure(401, errBody("signature"));
  assert.equal(rejected.reason, "rejected");
  assert.equal(rejected.friendly, PROFILE_REJECTED_FRIENDLY);
  // A 401 that isn't `expired` must NOT claim expiry — that assertion sent the
  // 2026-07-28 investigation down the wrong road for two days (REQ-M13).
  assert.doesNotMatch(PROFILE_REJECTED_FRIENDLY, /만료/, "never asserts expiry it can't know");

  const unknown = classifyProfileFailure(400, errBody("unknown_profile", "config"));
  assert.equal(unknown.reason, "unknown_cohort");
  assert.equal(unknown.friendly, PROFILE_UNKNOWN_COHORT_FRIENDLY);

  const server = classifyProfileFailure(503, errBody("config", "config"));
  assert.equal(server.reason, "server");
  assert.equal(server.friendly, PROFILE_SERVER_FRIENDLY);

  // #5295 — a code bound to a lesson version the Service cannot open (409 lesson_unavailable, the Service's real answer body).
  // It names that cause in the web learner page's words, not "the server does not answer"; the reason stays `server`.
  const lesson = classifyProfileFailure(409, JSON.stringify({ error: { type: "config", code: "lesson_unavailable", message: "지정한 강의 버전을 열 수 없습니다. 강사에게 알려주세요." } }));
  assert.equal(lesson.reason, "server", "the code is kept and asked again, as for any server-side answer");
  assert.equal(lesson.friendly, "지정한 강의 버전을 열 수 없습니다. 강사에게 확인하세요.");
  assert.equal(PROFILE_LESSON_UNAVAILABLE_FRIENDLY, lesson.friendly);
  // Controls: another 409 and a 503 that only mentions the code keep the server sentence.
  assert.equal(classifyProfileFailure(409, errBody("request_id_conflict", "config")).friendly, PROFILE_SERVER_FRIENDLY);
  assert.equal(classifyProfileFailure(503, errBody("lesson_unavailable", "config")).friendly, PROFILE_SERVER_FRIENDLY);

  const net = profileNetworkFailure();
  assert.equal(net.reason, "network");
  assert.equal(net.friendly, PROFILE_NETWORK_FRIENDLY);
}

// ─── the five messages are actually distinguishable ──────────────────────────
{
  const messages = [
    TOKEN_EXPIRED_FRIENDLY,
    PROFILE_ISSUER_TOKEN_FRIENDLY,
    PROFILE_REJECTED_FRIENDLY,
    PROFILE_UNKNOWN_COHORT_FRIENDLY,
    PROFILE_SERVER_FRIENDLY,
    PROFILE_NETWORK_FRIENDLY,
  ];
  assert.equal(new Set(messages).size, messages.length, "no two causes share copy");
  for (const m of messages) {
    // Never leak raw diagnostics at a participant (some are 9-10 years old).
    assert.doesNotMatch(m, /\b(401|400|403|500|http|json|null)\b/i, `no jargon in: ${m}`);
  }
}

// ─── request_id survives, so a stuck participant can be traced (#49) ─────────
{
  const f = classifyProfileFailure(401, errBody("expired"));
  assert.equal(f.requestId, "0e1f2a3b");
  assert.equal(f.status, 401);
}

// ─── degrades safely on a non-JSON body (old worker, proxy HTML page) ────────
{
  const f = classifyProfileFailure(401, "<html>Gateway</html>");
  assert.equal(f.reason, "rejected", "unparseable 401 → generic-but-honest rejection");
  const g = classifyProfileFailure(502, "");
  assert.equal(g.reason, "server");
}

// ─── instructor token detected offline, before any request ───────────────────
{
  const issuer = tokenFor({ u: "jay", c: "__issuer__", p: "__issuer__", role: "issuer", v: 2 });
  const student = tokenFor({ u: "kid01", c: "kids-workshop-2026-a", p: "prof-s1", v: 2 });

  assert.equal(looksLikeIssuerTokenUnverified(issuer), true, "role:issuer is named");
  assert.equal(looksLikeIssuerTokenUnverified(student), false, "a student token is not");
  // Older issuer tokens minted before an explicit role still carry the
  // placeholder cohort/profile.
  assert.equal(
    looksLikeIssuerTokenUnverified(tokenFor({ u: "jay", c: "__issuer__", p: "__issuer__", v: 2 })),
    true,
  );
  // Never throws on junk — it is diagnosis, never a gate.
  for (const junk of [undefined, null, "", "not-a-token", "a.b", "....", "eyJ"]) {
    assert.equal(looksLikeIssuerTokenUnverified(junk), false, `junk stays false: ${junk}`);
  }
}

// ─── payload decoder is total (never throws, never returns non-objects) ──────
{
  assert.deepEqual(decodeTokenPayloadUnverified(tokenFor({ c: "x" })), { c: "x" });
  assert.equal(decodeTokenPayloadUnverified(`${b64u([1, 2])}.sig`), undefined, "array is not a payload");
  assert.equal(decodeTokenPayloadUnverified("garbage.sig"), undefined);
}

console.log("profile-failure.smoke.mjs — all assertions passed");

assert.match(classifyProfileFailure(403,errBody('trial_expired')).friendly,/체험 시간이 끝/);
assert.equal(classifyProfileFailure(403,errBody('not_in_roster')).reason,'forbidden');
// REQ-B6 — a class that is not open (not yet, or closed by the instructor: the same type), one that is over and a missing roster entry each say so. The Service sends these as `type`.
for (const [type, words] of [['session_inactive', /지금은 수업이 열려 있지 않아요/], ['session_window', /수업 시간이 끝났어요/], ['not_in_roster', /명단에 아직 없어요/]]) {
  const f = classifyProfileFailure(403, JSON.stringify({ error: { type, message: 'x' } }));
  assert.equal(f.reason, 'forbidden'); assert.match(f.friendly, words, type); assert.doesNotMatch(f.friendly, /권한|세션/, type);
  if (type === 'session_inactive') assert.equal(f.friendly, '지금은 수업이 열려 있지 않아요. 강사가 수업을 열면 다시 눌러 주세요.');
  // The code field is emptied after every try, so there the way back is to put the code in again.
  assert.equal(f.atCode, type === 'session_inactive' ? '지금은 수업이 열려 있지 않아요. 강사가 수업을 열면 코드를 다시 넣어 주세요.' : undefined, type);
}
// REQ-B6 — the answers the Service really gives at the door (fixtures/class-door-answers.json names its source). A class with a
// lesson sends the same type before it begins and after it is over: a child ten minutes early must not read that it is over.
{
  const door = JSON.parse(readFileSync(new URL('./fixtures/class-door-answers.json', import.meta.url), 'utf8'));
  const at = (name, now) => classifyProfileFailure(403, JSON.stringify(door[name]), now === undefined ? undefined : Date.parse(now));
  assert.equal(door.lesson_early.error.type, door.lesson_over.error.type, 'one type for both: only the code tells them apart');
  const local = (s) => s?.replaceAll('(한국 시간)', '');
  const early = at('lesson_early', '2027-01-24T00:50:00Z');
  assert.equal(local(early.friendly), '아직 수업 시작 전이에요. 오전 10시에 시작해요. 그때 다시 눌러 주세요.', 'ten minutes early');
  assert.equal(local(early.atCode), '아직 수업 시작 전이에요. 오전 10시에 시작해요. 그때 코드를 다시 넣어 주세요.');
  assert.equal(local(at('lesson_early', '2027-01-23T14:59:00Z').friendly), '아직 수업 시작 전이에요. 1월 24일 오전 10시에 시작해요. 그때 다시 눌러 주세요.', 'the evening before, in Korea');
  for (const name of ['lesson_over', 'session_over']) assert.deepEqual([at(name).friendly, at(name).atCode], ['수업 시간이 끝났어요. 다음 시간에 다시 만나요.', undefined], name);
  assert.match(at('no_session').atCode, /강사가 수업을 열면 코드를 다시 넣어 주세요/);
  for (const name of ['roster_profile', 'roster_chat']) assert.equal(at(name).friendly, '참가자 명단에 아직 없어요. 강사에게 알려 주세요.', name);
  for (const starts_at of [undefined, 'soon', 5]) assert.equal(classifyProfileFailure(403, JSON.stringify({ error: { ...door.lesson_early.error, starts_at } })).friendly, '아직 수업 시작 전이에요. 수업이 시작되면 다시 눌러 주세요.');
  // The chat of a seat without the coach tool: "over" there also offers to send the day's records.
  const { proxyChat } = await import('../src/proxyClient.ts'), fetchBefore = globalThis.fetch;
  try {
    for (const [name, kind] of [['lesson_early', 'session_inactive'], ['lesson_over', 'session_window'], ['no_session', 'session_inactive']]) {
      globalThis.fetch = async () => new Response(JSON.stringify(door[name]), { status: 403 });
      await assert.rejects(proxyChat({ proxyUrl: 'https://test.invalid/v1', token: 't', model: 'm', history: [], userText: '안녕', signal: new AbortController().signal, onDelta() {} }), (e) => e.kind === kind && e.message === door[name].error.message, name);
    }
  } finally { globalThis.fetch = fetchBefore; }
  const day = Date.parse('2027-01-24T00:00:00Z');
  assert.deepEqual([classStartWords('2027-01-24T05:30:00Z', day, 'Asia/Seoul'), classStartWords('2027-01-24T05:30:00Z', day, 'Asia/Tokyo'), classStartWords('2027-01-24T05:30:00Z', day, 'America/New_York')],
    ['오후 2시 30분', '오후 2시 30분', '오후 2시 30분(한국 시간)'], 'the zone is named only where the clock on the computer shows another time');
}
assert.match(classifyProfileFailure(403, JSON.stringify({ error: { type: 'something_else' } })).friendly, /권한이나 진행 중인 세션/);
for (const junk of ['constructor', 'toString']) assert.equal(typeof classifyProfileFailure(403, JSON.stringify({ error: { type: junk } })).friendly, 'string');
assert.doesNotMatch(classifyProfileFailure(403,errBody('not_in_roster')).friendly,/시간이 끝/);

// Common participant UI is age-neutral in both ordinary and trial profiles.
for (const copy of [TOKEN_EXPIRED_FRIENDLY, PROFILE_ISSUER_TOKEN_FRIENDLY, PROFILE_REJECTED_FRIENDLY, PROFILE_UNKNOWN_COHORT_FRIENDLY, PROFILE_SERVER_FRIENDLY]) {
  assert.doesNotMatch(copy, /선생님|새 토큰/);
}
assert.match(TOKEN_EXPIRED_FRIENDLY, /코드 발급 담당자/);

// REQ-L12 — a refunded or replaced code, and a bought pass past its window, show the Service's own
// sentence (2026-10-14: a refunded pass read "참여 코드를 확인할 수 없습니다 … 코드 발급 담당자에게 문의").
const withMessage = (code, message) => JSON.stringify({ error: { code, message } });
assert.equal(classifyProfileFailure(401, withMessage('trial_revoked_or_reissued', '환불했거나 새 코드로 바뀐 이용권입니다.')).friendly, '환불했거나 새 코드로 바뀐 이용권입니다.');
assert.match(classifyProfileFailure(401, JSON.stringify({ error: { code: 'trial_revoked_or_reissued' } })).friendly, /환불했거나 새 코드로 바뀐 코드/);
assert.equal(classifyProfileFailure(403, withMessage('trial_expired', '이용권 기간이 끝났습니다. 작업 파일은 그대로 보존됩니다.')).friendly, '이용권 기간이 끝났습니다. 작업 파일은 그대로 보존됩니다.');
assert.doesNotMatch(classifyProfileFailure(403, withMessage('trial_expired', '개인 체험 시간이 끝났습니다.')).friendly, /코드 발급 담당자|새 체험을 요청/);
const { passSpentNotice, PASS_SPENT_FRIENDLY } = await import("../src/passPurchase.ts");
assert.equal(passSpentNotice(new Error('Claude Code returned an error result: API Error: Request rejected (429) · 이용권의 AI 요청 횟수를 모두 썼습니다. 만든 파일과 대화는 그대로 남아 있습니다.')), PASS_SPENT_FRIENDLY);
assert.equal(passSpentNotice(new Error('API Error: 429 rate limited')), null);
console.log("profile-failure.smoke.mjs — pass endings: refunded, past window, spent");
