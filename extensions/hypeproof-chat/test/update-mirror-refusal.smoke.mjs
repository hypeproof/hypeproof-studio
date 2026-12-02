// REQ-0364 — a non-member's GitHub login is read once, not on every update check.
//
// Drives the real scheduler (automatic check) and checkForUpdates({ manual: true }) (the command
// "check for updates") from updateChecker.ts with a recording `vscode` stub, a fake fetch and a fake
// `gh` executable that counts `gh auth token` runs. The refusal is kept in a fake globalState, so a
// "restart" is a new scheduler over the same state.
//
// Run: node test/update-mirror-refusal.smoke.mjs

import assert from 'node:assert/strict';
import { build } from 'esbuild';
import Module from 'node:module';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';

const PRIVATE_API = 'https://api.github.com/repos/hypeproof/hypeproof-studio-releases/releases/latest';
const PUBLIC_API = 'https://api.github.com/repos/hypeproof/hypeproof-studio/releases/latest';
const PUBLIC_ASSET = 'https://api.github.com/repos/hypeproof/hypeproof-studio/releases/assets/456';
const PRIVATE_ASSET = 'https://api.github.com/repos/hypeproof/hypeproof-studio-releases/releases/assets/123';
const HOUR = 3600_000;
const TOKEN = 'synthetic-gh-login';

const stub = {
  window: { showInformationMessage: async () => undefined, showWarningMessage: async () => undefined, showErrorMessage: async () => undefined },
  workspace: { getConfiguration: () => ({ get: (key, fallback) => (key === 'publicUpdates' ? true : fallback) }) },
  env: { openExternal: async () => true },
  Uri: { parse: (v) => ({ toString: () => v }), file: (p) => ({ fsPath: p }) },
  ProgressLocation: { Notification: 15 },
  commands: {},
};
globalThis.__vscodeStub = stub;

const bundle = await build({
  entryPoints: [resolve('src/updateChecker.ts')], bundle: true, write: false, platform: 'node', format: 'cjs',
  plugins: [{ name: 'vscode-test-host', setup(b) {
    b.onResolve({ filter: /^vscode$/ }, () => ({ path: 'vscode', namespace: 'stub' }));
    b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'module.exports = globalThis.__vscodeStub', loader: 'js' }));
  } }],
});
const mod = new Module(resolve('test/update-mirror-refusal-host.cjs'));
mod.filename = resolve('test/update-mirror-refusal-host.cjs');
mod.paths = Module._nodeModulePaths(process.cwd());
mod._compile(bundle.outputFiles[0].text, mod.filename);
const { checkForUpdates, scheduleUpdateChecks } = mod.exports;

const data = Buffer.from('release bytes');
const digest = `sha256:${createHash('sha256').update(data).digest('hex')}`;
const releaseWith = (url, repo) => ({
  tag_name: 'v0.1.60', html_url: `https://github.com/${repo}/releases/tag/v0.1.60`,
  assets: [{ url, name: 'HypeProof-Studio-darwin-arm64.zip', size: data.length, digest }],
});
const PUBLIC_RELEASE = releaseWith(PUBLIC_ASSET, 'hypeproof/hypeproof-studio');
const PRIVATE_RELEASE = releaseWith(PRIVATE_ASSET, 'hypeproof/hypeproof-studio-releases');

const saved = {
  env: { HPS_RELEASE_TOKEN: process.env.HPS_RELEASE_TOKEN, GH_TOKEN: process.env.GH_TOKEN, GITHUB_TOKEN: process.env.GITHUB_TOKEN, PATH: process.env.PATH },
  fetch: globalThis.fetch, now: Date.now,
  platform: Object.getOwnPropertyDescriptor(process, 'platform'),
  arch: Object.getOwnPropertyDescriptor(process, 'arch'),
  setTimeout: globalThis.setTimeout, setInterval: globalThis.setInterval,
};
const bin = await mkdtemp(join(tmpdir(), 'hps-fake-gh-'));
const countFile = join(bin, 'count');
await writeFile(countFile, '');
await writeFile(join(bin, 'gh'), `#!/bin/sh\necho x >> "${countFile}"\necho ${TOKEN}\n`);
await chmod(join(bin, 'gh'), 0o755);
const ghReads = async () => (await readFile(countFile, 'utf8')).split('\n').filter(Boolean).length;

let requests = [];
let mirror = 'refuse404'; // refuse404 | refuse401 | accept | 503
const serve = () => {
  requests = [];
  globalThis.fetch = async (url, init = {}) => {
    requests.push({ url: String(url), auth: init.headers?.authorization });
    if (String(url) === PUBLIC_API) return Response.json(PUBLIC_RELEASE);
    if (String(url) === PRIVATE_API) {
      if (mirror === 'accept') return Response.json(PRIVATE_RELEASE);
      if (mirror === '503') return new Response('', { status: 503 });
      return Response.json({ message: 'x' }, { status: mirror === 'refuse401' ? 401 : 404 });
    }
    throw new Error(`unexpected request ${url}`);
  };
};
const flush = () => new Promise((r) => setImmediate(r));
const makeState = () => {
  const state = {};
  return { state, memento: { get: (k, d) => (k in state ? state[k] : d), update: async (k, v) => { if (v === undefined) delete state[k]; else state[k] = v; } } };
};
/** A globalState whose saves fail while `io.failing`; `reopen()` is the same storage after an app restart. */
const makeFlakyState = () => {
  const state = {};
  const io = { failing: false, writes: 0 };
  const open = () => ({
    get: (k, d) => (k in state ? state[k] : d),
    update: async (k, v) => {
      io.writes++;
      if (io.failing) throw new Error('synthetic storage failure');
      if (v === undefined) delete state[k]; else state[k] = v;
    },
  });
  return { state, io, memento: open(), reopen: open };
};
/** One automatic check from a freshly started scheduler (an app start) over `memento`. */
async function automaticCheck(memento) {
  const callbacks = [];
  globalThis.setTimeout = (fn, ms) => { callbacks.push({ fn, ms }); return 0; };
  const banners = [];
  const scheduler = scheduleUpdateChecks({ currentVersion: '0.1.50', context: { globalState: memento }, pushUpdateBanner: (b) => banners.push(b) });
  globalThis.setTimeout = saved.setTimeout;
  globalThis.setInterval = () => 0;
  try { callbacks[0].fn(); } finally { globalThis.setInterval = saved.setInterval; }
  // `gh auth token` is a real child process: wait for the banner (or give up) in real time.
  const deadline = saved.now() + 1500;
  while (banners.length === 0 && saved.now() < deadline) await new Promise((r) => saved.setTimeout(r, 20));
  if (banners.length > 0) await flush();
  else await new Promise((r) => saved.setTimeout(r, 300));
  scheduler.dispose();
  return banners;
}
/** The "check for updates" command: a check the person starts. */
const manualCheck = (memento) => checkForUpdates('0.1.50', { publicUpdates: true, manual: true, refusal: mod.exports.mirrorRefusalStore(memento) });
const authOf = (url) => requests.filter((r) => r.url === url).map((r) => r.auth);

try {
  Object.defineProperty(process, 'platform', { value: 'darwin' });
  Object.defineProperty(process, 'arch', { value: 'arm64' });
  for (const k of ['HPS_RELEASE_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN']) delete process.env[k];
  process.env.PATH = bin;
  let clock = 1_800_000_000_000;
  Date.now = () => clock;

  // test_tc_0364_refused_non_member_reads_token_once_then_goes_public
  {
    mirror = 'refuse404';
    const { state, memento } = makeState();
    serve();
    const first = await automaticCheck(memento);
    assert.equal(await ghReads(), 1, 'first check reads gh auth token once');
    assert.deepEqual(authOf(PRIVATE_API), [`Bearer ${TOKEN}`]);
    assert.equal(first.at(-1)?.version, '0.1.60', 'the public release still reaches the banner');
    assert.deepEqual(authOf(PUBLIC_API), [undefined]);
    for (const hours of [1, 2]) {
      clock += hours * HOUR;
      serve();
      const banners = await automaticCheck(memento);
      assert.equal(await ghReads(), 1, 'no further gh auth token run');
      assert.deepEqual(requests, [{ url: PUBLIC_API, auth: undefined }], 'anonymous public read only, mirror untouched');
      assert.equal(banners.at(-1)?.version, '0.1.60');
    }
    assert.ok(!JSON.stringify(state).includes(TOKEN), 'no part of the token is stored');
    assert.deepEqual(Object.values(state).filter((v) => typeof v !== 'number'), [], 'only a timestamp is kept');
    console.log('PASS refused non-member: one token read, then anonymous public only');
  }

  // test_tc_0364_refusal_survives_restart_and_401_counts
  {
    await writeFile(countFile, '');
    mirror = 'refuse401';
    const { memento } = makeState();
    serve();
    await automaticCheck(memento);
    assert.equal(await ghReads(), 1);
    serve();
    await automaticCheck(memento); // a new scheduler over the same state = app restart
    assert.equal(await ghReads(), 1);
    assert.deepEqual(requests, [{ url: PUBLIC_API, auth: undefined }]);
    console.log('PASS 401 refusal is remembered across a restart');
  }

  // test_tc_0364_refusal_expires_after_24_hours
  {
    await writeFile(countFile, '');
    mirror = 'refuse404';
    const { memento } = makeState();
    serve();
    await automaticCheck(memento);
    clock += 23 * HOUR;
    serve();
    await automaticCheck(memento);
    assert.equal(await ghReads(), 1, 'still remembered at 23h');
    clock += 2 * HOUR;
    serve();
    await automaticCheck(memento);
    assert.equal(await ghReads(), 2, 'older than 24h → the mirror is tried again');
    assert.deepEqual(authOf(PRIVATE_API), [`Bearer ${TOKEN}`]);
    console.log('PASS refusal expires after 24 hours');
  }

  // test_tc_0364_manual_check_after_refusal_tries_mirror_once_and_clears_on_accept
  {
    await writeFile(countFile, '');
    mirror = 'refuse404';
    const { state, memento } = makeState();
    serve();
    await automaticCheck(memento);
    assert.equal(await ghReads(), 1);
    // Still not a member: the hand-started check reads the token once and falls back.
    serve();
    let info = await manualCheck(memento);
    assert.equal(await ghReads(), 2, 'hand-started check reads the token once');
    assert.deepEqual(authOf(PRIVATE_API), [`Bearer ${TOKEN}`]);
    assert.equal(info.source, 'public');
    // Now a member: the mirror accepts and the refusal is cleared.
    mirror = 'accept';
    serve();
    info = await manualCheck(memento);
    assert.equal(info.source, 'member');
    assert.equal(await ghReads(), 3);
    assert.deepEqual(state, {}, 'refusal cleared');
    serve();
    await automaticCheck(memento);
    assert.deepEqual(authOf(PRIVATE_API), [`Bearer ${TOKEN}`], 'member is back on the mirror for automatic checks');
    assert.equal(await ghReads(), 4);
    console.log('PASS hand-started check retries the mirror and clears the refusal');
  }

  // test_tc_0364_member_reads_token_every_check_and_503_is_not_remembered
  {
    await writeFile(countFile, '');
    mirror = 'accept';
    const { state, memento } = makeState();
    for (let i = 1; i <= 3; i++) {
      serve();
      await automaticCheck(memento);
      assert.equal(await ghReads(), i, 'a member reads the token on every check');
      assert.deepEqual(requests, [{ url: PRIVATE_API, auth: `Bearer ${TOKEN}` }]);
    }
    mirror = '503';
    serve();
    await automaticCheck(memento);
    assert.deepEqual(state, {}, 'a transient 503 is not remembered as a refusal');
    assert.ok(!requests.some((r) => r.url === PUBLIC_API), 'a 503 never reaches the public release');
    mirror = 'accept';
    serve();
    await automaticCheck(memento);
    assert.deepEqual(requests, [{ url: PRIVATE_API, auth: `Bearer ${TOKEN}` }]);
    console.log('PASS member behaviour unchanged; 503 not remembered');
  }

  // test_tc_0364_failed_refusal_save_still_skips_mirror_and_is_saved_later
  {
    await writeFile(countFile, '');
    mirror = 'refuse404';
    const { state, io, memento, reopen } = makeFlakyState();
    io.failing = true;
    serve();
    await automaticCheck(memento);
    assert.equal(await ghReads(), 1);
    assert.ok(io.writes >= 1, 'the refusal save was attempted');
    assert.deepEqual(state, {}, 'storage refused the save');
    for (let i = 0; i < 2; i++) {
      clock += HOUR;
      serve();
      const banners = await automaticCheck(memento);
      assert.equal(await ghReads(), 1, 'a failed save does not bring back a token read on every check');
      assert.deepEqual(requests, [{ url: PUBLIC_API, auth: undefined }]);
      assert.equal(banners.at(-1)?.version, '0.1.60');
    }
    io.failing = false;
    clock += HOUR;
    serve();
    await automaticCheck(memento);
    assert.equal(typeof state['hypeproofChat.updateMirrorRefusedAt'], 'number', 'the refusal is saved once storage works');
    assert.ok(!JSON.stringify(state).includes(TOKEN));
    serve();
    await automaticCheck(reopen());
    assert.equal(await ghReads(), 1, 'after a restart the saved refusal still holds');
    assert.deepEqual(requests, [{ url: PUBLIC_API, auth: undefined }]);
    console.log('PASS failed refusal save: kept for the session and saved on a later check');
  }

  // test_tc_0364_failed_refusal_clear_still_lets_member_back_on_mirror
  {
    await writeFile(countFile, '');
    mirror = 'refuse404';
    const { state, io, memento, reopen } = makeFlakyState();
    serve();
    await automaticCheck(memento);
    assert.equal(typeof state['hypeproofChat.updateMirrorRefusedAt'], 'number');
    // Became a member, but storage refuses to clear the refusal.
    mirror = 'accept';
    io.failing = true;
    serve();
    const info = await manualCheck(memento);
    assert.equal(info.source, 'member');
    assert.equal(await ghReads(), 2);
    assert.equal(typeof state['hypeproofChat.updateMirrorRefusedAt'], 'number', 'storage refused the clear');
    serve();
    await automaticCheck(memento);
    assert.equal(await ghReads(), 3, 'a failed clear does not keep the member off the mirror');
    assert.deepEqual(requests, [{ url: PRIVATE_API, auth: `Bearer ${TOKEN}` }]);
    io.failing = false;
    serve();
    await automaticCheck(memento);
    assert.deepEqual(state, {}, 'the clear is saved once storage works');
    serve();
    await automaticCheck(reopen());
    assert.equal(await ghReads(), 5);
    assert.deepEqual(requests, [{ url: PRIVATE_API, auth: `Bearer ${TOKEN}` }], 'after a restart the member stays on the mirror');
    console.log('PASS failed refusal clear: member stays on the mirror and the clear is saved later');
  }
} finally {
  for (const [k, v] of Object.entries(saved.env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  globalThis.fetch = saved.fetch; Date.now = saved.now;
  globalThis.setTimeout = saved.setTimeout; globalThis.setInterval = saved.setInterval;
  Object.defineProperty(process, 'platform', saved.platform);
  Object.defineProperty(process, 'arch', saved.arch);
  await rm(bin, { recursive: true, force: true });
}
