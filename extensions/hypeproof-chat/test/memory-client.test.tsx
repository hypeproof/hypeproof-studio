import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import { ACCOUNT_SECRET_KEY } from '../src/accountSession.ts';
import { memoryHarness, memoryItem, serviceMemory, deferred, ID_A, ID_B, ITEM_PATH, SERVICE_KINDS } from './fixtures/memory-service.ts';

// Transport tests enter through the same MemoryClient.handle used by the webview message handler.
test('test_tc_1194_service_fields_and_top_level_state_are_required', async () => {
  for (const state of ['on', 'none', 'paused']) {
    const h = memoryHarness(serviceMemory(state));
    const { reply } = await h.load();
    assert.equal(reply.state, 'ready');
    if (reply.state !== 'ready') throw Error('Expected loaded memory');
    assert.deepEqual(reply.view.items[0].ownWords, ['그림을 좋아해요', '색칠이 즐거워요']);
    assert.equal(reply.view.items[0].interpretation, '시각 표현을 선호함');
    assert.equal(reply.view.paused, state === 'paused');
    assert.deepEqual(h.calls, [{ method: 'GET', path: '/v1/me/memory' }]);
  }
  for (const invalid of [{ items: {} }, { items: null }, { state: 'unknown' }, { state: undefined }, { items: [{ ...memoryItem(), own_words: 'not an array' }] }]) {
    const h = memoryHarness(); h.world.getBody = { ...serviceMemory(), ...invalid };
    const { reply } = await h.load();
    assert.equal(reply.state, 'error'); assert.ok(!('view' in reply));
    assert.match(reply.state === 'error' ? reply.message : '', /불러오지 못/);
  }
});

test('test_tc_g218_fixture_default_mode_is_on_and_the_view_shows_not_remembering_for_mode_off_or_no_consent', async () => {
  assert.equal(serviceMemory().mode, 'on');
  for (const mode of ['on', 'team']) for (const state of ['on', 'none', 'paused']) {
    const h = memoryHarness({ ...serviceMemory(state), mode });
    const { reply } = await h.load();
    assert.equal(reply.state, 'ready');
    if (reply.state !== 'ready') throw Error('Expected loaded memory');
    assert.equal(reply.view.off, false, `${mode}/${state}`);
    assert.equal(reply.view.paused, state === 'paused');
  }
  for (const body of [{ mode: 'off' }, { consent: false }, { mode: 'off', consent: false }]) for (const state of ['on', 'none', 'paused']) {
    const h = memoryHarness({ ...serviceMemory(state), ...body });
    const { reply } = await h.load();
    assert.equal(reply.state, 'ready');
    if (reply.state !== 'ready') throw Error('Expected loaded memory');
    assert.equal(reply.view.off, true, JSON.stringify(body) + state);
    assert.equal(reply.view.items.length, 2);
  }
});

test('test_tc_g218_a_mode_or_consent_the_service_never_sends_is_a_load_failure', async () => {
  const bads: Array<Record<string, unknown>> = [{ mode: 'personal' }, { mode: undefined }, { mode: null }, { mode: 'ON' },
    { consent: null }, { consent: 'true' }, { consent: undefined }, { consent: 1 }];
  for (const bad of bads) {
    const h = memoryHarness(); h.world.getBody = { ...serviceMemory(), ...bad };
    const { reply } = await h.load();
    assert.equal(reply.state, 'error', JSON.stringify(bad)); assert.ok(!('view' in reply));
    assert.equal(reply.state === 'error' ? reply.message : '', '기억을 불러오지 못했어요. 다시 시도해 주세요.');
  }
});

test('test_tc_g218_delete_all_on_a_not_remembering_account_keeps_it_not_remembering_and_bad_recovery_reads_fail', async () => {
  for (const body of [{ mode: 'off' }, { consent: false }]) {
    const h = memoryHarness({ ...serviceMemory('none'), ...body }); const { message } = await h.load();
    const reply = await h.client.handle(h.command('deleteAll', message.requestId));
    assert.equal(reply.state, 'ready');
    if (reply.state !== 'ready') throw Error('Expected completion');
    assert.equal(reply.view.off, true); assert.equal(reply.view.items.length, 0);
    const single = memoryHarness({ ...serviceMemory('none'), ...body }); const loaded = await single.load();
    const one = await single.client.handle(single.command('delete', loaded.message.requestId, ID_A));
    assert.equal(one.state, 'ready');
    if (one.state !== 'ready') throw Error('Expected deletion');
    assert.equal(one.view.off, true); assert.deepEqual(one.view.items.map(i => i.id), [ID_B]);
  }
  for (const bad of [{ mode: 'personal' }, { consent: null }]) {
    const h = memoryHarness(); const { message } = await h.load();
    h.world.getBody = { ...serviceMemory(), ...bad };
    const reply = await h.client.handle(h.command('deleteAll', message.requestId));
    assert.equal(reply.state, 'error');
    assert.equal(reply.state === 'error' ? reply.message : '', '기억을 모두 지우지 못했어요. 목록과 멈춤 상태를 다시 확인해 주세요.');
    assert.ok(!('view' in reply)); assert.deepEqual(h.calls.slice(1), [READ]);
  }
  { // a failed write, then a recovery read that no longer matches: neither on nor empty
    const h = memoryHarness(); const { message } = await h.load();
    h.world.failMutation = 2;
    h.world.beforeMutation = async () => { h.world.getBody = { ...serviceMemory(), mode: 'personal' }; };
    const reply = await h.client.handle(h.command('deleteAll', message.requestId));
    assert.equal(reply.state, 'error'); assert.ok(!('view' in reply));
    assert.equal(reply.state === 'error' ? reply.message : '', '기억을 모두 지우지 못했어요. 목록과 멈춤 상태를 다시 확인해 주세요.');
  }
});

test('test_tc_1194_nullable_service_fields_and_every_service_kind_load_without_failing_the_list', async () => {
  const items = SERVICE_KINDS.map((kind, i) => ({ ...memoryItem(`0b1f6a52-3c1e-4d7a-9a51-0000000001${i}0`), kind }));
  const nulled = { ...memoryItem(ID_B), title: null, kind: null, key: null, status: null, updated_at: null };
  const h = memoryHarness(serviceMemory('on', [...items, nulled, memoryItem()]));
  const { reply } = await h.load();
  assert.equal(reply.state, 'ready');
  if (reply.state !== 'ready') throw Error('Expected loaded memory');
  assert.equal(reply.view.items.length, items.length + 2);
  const shown = reply.view.items.find(item => item.id === ID_B)!;
  assert.ok(!shown.title, 'a null title is shown without a title');
  assert.deepEqual(shown.ownWords, ['그림을 좋아해요', '색칠이 즐거워요']);
  assert.equal(shown.interpretation, '시각 표현을 선호함');
  assert.equal(reply.view.items.at(-1)!.title, '그림 취향');
});

test('test_tc_1195_single_delete_uses_the_items_route_encodes_a_segment_and_refuses_dot_paths', async () => {
  const id = "a!'()*";
  const h = memoryHarness(serviceMemory('on', [memoryItem(id), memoryItem(ID_B)]));
  const { message } = await h.load();
  const hold = deferred(); h.world.beforeReply = () => hold.promise;
  let settled = false;
  const pending = h.client.handle(h.command('delete', message.requestId, id)).then(r => { settled = true; return r; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(settled, false);
  assert.equal(h.calls.length, 2, 'one request for the delete');
  assert.deepEqual(h.calls.at(-1), { method: 'DELETE', path: ITEM_PATH + 'a%21%27%28%29%2A' });
  hold.resolve();
  const reply = await pending;
  assert.equal(reply.state, 'ready');
  if (reply.state !== 'ready') throw Error('Expected deletion');
  assert.deepEqual(reply.view.items.map(i => i.id), [ID_B]);
  for (const id of ['.', '..']) {
    const bad = memoryHarness(serviceMemory('on', [memoryItem(id)]));
    const { message } = await bad.load();
    const count = bad.calls.length;
    assert.equal((await bad.client.handle(bad.command('delete', message.requestId, id))).state, 'error');
    assert.equal(bad.calls.length, count, 'no network request for a dot segment');
  }
  const failed = memoryHarness(); const loaded = await failed.load(); failed.world.failMutation = 1;
  assert.equal((await failed.client.handle(failed.command('delete', loaded.message.requestId, ID_A))).state, 'error');
  assert.deepEqual(failed.world.response.items.map((i: { id: string }) => i.id), [ID_A, ID_B]);
});

test('test_tc_1195_single_delete_of_a_uuid_sends_exactly_the_items_route', async () => {
  const h = memoryHarness();
  const { message } = await h.load();
  const reply = await h.client.handle(h.command('delete', message.requestId, ID_A));
  assert.equal(reply.state, 'ready');
  assert.deepEqual(h.calls.slice(1), [{ method: 'DELETE', path: `/v1/me/memory/items/${ID_A}` }]);
  assert.deepEqual(h.world.response.items.map((i: { id: string }) => i.id), [ID_B]);
});

test('test_tc_1196_delete_all_preserves_original_state_and_stops_at_every_failed_step', async () => {
  const off = { method: 'PUT', path: '/v1/me/memory/settings', body: { enabled: false } };
  const erase = { method: 'DELETE', path: '/v1/me/memory', body: { pause: true } };
  const on = { method: 'PUT', path: '/v1/me/memory/settings', body: { enabled: true } };
  for (const state of ['paused', 'on', 'none']) {
    const steps = state === 'paused' ? [off, erase] : [off, erase, on];
    for (let failAt = 0; failAt <= steps.length; failAt++) {
      const h = memoryHarness(serviceMemory(state)); const { message } = await h.load();
      h.world.failMutation = failAt;
      const reply = await h.client.handle(h.command('deleteAll', message.requestId));
      const read = { method: 'GET', path: '/v1/me/memory' };
      assert.deepEqual(h.calls.slice(1), failAt ? [read, ...steps.slice(0, failAt), read] : [read, ...steps]);
      assert.equal(reply.state, failAt ? 'error' : 'ready');
      assert.ok('view' in reply && reply.view, 'confirmed server state returned on recovery');
      if (!('view' in reply) || !reply.view) throw Error('Expected server state');
      assert.equal(reply.view.paused, failAt ? state === 'paused' || failAt > 1 : state === 'paused');
      assert.equal(reply.view.items.length, failAt && failAt <= 2 ? 2 : 0);
    }
  }
});

const READ = { method: 'GET', path: '/v1/me/memory' };
const PUT_OFF = { method: 'PUT', path: '/v1/me/memory/settings', body: { enabled: false } };
const ERASE = { method: 'DELETE', path: '/v1/me/memory', body: { pause: true } };
const PUT_ON = { method: 'PUT', path: '/v1/me/memory/settings', body: { enabled: true } };

test('test_tc_g218_delete_all_reads_the_account_fresh_and_decides_the_final_enable_from_it', async () => {
  const cases: Array<[string, string, unknown[]]> = [
    ['on', 'paused', [READ, PUT_OFF, ERASE]],
    ['paused', 'on', [READ, PUT_OFF, ERASE, PUT_ON]],
    ['paused', 'none', [READ, PUT_OFF, ERASE, PUT_ON]],
    ['on', 'on', [READ, PUT_OFF, ERASE, PUT_ON]],
  ];
  for (const [loaded, fresh, expected] of cases) {
    const h = memoryHarness(serviceMemory(loaded)); const { message } = await h.load();
    h.world.response.state = fresh;
    const reply = await h.client.handle(h.command('deleteAll', message.requestId));
    assert.deepEqual(h.calls.slice(1), expected, `${loaded} -> ${fresh}`);
    assert.equal(reply.state, 'ready');
    if (reply.state !== 'ready') throw Error('Expected completion');
    assert.equal(reply.view.paused, fresh === 'paused');
    assert.equal(reply.view.items.length, 0);
    assert.equal(h.world.response.state, fresh === 'paused' ? 'paused' : 'on');
  }
});

test('test_tc_g218_delete_all_sends_no_write_when_the_fresh_read_fails_is_malformed_or_the_login_changes', async () => {
  const keepsItems = (h: ReturnType<typeof memoryHarness>, reply: any) => {
    assert.equal(reply.state, 'error');
    assert.equal(reply.message, '기억을 모두 지우지 못했어요. 목록과 멈춤 상태를 다시 확인해 주세요.');
    assert.deepEqual(h.calls.slice(1), [READ], 'only the fresh read: no PUT, no DELETE');
    assert.deepEqual(h.world.response.items.map((i: { id: string }) => i.id), [ID_A, ID_B]);
  };
  { // the read fails
    const h = memoryHarness(); const { message } = await h.load();
    h.world.offline = true;
    keepsItems(h, await h.client.handle(h.command('deleteAll', message.requestId)));
    assert.equal(h.calls[1].method, 'GET');
  }
  { // the read answers a malformed body
    const h = memoryHarness(); const { message } = await h.load();
    h.world.getBody = { ...serviceMemory(), state: 'unknown' };
    keepsItems(h, await h.client.handle(h.command('deleteAll', message.requestId)));
    assert.equal(h.calls[1].method, 'GET');
  }
  { // the login changes while the read is in flight
    const h = memoryHarness(); const { message } = await h.load();
    h.world.beforeReply = async () => { h.switchAccount('session-b'); };
    const reply = await h.client.handle(h.command('deleteAll', message.requestId));
    keepsItems(h, reply);
    assert.equal(h.calls.length, 2, 'only the one read; nothing reaches the new login');
    assert.ok(!('view' in reply));
  }
});

// TC-1298
test('test_tc_1298_delete_all_with_a_failed_fresh_read_answers_the_error_with_the_previous_items', async () => {
  const h = memoryHarness(); const { message, reply: loaded } = await h.load();
  if (loaded.state !== 'ready') throw Error('Expected a loaded list');
  h.world.offline = true;
  const reply = await h.client.handle(h.command('deleteAll', message.requestId));
  assert.equal(reply.state, 'error');
  if (reply.state !== 'error') throw Error('Expected an error');
  assert.equal(reply.message, '기억을 모두 지우지 못했어요. 목록과 멈춤 상태를 다시 확인해 주세요.');
  assert.deepEqual(reply.view?.items.map(i => i.id), [ID_A, ID_B]);
  assert.deepEqual(reply.view, loaded.view);
});

// TC-1299
test('test_tc_1299_a_failed_fresh_read_sends_no_write_and_keeps_the_binding_view_for_a_retry', async () => {
  const h = memoryHarness(); const { message } = await h.load();
  h.world.offline = true;
  await h.client.handle(h.command('deleteAll', message.requestId));
  assert.deepEqual(h.calls.slice(1), [READ], 'only the failed fresh read: no PUT, no DELETE');
  h.world.offline = false;
  const retry = await h.client.handle(h.command('deleteAll', message.requestId));
  assert.equal(retry.state, 'ready', 'the same binding still works without a new load');
  assert.deepEqual(h.calls.slice(2), [READ, PUT_OFF, ERASE, PUT_ON]);
  h.world.offline = true;
  const again = await h.client.handle(h.command('deleteAll', message.requestId));
  assert.equal(again.state, 'error');
  assert.ok('view' in again && again.view, 'the binding view is still there');
});

// TC-1300
test('test_tc_1300_delete_all_on_an_account_paused_elsewhere_never_sends_enabled_true', async () => {
  const h = memoryHarness(serviceMemory('on')); const { message } = await h.load();
  h.world.response.state = 'paused';
  const reply = await h.client.handle(h.command('deleteAll', message.requestId));
  assert.deepEqual(h.calls.slice(1), [READ, PUT_OFF, ERASE]);
  assert.ok(!h.calls.some(call => call.method === 'PUT' && (call.body as any)?.enabled === true));
  assert.equal(reply.state, 'ready');
  if (reply.state !== 'ready') throw Error('Expected completion');
  assert.equal(reply.view.paused, true);
  assert.equal(reply.view.items.length, 0);
});

test('test_tc_1197_shared_session_blocks_old_mutations_late_reads_and_remaining_steps', async () => {
  for (const action of ['delete', 'deleteAll', 'pause', 'resume'] as const) {
    const h = memoryHarness(); const { message } = await h.load();
    h.switchAccount('session-b');
    const before = h.calls.length;
    assert.equal((await h.client.handle(h.command(action, message.requestId, ID_A))).state, 'error');
    assert.equal(h.calls.length, before, `${action} never reaches B`);
  }
  for (const action of ['load', 'delete', 'pause', 'resume', 'deleteAll'] as const) {
    const h = memoryHarness(); const { message } = await h.load();
    h.world.beforeReply = async () => { h.switchAccount('session-b'); };
    const before = h.calls.length;
    const reply = await h.client.handle(h.command(action, message.requestId, ID_A));
    assert.equal(reply.state, 'error'); assert.ok(!('view' in reply), 'no old response is forwarded');
    assert.equal(h.calls.length, before + 1, 'no recovery or next write is sent to B');
  }
  const h = memoryHarness(); const { message } = await h.load();
  h.switchAccount();
  assert.equal((await h.client.handle(h.command('pause', message.requestId))).state, 'error');
  assert.equal(h.calls.length, 1);
});

test('test_tc_1200_memory_operations_never_access_local_memory_persist_or_log_content', async () => {
  const h = memoryHarness(); const logged: unknown[] = [], disk: string[] = [];
  const refuse = (name: string) => (..._args: unknown[]) => { disk.push(name); throw Error('Unexpected disk access'); };
  const mocks = [
    ...['readFileSync', 'writeFileSync', 'appendFileSync', 'openSync', 'readdirSync', 'mkdirSync', 'unlinkSync'].map(name => mock.method(fs, name as any, refuse(name))),
    ...['readFile', 'writeFile', 'appendFile', 'open', 'readdir', 'mkdir', 'unlink'].map(name => mock.method(fsPromises, name as any, refuse(name))),
    ...['log', 'info', 'warn', 'error', 'debug'].map(name => mock.method(console, name as any, (...args: unknown[]) => { logged.push(args); })),
  ];
  try {
    const { message, reply } = await h.load(); assert.equal(reply.state, 'ready');
    for (const action of ['pause', 'resume', 'delete', 'deleteAll'] as const) {
      assert.equal((await h.client.handle(h.command(action, message.requestId, ID_A))).state, 'ready');
    }
    h.world.offline = true;
    const failed = (await h.load()).reply;
    assert.equal(failed.state, 'error');
    for (const word of [...memoryItem().own_words, memoryItem().interpretation]) assert.ok(!JSON.stringify(failed).includes(word));
    assert.deepEqual(h.writes, []); assert.deepEqual(disk, []); assert.deepEqual(logged, []);
    assert.ok(h.reads.every(key => key === ACCOUNT_SECRET_KEY));
    for (const call of h.calls) {
      assert.match(call.path, /^\/v1\/me\/memory(?:\/|$)/);
      for (const word of [...memoryItem().own_words, memoryItem().interpretation]) assert.ok(!JSON.stringify(call).includes(word));
    }
  } finally { for (const entry of mocks) entry.mock.restore(); }
});

// A revoked or expired session is forgotten once, never retried, and only when it is still the current login.
test('test_tc_1230_a_401_on_a_memory_request_forgets_the_login_and_is_not_repeated', async () => {
  for (const action of ['load', 'delete', 'deleteAll', 'pause', 'resume'] as const) {
    const h = memoryHarness(); const loaded = action === 'load' ? undefined : await h.load();
    h.world.unauthorized = 1;
    const before = h.calls.length;
    const message = h.command(action, loaded?.message.requestId, ID_A);
    const reply = await h.client.handle(message);
    assert.equal(reply.state, 'error', action);
    assert.ok(!('view' in reply), `${action}: no list after a revoked session`);
    assert.equal(h.calls.length, before + 1, `${action}: the 401 is not repeated and no later step is sent`);
    assert.equal(h.storedSession(), undefined, `${action}: the login is forgotten`);
    assert.equal(await h.accounts.approvalSessionKey(), undefined);
    // With no login the next load shows no section at all.
    assert.equal((await h.client.handle(h.command('load'))).state, 'unavailable');
    assert.equal(h.calls.length, before + 1);
  }
});

test('test_tc_1230_a_failed_token_refresh_before_the_request_forgets_the_login_and_sends_nothing', async () => {
  for (const code of ['invalid_refresh', 'refresh_reuse']) {
    const h = memoryHarness(); const { message } = await h.load();
    h.advanceToRefresh(); h.world.refreshError = code;
    const before = h.calls.length;
    const reply = await h.client.handle(h.command('pause', message.requestId));
    assert.equal(reply.state, 'error', code);
    assert.equal(h.refreshes(), 1, `${code}: one refresh, not repeated`);
    assert.equal(h.calls.length, before, `${code}: no memory request after a failed refresh`);
    assert.equal(h.storedSession(), undefined, `${code}: the login is forgotten`);
    assert.equal((await h.client.handle(h.command('load'))).state, 'unavailable');
  }
  for (const code of ['invalid_refresh', 'refresh_reuse']) {
    const h = memoryHarness(); h.advanceToRefresh(); h.world.refreshError = code;
    assert.equal((await h.load()).reply.state, 'error');
    assert.equal(h.calls.length, 0); assert.equal(h.storedSession(), undefined);
  }
});

test('test_tc_1230_a_late_401_for_the_previous_account_does_not_forget_the_new_login', async () => {
  const h = memoryHarness(); const { message } = await h.load();
  h.world.beforeMutation = async () => { h.switchAccount('session-b'); };
  h.world.unauthorized = 1;
  const before = h.calls.length;
  const reply = await h.client.handle(h.command('delete', message.requestId, ID_A));
  assert.equal(reply.state, 'error'); assert.ok(!('view' in reply));
  assert.equal(h.calls.length, before + 1);
  assert.equal(h.storedSession(), 'session-b', 'the new account stays signed in');
  assert.deepEqual(h.writes, [], 'nothing was erased from storage');
  assert.equal(await h.accounts.approvalSessionKey(), 'session-b');
});
