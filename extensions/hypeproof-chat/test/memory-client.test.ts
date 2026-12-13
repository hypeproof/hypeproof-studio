// REQ-0721..0727 — the memory client: each item's own words stay apart from Studio's interpretation, delete one /
// delete all / pause send DELETE /items/:id, DELETE / and PUT /settings {enabled:false}, a failure never claims
// success, and the person's words are neither written to disk nor logged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readMemory, runMemory, MEMORY_COPY } from '../src/memoryClient.ts';
import { AccountSession, ACCOUNT_SECRET_KEY } from '../src/accountSession.ts';

type Call = { method: string; path: string; body?: unknown };
const fake = (answers: Array<unknown | Error>) => {
  const calls: Call[] = [];
  const request = async (method: 'GET' | 'PUT' | 'DELETE', path: string, body?: unknown) => {
    calls.push({ method, path, ...(body === undefined ? {} : { body }) });
    const next = answers.shift();
    if (next instanceof Error) throw next;
    return next;
  };
  return { request, calls };
};
const coded = (code: string) => Object.assign(new Error(code), { code });
const BODY = { enabled: true, items: [
  { id: 'm1', original: '책이 좋아요', interpretation: '독서를 선호함' },
  { id: 'm2', original: '매일 아침 달리기', interpretation: '운동 습관이 있음' },
] };

/** A real AccountSession signed in with a synthetic token, on a recording fetch. */
function account(respond: (method: string, url: URL) => Response) {
  const calls: Array<{ method: string; url: string; body?: unknown }> = [];
  const store = new Map<string, string>([[ACCOUNT_SECRET_KEY, JSON.stringify({
    service: 'http://127.0.0.1:8795/v1', accessToken: 'synthetic-access', refreshToken: 'synthetic-refresh', sessionId: 's1', expiresAt: 4_000_000_000_000,
  })]]);
  const secrets = { get: async (k: string) => store.get(k), store: async (k: string, v: string) => { store.set(k, v); }, delete: async (k: string) => { store.delete(k); } };
  const fetch = async (url: string, init: { method?: string; body?: string } = {}) => {
    calls.push({ method: init.method ?? 'GET', url, ...(init.body ? { body: JSON.parse(init.body) } : {}) });
    return respond(init.method ?? 'GET', new URL(url));
  };
  const session = new AccountSession({ service: 'http://127.0.0.1:8795/v1', site: 'http://localhost:3195', secrets, label: 'test', fetch, now: () => 1_000_000, openBrowser: async () => true } as never);
  return { session, calls };
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('items show own words apart from studios interpretation', () => {
  const view = readMemory(BODY);
  assert.deepEqual(view.items, [
    { id: 'm1', original: '책이 좋아요', interpretation: '독서를 선호함' },
    { id: 'm2', original: '매일 아침 달리기', interpretation: '운동 습관이 있음' },
  ]);
  assert.equal(view.enabled, true);
  assert.notEqual(view.items[0].original, view.items[0].interpretation);
});

test('delete one sends DELETE items id, delete all DELETE root, pause PUT settings enabled false', async () => {
  const one = fake([{}]);
  assert.deepEqual(await runMemory(one.request, 'deleteItem', 'm1'), { state: 'deleted', id: 'm1' });
  assert.deepEqual(one.calls, [{ method: 'DELETE', path: '/items/m1' }]);
  const all = fake([{}]);
  assert.deepEqual(await runMemory(all.request, 'deleteAll'), { state: 'erased' });
  assert.deepEqual(all.calls, [{ method: 'DELETE', path: '/' }]);
  const pause = fake([{}]);
  assert.deepEqual(await runMemory(pause.request, 'pause'), { state: 'paused' });
  assert.deepEqual(pause.calls, [{ method: 'PUT', path: '/settings', body: { enabled: false } }]);
});

// TC-0760
test('test_tc_0760_item_id_a_slash_b_is_sent_as_DELETE_v1_me_memory_items_a_percent_2F_b', async () => {
  const { session, calls } = account(() => json(200, {}));
  const reply = await runMemory((method, path, body) => session.memoryRequest(method, path, body), 'deleteItem', 'a/b');
  assert.deepEqual(reply, { state: 'deleted', id: 'a/b' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'DELETE');
  assert.equal(new URL(calls[0].url).pathname, '/v1/me/memory/items/a%2Fb');
  const bad = fake([{}]);
  await runMemory(bad.request, 'deleteItem', '../settings');
  assert.deepEqual(bad.calls, [{ method: 'DELETE', path: '/items/..%2Fsettings' }]);
});

test('delete all and pause reach the Service as DELETE /v1/me/memory and PUT /v1/me/memory/settings', async () => {
  const { session, calls } = account(() => json(200, {}));
  const send = (method: 'GET' | 'PUT' | 'DELETE', path: string, body?: unknown) => session.memoryRequest(method, path, body);
  assert.deepEqual(await runMemory(send, 'deleteAll'), { state: 'erased' });
  assert.deepEqual(await runMemory(send, 'pause'), { state: 'paused' });
  assert.deepEqual(calls.map((c) => [c.method, new URL(c.url).pathname, c.body]), [
    ['DELETE', '/v1/me/memory', undefined],
    ['PUT', '/v1/me/memory/settings', { enabled: false }],
  ]);
});

test('a failed delete one, delete all and pause claim nothing', async () => {
  for (const [action, id] of [['deleteItem', 'm1'], ['deleteAll', undefined], ['pause', undefined]] as const) {
    const { request } = fake([coded('http_500')]);
    const reply = await runMemory(request, action, id);
    assert.equal(reply.state, 'error', action);
    assert.equal(reply.state === 'error' && reply.message.length > 0, true);
  }
  const notReady = fake([coded('memory_not_ready')]);
  assert.equal((await runMemory(notReady.request, 'deleteItem', 'm1')).state, 'error', 'a not-ready answer to a DELETE is a failure');
  const server = account(() => json(500, { error: 'boom' }));
  assert.equal((await runMemory((m, p, b) => server.session.memoryRequest(m, p, b), 'pause')).state, 'error');
});

test('a failed first read is an error, not an empty list', async () => {
  const { request } = fake([coded('unavailable')]);
  assert.equal((await runMemory(request, 'load')).state, 'error');
});

// TC-0765
test('test_tc_0765_load_delete_and_pause_write_nothing_to_disk_and_log_nothing_of_the_persons_words', async () => {
  const logged: string[] = [];
  const written: string[] = [];
  const consoleSaved = { log: console.log, warn: console.warn, error: console.error, info: console.info, debug: console.debug };
  const fsSaved = { w: fs.writeFileSync, a: fs.appendFileSync, p: fs.promises.writeFile, ap: fs.promises.appendFile };
  const note = (sink: string[]) => (...a: unknown[]) => { sink.push(a.map((x) => typeof x === 'string' ? x : JSON.stringify(x)).join(' ')); };
  Object.assign(console, { log: note(logged), warn: note(logged), error: note(logged), info: note(logged), debug: note(logged) });
  (fs as any).writeFileSync = (...a: unknown[]) => { note(written)(...a.slice(0, 2)); };
  (fs as any).appendFileSync = (...a: unknown[]) => { note(written)(...a.slice(0, 2)); };
  (fs.promises as any).writeFile = async (...a: unknown[]) => { note(written)(...a.slice(0, 2)); };
  (fs.promises as any).appendFile = async (...a: unknown[]) => { note(written)(...a.slice(0, 2)); };
  const replies: unknown[] = [];
  try {
    const { session } = account((method) => method === 'GET' ? json(200, BODY) : method === 'PUT' ? json(500, { error: '책이 좋아요' }) : json(200, {}));
    const send = (m: 'GET' | 'PUT' | 'DELETE', p: string, b?: unknown) => session.memoryRequest(m, p, b);
    replies.push(await runMemory(send, 'load'));
    replies.push(await runMemory(send, 'deleteItem', 'm1'));
    replies.push(await runMemory(send, 'pause'));
    const failing = fake([Object.assign(new Error('책이 좋아요'), { code: 'http_500' })]);
    replies.push(await runMemory(failing.request, 'deleteItem', 'm1'));
  } finally {
    Object.assign(console, consoleSaved);
    Object.assign(fs, { writeFileSync: fsSaved.w, appendFileSync: fsSaved.a });
    Object.assign(fs.promises, { writeFile: fsSaved.p, appendFile: fsSaved.ap });
  }
  assert.equal((replies[0] as { state: string }).state, 'ready', 'the person did read their memory');
  assert.equal((replies[2] as { state: string }).state, 'error');
  assert.deepEqual(logged.filter((l) => l.includes('책이 좋아요')), [], 'nothing of the content is logged');
  assert.deepEqual(written.filter((l) => l.includes('책이 좋아요')), [], 'nothing of the content is written to disk');
  assert.equal(replies.slice(1).some((r) => JSON.stringify(r).includes('책이 좋아요')), false, 'no error carries the words');
  assert.equal(MEMORY_COPY.deleted, '지웠어요. 이 내용은 질문에 다시 쓰지 않아요');
});
