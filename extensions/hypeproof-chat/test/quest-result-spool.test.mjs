// hp:result -> session spool (REQ-0308..0311): the real ChatPanelProvider.attachQuestResult, bundled with esbuild.
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const bundle = await build({
  entryPoints: [fileURLToPath(new URL('../src/chatPanelProvider.ts', import.meta.url))],
  bundle: true, platform: 'node', format: 'cjs', external: ['vscode'], write: false, logLevel: 'silent',
});
const mod = { exports: {} };
vm.runInNewContext(bundle.outputFiles[0].text, {
  module: mod, exports: mod.exports, require: (id) => (id === 'vscode' ? {} : require(id)),
  console, Buffer, process, setTimeout, clearTimeout, setInterval, clearInterval, URL, AbortSignal, TextEncoder, TextDecoder,
});

function freshProvider(spool) {
  const p = Object.create(mod.exports.ChatPanelProvider.prototype);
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
function fakeSpool() {
  const events = [];
  return { events, recordWorkflow: (e) => { events.push(e); } };
}
const quest = (spool) => spool.events.filter((e) => e.event === 'quest_result');

test('test_tc_0348_each_result_writes_one_quest_result_event', () => {
  const spool = fakeSpool();
  const p = freshProvider(spool);
  p.attachQuestResult({ ok: true });
  assert.equal(quest(spool).length, 1);
  p.attachQuestResult({ ok: true });
  assert.equal(quest(spool).length, 2);
});

test('test_tc_0349_n_counts_per_session_and_ok_false_is_kept', () => {
  const spool = fakeSpool();
  const p = freshProvider(spool);
  p.attachQuestResult({ ok: false });
  p.attachQuestResult({ ok: true }); // coach counter resets on success; spool n must not
  p.attachQuestResult({ ok: false });
  const got = quest(spool).map((e) => e.payload);
  assert.deepEqual(got.map((x) => x.n), [1, 2, 3]);
  assert.deepEqual(got.map((x) => x.ok), [false, true, false]);

  const other = fakeSpool();
  p.spoolSink = other; // a new session counts from 1 again
  p.attachQuestResult({ ok: true });
  assert.equal(quest(other)[0].payload.n, 1);
});

test('test_tc_0350_payload_keeps_only_sanitized_fields', async () => {
  const { sanitizeQuestResult } = mod.exports.__sanitize ?? await loadSanitize();
  const raw = { ok: true };
  for (let i = 0; i < 20; i++) raw['k' + i] = 'x'.repeat(50);
  const spool = fakeSpool();
  const p = freshProvider(spool);
  p.attachQuestResult(sanitizeQuestResult(raw));
  const payload = quest(spool)[0].payload;
  const fields = Object.entries(payload).filter(([k]) => k !== 'n');
  assert.ok(fields.length <= 16);
  for (const [, v] of fields) if (typeof v === 'string') assert.ok(v.length <= 40);
});

async function loadSanitize() {
  const b = await build({
    entryPoints: [fileURLToPath(new URL('../src/questResultHelpers.ts', import.meta.url))],
    bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent',
  });
  const m = { exports: {} };
  vm.runInNewContext(b.outputFiles[0].text, { module: m, exports: m.exports, require });
  return m.exports;
}

test('test_tc_0351_coach_context_survives_missing_or_throwing_spool', () => {
  const none = freshProvider(undefined);
  none.attachQuestResult({ ok: true, score: 3 });
  assert.ok(none.pendingPageContext.startsWith('[게스트 결과] 성공'));

  const boom = freshProvider({ recordWorkflow: () => { throw new Error('disk full'); } });
  boom.attachQuestResult({ ok: false });
  assert.ok(boom.pendingPageContext.startsWith('[게스트 결과] 실패'));
});
