import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import { ACCOUNT_SECRET_KEY } from '../src/accountSession.ts';
import { memoryHarness, memoryItem, serviceMemory, deferred } from './fixtures/memory-service.ts';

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

test('test_tc_1195_single_delete_encodes_a_segment_and_refuses_dot_paths', async () => {
  const id = "a!'()*";
  const h = memoryHarness(serviceMemory('on', [memoryItem(id), memoryItem('b')]));
  const { message } = await h.load();
  const hold = deferred(); h.world.beforeReply = () => hold.promise;
  let settled = false;
  const pending = h.client.handle(h.command('delete', message.requestId, id)).then(r => { settled = true; return r; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(settled, false);
  assert.equal(h.calls.at(-1)?.path, '/v1/me/memory/a%21%27%28%29%2A');
  hold.resolve();
  const reply = await pending;
  assert.equal(reply.state, 'ready');
  if (reply.state !== 'ready') throw Error('Expected deletion');
  assert.deepEqual(reply.view.items.map(i => i.id), ['b']);
  for (const id of ['.', '..']) {
    const bad = memoryHarness(serviceMemory('on', [memoryItem(id)]));
    const { message } = await bad.load();
    const count = bad.calls.length;
    assert.equal((await bad.client.handle(bad.command('delete', message.requestId, id))).state, 'error');
    assert.equal(bad.calls.length, count, 'no network request for a dot segment');
  }
  const failed = memoryHarness(); const loaded = await failed.load(); failed.world.failMutation = 1;
  assert.equal((await failed.client.handle(failed.command('delete', loaded.message.requestId, 'a'))).state, 'error');
  assert.deepEqual(failed.world.response.items.map((i: { id: string }) => i.id), ['a', 'b']);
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
      assert.deepEqual(h.calls.slice(1), failAt ? [...steps.slice(0, failAt), { method: 'GET', path: '/v1/me/memory' }] : steps);
      assert.equal(reply.state, failAt ? 'error' : 'ready');
      assert.ok('view' in reply && reply.view, 'confirmed server state returned on recovery');
      if (!('view' in reply) || !reply.view) throw Error('Expected server state');
      assert.equal(reply.view.paused, failAt ? state === 'paused' || failAt > 1 : state === 'paused');
      assert.equal(reply.view.items.length, failAt && failAt <= 2 ? 2 : 0);
    }
  }
});

test('test_tc_1197_shared_session_blocks_old_mutations_late_reads_and_remaining_steps', async () => {
  for (const action of ['delete', 'deleteAll', 'pause', 'resume'] as const) {
    const h = memoryHarness(); const { message } = await h.load();
    h.switchAccount('session-b');
    const before = h.calls.length;
    assert.equal((await h.client.handle(h.command(action, message.requestId, 'a'))).state, 'error');
    assert.equal(h.calls.length, before, `${action} never reaches B`);
  }
  for (const action of ['load', 'delete', 'pause', 'resume', 'deleteAll'] as const) {
    const h = memoryHarness(); const { message } = await h.load();
    h.world.beforeReply = async () => { h.switchAccount('session-b'); };
    const before = h.calls.length;
    const reply = await h.client.handle(h.command(action, message.requestId, 'a'));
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
      assert.equal((await h.client.handle(h.command(action, message.requestId, 'a'))).state, 'ready');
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
