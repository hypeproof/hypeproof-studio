// D19 cases: a non-member update check reads the public release behind the free-start
// signal. Drives the real checkForUpdates (bundled with a `vscode` stub); fetch is stubbed
// and every request is recorded. No network.
//
// Run: node test/update-public-cases.smoke.mjs

import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import Module from 'node:module';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const PRIVATE_API = 'https://api.github.com/repos/hypeproof/hypeproof-studio-releases/releases/latest';
const PUBLIC_API = 'https://api.github.com/repos/hypeproof/hypeproof-studio/releases/latest';
const PRIVATE_ASSET = 'https://api.github.com/repos/hypeproof/hypeproof-studio-releases/releases/assets/123';
const PUBLIC_ASSET = 'https://api.github.com/repos/hypeproof/hypeproof-studio/releases/assets/456';
const DIGEST = `sha256:${'a'.repeat(64)}`;

const stub = {
  window: { showInformationMessage: async () => undefined, showWarningMessage: async () => undefined, showErrorMessage: async () => undefined },
  workspace: { getConfiguration: () => ({ get: (_key, fallback) => fallback }) },
  env: { openExternal: async () => true },
  Uri: { parse: (value) => ({ toString: () => value }), file: (p) => ({ fsPath: p }) },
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
const mod = new Module(resolve('test/update-public-cases-host.cjs'));
mod.filename = resolve('test/update-public-cases-host.cjs');
mod.paths = Module._nodeModulePaths(process.cwd());
mod._compile(bundle.outputFiles[0].text, mod.filename);
const { checkForUpdates, registerPublicUpdateSignal } = mod.exports;

const releaseWith = (assetUrl, repo) => ({
  tag_name: 'v0.1.60', html_url: `https://github.com/${repo}/releases/tag/v0.1.60`,
  assets: [{ url: assetUrl, name: 'HypeProof-Studio-darwin-arm64.zip', size: 20, digest: DIGEST }],
});
const PUBLIC_RELEASE = releaseWith(PUBLIC_ASSET, 'hypeproof/hypeproof-studio');
const PRIVATE_RELEASE = releaseWith(PRIVATE_ASSET, 'hypeproof/hypeproof-studio-releases');

const ENV_KEYS = ['HPS_RELEASE_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN', 'HPS_UPDATE_CHECK_ACCEPTANCE', 'HPS_UPDATE_CHECK_TOKEN', 'PATH'];
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
const savedFetch = globalThis.fetch;
const savedPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
const savedArch = Object.getOwnPropertyDescriptor(process, 'arch');
const emptyBin = await mkdtemp(join(tmpdir(), 'hps-no-gh-'));
Object.defineProperty(process, 'platform', { value: 'darwin' });
Object.defineProperty(process, 'arch', { value: 'arm64' });

let requests = [];
function setup({ token = null, signal = true, routes = {}, env = {} }) {
  for (const k of ENV_KEYS) delete process.env[k];
  process.env.PATH = emptyBin; // `gh` cannot be found
  if (token) process.env.HPS_RELEASE_TOKEN = token;
  Object.assign(process.env, env);
  registerPublicUpdateSignal(() => signal);
  requests = [];
  globalThis.fetch = async (url, init = {}) => {
    requests.push({ url: String(url), auth: init.headers?.authorization, redirect: init.redirect });
    const route = routes[String(url)];
    if (!route) throw new Error(`unexpected request ${url}`);
    return route();
  };
}
async function checkError() {
  try { await checkForUpdates('0.1.50'); } catch (e) { return e; }
  assert.fail('expected the check to fail');
}
const restore = () => {
  registerPublicUpdateSignal(null);
  globalThis.fetch = savedFetch;
  for (const [k, v] of Object.entries(savedEnv)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
};

// TC-0424
test('test_tc_0424_signal_on_non_member_reads_only_the_public_release', async () => {
  setup({ routes: { [PUBLIC_API]: () => Response.json(PUBLIC_RELEASE), [PRIVATE_API]: () => assert.fail('mirror called anonymously') } });
  const info = await checkForUpdates('0.1.50');
  assert.deepEqual(requests.map((r) => r.url), [PUBLIC_API]);
  assert.equal(requests.filter((r) => r.url === PRIVATE_API).length, 0);
  assert.equal(info.source, 'public');
  assert.equal(info.available, true);
});

// TC-0425
test('test_tc_0425_accepted_member_token_uses_mirror_with_signal_on_or_off', async () => {
  for (const signal of [true, false]) {
    setup({ token: 'member-token', signal, routes: { [PRIVATE_API]: () => Response.json(PRIVATE_RELEASE), [PUBLIC_API]: () => assert.fail('member read the public release') } });
    const info = await checkForUpdates('0.1.50');
    assert.deepEqual(requests.map((r) => [r.url, r.auth]), [[PRIVATE_API, 'Bearer member-token']], `signal ${signal}`);
    assert.equal(info.source, 'member');
  }
});

// TC-0426
test('test_tc_0426_signal_off_non_member_makes_the_same_requests_as_before', async () => {
  setup({ signal: false, routes: {} });
  assert.equal((await checkError()).code, 'update_access_unavailable');
  assert.deepEqual(requests, [], 'no credential: no request at all');
  setup({ token: 'other-token', signal: false, routes: { [PRIVATE_API]: () => Response.json({ message: 'Not Found' }, { status: 404 }) } });
  assert.equal((await checkError()).code, 'update_access_unavailable');
  assert.deepEqual(requests.map((r) => [r.url, r.auth]), [[PRIVATE_API, 'Bearer other-token']], 'refused token: the mirror once, never the public release');
});

// TC-0427
test('test_tc_0427_mirror_401_or_404_falls_back_to_public_as_non_member', async () => {
  for (const status of [401, 404]) {
    setup({ token: 'refused-token', routes: { [PRIVATE_API]: () => Response.json({ message: 'no' }, { status }), [PUBLIC_API]: () => Response.json(PUBLIC_RELEASE) } });
    const info = await checkForUpdates('0.1.50');
    assert.deepEqual(requests.map((r) => [r.url, r.auth]), [[PRIVATE_API, 'Bearer refused-token'], [PUBLIC_API, undefined]], `HTTP ${status}`);
    assert.equal(info.source, 'public');
    assert.equal(info.downloadUrl, PUBLIC_ASSET);
  }
});

// TC-0428
test('test_tc_0428_authorization_only_when_the_verification_switch_is_on', async () => {
  const routes = { [PUBLIC_API]: () => Response.json(PUBLIC_RELEASE) };
  setup({ routes, env: { HPS_UPDATE_CHECK_TOKEN: 'job-token' } });
  await checkForUpdates('0.1.50');
  assert.equal(requests[0].auth, undefined, 'token without the switch stays anonymous');
  setup({ routes, env: { HPS_UPDATE_CHECK_ACCEPTANCE: '0', HPS_UPDATE_CHECK_TOKEN: 'job-token' } });
  await checkForUpdates('0.1.50');
  assert.equal(requests[0].auth, undefined, 'switch off stays anonymous');
  setup({ routes });
  await checkForUpdates('0.1.50');
  assert.equal(requests[0].auth, undefined, 'a normal check is anonymous');
  setup({ routes, env: { HPS_UPDATE_CHECK_ACCEPTANCE: '1', HPS_UPDATE_CHECK_TOKEN: 'job-token' } });
  await checkForUpdates('0.1.50');
  assert.equal(requests[0].auth, 'Bearer job-token', 'switch on attaches it');
});

// TC-0429
test('test_tc_0429_only_a_real_rate_limit_waits', async () => {
  const waits = [
    () => new Response('', { status: 429 }),
    () => Response.json({ message: 'Forbidden' }, { status: 403, headers: { 'x-ratelimit-remaining': '0' } }),
  ];
  for (const respond of waits) {
    setup({ routes: { [PUBLIC_API]: respond } });
    assert.equal((await checkError()).code, 'update_check_deferred');
  }
  const denied = [
    () => Response.json({ message: 'Forbidden' }, { status: 403, headers: { 'x-ratelimit-remaining': '42' } }),
    () => Response.json({ message: 'Forbidden' }, { status: 403 }),
    () => Response.json({ message: 'Forbidden' }, { status: 403, headers: { 'retry-after': '60' } }),
    () => Response.json({ message: 'API rate limit exceeded' }, { status: 403 }),
  ];
  for (const respond of denied) {
    setup({ routes: { [PUBLIC_API]: respond } });
    assert.equal((await checkError()).code, 'update_access_unavailable');
  }
});

// TC-0430
test('test_tc_0430_a_redirect_from_the_public_release_is_a_reroute', async () => {
  for (const status of [301, 302, 307]) {
    setup({ routes: { [PUBLIC_API]: () => new Response(null, { status, headers: { location: 'https://example.invalid/moved' } }) } });
    const error = await checkError();
    assert.equal(error.code, 'update_check_rerouted', `HTTP ${status}`);
    assert.notEqual(error.code, 'update_check_deferred');
    assert.equal(requests.length, 1, 'the redirect is not followed');
    assert.equal(requests[0].redirect, 'manual');
  }
});

test.after(async () => {
  restore();
  Object.defineProperty(process, 'platform', savedPlatform);
  Object.defineProperty(process, 'arch', savedArch);
});
