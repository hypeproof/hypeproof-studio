// REQ-STUDIO-TRACK-LEDGER — the number ledger's pure rules (src/trackLedger.ts) and its host path: the
// LedgerController over the real AccountSession and a recording fetch (save → PUT body, 400 problems, delete).
// Every positive case has a negative control: an unknown unit or model, a bad number, a week that does not
// exist or has not come yet, a field of the other model, an unlisted route, a body over 16 KiB.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LedgerController, currentWeek, entryFor, fieldsFor, formatAmount, formValues, parseLedger, parseProblems, recentWeeks,
  referencesFor, trend, validWeek, weekAfter,
} from '../src/trackLedger.ts';
import { AccountError, AccountSession, ACCOUNT_SECRET_KEY } from '../src/accountSession.ts';

const LEDGER = {
  schema: 'track-ledger/1', pack: { id: 'game-love2d', title: '슬롯 디펜스' }, model: 'premium', current_week: '2026-W48',
  models: [{ id: 'premium', name: '단품 판매 (Steam)', fee_rate: 0.3, fee_note: 'Steam이 판매가의 30%를 가져가요' }, { id: 'free_ads', name: '무료 + 광고 (모바일)', fee_rate: 0.15, fee_note: '스토어가 15%를 가져가요' }],
  fields: [{ id: 'gross', label: '매출', unit: '원', models: ['premium'], required: true }, { id: 'units', label: '판매 수', unit: '개', models: ['premium'] },
    { id: 'ad_spend', label: '광고비', unit: '원', models: ['premium', 'free_ads'] }, { id: 'ad_revenue', label: '광고 수익', unit: '$', models: ['free_ads'], required: true },
    { id: 'dau', label: '하루 사용자', unit: '명', models: ['free_ads'] }],
  derived: [{ id: 'fee', label: '수수료', unit: '원' }, { id: 'net', label: '남는 돈', unit: '원' }, { id: 'net_ratio_pct', label: '남는 비율', unit: '%' },
    { id: 'roas', label: '광고 수익률', unit: '%' }, { id: 'arpdau', label: '사용자당 하루 수익', unit: '$' }],
  references: [{ metric: 'roas', value: 150, source: '개발자 A 공개 회고', url: 'https://example.com/a' }, { metric: 'arpdau', value: 0.05, source: '개발자 B', url: null }],
  entries: [
    { week: '2026-W47', model: 'premium', values: { gross: 1000000, ad_spend: 200000 }, derived: { fee: 300000, net: 500000, net_ratio_pct: 50, roas: null, arpdau: null }, signals: [] },
    { week: '2026-W48', model: 'premium', values: { gross: 300000, ad_spend: 500000 }, derived: { fee: 90000, net: -290000, net_ratio_pct: -96.7, roas: 60, arpdau: null },
      signals: [{ rule: 'net_negative', question: '이번 주는 쓴 돈이 더 많았어요. 무엇부터 줄여 볼까요?' }] },
  ],
};
const clone = v => structuredClone(v);

test('parseLedger keeps the contract and rejects unknown units and models and non-numbers', () => {
  assert.equal(parseLedger({ ledger: null }), null);
  const l = parseLedger({ ledger: LEDGER });
  assert.equal(l.model, 'premium'); assert.equal(l.currentWeek, '2026-W48'); assert.equal(l.title, '슬롯 디펜스');
  assert.deepEqual(l.models[0], { id: 'premium', name: '단품 판매 (Steam)', feeRate: 0.3, feeNote: 'Steam이 판매가의 30%를 가져가요' });
  assert.deepEqual(l.fields.map(f => [f.id, f.required]), [['gross', true], ['units', false], ['ad_spend', false], ['ad_revenue', true], ['dau', false]]);
  assert.equal(l.entries[1].derived.roas, 60); assert.equal(l.entries[1].signals[0].rule, 'net_negative');
  const bad = [
    l2 => { l2.fields[0].unit = '원화'; }, l2 => { l2.derived[0].unit = 'KRW'; }, l2 => { l2.fields[0].models = ['subscription']; }, l2 => { l2.models[0].id = 'subscription'; },
    l2 => { l2.model = 'subscription'; }, l2 => { l2.entries[0].model = 'subscription'; }, l2 => { l2.entries[0].values.gross = '1000'; }, l2 => { l2.entries[0].derived.net = '5'; },
    l2 => { l2.entries[0].values.unknown = 1; }, l2 => { l2.entries[0].week = '2025-W53'; }, l2 => { l2.current_week = '2026-W54'; }, l2 => { l2.schema = 'track-ledger/2'; },
    l2 => { l2.references[0].url = 'http://example.com/a'; }, l2 => { l2.models[0].fee_rate = 1.2; }, l2 => { l2.fields.push({ ...l2.fields[0] }); },
  ];
  for (const [i, mutate] of bad.entries()) { const l2 = clone(LEDGER); mutate(l2); assert.throws(() => parseLedger({ ledger: l2 }), /Invalid ledger/, `mutation ${i}`); }
  assert.throws(() => parseLedger({}), /Invalid ledger/);
});

test('ISO weeks in Asia/Seoul, across the 2026-W53 → 2027-W01 boundary', () => {
  assert.equal(currentWeek(Date.parse('2026-11-29T14:59:00Z')), '2026-W48', 'Sunday 23:59 in Seoul');
  assert.equal(currentWeek(Date.parse('2026-11-29T15:30:00Z')), '2026-W49', 'already Monday in Seoul while UTC is still Sunday');
  assert.equal(currentWeek(Date.parse('2026-12-31T15:00:00Z')), '2026-W53', '1 January 2027 00:00 in Seoul is in 2026-W53');
  assert.equal(currentWeek(Date.parse('2027-01-03T15:00:00Z')), '2027-W01');
  assert.equal(weekAfter('2026-W53'), '2027-W01');
  assert.equal(weekAfter('2026-W48'), '2026-W49');
  assert.deepEqual(recentWeeks('2027-W01', 3), ['2027-W01', '2026-W53', '2026-W52']);
  assert.equal(recentWeeks('2026-W48', 8).length, 8);
  assert.equal(recentWeeks('2026-W48', 8).at(-1), '2026-W41');
  for (const ok of ['2026-W01', '2026-W53', '2020-W53', '2027-W52']) assert.equal(validWeek(ok), true, ok);
  for (const no of ['2025-W53', '2027-W53', '2026-W00', '2026-W54', '2026-W5', '2026W48', '', null]) assert.equal(validWeek(no), false, String(no));
});

test('fieldsFor, entryFor and referencesFor follow the model', () => {
  const l = parseLedger({ ledger: LEDGER });
  assert.deepEqual(fieldsFor(l, 'premium').map(f => f.id), ['gross', 'units', 'ad_spend']);
  assert.deepEqual(fieldsFor(l, 'free_ads').map(f => f.id), ['ad_spend', 'ad_revenue', 'dau']);
  assert.equal(entryFor(l, '2026-W47').values.gross, 1000000); assert.equal(entryFor(l, '2026-W40'), undefined);
  assert.deepEqual(referencesFor(l, 'premium').map(r => r.metric), ['roas'], 'arpdau never computed for premium: not shown');
  assert.deepEqual(referencesFor(l, 'free_ads').map(r => r.metric), ['roas', 'arpdau'], 'no free_ads entry yet: every derived reference');
});

test('formValues reads Korean number input; empty is not entered; anything else is a per-field error', () => {
  const l = parseLedger({ ledger: LEDGER });
  const premium = fieldsFor(l, 'premium'), ads = fieldsFor(l, 'free_ads');
  assert.deepEqual(formValues(premium, { gross: '1,200,000원', units: ' 1 200 ', ad_spend: '' }), { values: { gross: 1200000, units: 1200 }, errors: {} });
  assert.deepEqual(formValues(ads, { ad_revenue: '$12.5', dau: '3,000' }).values, { ad_revenue: 12.5, dau: 3000 });
  assert.deepEqual(formValues(premium, { gross: '-5,000원' }).values, { gross: -5000 });
  assert.deepEqual(formValues(premium, { gross: ' 30 % ' }).values, { gross: 30 });
  for (const bad of ['1.2.3', '천원', '12abc', '1e5', '--1', '.', '0x10']) {
    const r = formValues(premium, { gross: bad });
    assert.deepEqual(r.values, {}, bad); assert.match(r.errors.gross, /숫자로 적어 주세요/, bad);
  }
  assert.deepEqual(formValues(premium, { dau: '5' }).values, {}, 'a field of the other model is ignored');
});

test('trend: the last n entries oldest first, one scale, sign per week', () => {
  const entry = (week, net) => ({ week, model: 'premium', values: {}, derived: { net }, signals: [] });
  const t = trend([entry('2026-W48', -290000), entry('2026-W47', 500000), entry('2026-W46', null), entry('2026-W45', 0)]);
  assert.deepEqual(t.map(b => [b.label, b.sign, b.pct]), [['W45', 'zero', 0], ['W46', 'none', 0], ['W47', 'positive', 100], ['W48', 'negative', 58]]);
  const many = Array.from({ length: 10 }, (_, i) => entry(`2026-W${String(30 + i).padStart(2, '0')}`, (i + 1) * 1000));
  const last = trend(many, 8);
  assert.deepEqual(last.map(b => b.week), ['2026-W32', '2026-W33', '2026-W34', '2026-W35', '2026-W36', '2026-W37', '2026-W38', '2026-W39']);
  assert.equal(last.at(-1).pct, 100); assert.equal(last[0].pct, 30);
  assert.deepEqual(trend([]), []);
  assert.deepEqual(trend([entry('2026-W40', null)]).map(b => b.pct), [0], 'no division by zero');
});

test('formatAmount and parseProblems', () => {
  assert.equal(formatAmount(1200000, '원'), '1,200,000원'); assert.equal(formatAmount(-290000, '원'), '-290,000원');
  assert.equal(formatAmount(12.5, '$'), '$12.5'); assert.equal(formatAmount(-3, '$'), '-$3'); assert.equal(formatAmount(-96.7, '%'), '-96.7%'); assert.equal(formatAmount(1200, '명'), '1,200명');
  const problems = [{ field: 'gross', message: '매출을 적어 주세요.' }, { field: null, message: '이 주는 아직 오지 않았어요.' }];
  assert.deepEqual(parseProblems(problems), problems);
  assert.deepEqual(parseProblems([{ field: 'gross' }]).map(p => p.field), [null], 'a malformed problem becomes one general line');
  assert.equal(parseProblems(undefined).length, 1);
});

// The host path: LedgerController over the real AccountSession and a recording fetch.
const SERVICE = 'http://127.0.0.1:8793/v1';
function host(reply, { confirm = true } = {}) {
  const calls = [], store = new Map([[ACCOUNT_SECRET_KEY, JSON.stringify({ service: SERVICE, accessToken: 'account-secret', refreshToken: 'refresh-secret', expiresAt: 10 ** 13, sessionId: 'session-one' })]]);
  const fetch = async (url, init = {}) => {
    const u = new URL(url);
    calls.push({ path: u.pathname, method: init.method, body: init.body ? JSON.parse(init.body) : undefined, authorization: new Headers(init.headers).get('authorization') });
    const [status, body] = reply(u.pathname, init.method, init.body ? JSON.parse(init.body) : undefined);
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  };
  const accounts = new AccountSession({ service: SERVICE, site: 'http://localhost:3193', label: 'Test', fetch, now: () => 1000, openBrowser: async () => true,
    secrets: { get: async k => store.get(k), store: async (k, v) => { store.set(k, v); }, delete: async k => { store.delete(k); } } });
  const w = { identity: { accountID: 'a', sessionID: 's' }, changed: 0, saved: 0, asked: [] };
  const controller = new LedgerController({
    identity: async () => w.identity, read: () => accounts.trackRequest('/me/track/ledger'),
    put: (week, body) => accounts.trackRequest(`/me/track/ledger/${week}`, body, 'PUT'),
    remove: week => accounts.trackRequest(`/me/track/ledger/${week}`, undefined, 'DELETE'),
    confirmRemove: async week => { w.asked.push(week); return confirm; }, saved: () => { w.saved++; }, changed: () => { w.changed++; },
  });
  return { calls, accounts, controller, w };
}
const SAVED = { week: '2026-W48', model: 'premium', values: { gross: 1200000 }, derived: { fee: 360000, net: 840000, net_ratio_pct: 70, roas: null, arpdau: null }, signals: [] };

test('save: the host checks again, then PUTs { model, values } for the week and keeps the saved entry', async () => {
  const h = host((path, method) => path.endsWith('/ledger') ? [200, { ledger: LEDGER }] : method === 'PUT' ? [200, { entry: SAVED, ledger: { ...LEDGER, entries: [LEDGER.entries[0], SAVED] } }] : [404, {}]);
  await h.controller.refresh();
  assert.equal(h.controller.view().ledger.entries.length, 2);
  for (const [week, model, values] of [['2026-W49', 'premium', { gross: 1 }], ['2026-W5', 'premium', {}], ['2026-W48', 'subscription', {}], ['2026-W48', 'premium', { ad_revenue: 1 }],
    ['2026-W48', 'premium', { gross: Infinity }], ['2026-W48', 'premium', { gross: '1' }], ['2026-W48', 'premium', null]]) await h.controller.save(week, model, values);
  assert.equal(h.calls.filter(c => c.method === 'PUT').length, 0, 'a future week, a bad model, another model\'s field or a non-number sends nothing');
  await h.controller.save('2026-W48', 'premium', { gross: 1200000 });
  const put = h.calls.find(c => c.method === 'PUT');
  assert.deepEqual([put.path, put.body, put.authorization], ['/v1/me/track/ledger/2026-W48', { model: 'premium', values: { gross: 1200000 } }, 'Bearer account-secret']);
  assert.deepEqual(h.controller.view().saved.derived.net, 840000);
  assert.equal(h.controller.view().ledger.entries[1].values.gross, 1200000);
  assert.equal(h.w.saved, 1, 'the question cards are read again after a save');
});

test('save: a 400 invalid_ledger shows each Service message by its field; a lost response is not resent', async () => {
  const problems = [{ field: 'gross', message: '매출은 0원 이상으로 적어 주세요.' }, { field: null, message: '이 주의 판매 방식이 지난주와 달라요.' }];
  const h = host((path, method) => path.endsWith('/ledger') ? [200, { ledger: LEDGER }] : [400, { error: 'invalid_ledger', problems }]);
  await h.controller.refresh();
  await h.controller.save('2026-W48', 'premium', { gross: -1 });
  assert.deepEqual(h.controller.view().problems, problems);
  assert.equal(h.controller.view().busy, false); assert.equal(h.w.saved, 0);
  const lost = host((path, method) => { if (method === 'PUT') throw new Error('offline'); return [200, { ledger: LEDGER }]; });
  await lost.controller.refresh();
  await lost.controller.save('2026-W48', 'premium', { gross: 1 });
  assert.match(lost.controller.view().message, /자동으로 다시 보내지 않아요/);
  assert.equal(lost.calls.filter(c => c.method === 'PUT').length, 1);
});

test('delete asks first; identity change and sign-out drop the ledger', async () => {
  const h = host((path, method) => path.endsWith('/ledger') ? [200, { ledger: LEDGER }] : method === 'DELETE' ? [200, { ok: true, ledger: { ...LEDGER, entries: [LEDGER.entries[0]] } }] : [404, {}], { confirm: false });
  await h.controller.refresh();
  await h.controller.remove('2026-W48');
  assert.deepEqual(h.w.asked, ['2026-W48']); assert.equal(h.calls.filter(c => c.method === 'DELETE').length, 0, '취소 deletes nothing');
  await h.controller.remove('2026-W40');
  assert.deepEqual(h.w.asked, ['2026-W48'], 'a week without numbers is not asked about');
  const yes = host((path, method) => path.endsWith('/ledger') ? [200, { ledger: LEDGER }] : method === 'DELETE' ? [200, { ok: true, ledger: { ...LEDGER, entries: [LEDGER.entries[0]] } }] : [404, {}]);
  await yes.controller.refresh();
  await yes.controller.remove('2026-W48');
  assert.deepEqual(yes.calls.at(-1), { path: '/v1/me/track/ledger/2026-W48', method: 'DELETE', body: undefined, authorization: 'Bearer account-secret' });
  assert.equal(yes.controller.view().ledger.entries.length, 1);
  yes.w.identity = { accountID: 'b', sessionID: 't' };
  await yes.controller.save('2026-W48', 'premium', { gross: 1 });
  assert.equal(yes.controller.view(), null, 'a save after an account change sends nothing and drops the ledger');
  assert.equal(yes.calls.filter(c => c.method === 'PUT').length, 0);
  const none = host(() => [200, { ledger: null }]);
  await none.controller.refresh();
  assert.equal(none.controller.view(), null);
  none.w.identity = undefined; await none.controller.refresh(); assert.equal(none.controller.view(), null);
});

test('trackRequest: ledger GET; one week PUT (≤ 16 KiB) or DELETE; nothing else', async () => {
  const h = host(() => [200, { ok: true }]);
  await h.accounts.trackRequest('/me/track/ledger');
  await h.accounts.trackRequest('/me/track/ledger/2026-W48', { model: 'premium', values: {} }, 'PUT');
  await h.accounts.trackRequest('/me/track/ledger/2026-W48', undefined, 'DELETE');
  assert.deepEqual(h.calls.map(c => [c.method, c.path]), [['GET', '/v1/me/track/ledger'], ['PUT', '/v1/me/track/ledger/2026-W48'], ['DELETE', '/v1/me/track/ledger/2026-W48']]);
  for (const [path, body, method] of [['/me/track/ledger/2026-W48', undefined, 'PUT'], ['/me/track/ledger/2026-W48', {}, 'DELETE'], ['/me/track/ledger/2026-W48', undefined, undefined],
    ['/me/track/ledger', {}, 'PUT'], ['/me/track/ledger', {}, undefined], ['/me/track/builds', {}, 'PUT'], ['/me/track/ledger/2026-48', {}, 'PUT'], ['/me/track/ledger/../x', {}, 'PUT'],
    ['/me/track/ledger/2026-W48', { values: { note: 'x'.repeat(17 * 1024) } }, 'PUT']])
    await assert.rejects(h.accounts.trackRequest(path, body, method), /Invalid track route|too large/, `${method} ${path}`);
  assert.equal(h.calls.length, 3, 'a refused request sends nothing');
  const r = host(() => [400, { error: 'invalid_ledger', problems: [{ field: 'gross', message: 'm' }] }]);
  await assert.rejects(r.accounts.trackRequest('/me/track/ledger/2026-W48', { model: 'premium', values: {} }, 'PUT'), e => e instanceof AccountError && e.code === 'invalid_ledger' && e.problems?.[0]?.field === 'gross');
});

// A real GET /v1/me/track/ledger response, captured from hypeproof-service (lib/tracks/ledger.ts, migration 0114)
// with two free + ads weeks. If the Service's shape or units change, this parse fails here first.
test('the parser accepts a real Service ledger response, units and all', async () => {
  const { readFileSync } = await import('node:fs');
  const { parseLedger: parse, formatAmount: fmt, FEE_FIELD: fee } = await import('../src/trackLedger.ts');
  const raw = JSON.parse(readFileSync(new URL('./fixtures/track-ledger-service.json', import.meta.url), 'utf8'));
  const view = parse(raw);
  const ledger = view.ledger ?? view;
  assert.equal(ledger.entries.length, 2);
  assert.deepEqual(raw.ledger.derived.map((d) => d.unit), ['원', '원', '%', '배', '원', '원', '%'], 'ROAS is in 배');
  assert.deepEqual(raw.ledger.entries.map((e) => e.signals.map((s) => s.rule)), [['d1-below-reference'], ['free-tier-70']]);
  assert.equal(raw.ledger.entries[0].derived.net, 268073);
  assert.equal(fmt(2.04, '배'), '2.04배');
  assert.ok(raw.ledger.fields.some((f) => f.id === fee), 'the fee note belongs to a field the Service sends');
});
