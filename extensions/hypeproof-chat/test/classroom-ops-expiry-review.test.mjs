// #751 / F5: execute the actual host with VS Code replaced at the bundle boundary.
// Frozen files are synthetic; fetch is intercepted and never reaches a network.
// This is a host lifecycle test, not evidence of installed macOS/Windows behaviour.
import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { freezeSnapshot, uploadSnapshot } from '../src/evidenceSnapshot.ts';

// The host may still be writing its outbox/journal .tmp files when teardown starts (no disconnect, or a network that never
// answers), so a plain rm can see ENOTEMPTY. Retry the removal instead of failing the after hook.
const removeDir = (dir) => rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });

// `opts.pendingGrant`: the grant the frozen copy was made under (default: this connection's).
// `opts.endedMsAgo`: how long ago the class run ended.
async function hostFixture(t, opts = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'hps-ops-expiry-review-'));
  const subscriptions = [], originalFetch = globalThis.fetch;
  t.after(async () => { for (const s of subscriptions) s.dispose(); globalThis.fetch = originalFetch; await removeDir(dir); });
  const bundled = join(dir, 'host.cjs');
  await build({
    entryPoints: [fileURLToPath(new URL('../src/classroomOpsHost.ts', import.meta.url))],
    outfile: bundled, bundle: true, platform: 'node', format: 'cjs',
    plugins: [{ name: 'vscode-review-stub', setup(b) {
      b.onResolve({ filter: /^vscode$/ }, () => ({ path: 'vscode', namespace: 'stub' }));
      b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
        contents: 'export const window={showInformationMessage:async()=>undefined,showWarningMessage:async(message,options,...actions)=>{const d=globalThis.__opsDialogs??=[];d.push({message,options,actions});return globalThis.__opsDialogAnswer===undefined?"확인하고 보내기":globalThis.__opsDialogAnswer;}}; export const workspace={getConfiguration:()=>({get:()=>"https://example.invalid/v1"})};', loader: 'js',
      }));
    } }],
  });
  const { ClassroomOpsHost } = createRequire(import.meta.url)(bundled);
  const batch = 'pending-review-batch', snapshots = join(dir, 'classroom-snapshots'), copy = join(snapshots, batch, 'r1');
  await mkdir(copy, { recursive: true });
  const files = [
    { name: 'session.meta.json', data: new TextEncoder().encode(JSON.stringify({ schema_version: 1, session_id: 'review-run', user: { u: 'synthetic-student', c: 'synthetic-cohort', p: 'synthetic-profile' } })) },
    { name: 'events.jsonl', data: new TextEncoder().encode('{"schema_version":1,"type":"prompt","text":"SYNTHETIC ONLY"}\n') },
  ];
  // The binding contract (review F1): the copy is frozen for one student, run and consent scope, through the real freezer.
  const ended = Date.now() - (opts.endedMsAgo ?? 2000);
  const student = { u: 'synthetic-student', c: 'synthetic-cohort', p: 'synthetic-profile' }, run = { starts_at: ended - 3_600_000, ends_at: ended };
  const scope = { grant_id: opts.pendingGrant ?? 'review-grant', class_run_id: 'review-run', seat_id: 'A1', student, activity: null, run };
  const frozen = freezeSnapshot(files, scope, batch, { purpose: 'class_report', notice_version: 'notice-v1' }, Date.now());
  assert.equal(frozen.ok, true, 'precondition: the learner\'s own spool freezes');
  for (const f of frozen.files) await writeFile(join(copy, f.name), f.data);
  await writeFile(join(copy, 'binding.json'), JSON.stringify(frozen.binding));
  const stateFile = join(snapshots, batch + '.state.json');
  const pending = await uploadSnapshot(batch, {
    confirm: async () => true, scope: () => scope, copy: async () => ({ files: frozen.files, binding: frozen.binding }), loadState: async () => null,
    saveState: async (s) => writeFile(stateFile, JSON.stringify(s)),
    put: async () => ({ status: 0 }), seal: async () => { throw Error('offline cannot seal'); },
  });
  assert.equal(pending.code, 'offline_pending', 'precondition: a real uploader-created pending snapshot');
  const state = new Map([['hypeproof.classroomOps.connection', {
    grant_id: 'review-grant', class_run_id: 'review-run', seat_id: 'A1', expires_at: opts.live ? Date.now() + 3_600_000 : ended + 1000, poll_after_ms: 5000, student, run, lesson: null,
  }]]);
  const secrets = new Map([['hypeproof.classroomOps.credential', 'SYNTHETIC-UPLOAD-GRACE-CREDENTIAL']]);
  const context = {
    globalState: { get: (k) => state.get(k), update: async (k, v) => { v === undefined ? state.delete(k) : state.set(k, v); } },
    secrets: { get: async (k) => secrets.get(k), store: async (k, v) => secrets.set(k, v), delete: async (k) => secrets.delete(k) },
    globalStorageUri: { fsPath: dir }, subscriptions,
  };
  const requests = [];
  globalThis.fetch = async (url, init) => {
    const path = new URL(url).pathname; requests.push(path);
    if (opts.onFetch) { const r = await opts.onFetch(path, init); if (r) return r; }
    if (!path.startsWith('/v1/classroom/ops/collect/snapshots/')) return Response.json({ reason: 'ops_credential_expired' }, { status: 401 });
    return Response.json(path.endsWith('/seal') ? { receipt_id: 'synthetic-receipt', coverage: 'sequence_unavailable' } : {}, { status: 201 });
  };
  const host = new ClassroomOpsHost(context, () => ({ idleMs: 0, status: 'idle' }), {
    setHold() {}, readSpool: async () => { throw Error('resume must use the frozen copy, never read a new live spool'); },
    ...(opts.probeProfile ? { probeProfile: opts.probeProfile } : {}),
  }, () => {});
  return { host, requests, stateFile, secrets };
}

test('F5 normal expiry resumes the previously authorized frozen upload, without sync or commands', async (t) => {
  const f = await hostFixture(t);
  await f.host.resume();
  // Host currently starts uploads in the background. Wait for receipt, bounded at 1 s.
  const until = Date.now() + 1000;
  let state;
  do {
    state = JSON.parse(await readFile(f.stateFile, 'utf8'));
    if (state.receipt_id) break;
    await new Promise((resolve) => setTimeout(resolve, 10));
  } while (Date.now() < until);
  assert.equal(state.receipt_id, 'synthetic-receipt', 'normal connection expiry must not strand an approved pending snapshot');
  assert.ok(f.requests.length > 0);
  assert.ok(f.requests.every((p) => p.startsWith('/v1/classroom/ops/collect/snapshots/')), 'expired observation/command access must not resume');
});

test('REQ-KNOW-09 the resumed upload asks again through the real host dialog; closing it sends nothing and ends that batch', async (t) => {
  globalThis.__opsDialogs = []; globalThis.__opsDialogAnswer = null; // null = the learner closed the dialog
  t.after(() => { delete globalThis.__opsDialogs; delete globalThis.__opsDialogAnswer; });
  const f = await hostFixture(t);
  await f.host.resume();
  const until = Date.now() + 1000; let state;
  do { state = JSON.parse(await readFile(f.stateFile, 'utf8')); if (state.result) break; await new Promise((r) => setTimeout(r, 10)); } while (Date.now() < until);
  assert.equal(globalThis.__opsDialogs.length, 1, 'the host showed its confirmation');
  const d = globalThis.__opsDialogs[0];
  assert.equal(d.options?.modal, true);
  const lines = d.options.detail.split('\n');
  assert.equal(lines[0], '받는 곳: 수업 기록 운영자 · example.invalid');
  assert.ok(lines.some((l) => /^• events\.jsonl \([1-9][\d,]* 바이트\)$/.test(l)), 'each frozen file is a sized line: ' + lines.join(' | '));
  assert.equal(lines.at(-1), '포함하지 않는 것: AI 기억, 개인 메모');
  assert.deepEqual(f.requests.filter((p) => p.startsWith('/v1/classroom/ops/collect/snapshots/')), [], 'closing the dialog sends no snapshot bytes');
  assert.equal(state.result, 'consent_declined', 'and ends that batch');
});

test('F5 negative control: explicit disconnect does not resume a pending upload', async (t) => {
  const f = await hostFixture(t);
  await f.host.disconnectInteractively();
  await f.host.resume();
  assert.deepEqual(f.requests, []);
  assert.equal(JSON.parse(await readFile(f.stateFile, 'utf8')).receipt_id, undefined);
});

// TC-1396
test('test_tc_0669_teardown_removes_the_folder_while_a_late_write_lands', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'hps-ops-expiry-review-'));
  await mkdir(join(dir, 'outbox'), { recursive: true });
  let stop = false, n = 0;
  const writer = (async () => { while (!stop && n < 200) { await writeFile(join(dir, 'outbox', `late-${n++}.tmp`), 'x').catch(() => {}); await new Promise((r) => setTimeout(r, 1)); } })();
  try {
    await removeDir(dir);
    // Right after removeDir, before any second rm could hide a leftover: the folder itself is gone.
    await assert.rejects(stat(dir), { code: 'ENOENT' });
  } finally { stop = true; await writer; }
  await rm(dir, { recursive: true, force: true });
});

// TC-1397: run this whole file again in a child process and check that every existing test (F5, REQ-KNOW-09 and the rest)
// still passes by name. The child sets the guard so it does not start this test again.
if (!process.env.HPS_EXPIRY_REVIEW_CHILD) {
  // TC-1397
  test('test_tc_1397_the_whole_expiry_review_file_runs_and_its_existing_tests_all_pass', { timeout: 120_000 }, async () => {
    const env = { ...process.env, HPS_EXPIRY_REVIEW_CHILD: '1' };
    delete env.NODE_TEST_CONTEXT; // otherwise the child would report to this runner instead of printing TAP
    const self = fileURLToPath(import.meta.url);
    const { code, out } = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['--experimental-strip-types', '--test', '--test-reporter=tap', self],
        { cwd: fileURLToPath(new URL('..', import.meta.url)), env, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      child.stdout.on('data', (c) => { out += c; }); child.stderr.on('data', (c) => { out += c; });
      child.on('error', reject); child.on('close', (code) => resolve({ code, out }));
    });
    assert.equal(code, 0, 'the whole file passes:\n' + out);
    const passed = new Set([...out.matchAll(/^\s*ok \d+ - (.+?)(?: # .*)?$/gm)].map((m) => m[1]));
    for (const name of [
      'F5 normal expiry resumes the previously authorized frozen upload, without sync or commands',
      'REQ-KNOW-09 the resumed upload asks again through the real host dialog; closing it sends nothing and ends that batch',
      'F5 negative control: explicit disconnect does not resume a pending upload',
      'test_tc_0669_teardown_removes_the_folder_while_a_late_write_lands',
      'F5 shared PC: a copy frozen under another learner\'s grant is never sent with this credential',
      'F5 the upload-only afterlife ends with the window: 24 h after class nothing is resumed and the credential is dropped',
      'F5 a Service refusal (withdrawn) ends the resume: recorded once, not retried on the next start',
      'token verified before pairing still reaches the board: the host asks once when the connection starts',
      'negative control: no token on the device → starting a connection reports no token verification',
      'a slow connect-time token check never overwrites what the learner\'s first turn already reported',
      'CGP-SHELL-R-025 a connection that goes live announces itself with the class already readable (the open panel gets its class window)',
    ]) assert.ok(passed.has(name), `the child run reports "${name}" as passed:\n` + out);
    assert.doesNotMatch(out, /^\s*not ok /m, 'no test in the file fails');
    assert.match(out, /^# fail 0$/m);
    assert.ok(!passed.has('test_tc_1397_the_whole_expiry_review_file_runs_and_its_existing_tests_all_pass'), 'the child did not recurse');
  });
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 150));
test('F5 shared PC: a copy frozen under another learner\'s grant is never sent with this credential', async (t) => {
  const f = await hostFixture(t, { pendingGrant: 'previous-learner-grant' });
  await f.host.resume(); await settle();
  assert.deepEqual(f.requests, [], 'the previous learner\'s pending files must not be walked with the current credential');
  assert.equal(JSON.parse(await readFile(f.stateFile, 'utf8')).receipt_id, undefined);
});
test('F5 the upload-only afterlife ends with the window: 24 h after class nothing is resumed and the credential is dropped', async (t) => {
  const f = await hostFixture(t, { endedMsAgo: 25 * 3_600_000 });
  await f.host.resume(); await settle();
  assert.deepEqual(f.requests, []);
  assert.equal(f.secrets.size, 0, 'a credential with nothing left to do is not kept');
});
test('F5 a Service refusal (withdrawn) ends the resume: recorded once, not retried on the next start', { timeout: 5000 }, async (t) => {
  const requested = Promise.withResolvers(), response = Promise.withResolvers();
  const f = await hostFixture(t, { onFetch: async (path) => {
    assert.ok(path.startsWith('/v1/classroom/ops/collect/snapshots/'));
    requested.resolve(); await response.promise;
    return Response.json({ reason: 'withdrawn' }, { status: 403 });
  } });
  // Observe the real background work started by public resume(), including its
  // persisted terminal state. A fetch returning is not a completed disk write.
  const uploads = [], resumePending = f.host.resumePendingUploads.bind(f.host);
  f.host.resumePendingUploads = (...args) => { const work = resumePending(...args); uploads.push(work); return work; };
  try {
    await f.host.resume();
    assert.equal(uploads.length, 1, 'public resume starts the pending upload');
    await requested.promise;
    // Plant a Service response later than the old 150 ms assertion. Until the
    // response arrives, that clock wait cannot prove a refusal was persisted.
    await settle();
    assert.equal(JSON.parse(await readFile(f.stateFile, 'utf8')).result, undefined);
    assert.equal(f.requests.length, 1, 'an in-flight upload is not retried');
  } finally {
    response.resolve(); await Promise.all(uploads);
  }
  assert.equal(JSON.parse(await readFile(f.stateFile, 'utf8')).result, 'withdrawn');
  assert.equal(f.requests.length, 1, 'a withdrawn first PUT ends the current upload without a seal or retry');
  const before = f.requests.length; await f.host.resume(); await Promise.all(uploads);
  assert.equal(f.requests.length, before, 'a withdrawn upload is not attempted again');
});

// Found in the real Mac GUI run (2026-09-20): in a class the token is verified FIRST and the seat is paired LATER. The
// verification that happened before the connection existed had nowhere to go, so the board showed the token as unknown.
test('token verified before pairing still reaches the board: the host asks once when the connection starts', async (t) => {
  const bodies = [], jwt = (o) => Buffer.from(JSON.stringify(o)).toString('base64url') + '.synthetic-signature'; // HPS tokens are payload.signature
  const token = jwt({ u: 'synthetic-student', c: 'synthetic-cohort', p: 'synthetic-profile', jti: 'issue-0001', exp: Math.floor(Date.now() / 1000) + 3600 });
  let probes = 0; const f = await hostFixture(t, { live: true, endedMsAgo: -3_600_000, probeProfile: async () => { probes++; return { ok: true }; },
    onFetch: async (path, init) => { if (path !== '/v1/classroom/ops/sync') return null; const b = JSON.parse(init.body); bodies.push(b); return Response.json({ ack: { contiguous: Math.max(0, ...b.events.map((e) => e.seq)), results: [] }, connection_epoch: 1, poll_after_ms: 60000, control: { paused: false, control_revision: 0 } }); } });
  f.host.profileResult({ ok: true }, token); // before any connection: nothing to report to yet
  await f.host.resume();
  const until = Date.now() + 2000; while (Date.now() < until && !bodies.some((b) => b.events.some((e) => e.kind === 'activation'))) await new Promise((r) => setTimeout(r, 20));
  const activation = bodies.flatMap((b) => b.events).find((e) => e.kind === 'activation'); assert.ok(activation, 'an activation event was sent after the connection started');
  assert.deepEqual([activation.payload.stage, activation.payload.token_jti], ['token_verified', 'issue-0001']); assert.equal(probes, 1, 'asked once, not polled');
  // Disconnect is the storage lifecycle boundary: it waits for serialized outbox writes before teardown may remove the directory.
  await f.host.disconnectInteractively();
});
test('negative control: no token on the device → starting a connection reports no token verification', async (t) => {
  const bodies = []; const f = await hostFixture(t, { live: true, endedMsAgo: -3_600_000, probeProfile: async () => ({ ok: false, noToken: true }),
    onFetch: async (path, init) => { if (path !== '/v1/classroom/ops/sync') return null; const b = JSON.parse(init.body); bodies.push(b); return Response.json({ ack: { contiguous: 0, results: [] }, connection_epoch: 1, poll_after_ms: 60000, control: { paused: false, control_revision: 0 } }); } });
  await f.host.resume(); await new Promise((r) => setTimeout(r, 300));
  assert.ok(!bodies.flatMap((b) => b.events).some((e) => e.kind === 'activation')); await f.host.disconnectInteractively();
});

test('a slow connect-time token check never overwrites what the learner\'s first turn already reported', async (t) => {
  const bodies = []; let release; const held = new Promise((r) => { release = r; });
  const f = await hostFixture(t, { live: true, endedMsAgo: -3_600_000, probeProfile: async () => { await held; return { ok: true }; },
    onFetch: async (path, init) => { if (path !== '/v1/classroom/ops/sync') return null; const b = JSON.parse(init.body); bodies.push(b); return Response.json({ ack: { contiguous: Math.max(0, ...b.events.map((e) => e.seq)), results: [] }, connection_epoch: 1, poll_after_ms: 60000, control: { paused: false, control_revision: 0 } }); } });
  await f.host.resume(); f.host.turnResult({ ok: false, runtime: 'agent-sdk', errorKind: 'upstream', status: 500 }); // a fault is reported while the check is still in flight
  release(); await new Promise((r) => setTimeout(r, 300));
  const sent = bodies.flatMap((b) => b.events), kinds = sent.map((e) => [e.kind, e.payload.stage ?? e.payload.class, e.payload.cleared === true]);
  assert.ok(sent.some((e) => e.kind === 'error' && e.payload.blocking === true), 'precondition: the fault was sent'); assert.ok(!kinds.some(([k, , cleared]) => k === 'error' && cleared), 'the late check did not clear it: ' + JSON.stringify(kinds));
  assert.ok(!kinds.some(([k, v]) => k === 'activation' && v === 'token_verified'), 'and did not move the entry stage back'); await f.host.disconnectInteractively();
});

test('CGP-SHELL-R-025 a connection that goes live announces itself with the class already readable (the open panel gets its class window)', async (t) => {
  const f = await hostFixture(t, { live: true, endedMsAgo: -3_600_000, onFetch: () => new Promise(() => {}) }); // the network never answers: nothing can disconnect it
  const seen = [];
  f.host.onInboxChanged(() => seen.push(f.host.helpConnection()?.run?.ends_at ?? null));
  assert.equal(f.host.helpConnection(), null, 'before connecting there is no class');
  await f.host.resume();
  await settle();
  assert.ok(seen.length > 0, 'listeners were told');
  assert.ok(seen.every((v) => typeof v === 'number'), 'every notification already sees the live connection: ' + JSON.stringify(seen));
});
