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
import { GAME_FILE_RULE, GAME_LABELS, TrackController, loopValue, parseLoop, parseRetro, parseTrack, playable } from '../src/trackState.ts';
import { DEMO_BUILD, crc32, demoBaseName, demoLove, planDemoPackage, sourceDigest, sourceOrder, writeDemoPackage } from '../src/trackGame.ts';
import { createHash } from 'node:crypto';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';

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
  // STATE has no `kind`: a Service from before kinds served only the game track, with its words and files rule.
  assert.deepEqual(parseTrack({ track: STATE }), { title: '슬롯 디펜스', kind: 'game-love2d', labels: GAME_LABELS, files: GAME_FILE_RULE, stage: 'S1', stageName: null, complete: false,
    chosen: [{ slot: 'reward', question: '보상은?', name: '파친코' }, { slot: 'flow', question: '흐름은?', name: '자동 전투' }], latestBuild: null, retro: null, loop: null });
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

test('parseTrack reads the newest build and its verified source digest only', () => {
  const D = 'sha256:' + 'ab'.repeat(32);
  const builds = [{ id: 'tb_new', status: 'passed', pack: {}, created_at: 2, updated_at: 3, receipt: { ok: true, verify: { source_digest: D, gates: [] } } },
    { id: 'tb_old', status: 'failed', receipt: { ok: false } }];
  assert.deepEqual(parseTrack({ track: { ...STATE, builds } }).latestBuild, { id: 'tb_new', status: 'passed', sourceDigest: D });
  assert.deepEqual(parseTrack({ track: { ...STATE, builds: [{ id: 'tb_q', status: 'queued', receipt: null }] } }).latestBuild, { id: 'tb_q', status: 'queued', sourceDigest: null });
  assert.equal(parseTrack({ track: { ...STATE, builds: [{ ...builds[0], receipt: { verify: { source_digest: 'md5:00' } } }] } }).latestBuild.sourceDigest, null);
  assert.equal(parseTrack({ track: { ...STATE, builds: undefined } }).latestBuild, null);
  for (const bad of [{ builds: {} }, { builds: [{ id: 'x', status: 'passed' }] }, { builds: [{ id: 'tb_1', status: 'done' }] }]) assert.throws(() => parseTrack({ track: { ...STATE, ...bad } }));
});

test('sourceDigest: Foundry order (conf, main, then plain string sort) over path NUL content NUL', () => {
  const files = { 'conf.lua': 'c\n', 'main.lua': 'm\n', 'game/b.lua': 'b\n', 'game/a/x.lua': 'x\n', 'game/a.lua': 'a\n' };
  assert.deepEqual(sourceOrder(Object.keys(files)), ['conf.lua', 'main.lua', 'game/a.lua', 'game/a/x.lua', 'game/b.lua'], '"." sorts before "/"');
  const expected = 'sha256:' + createHash('sha256').update(Buffer.from('conf.lua\0c\n\0main.lua\0m\n\0game/a.lua\0a\n\0game/a/x.lua\0x\n\0game/b.lua\0b\n\0', 'utf8')).digest('hex');
  assert.equal(sourceDigest(files), expected);
  const reordered = Object.fromEntries(Object.entries(files).reverse());
  assert.equal(sourceDigest(reordered), expected, 'object key order does not matter');
  assert.notEqual(sourceDigest({ ...files, 'game/b.lua': 'b \n' }), expected, 'one changed byte changes the digest');
  assert.notEqual(sourceDigest({ ...files, 'game/c.lua': '' }), expected, 'an added file changes the digest');
  assert.deepEqual(sourceOrder(['game/z.lua', 'main.lua']), ['main.lua', 'game/z.lua'], 'conf.lua only if present');
  assert.equal(sourceDigest({ 'main.lua': '가\n' }), 'sha256:' + createHash('sha256').update(Buffer.concat([Buffer.from('main.lua\0'), Buffer.from('가\n', 'utf8'), Buffer.from('\0')])).digest('hex'), 'UTF-8 content');
});

test('sourceDigest of collectGameFiles equals the digest over the files as sent', async () => {
  const root = await folder({ 'conf.lua': 'c\n', 'main.lua': 'm\n', 'game/core.lua': 'k\n', 'game/b/x.lua': 'x\n', 'game/notes.txt': 'not sent' });
  const { files } = await collectGameFiles(root);
  assert.equal(sourceDigest(files), 'sha256:' + createHash('sha256').update(Buffer.from('conf.lua\0c\n\0main.lua\0m\n\0game/b/x.lua\0x\n\0game/core.lua\0k\n\0', 'utf8')).digest('hex'));
});

/** A small unzipper: end record → central directory → local headers → data, every field checked. */
function unzip(zip) {
  const end = zip.length - 22;
  assert.equal(zip.readUInt32LE(end), 0x06054b50, 'end of central directory');
  const count = zip.readUInt16LE(end + 10), size = zip.readUInt32LE(end + 12), start = zip.readUInt32LE(end + 16);
  assert.equal(start + size, end, 'central directory sits right before the end record');
  const entries = [];
  for (let at = start, i = 0; i < count; i++) {
    assert.equal(zip.readUInt32LE(at), 0x02014b50);
    const method = zip.readUInt16LE(at + 10), time = zip.readUInt16LE(at + 12), date = zip.readUInt16LE(at + 14), crc = zip.readUInt32LE(at + 16);
    const csize = zip.readUInt32LE(at + 20), usize = zip.readUInt32LE(at + 24), nlen = zip.readUInt16LE(at + 28), xlen = zip.readUInt16LE(at + 30), clen = zip.readUInt16LE(at + 32), local = zip.readUInt32LE(at + 42);
    const name = zip.subarray(at + 46, at + 46 + nlen).toString('utf8');
    assert.equal(zip.readUInt32LE(local), 0x04034b50);
    assert.equal(zip.readUInt16LE(local + 8), 0, 'local STORED'); assert.equal(zip.readUInt32LE(local + 14), crc); assert.equal(zip.readUInt16LE(local + 26), nlen);
    assert.equal(zip.subarray(local + 30, local + 30 + nlen).toString('utf8'), name);
    const dataAt = local + 30 + nlen + zip.readUInt16LE(local + 28), data = zip.subarray(dataAt, dataAt + csize);
    assert.equal(zlib.crc32(data), crc, `crc of ${name}`);
    entries.push({ name, method, time, date, csize, usize, data: data.toString('utf8') });
    at += 46 + nlen + xlen + clen;
  }
  return entries;
}

test('demoLove: deterministic STORED zip in source order, 1980-01-01, game/build.lua is the demo build', () => {
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
  assert.equal(crc32(Buffer.alloc(0)), 0);
  const files = { 'main.lua': 'require("game.core")\n', 'game/build.lua': 'return {demo = false}\n', 'conf.lua': 'function love.conf(t) t.window.title = "슬롯 디펜스" end\n', 'game/core.lua': 'return {}\n', 'game/rewards/slot.lua': 'return 1\n' };
  const a = demoLove(files), b = demoLove(Object.fromEntries(Object.entries(files).reverse()));
  assert.ok(a.equals(b), 'same files, same bytes');
  const entries = unzip(a);
  assert.deepEqual(entries.map(e => e.name), ['conf.lua', 'main.lua', 'game/build.lua', 'game/core.lua', 'game/rewards/slot.lua']);
  for (const e of entries) { assert.equal(e.method, 0); assert.equal(e.csize, e.usize); assert.equal(e.time, 0); assert.equal(e.date, 0x21); }
  assert.equal(entries.find(e => e.name === 'game/build.lua').data, DEMO_BUILD);
  assert.equal(DEMO_BUILD, '-- Written by the packager: this is the demo build.\nreturn {demo = true}\n');
  assert.equal(entries.find(e => e.name === 'conf.lua').data, files['conf.lua'], 'other files are unchanged');
  assert.ok(!demoLove({ ...files, 'game/core.lua': 'return {1}\n' }).equals(a));
  // An independent unzipper, when the machine has one (CI and macOS do).
  const py = spawnSync('python3', ['-c', 'import sys,zipfile,io; z=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())); assert z.testzip() is None; print("\\n".join(i.filename+" "+str(i.compress_type)+" "+str(i.date_time) for i in z.infolist()))'], { input: a });
  if (py.error?.code !== 'ENOENT') { assert.equal(py.status, 0, String(py.stderr)); assert.match(String(py.stdout), /^conf\.lua 0 \(1980, 1, 1, 0, 0, 0\)/); }
});

test('demo package path: dist/<folder>-demo.love, then -2, -3; never replaces; dist must be a real folder inside', async () => {
  assert.equal(demoBaseName('My Game!'), 'my-game-demo');
  assert.equal(demoBaseName('내 게임'), 'game-demo');
  const parent = await folder(), root = join(parent, 'Slot Defense');
  await mkdir(root);
  assert.equal(await planDemoPackage(root), 'dist/slot-defense-demo.love');
  assert.equal(await writeDemoPackage(root, 'dist/slot-defense-demo.love', Buffer.from('one')), 'dist/slot-defense-demo.love');
  assert.equal(await planDemoPackage(root), 'dist/slot-defense-demo-2.love');
  // The planned name was taken meanwhile: the next free one is written, the first is kept.
  assert.equal(await writeDemoPackage(root, 'dist/slot-defense-demo.love', Buffer.from('two')), 'dist/slot-defense-demo-2.love');
  assert.equal(await readFile(join(root, 'dist/slot-defense-demo.love'), 'utf8'), 'one');
  assert.equal(await planDemoPackage(root), 'dist/slot-defense-demo-3.love');
  const file = await folder({ dist: 'not a folder' });
  await assert.rejects(planDemoPackage(file), refusedWith('unsafe_path'));
  const outside = await folder(), linked = await folder();
  await symlink(outside, join(linked, 'dist'));
  await assert.rejects(planDemoPackage(linked), refusedWith('unsafe_path'));
  await assert.rejects(writeDemoPackage(linked, 'dist/x-demo.love', Buffer.from('x')), refusedWith('unsafe_path'));
  assert.deepEqual(await readdir(outside), []);
});

test('trackRequest: reset is POST only; the track itself is GET only', async () => {
  const s = session(() => [200, { ok: true, track: null }]);
  assert.equal((await s.client.trackRequest('/me/track/reset', {})).ok, true);
  assert.deepEqual(s.calls.map(c => [c.method, c.path, c.body]), [['POST', '/v1/me/track/reset', {}]]);
  await assert.rejects(s.client.trackRequest('/me/track/reset'), /Invalid track route/);
  await assert.rejects(s.client.trackRequest('/me/track', {}), /Invalid track route/);
  await assert.rejects(s.client.trackRequest('/me/track/reset/x', {}), /Invalid track route/);
  assert.equal(s.calls.length, 1);
});

// REQ-STUDIO-TRACK-RETRO — a real lesson from hypeproof-foundry tracks/game-love2d/pack.yaml `retro`.
const LESSON = { id: 'numbers_first', title: '재미를 숫자로 먼저 적었다',
  saw: '고치기 전에 기준부터 적었어요. 승률 30~60%, 진 판 중 아깝게 진 판 30% 이상, 첫 잭팟은 4웨이브 안, 웨이브마다 고를 것 하나. 기준이 있으니 "더 재밌어졌나"를 숫자로 비교할 수 있었어요.',
  ask: '내 게임의 "재미있다"를 숫자 세 개로 적는다면 무엇인가요?' };
const RETRO = { name: '재미 회고', intro: '이 트랙의 기본 게임을 "재미있을 때까지" 숫자로 다섯 번 고치고, 직접 열 판을 플레이하며 본 것들이에요. 정답이 아니라, 내 게임에 던져 볼 질문이에요.', lessons: [LESSON] };

test('retro: read when valid; absent, null or malformed is no retro and never hides the track', () => {
  assert.deepEqual(parseTrack({ track: { ...STATE, retro: RETRO } }).retro, RETRO);
  assert.equal(parseTrack({ track: STATE }).retro, null, 'absent');
  assert.equal(parseTrack({ track: { ...STATE, retro: null } }).retro, null);
  const twenty = { ...RETRO, lessons: Array.from({ length: 20 }, (_, i) => ({ ...LESSON, id: `lesson_${i}` })) };
  assert.equal(parseRetro(twenty).lessons.length, 20, 'twenty lessons are fine');
  const bad = [
    { ...RETRO, lessons: [...twenty.lessons, { ...LESSON, id: 'lesson_20' }] },
    { ...RETRO, lessons: [{ ...LESSON, id: 'Numbers-First' }] }, { ...RETRO, lessons: [{ ...LESSON, id: '1st' }] },
    { ...RETRO, lessons: [{ ...LESSON, ask: '' }] }, { ...RETRO, lessons: [{ ...LESSON, saw: 7 }] }, { ...RETRO, lessons: [{ ...LESSON, title: 'x'.repeat(601) }] },
    { ...RETRO, lessons: [LESSON, LESSON] }, { ...RETRO, lessons: [] }, { ...RETRO, lessons: 'none' }, { ...RETRO, name: '' }, { ...RETRO, intro: undefined }, 'retro', [RETRO],
  ];
  for (const [i, retro] of bad.entries()) {
    const view = parseTrack({ track: { ...STATE, retro } });
    assert.equal(view.retro, null, `malformed retro ${i} is no retro`);
    assert.equal(view.title, '슬롯 디펜스', 'the track itself still parses');
  }
});

// REQ-STUDIO-TRACK-LOOP — the improvement loop in track-state/1.
const LOOP = { round: 2, step: 'change', build_id: 'tb_abc', played: '보스가 너무 약했어요', change: null, previous_change: '첫 웨이브 체력을 낮춘다',
  compare: [{ gate: 'win_rate_min', label: '승률', before: 0.31, after: 0.38 }, { gate: 'waves_p50_min', label: '보통 웨이브', before: 6, after: 8 }, { gate: 'crashes_max', label: '멈춤', before: null, after: '0회' }] };

test('loop: read when valid; absent, null or malformed is no loop and never hides the track', () => {
  assert.deepEqual(parseTrack({ track: { ...STATE, loop: LOOP } }).loop, { round: 2, step: 'change', buildId: 'tb_abc', played: '보스가 너무 약했어요', change: null, previousChange: '첫 웨이브 체력을 낮춘다',
    compare: [{ gate: 'win_rate_min', label: '승률', before: 0.31, after: 0.38 }, { gate: 'waves_p50_min', label: '보통 웨이브', before: 6, after: 8 }, { gate: 'crashes_max', label: '멈춤', before: null, after: '0회' }] });
  assert.equal(parseTrack({ track: STATE }).loop, null, 'absent');
  assert.equal(parseTrack({ track: { ...STATE, loop: null } }).loop, null);
  assert.deepEqual(parseLoop({ ...LOOP, compare: undefined, played: '', previous_change: undefined }).compare, [], 'no compare yet');
  assert.equal(parseLoop({ ...LOOP, played: '' }).played, null, 'an empty answer is no answer');
  const eight = Array.from({ length: 8 }, (_, i) => ({ gate: `g_${i}`, label: '값', before: i, after: i + 1 }));
  assert.equal(parseLoop({ ...LOOP, compare: eight }).compare.length, 8);
  const bad = [{ ...LOOP, compare: [...eight, eight[0]] }, { ...LOOP, step: 'build' }, { ...LOOP, round: 0 }, { ...LOOP, round: 1.5 }, { ...LOOP, build_id: '' },
    { ...LOOP, played: 'x'.repeat(601) }, { ...LOOP, change: 7 }, { ...LOOP, compare: [{ gate: 'win_rate_min', label: '승률', before: { v: 1 }, after: 1 }] },
    { ...LOOP, compare: [{ gate: '', label: '승률', before: 1, after: 2 }] }, { ...LOOP, compare: 'none' }, 'loop', [LOOP]];
  for (const [i, loop] of bad.entries()) {
    const view = parseTrack({ track: { ...STATE, loop } });
    assert.equal(view.loop, null, `malformed loop ${i} is no loop`);
    assert.equal(view.title, '슬롯 디펜스', 'the track itself still parses');
  }
});

test('loop numbers as text, and who may run the game', () => {
  assert.equal(loopValue('win_rate_min', 0.31), '31%'); assert.equal(loopValue('win_rate_max', 0.6), '60%');
  assert.equal(loopValue('waves_p50_min', 8), '8'); assert.equal(loopValue('gold_total', 12500), '12,500');
  assert.equal(loopValue('crashes_max', '0회'), '0회', 'the Service\'s own text as sent'); assert.equal(loopValue('crashes_max', null), '–');
  const game = parseTrack({ track: STATE });
  assert.equal(playable(game), false, 'no passed build, no loop');
  assert.equal(playable({ ...game, latestBuild: { id: 'tb_1', status: 'passed', sourceDigest: null } }), true);
  assert.equal(playable({ ...game, latestBuild: { id: 'tb_2', status: 'queued', sourceDigest: null }, loop: parseLoop(LOOP) }), true, 'a rebuild in the loop keeps the game playable');
  assert.equal(playable({ ...game, kind: 'static-site', latestBuild: { id: 'tb_1', status: 'passed', sourceDigest: null } }), false, 'never for another kind');
});
