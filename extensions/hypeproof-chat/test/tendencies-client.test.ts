// REQ-0647 — the tendencies client: GET codes and numbers become Korean labels, unknown codes stay hidden,
// PATCH carries only length, tone, sharing and learning, and 503 tendencies_not_ready reads as 아직 배운 것이 없어요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { patchBody, readTendencies, runTendencies, TENDENCIES_COPY } from '../src/tendenciesClient.ts';

type Call = { method: string; body?: unknown };
const fake = (answers: Array<unknown | Error>) => {
  const calls: Call[] = [];
  const request = async (method: 'GET' | 'PATCH' | 'DELETE', body?: unknown) => {
    calls.push({ method, ...(body === undefined ? {} : { body }) });
    const next = answers.shift();
    if (next instanceof Error) throw next;
    return next;
  };
  return { request, calls };
};
const coded = (code: string) => Object.assign(new Error(code), { code });

test('test_tc_0647_get_codes_and_numbers_show_as_korean_labels', () => {
  const view = readTendencies({ tendencies: { length: 'short', tone: 'polite', question_ratio: 0.25, learning: 'on' } });
  assert.deepEqual(view.items.map(item => item.label), ['답 길이', '말투', '질문 비율']);
  assert.deepEqual(view.items.map(item => item.value), ['짧게', '정중한 말투', '25%']);
  assert.equal(view.learning, 'on');
});

test('test_tc_0647_unknown_codes_and_keys_are_hidden', () => {
  const view = readTendencies({ tendencies: { length: 'enormous', tone: 'casual', question_ratio: 7, mood: 'happy' } });
  assert.deepEqual(view.items.map(item => item.label), ['말투']);
  assert.ok(!JSON.stringify(view).includes('enormous') && !JSON.stringify(view).includes('happy'));
});

test('test_tc_0647_patch_sends_only_length_tone_sharing_and_learning', () => {
  assert.deepEqual(patchBody({ length: 'long', tone: 'casual', sharing: false, learning: 'off', text: 'free words', question_ratio: 0.5 }),
    { length: 'long', tone: 'casual', sharing: false, learning: 'off' });
  assert.deepEqual(patchBody({ length: 'huge', learning: 'maybe', sharing: 'yes' }), {});
});

test('test_tc_0647_patch_request_body_has_no_other_field', async () => {
  const { request, calls } = fake([{}, { tendencies: { length: 'long', learning: 'off' } }]);
  const reply = await runTendencies(request, 'patch', { learning: 'off', text: 'free words' });
  assert.deepEqual(calls[0], { method: 'PATCH', body: { learning: 'off' } });
  assert.equal(reply.state, 'ready');
  assert.equal(reply.state === 'ready' && reply.view.learning, 'off');
});

test('test_tc_0647_503_tendencies_not_ready_shows_nothing_learned_yet', async () => {
  const { request } = fake([coded('tendencies_not_ready')]);
  const reply = await runTendencies(request, 'load');
  assert.deepEqual(reply, { state: 'empty', message: '아직 배운 것이 없어요' });
  assert.equal(TENDENCIES_COPY.empty, '아직 배운 것이 없어요');
});

test('test_tc_0649_delete_success_is_reported_and_failure_claims_nothing', async () => {
  const ok = fake([{}]);
  assert.deepEqual(await runTendencies(ok.request, 'delete'), { state: 'deleted' });
  assert.deepEqual(ok.calls, [{ method: 'DELETE' }]);
  const bad = fake([coded('http_500')]);
  const reply = await runTendencies(bad.request, 'delete');
  assert.equal(reply.state, 'error');
  assert.equal(reply.state === 'error' && reply.message, TENDENCIES_COPY.deleteFailed);
});

test('test_tc_0649_delete_answered_tendencies_not_ready_is_a_failure_not_an_empty_list', async () => {
  const { request, calls } = fake([coded('tendencies_not_ready')]);
  const reply = await runTendencies(request, 'delete');
  assert.deepEqual(calls, [{ method: 'DELETE' }]);
  assert.deepEqual(reply, { state: 'error', message: TENDENCIES_COPY.deleteFailed });
});

test('test_tc_0647_initial_read_network_failure_is_an_error_not_an_empty_list', async () => {
  const { request } = fake([coded('unavailable')]);
  assert.deepEqual(await runTendencies(request, 'load'), { state: 'error', message: TENDENCIES_COPY.loadFailed });
});
