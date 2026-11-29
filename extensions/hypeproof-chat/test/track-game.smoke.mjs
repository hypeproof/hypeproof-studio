// REQ-STUDIO-TRACK-START / REQ-STUDIO-TRACK-BUILD — the pure track helpers (src/trackGame.ts) and the
// account-session track routes (src/accountSession.ts trackRequest), against real temporary folders and a
// recording fetch. Every positive case has a negative control: a refused path, a limit plus one, a missing
// file, an existing file, a traversal, a linked folder, an unlisted route.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, realpath, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  TRACK_REQUEST_ID, MAX_TRACK_FILES, MAX_TRACK_SOURCE_BYTES, MAX_TRACK_BODY_BYTES, TrackGameError, allowedSourcePath, collectGameFiles,
  newRequestId, parseBuild, parseTemplate, planTemplateWrite, trackErrorMessage, waitForBuild, writeTemplatePlan,
} from '../src/trackGame.ts';
import { AccountError, AccountSession, ACCOUNT_SECRET_KEY, TRACK_ROUTE } from '../src/accountSession.ts';
import { TrackController, parseTrack } from '../src/trackState.ts';

async function folder(files = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'studio-track-')));
  for (const [rel, content] of Object.entries(files)) { await mkdir(join(root, rel, '..'), { recursive: true }); await writeFile(join(root, rel), content); }
  return root;
}
const refusedWith = code => error => error instanceof TrackGameError && error.code === code;
const GAME = { 'conf.lua': 'function love.conf(t) end\n', 'main.lua': 'local Core = require("game.core")\n', 'game/core.lua': 'return {}\n' };

test('allowed source paths are the Service shape; sim/, .., non-Lua and absolute paths are refused', () => {
  for (const ok of ['conf.lua', 'main.lua', 'game/core.lua', 'game/rewards/slot.lua', 'game/a_1/b2.lua']) assert.equal(allowedSourcePath(ok), true, ok);
  for (const bad of ['sim/run.lua', '../x.lua', 'game/../main.lua', 'game/notes.txt', '/etc/passwd.lua', '/game/core.lua', 'C:/game/core.lua',
    'game\\core.lua', 'game/Core.lua', 'game/a-b.lua', 'game/.hidden.lua', 'track.json', 'game/choices.lua.bak', 'game/core.lua\n', '']) assert.equal(allowedSourcePath(bad), false, JSON.stringify(bad));
});

test('collectGameFiles reads only the game files, sorted, and never follows a link', async () => {
  const outside = await folder({ 'secret.lua': 'return "outside"\n' });
  const root = await folder({ ...GAME, 'game/rewards/slot.lua': 'return 1\n', 'sim/run.lua': 'os.exit()\n', 'game/notes.txt': 'notes', 'track.json': '{}',
    'README.md': '# x', '.git/hooks/x.lua': 'x', 'game/Upper/x.lua': 'x', 'game/a-b/x.lua': 'x' });
  await symlink(join(outside, 'secret.lua'), join(root, 'game/link.lua'));
  await symlink(outside, join(root, 'game/linked'));
  const { files, bytes } = await collectGameFiles(root);
  assert.deepEqual(Object.keys(files), ['conf.lua', 'game/core.lua', 'game/rewards/slot.lua', 'main.lua']);
  assert.equal(files['game/rewards/slot.lua'], 'return 1\n');
  assert.equal(bytes, Object.values(files).reduce((n, c) => n + Buffer.byteLength(c), 0));
  assert.ok(Object.values(files).every(c => !c.includes('outside')), 'linked file and folder are not read');
  // A linked `game` folder is not followed either.
  const linkedGame = await folder({ 'main.lua': 'x' });
  await mkdir(join(outside, 'g'), { recursive: true }); await writeFile(join(outside, 'g/core.lua'), 'return "outside"\n');
  await symlink(join(outside, 'g'), join(linkedGame, 'game'));
  await assert.rejects(collectGameFiles(linkedGame), refusedWith('missing_game_files'));
});

test('collectGameFiles needs main.lua and game/core.lua', async () => {
  await assert.rejects(collectGameFiles(await folder({ 'conf.lua': 'x', 'game/core.lua': 'x' })), refusedWith('missing_game_files'));
  await assert.rejects(collectGameFiles(await folder({ 'main.lua': 'x', 'game/other.lua': 'x' })), refusedWith('missing_game_files'));
  await assert.rejects(collectGameFiles(await folder({ 'main.lua': 'x', 'sim/core.lua': 'x', 'game/core.txt': 'x' })), refusedWith('missing_game_files'));
  assert.equal(Object.keys((await collectGameFiles(await folder({ 'main.lua': 'x', 'game/core.lua': 'x' }))).files).length, 2);
});

test('collectGameFiles: 64 files pass, 65 are refused; 256 KiB passes, one byte more is refused', async () => {
  const many = n => { const f = { 'main.lua': 'x', 'game/core.lua': 'x' }; for (let i = 0; f && Object.keys(f).length < n; i++) f[`game/m/f${i}.lua`] = 'x'; return f; };
  assert.equal(Object.keys((await collectGameFiles(await folder(many(MAX_TRACK_FILES)))).files).length, 64);
  await assert.rejects(collectGameFiles(await folder(many(MAX_TRACK_FILES + 1))), refusedWith('too_many_files'));
  const sized = n => ({ 'main.lua': 'a'.repeat(n - 1), 'game/core.lua': 'b' });
  assert.equal((await collectGameFiles(await folder(sized(MAX_TRACK_SOURCE_BYTES)))).bytes, MAX_TRACK_SOURCE_BYTES);
  await assert.rejects(collectGameFiles(await folder(sized(MAX_TRACK_SOURCE_BYTES + 1))), refusedWith('source_too_large'));
  // Korean text counts in UTF-8 bytes, like the Service's TextEncoder.
  await assert.rejects(collectGameFiles(await folder({ 'main.lua': '가'.repeat(90_000), 'game/core.lua': 'x' })), refusedWith('source_too_large'));
  // The body cap is 2 × 256 KiB + 16 KiB: escaped newlines (two bytes each) fit, control characters (six bytes) do not.
  assert.equal(MAX_TRACK_BODY_BYTES, 540_672);
  assert.equal((await collectGameFiles(await folder({ 'main.lua': '\n'.repeat(200 * 1024), 'game/core.lua': 'x' }))).bytes, 200 * 1024 + 1);
  await assert.rejects(collectGameFiles(await folder({ 'main.lua': '\u0001'.repeat(100 * 1024), 'game/core.lua': 'x' })), refusedWith('source_too_large'));
  await assert.rejects(collectGameFiles(await folder({ 'main.lua': 'a\0b', 'game/core.lua': 'x' })), refusedWith('invalid_file'));
});

test('planTemplateWrite writes track.json and game/choices.lua like the rest, and never overwrites', async () => {
  const root = await folder({ 'main.lua': '-- mine\n' });
  const template = { 'conf.lua': 'c', 'main.lua': 'm', 'game/core.lua': 'k', 'game/choices.lua': 'return {}\n', 'track.json': '{"schema":"track-game/1"}\n', 'game/rewards/slot.lua': 's' };
  const plan = await planTemplateWrite(root, template);
  assert.deepEqual(plan.write.map(f => f.path), ['conf.lua', 'game/choices.lua', 'game/core.lua', 'game/rewards/slot.lua', 'track.json']);
  assert.deepEqual(plan.skip, ['main.lua']);
  const result = await writeTemplatePlan(plan);
  assert.deepEqual(result, { written: plan.write.map(f => f.path), skipped: ['main.lua'] });
  assert.equal(await readFile(join(root, 'main.lua'), 'utf8'), '-- mine\n', 'existing file is untouched');
  assert.equal(await readFile(join(root, 'track.json'), 'utf8'), template['track.json']);
  assert.equal(await readFile(join(root, 'game/rewards/slot.lua'), 'utf8'), 's');
  const again = await planTemplateWrite(root, template);
  assert.equal(again.write.length, 0);
  assert.equal(again.skip.length, 6);
});

test('a file that appears between the plan and the write is kept, not replaced', async () => {
  const root = await folder();
  const plan = await planTemplateWrite(root, { 'main.lua': 'template', 'game/core.lua': 'k' });
  await writeFile(join(root, 'main.lua'), 'made meanwhile');
  assert.deepEqual(await writeTemplatePlan(plan), { written: ['game/core.lua'], skipped: ['main.lua'] });
  assert.equal(await readFile(join(root, 'main.lua'), 'utf8'), 'made meanwhile');
});

test('planTemplateWrite refuses traversal, absolute, dot-folder and linked-outside paths, and writes nothing', async () => {
  for (const bad of ['../x.lua', 'game/../../x.lua', '/tmp/x.lua', 'C:/x.lua', 'C:\\x.lua', 'game\\..\\x.lua', '.vscode/tasks.json', 'game/.git/x', './main.lua', 'game/core..lua', '', 'a//b']) {
    const root = await folder();
    await assert.rejects(planTemplateWrite(root, { 'main.lua': 'm', [bad]: 'x' }), refusedWith('unsafe_path'), JSON.stringify(bad));
    assert.deepEqual(await readdir(root), [], `nothing written for ${JSON.stringify(bad)}`);
  }
  const outside = await folder(), root = await folder();
  await symlink(outside, join(root, 'game'));
  await assert.rejects(planTemplateWrite(root, { 'main.lua': 'm', 'game/core.lua': 'k' }), refusedWith('unsafe_path'));
  assert.deepEqual(await readdir(outside), []);
  await assert.rejects(planTemplateWrite('relative/folder', { 'main.lua': 'm' }), refusedWith('unsafe_path'));
  await assert.rejects(planTemplateWrite(await folder(), { 'main.lua': 7 }), refusedWith('invalid_template'));
  await assert.rejects(planTemplateWrite(await folder(), {}), refusedWith('invalid_template'));
  await rm(outside, { recursive: true, force: true });
});

test('request ids match the Service grammar and do not repeat', () => {
  const ids = new Set(Array.from({ length: 200 }, newRequestId));
  assert.equal(ids.size, 200);
  for (const id of ids) assert.match(id, TRACK_REQUEST_ID);
  for (const bad of ['short', 'a'.repeat(65), 'has space1', 'slash/1234']) assert.doesNotMatch(bad, TRACK_REQUEST_ID);
});

test('template and build responses are read strictly', () => {
  assert.deepEqual(parseTemplate({ schema: 'track-template/1', pack: { id: 'game-love2d', version: '1', digest: 'd' }, files: { 'main.lua': 'm' } }), { packId: 'game-love2d', files: { 'main.lua': 'm' } });
  for (const bad of [null, { schema: 'track-state/1', pack: { id: 'p' }, files: {} }, { schema: 'track-template/1', pack: { id: 'p' }, files: { 'main.lua': 1 } }, { schema: 'track-template/1', files: {} }])
    assert.throws(() => parseTemplate(bad), refusedWith('invalid_template'));
  assert.deepEqual(parseBuild({ id: 'tb_0123456789abcdef0123', status: 'queued', created: true }), { id: 'tb_0123456789abcdef0123', status: 'queued', receipt: null });
  assert.equal(parseBuild({ id: 'tb_1', status: 'passed', receipt: { ok: true } }).receipt.ok, true);
  for (const bad of [{ id: 'x_1', status: 'queued' }, { id: 'tb_1', status: 'done' }, { id: 'tb_../x', status: 'queued' }, null])
    assert.throws(() => parseBuild(bad), refusedWith('invalid_build'));
});

function clock() { const c = { t: 0, slept: [] }; c.sleep = async ms => { c.slept.push(ms); c.t += ms; }; c.now = () => c.t; return c; }
test('waitForBuild polls every 5 s until passed or failed', async () => {
  const c = clock(), seen = [], states = ['queued', 'leased', 'passed'];
  const r = await waitForBuild({ read: async () => ({ id: 'tb_1', status: states.shift() }), sleep: c.sleep, now: c.now, cancelled: () => false, progress: s => seen.push(s) });
  assert.equal(r.outcome, 'passed');
  assert.deepEqual(seen, ['queued', 'leased', 'passed']);
  assert.deepEqual(c.slept, [5000, 5000, 5000]);
  const f = await waitForBuild({ read: async () => ({ id: 'tb_1', status: 'failed', receipt: { ok: false } }), sleep: clock().sleep, now: () => 0, cancelled: () => false });
  assert.equal(f.outcome, 'failed');
});

test('waitForBuild stops at 15 minutes, on cancel, and after three failed reads in a row', async () => {
  const c = clock(); let reads = 0;
  const t = await waitForBuild({ read: async () => { reads++; return { id: 'tb_1', status: 'queued' }; }, sleep: c.sleep, now: c.now, cancelled: () => false });
  assert.equal(t.outcome, 'timeout');
  assert.equal(reads, 180);
  assert.equal(c.t, 15 * 60_000);
  let n = 0;
  const x = await waitForBuild({ read: async () => ({ id: 'tb_1', status: 'queued' }), sleep: clock().sleep, now: () => 0, cancelled: () => ++n > 3 });
  assert.equal(x.outcome, 'cancelled');
  let calls = 0; const f = clock(), g = clock();
  const flaky = await waitForBuild({ read: async () => { if (++calls <= 2) throw new Error('offline'); return { id: 'tb_1', status: 'passed' }; }, sleep: f.sleep, now: f.now, cancelled: () => false });
  assert.equal(flaky.outcome, 'passed', 'two failures in a row keep waiting');
  await assert.rejects(waitForBuild({ read: async () => { throw new Error('offline'); }, sleep: g.sleep, now: g.now, cancelled: () => false }), /offline/);
  assert.equal(g.slept.length, 3);
});

test('every refusal code the commands can meet has Korean copy; an unknown code has none', () => {
  for (const code of ['picks_incomplete', 'no_track', 'unauthorized', 'missing_game_files', 'too_many_files', 'source_too_large', 'invalid_file',
    'invalid_file_path', 'unsafe_path', 'invalid_template', 'invalid_build', 'build_limit', 'rate_limited', 'builds_not_ready', 'tracks_unavailable']) assert.match(trackErrorMessage(code), /[가-힣]/, code);
  assert.equal(trackErrorMessage('something_else'), undefined);
  assert.equal(trackErrorMessage(undefined), undefined);
});

// AccountSession.trackRequest — the real client over a recording fetch.
const SERVICE = 'http://127.0.0.1:8793/v1';
function session(reply) {
  const calls = [], store = new Map([[ACCOUNT_SECRET_KEY, JSON.stringify({ service: SERVICE, accessToken: 'account-secret', refreshToken: 'refresh-secret', expiresAt: 10 ** 13, sessionId: 'session-one' })]]);
  const fetch = async (url, init = {}) => {
    const u = new URL(url);
    calls.push({ path: u.pathname, method: init.method, body: init.body ? JSON.parse(init.body) : undefined, authorization: new Headers(init.headers).get('authorization') });
    const [status, body] = reply(u.pathname, init);
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  };
  const client = new AccountSession({ service: SERVICE, site: 'http://localhost:3193', label: 'Test', fetch, now: () => 1000, openBrowser: async () => true,
    secrets: { get: async k => store.get(k), store: async (k, v) => { store.set(k, v); }, delete: async k => { store.delete(k); } } });
  return { client, calls, store };
}

test('trackRequest calls only the track routes, with the account session', async () => {
  const s = session(path => path.endsWith('/template') ? [200, { schema: 'track-template/1', pack: { id: 'game-love2d' }, files: { 'main.lua': 'm' } }]
    : path.endsWith('/builds') ? [200, { id: 'tb_abc', status: 'queued', created: true }] : [200, { id: 'tb_abc', status: 'leased' }]);
  assert.equal((await s.client.trackRequest('/me/track/template')).schema, 'track-template/1');
  const files = { 'main.lua': 'm', 'game/core.lua': 'k' };
  assert.equal((await s.client.trackRequest('/me/track/builds', { request_id: 'req_12345678', files })).id, 'tb_abc');
  assert.equal((await s.client.trackRequest('/me/track/builds/tb_abc')).status, 'leased');
  assert.deepEqual(s.calls.map(c => [c.method, c.path]), [['GET', '/v1/me/track/template'], ['POST', '/v1/me/track/builds'], ['GET', '/v1/me/track/builds/tb_abc']]);
  assert.ok(s.calls.every(c => c.authorization === 'Bearer account-secret'));
  assert.deepEqual(s.calls[1].body, { request_id: 'req_12345678', files });
  for (const [path, body] of [['/me/track/../cards', undefined], ['/me/track/builds', undefined], ['/me/track/template', {}], ['/me/track/builds/abc', undefined],
    ['/me/track/builds/tb_abc/receipt', {}], ['/me/cards', undefined], ['/me/track/', undefined], ['/me/tracks', undefined]])
    await assert.rejects(s.client.trackRequest(path, body), /Invalid track route/, path);
  assert.equal(s.calls.length, 3, 'a refused route sends nothing');
  assert.match('/me/track', TRACK_ROUTE);
});

test('trackRequest surfaces the Service code (409 picks_incomplete) and forgets a revoked session', async () => {
  const s = session(() => [409, { error: 'picks_incomplete' }]);
  await assert.rejects(s.client.trackRequest('/me/track/template'), e => e instanceof AccountError && e.code === 'picks_incomplete');
  assert.ok(s.store.has(ACCOUNT_SECRET_KEY), 'a refusal keeps the sign-in');
  const r = session(() => [401, { error: 'session_revoked' }]);
  await assert.rejects(r.client.trackRequest('/me/track'), e => e instanceof AccountError && e.code === 'session_revoked');
  assert.equal(r.store.has(ACCOUNT_SECRET_KEY), false, 'a revoked session is forgotten');
  const none = session(() => [200, {}]);
  none.store.clear();
  await assert.rejects(none.client.trackRequest('/me/track/template'), e => e instanceof AccountError && e.code === 'unauthorized');
  assert.equal(none.calls.length, 0);
});

// The start page's track block state (src/trackState.ts).
const STATE = { schema: 'track-state/1', pack: { id: 'game-love2d', version: '1', title: '슬롯 디펜스', digest: 'd' }, stage: 'S1', level: 1, hook: '한 판 더',
  slots: [{ slot: 'reward', question: '보상은?', card: 'pachinko', name: '파친코', reason: '공이 떨어지는 긴장', fixed: false },
    { slot: 'flow', question: '흐름은?', card: 'autobattle', name: '자동 전투', reason: null, fixed: true },
    { slot: 'growth', question: '성장은?', card: null, name: null, reason: null, fixed: false }],
  acknowledged: [], pending_acknowledgements: ['near_miss'], complete: false, builds: [] };

test('parseTrack keeps only the presentation fields; null is no track; malformed throws', () => {
  assert.equal(parseTrack({ track: null }), null);
  assert.deepEqual(parseTrack({ track: STATE }), { title: '슬롯 디펜스', stage: 'S1', stageName: null, complete: false,
    chosen: [{ slot: 'reward', question: '보상은?', name: '파친코' }, { slot: 'flow', question: '흐름은?', name: '자동 전투' }] });
  assert.equal(JSON.stringify(parseTrack({ track: STATE })).includes('공이 떨어지는'), false, 'reasons stay off the block');
  assert.equal(parseTrack({ track: { ...STATE, stage_name: '패턴 선택' } }).stageName, '패턴 선택', 'the pack\'s stage name when the Service sends it');
  for (const bad of [{}, null, { track: { ...STATE, schema: 'track-state/2' } }, { track: { ...STATE, complete: 'yes' } }, { track: { ...STATE, slots: [{ slot: 'x', question: 'q', name: 5 }] } }, { track: { ...STATE, pack: {} } }, { track: { ...STATE, stage_name: 7 } }])
    assert.throws(() => parseTrack(bad));
});

test('TrackController shows the track for the same identity only; errors and sign-out show nothing', async () => {
  const w = { identity: { accountID: 'a', sessionID: 's' }, reply: { track: STATE }, changed: 0 };
  const c = new TrackController({ identity: async () => w.identity, request: async () => { const r = w.reply; if (r instanceof Error) throw r; return typeof r === 'function' ? r() : r; }, changed: () => { w.changed++; } });
  await c.refresh();
  assert.equal(c.view().title, '슬롯 디펜스');
  w.reply = { track: null }; await c.refresh();
  assert.equal(c.view(), null, 'no track for this account');
  w.reply = new Error('offline'); await c.refresh();
  assert.equal(c.view(), null, 'an error draws nothing');
  w.reply = () => { w.identity = { accountID: 'b', sessionID: 't' }; return { track: STATE }; }; await c.refresh();
  assert.equal(c.view(), null, 'a track read for the previous account is dropped');
  w.reply = { track: STATE }; await c.refresh(); assert.ok(c.view());
  c.invalidate(); assert.equal(c.view(), null);
  w.identity = undefined; await c.refresh(); assert.equal(c.view(), null, 'signed out');
  let release; w.identity = { accountID: 'a', sessionID: 's' }; w.reply = () => new Promise(r => { release = r; });
  const late = c.refresh(); await new Promise(r => setImmediate(r)); c.invalidate(); release({ track: STATE }); await late;
  assert.equal(c.view(), null, 'a read that finishes after invalidate is dropped');
});
