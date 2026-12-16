// Controls for release naming and the create decision. No GitHub or git calls.
//   node --test scripts/release/test/create.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import {execFile, execFileSync} from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  actions, branchPushEnv, candidateWorkflowDrift, compareReleaseVersions, prToken, smokeFailureTarget, smokeIssueVersion,
  smokeIssuesToClose, supersededComment, supersededPrComment, supersededReleasePrs, workflowGuard,
} from '../create.mjs';
import {nextRcTag, versionFor} from '../version.mjs';

test('versionFor: v<year>.<month*100+day>.<n>, no leading zero, next n after a release that day', () => {
  assert.equal(versionFor('2026-10-13', ['v0.1.56']), 'v2026.1013.0');
  assert.equal(versionFor('2026-01-05', []), 'v2026.105.0');
  assert.equal(versionFor('2026-10-13', ['v2026.1013.0']), 'v2026.1013.1');
  assert.equal(versionFor('2026-10-13', ['v2026.1013.0', 'v2026.1013.1']), 'v2026.1013.2');
  // another day's release and an unrelated prefix do not count
  assert.equal(versionFor('2026-10-13', ['v2026.1012.0', 'v2026.10130.0']), 'v2026.1013.0');
  assert.throws(() => versionFor('13/10/2026', []));
});

test('every version passes the app updater and the build version check', () => {
  // isUpdateVersion (updateCheckerHelpers.ts) and resolve-version.sh, copied as regexes
  const updater = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
  const build = /^[0-9]+\.[0-9]+\.[0-9]+([-+].*)?$/;
  for (const day of ['2026-01-01', '2026-01-09', '2026-09-30', '2026-10-13', '2026-12-31']) {
    const v = versionFor(day, []);
    assert.match(v, updater, v);
    assert.match(v.slice(1), build, v);
    assert.match(nextRcTag(v, []), updater);
  }
  // negative control: the leading-zero form the updater would reject
  assert.doesNotMatch('v2026.0105.0', updater);
});

test('nextRcTag counts only rc tags of the same version', () => {
  assert.equal(nextRcTag('v2026.1013.0', []), 'v2026.1013.0-rc.1');
  assert.equal(nextRcTag('v2026.1013.0', ['v2026.1013.0-rc.1', 'v2026.1013.0-rc.2', 'v2026.1013.1-rc.7', 'v2026.1013.0']), 'v2026.1013.0-rc.3');
});

test('actions: create only from a non-trial create plan, by smoke verdict', () => {
  const plan = {schema: 'hps-release-plan/0', mode: 'create', trial: false};
  assert.deepEqual(actions({...plan, smoke: 'PASS'}).steps, ['tag', 'builds', 'branch', 'pr', 'close-smoke-issues']);
  assert.deepEqual(actions({...plan, smoke: 'FAIL'}).steps, ['issue']);
  assert.match(actions({...plan, smoke: 'NOT_RUN'}).stop, /NOT_RUN/);
  assert.deepEqual(actions({...plan, smoke: 'NOT_RUN'}, {acceptNotRun: true}).steps, ['tag', 'builds', 'branch', 'pr']);
  // negative controls: a trial or dry-run plan never creates, even with PASS
  assert.ok(actions({...plan, trial: true, smoke: 'PASS'}).stop);
  assert.ok(actions({...plan, mode: 'dry-run', smoke: 'PASS'}).stop);
  assert.ok(actions({...plan, schema: 'x', smoke: 'PASS'}).stop);
});

test('actions: a dry-run or NOT_RUN cut never reaches the issue-closing step', () => {
  const plan = {schema: 'hps-release-plan/0', mode: 'create', trial: false};
  for (const decision of [
    actions({...plan, mode: 'dry-run', smoke: 'PASS'}),
    actions({...plan, smoke: 'NOT_RUN'}),
    actions({...plan, trial: true, smoke: 'PASS'}),
  ]) {
    assert.equal(decision.steps, undefined);
    assert.ok(decision.stop);
  }
  // an accepted NOT_RUN cut does create the release, but it leaves smoke-failure issues open
  const accepted = actions({...plan, smoke: 'NOT_RUN'}, {acceptNotRun: true});
  assert.ok(accepted.steps.includes('pr'));
  assert.ok(!accepted.steps.includes('close-smoke-issues'));
});

test('compareReleaseVersions: numeric, so 105 < 1013 and 1013.10 never sorts before 1013.9', () => {
  assert.ok(compareReleaseVersions('v2026.105.0', 'v2026.1013.0') < 0);
  assert.ok(compareReleaseVersions('v2026.1013.0', 'v2026.105.0') > 0);
  assert.ok(compareReleaseVersions('v2026.1013.10', 'v2026.1013.9') > 0);
  assert.ok(compareReleaseVersions('v2025.1231.0', 'v2026.101.0') < 0);
  assert.equal(compareReleaseVersions('v2026.1013.0', 'v2026.1013.0'), 0);
  assert.throws(() => compareReleaseVersions('v2026.1013.0-rc.1', 'v2026.1013.0'), /not a release version/);
});

test('smokeIssueVersion: only the exact release-cut title names a version', () => {
  assert.equal(smokeIssueVersion('Smoke failed — release v2026.1013.0 stopped'), 'v2026.1013.0');
  // negative controls: other titles, a different dash, a suffix, or a prefix are not ours
  assert.equal(smokeIssueVersion('Smoke failed - release v2026.1013.0 stopped'), null);
  assert.equal(smokeIssueVersion('Smoke failed — release v2026.1013.0 stopped (rerun)'), null);
  assert.equal(smokeIssueVersion('[bug] Smoke failed — release v2026.1013.0 stopped'), null);
  assert.equal(smokeIssueVersion('Smoke failed — release v2026.1013.0-rc.1 stopped'), null);
  // the pre-2026 v0.1.x format has no date version; it is not matched
  assert.equal(smokeIssueVersion('Smoke failed — release v0.1.56 stopped'), null);
});

test('smokeIssuesToClose: same or lower version closes; higher version and other titles stay open', () => {
  const issue = (number, title) => ({number, title, url: `https://example.invalid/issues/${number}`});
  const open = [
    issue(1, 'Smoke failed — release v2026.1013.0 stopped'),  // same version
    issue(2, 'Smoke failed — release v2026.105.0 stopped'),   // lower (Jan 5 < Oct 13): numeric, not string
    issue(3, 'Smoke failed — release v2026.1014.0 stopped'),  // higher day
    issue(4, 'Smoke failed — release v2026.1013.1 stopped'),  // higher n
    issue(5, 'Smoke failed — release v2026.1013.0 stopped (rerun)'), // other title format
    issue(6, 'Release notes for v2026.1013.0'),
  ];
  assert.deepEqual(smokeIssuesToClose(open, 'v2026.1013.0').map(i => i.number), [1, 2]);
  assert.deepEqual(smokeIssuesToClose([], 'v2026.1013.0'), []);
});

test('smokeFailureTarget: comment on an open issue of the same version, else open a new one', () => {
  const issue = (number, title) => ({number, title, url: `u/${number}`});
  const open = [issue(7, 'Smoke failed — release v2026.1013.0 stopped'), issue(8, 'Smoke failed — release v2026.1013.1 stopped')];
  assert.equal(smokeFailureTarget(open, 'v2026.1013.0').number, 7);
  assert.equal(smokeFailureTarget(open, 'v2026.1013.1').number, 8);
  // a different version does not match: a new issue is opened
  assert.equal(smokeFailureTarget(open, 'v2026.1014.0'), null);
  assert.equal(smokeFailureTarget([issue(9, 'Smoke failed — release v2026.1013.0 stopped (rerun)')], 'v2026.1013.0'), null);
  assert.equal(smokeFailureTarget([], 'v2026.1013.0'), null);
});

test('supersededComment: names the rc tag, the candidate and the release PR', () => {
  const text = supersededComment({rcTag: 'v2026.1013.0-rc.2', candidate: 'abcdef0123456789', version: 'v2026.1013.0',
    prUrl: 'https://github.com/hypeproof/hypeproof-studio/pull/9999'});
  assert.match(text, /v2026\.1013\.0-rc\.2/);
  assert.match(text, /abcdef01/);
  assert.match(text, /https:\/\/github\.com\/hypeproof\/hypeproof-studio\/pull\/9999/);
  assert.doesNotMatch(text, /abcdef0123456789/);
});

test('prToken: the PR step needs its own token, checked before any write', () => {
  const steps = ['tag', 'builds', 'branch', 'pr'];
  assert.equal(prToken(steps, {RELEASE_PR_TOKEN: 'app'}), 'app');
  // the workflow token alone is not enough: Actions may not open PRs in this org
  assert.throws(() => prToken(steps, {GH_TOKEN: 'workflow'}), /RELEASE_PR_TOKEN is required/);
  assert.throws(() => prToken(steps, {RELEASE_PR_TOKEN: ''}), /RELEASE_PR_TOKEN is required/);
  // a smoke-failure issue opens no PR and needs no PR token
  assert.equal(prToken(['issue'], {}), null);
});

// Runs `git ls-remote` against a local server and returns the Authorization headers git sent.
async function sentAuth(dir, env) {
  const seen = [];
  const server = http.createServer((req, res) => {
    const raw = req.rawHeaders;
    for (let i = 0; i < raw.length; i += 2) if (raw[i].toLowerCase() === 'authorization') seen.push(raw[i + 1]);
    res.statusCode = 404; res.end();
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/`;
  try {
    const run = env => new Promise(resolve => execFile('git', ['-C', dir, 'ls-remote', `${url}repo.git`], {env}, () => resolve()));
    await run(env(url));
  } finally {
    server.close();
  }
  return seen;
}

test('branchPushEnv: the release branch push sends only the App credential (#1973)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hps-push-env-'));
  const workflow = 'AUTHORIZATION: basic d29ya2Zsb3c=';
  const app = `basic ${Buffer.from('x-access-token:app-token').toString('base64')}`;
  const clean = {...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_CONFIG_'))),
    GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: 'false'};
  try {
    execFileSync('git', ['init', '-q', dir]);
    // what actions/checkout persists for the origin: the workflow token as an extraheader
    // (--replace-all: each call gets a fresh server port, so a fresh origin)
    const withPersisted = make => url => {
      execFileSync('git', ['-C', dir, 'config', '--local', '--replace-all', `http.${url}.extraheader`, workflow]);
      return make(url);
    };
    assert.deepEqual(await sentAuth(dir, withPersisted(url => branchPushEnv('app-token', clean, url))), [app]);
    // negative control: without the token git sends the workflow header
    assert.deepEqual(await sentAuth(dir, withPersisted(() => branchPushEnv(null, clean))), ['basic d29ya2Zsb3c=']);
    // negative control: the App header without the reset sends both
    assert.equal((await sentAuth(dir, withPersisted(url => ({...clean, GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: `http.${url}.extraheader`, GIT_CONFIG_VALUE_0: `AUTHORIZATION: ${app}`})))).length, 2);
    // existing GIT_CONFIG_* entries are kept, and ours follow them
    const kept = branchPushEnv('app-token', {...clean, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.abbrev', GIT_CONFIG_VALUE_0: '12'});
    assert.equal(kept.GIT_CONFIG_COUNT, '3');
    assert.equal(kept.GIT_CONFIG_KEY_0, 'core.abbrev');
    assert.equal(kept.GIT_CONFIG_KEY_1, 'http.https://github.com/.extraheader');
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('supersededReleasePrs: a new release PR closes every lower open one, so exactly one stays open (2026-12-02)', () => {
  const open = [
    {number: 4542, url: 'u/4542', headRefName: 'release/v2026.1128.0'},
    {number: 4560, url: 'u/4560', headRefName: 'release/v2026.1129.0'},
    {number: 4574, url: 'u/4574', headRefName: 'release/v2026.1201.0'},
    {number: 4600, url: 'u/4600', headRefName: 'release/v2026.1202.0'},
  ];
  const closed = supersededReleasePrs(open, {version: 'v2026.1202.0', branch: 'release/v2026.1202.0'});
  assert.deepEqual(closed.map(p => p.number), [4542, 4560, 4574]);
  // a later rc of the same version updates its own PR and closes nothing else of that version
  assert.deepEqual(supersededReleasePrs(open.slice(3), {version: 'v2026.1202.0', branch: 'release/v2026.1202.0'}), []);
});

test('supersededReleasePrs: never closes a PR being promoted, a higher version or a non-release branch', () => {
  const open = [
    {number: 1, url: 'u/1', headRefName: 'release/v2026.1201.0'},
    {number: 2, url: 'u/2', headRefName: 'release/v2026.1203.0'},
    {number: 3, url: 'u/3', headRefName: 'release/notes'},
    {number: 4, url: 'u/4', headRefName: 'feat/release-x'},
    {number: 5, url: 'u/5', headRefName: 'release/v2026.1130.0'},
  ];
  const promoting = v => v === 'v2026.1201.0';  // its v tag exists: the pipeline is publishing it
  assert.deepEqual(supersededReleasePrs(open, {version: 'v2026.1202.0', branch: 'release/v2026.1202.0', promoting}).map(p => p.number), [5]);
  // negative control: without the promotion, the same PR would be closed
  assert.deepEqual(supersededReleasePrs(open, {version: 'v2026.1202.0', branch: 'release/v2026.1202.0'}).map(p => p.number), [1, 5]);
});

test('supersededPrComment: names the new version, rc tag, candidate and PR, and keeps the tag and branch', () => {
  const text = supersededPrComment({rcTag: 'v2026.1202.0-rc.1', candidate: 'abcdef0123456789', version: 'v2026.1202.0', prUrl: 'https://x/pull/9'});
  assert.match(text, /v2026\.1202\.0-rc\.1/);
  assert.match(text, /abcdef01/);
  assert.match(text, /https:\/\/x\/pull\/9/);
  assert.match(text, /rc tag and branch are kept/);
});

// release-cut run 49751462249 (2026-12-16): the candidate's nightly workflow differed from main's and GitHub refused
// the rc tag pushed with the workflow token. The cut must stop before any write instead.
test('workflowGuard: stops a tag or branch whose workflows differ from main, and only then', () => {
  const create = ['tag', 'builds', 'branch', 'pr'];
  const stop = workflowGuard({steps: create, changed: ['.github/workflows/studio-native-mobile-nightly.yml']});
  assert.match(stop.stop, /candidate workflows differ from main; GitHub refuses the tag/);
  assert.deepEqual(stop.changed, ['.github/workflows/studio-native-mobile-nightly.yml']);
  // the branch alone is covered too: it carries the candidate's tree
  assert.ok(workflowGuard({steps: ['branch'], changed: ['.github/workflows/a.yml']}));
  // equal workflows, or a smoke-failure issue (no tag, no branch), pass
  assert.equal(workflowGuard({steps: create, changed: []}), null);
  assert.equal(workflowGuard({steps: ['issue'], changed: ['.github/workflows/a.yml']}), null);
});

test('candidateWorkflowDrift: lists only .github/workflows paths that differ between candidate and main', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hps-wf-drift-'));
  const git = (...a) => execFileSync('git', ['-C', dir, ...a], {encoding: 'utf8',
    env: {...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t'}}).trim();
  const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(dir, file)), {recursive: true}); fs.writeFileSync(path.join(dir, file), text); };
  const commit = message => { git('add', '-A'); git('commit', '-q', '-m', message); return git('rev-parse', 'HEAD'); };
  const run = (cmd, ...a) => { assert.equal(cmd, 'git'); return git(...a); };
  try {
    git('init', '-q');
    write('.github/workflows/nightly.yml', 'a\n'); write('src/app.ts', '1\n');
    const candidate = commit('candidate');
    write('src/app.ts', '2\n');
    const appOnly = commit('app change only');
    assert.deepEqual(candidateWorkflowDrift(run, candidate, appOnly), []);
    write('.github/workflows/nightly.yml', 'b\n'); write('.github/workflows/new.yml', 'c\n');
    const workflowChange = commit('workflow change (like #4843)');
    assert.deepEqual(candidateWorkflowDrift(run, candidate, workflowChange), ['.github/workflows/new.yml', '.github/workflows/nightly.yml']);
    assert.deepEqual(candidateWorkflowDrift(run, workflowChange, workflowChange), []);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('create.mjs checks the workflow drift after the blockers and before the rc tag and the branch push', () => {
  const create = fs.readFileSync(new URL('../create.mjs', import.meta.url), 'utf8');
  const guard = create.indexOf('workflowGuard({steps: decision.steps');
  assert.ok(guard > 0);
  assert.ok(create.indexOf('checkBlockers()') < guard);
  assert.ok(guard < create.indexOf("run('git', 'tag', '-a', plan.rcTag"));
  assert.ok(guard < create.indexOf("if (step === 'branch')"));
  // the fallback comment no longer claims the workflow token can push workflow changes
  assert.doesNotMatch(create, /The workflow\s*\n?\s*\/\/\s*token still moves the branch; the PR's checks then wait/);
});
