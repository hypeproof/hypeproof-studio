// hp:result -> session spool (REQ-0308..0311): the real ChatPanelProvider.attachQuestResult writing into the real
// SessionSpool (events.jsonl on disk), bundled with esbuild.
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import vm from 'node:vm';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const bundle = await build({
  stdin: {
    contents: [
      "export { ChatPanelProvider } from './chatPanelProvider.ts';",
      "export { SessionSpool } from './sessionSpool.ts';",
      "export { sanitizeQuestResult } from './questResultHelpers.ts';",
    ].join('\n'),
    resolveDir: fileURLToPath(new URL('../src/', import.meta.url)),
    loader: 'ts',
  },
  bundle: true, platform: 'node', format: 'cjs', external: ['vscode'], write: false, logLevel: 'silent',
});
const mod = { exports: {} };
vm.runInNewContext(bundle.outputFiles[0].text, {
  module: mod, exports: mod.exports, require: (id) => (id === 'vscode' ? {} : require(id)),
  console, Buffer, process, setTimeout, clearTimeout, setInterval, clearInterval, URL, AbortSignal, TextEncoder, TextDecoder,
});
const { ChatPanelProvider, SessionSpool, sanitizeQuestResult } = mod.exports;

function freshProvider(spool) {
  const p = Object.create(ChatPanelProvider.prototype);
  Object.assign(p, {
    questAttempts: 0,
    pendingPageContext: null,
    pendingPageImage: null,
    pendingPageAttachment: null,
    post: async () => {},
    spoolSink: spool,
    inTemporaryTask: () => false,
  });
  return p;
}
let ids = 0;
function realSpool() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'quest-spool-'));
  return new SessionSpool({
    root, appVersion: 'test', os: { platform: 'darwin', release: 'test', arch: 'arm64' },
    newSessionId: () => `s-${++ids}`,
  });
}
function questEvents(dir) {
  return fs.readFileSync(path.join(dir, 'events.jsonl'), 'utf8').split('\n').filter(Boolean)
    .map((l) => JSON.parse(l)).filter((e) => e.type === 'workflow' && e.event === 'quest_result');
}
// What the preview hands to the chat panel: a sanitized hp:result.
const deliver = (p, raw) => p.attachQuestResult(sanitizeQuestResult({ type: 'hp:result', ...raw }));

test('test_tc_0348_each_result_writes_one_quest_result_event', async () => {
  const spool = realSpool();
  const p = freshProvider(spool);
  deliver(p, { ok: true });
  deliver(p, { ok: true });
  await spool.flush();
  assert.equal(questEvents(spool.currentSessionDir()).length, 2);
});

test('test_tc_0349_n_counts_per_session_and_ok_false_is_kept', async () => {
  const spool = realSpool();
  const p = freshProvider(spool);
  spool.noteIdentity({ u: 'kid01', c: 'test-cohort' });
  deliver(p, { ok: false, tries: 1 });
  deliver(p, { ok: true }); // coach counter resets on success; spool n must not
  deliver(p, { ok: false });
  await spool.flush();
  const first = spool.currentSessionDir();
  const got = questEvents(first).map((e) => e.payload);
  assert.deepEqual(got.map((x) => x.n), [1, 2, 3]);
  assert.deepEqual(got.map((x) => x.ok), [false, true, false]);
  assert.equal(p.questAttempts, 1, 'coach counter still resets after success');

  // Same spool object, another learner signs in: the session rotates and n starts at 1 again.
  spool.noteIdentity({ u: 'kid02', c: 'test-cohort' });
  deliver(p, { ok: true });
  deliver(p, { ok: false });
  await spool.flush();
  const second = spool.currentSessionDir();
  assert.notEqual(second, first);
  assert.deepEqual(questEvents(second).map((e) => e.payload.n), [1, 2]);
  assert.equal(questEvents(first).length, 3, 'the earlier session keeps its own results');
});

test('test_tc_0350_payload_keeps_only_sanitized_fields', async () => {
  const long = 'x'.repeat(50);
  for (const raw of [
    Object.fromEntries([['ok', true], ...Array.from({ length: 20 }, (_, i) => [`k${i}`, long])]),
    // No ok among the 16 sanitized keys: adding ok must not push the result fields to 17.
    Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`k${i}`, long])),
  ]) {
    const spool = realSpool();
    deliver(freshProvider(spool), raw);
    await spool.flush();
    const [event] = questEvents(spool.currentSessionDir());
    const fields = Object.entries(event.payload).filter(([k]) => k !== 'n');
    assert.ok(fields.length <= 16, `result fields ${fields.length}`);
    assert.equal(typeof event.payload.ok, 'boolean');
    for (const [k, v] of fields) {
      if (typeof v === 'string') assert.ok(v.length <= 40);
      if (k !== 'ok') assert.ok(/^k\d+$/.test(k), `only sanitized fields: ${k}`);
    }
  }
});

test('test_tc_0351_coach_context_survives_missing_or_throwing_spool', () => {
  const none = freshProvider(undefined);
  deliver(none, { ok: true, score: 3 });
  assert.ok(none.pendingPageContext.startsWith('[게스트 결과] 성공'));

  const boom = freshProvider(realSpool());
  boom.spoolSink.recordQuestResult = () => { throw new Error('disk full'); };
  boom.spoolSink.recordWorkflow = () => { throw new Error('disk full'); };
  deliver(boom, { ok: false });
  assert.ok(boom.pendingPageContext.startsWith('[게스트 결과] 실패'));
});
