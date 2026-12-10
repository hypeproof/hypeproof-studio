// 웹 Chalk 공유 사용 기록: 성공한 학생 전송과 강사의 상세 열람을 UTC 날짜·수업별로 센다.
// 기록은 서버 로그 한 줄(event "chalk_share_usage")이며 이름·내용·학생 식별자를 담지 않는다.
import assert from 'node:assert/strict';
import test from 'node:test';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { withBearerAsConnection } from './harness/connect.mjs';

const chalk = withBearerAsConnection((await import('../src/index.ts')).default);
const env = { HPS_SIGNING_SECRET: 'test-secret-0123456789abcdef', ENVIRONMENT: 'dev', HPS_SERVICE_ORIGIN: 'https://service.test' };
const originalFetch = globalThis.fetch, originalNow = Date.now, originalLog = console.log;
const lines = [];
let upstream = () => Response.json({ ok: true });
const send = (method, path, body, token = 'fixture') => chalk.fetch(new Request('https://chalk.test' + path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' } }), env, {});
const sharesPost = (cohort, extra = {}, token = 'student-token') => send('POST', '/v1/classroom/shares', { id: 'share-' + cohort, recipient_id: 'teacher-a', kind: 'help', consent: true, duration_minutes: 60, content: { prompt: '내가 선택한 질문' }, ...extra }, token);
// 합성 학생 토큰: Service 형식(base64url(payload).sig)이며 수업은 c, 학생은 u 에 있다. 서명은 가짜이고 상위 서비스는 가짜다.
const studentToken = (cohort, u = 'synthetic-student-7' + cohort.length) => Buffer.from(JSON.stringify({ u, c: cohort, p: 'synthetic-profile', exp: 2000000000 })).toString('base64url') + '.c3ludGhldGljLXNpZw';
// 공유 ID만 있고 cohort_id 는 없는 성공 응답.
const createdNoClass = (id) => () => new Response(JSON.stringify({ id, expires_at: 2000000000 }), { status: 201, headers: { 'content-type': 'application/json' } });
const open = (cohort, id = 'share-1') => send('GET', `/admin/cohorts/${cohort}/classroom/shares/${id}`);
const records = () => lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((r) => r && r.event === 'chalk_share_usage');
// 날짜·수업별 전송/열람 수. 강사 안내 화면이 알려주는 집계 방식과 같다.
const tally = () => { const t = {}; for (const r of records()) { const k = `${r.day}|${r.cohort}|${r.kind}`; t[k] = (t[k] ?? 0) + 1; } return t; };
const created = (cohort) => () => Response.json({ id: 'share-' + cohort, cohort_id: cohort, expires_at: 2000000000 }, { status: 201 });
const detail = (cohort) => () => Response.json({ id: 'share-1', cohort_id: cohort, content: { prompt: '내가 선택한 질문' } });
const clock = (iso) => { const t = Date.parse(iso); Date.now = () => t; };
test.beforeEach(() => {
  lines.length = 0;
  console.log = (...args) => { lines.push(args.map(String).join(' ')); };
  globalThis.fetch = async (url, init) => upstream(String(url), init);
});
test.afterEach(() => { console.log = originalLog; globalThis.fetch = originalFetch; Date.now = originalNow; });

// TC-0037
test('test_tc_0037_sent_before_utc_midnight_and_opened_twice_after_are_counted_per_day', async () => {
  upstream = created('class-a'); clock('2026-12-09T23:59:59Z');
  assert.equal((await sharesPost('class-a')).status, 201);
  upstream = detail('class-a'); clock('2026-12-10T00:00:00Z');
  assert.equal((await open('class-a')).status, 200);
  assert.equal((await open('class-a')).status, 200);
  assert.deepEqual(tally(), { '2026-12-09|class-a|sent': 1, '2026-12-10|class-a|opened': 2 });
});

// TC-0038
test('test_tc_0038_two_classes_on_the_same_day_are_counted_separately', async () => {
  clock('2026-12-09T10:00:00Z');
  for (const c of ['class-a', 'class-b']) { upstream = created(c); assert.equal((await sharesPost(c)).status, 201); }
  assert.deepEqual(tally(), { '2026-12-09|class-a|sent': 1, '2026-12-09|class-b|sent': 1 });
});

// TC-0038
test('test_tc_0038_two_classes_counted_separately_when_the_reply_has_no_cohort_id', async () => {
  clock('2026-12-09T10:00:00Z');
  for (const c of ['class-a', 'class-b']) {
    upstream = createdNoClass('share-' + c);
    const r = await sharesPost(c, {}, studentToken(c));
    assert.equal(r.status, 201);
    assert.equal(await r.text(), JSON.stringify({ id: 'share-' + c, expires_at: 2000000000 }));
  }
  assert.deepEqual(tally(), { '2026-12-09|class-a|sent': 1, '2026-12-09|class-b|sent': 1 });
  assert.ok(!records().some((r) => r.cohort === 'unknown'));
  const written = lines.join('\n');
  for (const v of ['synthetic-student-77', 'share-class-a', 'share-class-b']) assert.ok(!written.includes(v), '기록에 없어야 함: ' + v);
});

test('send_without_cohort_id_before_utc_midnight_counts_for_the_class_on_that_day', async () => {
  upstream = createdNoClass('share-m'); clock('2026-12-09T23:59:59Z');
  assert.equal((await sharesPost('class-a', { id: 'share-m' }, studentToken('class-a'))).status, 201);
  upstream = detail('class-a'); clock('2026-12-10T00:00:00Z');
  assert.equal((await open('class-a', 'share-m')).status, 200);
  assert.equal((await open('class-a', 'share-m')).status, 200);
  assert.deepEqual(tally(), { '2026-12-09|class-a|sent': 1, '2026-12-10|class-a|opened': 2 });
});

test('refused_send_with_a_class_token_is_not_counted', async () => {
  clock('2026-12-09T10:00:00Z');
  upstream = () => Response.json({ error: 'forbidden' }, { status: 403 });
  assert.equal((await sharesPost('class-a', {}, studentToken('class-a'))).status, 403);
  assert.equal(records().length, 0);
});

// TC-0039
test('test_tc_0039_usage_record_holds_no_name_student_id_or_content', async () => {
  clock('2026-12-09T10:00:00Z');
  const name = '합성이름홍길동', studentId = 'student-handle-9137', secretText = '비공개 공유 내용 문장 4471';
  upstream = (url, init) => init.method === 'POST'
    ? Response.json({ id: 'share-x', cohort_id: 'class-a', student_id: studentId, name }, { status: 201 })
    : Response.json({ id: 'share-x', cohort_id: 'class-a', student_id: studentId, name, content: { prompt: secretText } });
  assert.equal((await sharesPost('class-a', { id: 'share-x', student_id: studentId, name, content: { prompt: secretText } })).status, 201);
  assert.equal((await open('class-a', 'share-x')).status, 200);
  assert.equal(records().length, 2);
  const written = lines.join('\n');
  for (const v of [name, studentId, secretText, 'share-x', 'student-token']) assert.ok(!written.includes(v), '기록에 없어야 함: ' + v);
});

// TC-0040
test('test_tc_0040_refused_send_and_missing_detail_are_not_counted', async () => {
  clock('2026-12-09T10:00:00Z');
  upstream = () => Response.json({ error: 'forbidden' }, { status: 403 });
  assert.equal((await sharesPost('class-a')).status, 403);
  upstream = () => Response.json({ error: 'not_found' }, { status: 404 });
  assert.equal((await open('class-a', 'missing')).status, 404);
  assert.deepEqual(tally(), {});
  assert.equal(records().length, 0);
});

// TC-0042
test('test_tc_0042_student_share_post_returns_upstream_status_and_body_unchanged', async () => {
  clock('2026-12-09T10:00:00Z');
  const seen = [];
  upstream = (url, init) => { seen.push({ url, method: init.method, auth: init.headers.get('authorization') }); return new Response('{"id":"share-a","expires_at":2000000000}', { status: 201, headers: { 'content-type': 'application/json' } }); };
  const token = studentToken('class-a');
  const r = await sharesPost('class-a', {}, token);
  assert.equal(r.status, 201);
  assert.equal(await r.text(), '{"id":"share-a","expires_at":2000000000}');
  assert.deepEqual(seen, [{ url: 'https://service.test/v1/classroom/shares', method: 'POST', auth: 'Bearer ' + token }]);
  // 응답에 cohort_id 가 없어도 전송은 그 학생 토큰의 수업 건수로 기록된다.
  assert.deepEqual(tally(), { '2026-12-09|class-a|sent': 1 });
});

// TC-0041
test('test_tc_0041_instructor_guidance_names_where_and_how_to_read_share_counts', async () => {
  const r = await chalk.fetch(new Request('https://chalk.test/start'), env, {});
  assert.equal(r.status, 200);
  const html = await r.text();
  for (const re of [/chalk_share_usage/, /서버 로그/, /UTC 날짜/, /수업별/, /전송/, /열람/]) assert.match(html, re);
});
