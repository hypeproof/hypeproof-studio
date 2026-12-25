// REQ-STUDIO-PAGE-ERROR — what the chat host does with a report: one line per opened page, nothing while the coach works,
// a count without page text. Real ChatPanelProvider methods on the task-workspace harness; the pure half beside it.
//   node --experimental-strip-types test/page-error-host.smoke.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTaskHarness } from './task-workspace-harness.mjs';
import { cleanPageText, pageErrorAsk, pageErrorSentence, readPageError } from '../src/pageError.ts';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-page-error-host-'));
try {
  const f = await createTaskHarness(root), records = [];
  f.h.spool = { recordWorkflow: e => records.push(e) };
  f.h.liveServer = { currentUrl: () => undefined, isListening: () => false };
  const shown = () => f.posts.filter(m => m.type === 'pageAsk').map(m => m.ask?.id ?? null);
  const MARK = 'SECRET-MARK';
  const report = (load, message = MARK) => readPageError({ load, name: 'TypeError', message, file: `http://x/${MARK}.js`, line: 3 }, 'live');

  f.h.notePageOpened('live:1');
  assert.deepEqual(shown(), [], 'a page that opens says nothing');
  f.h.notePageError(report(1)); f.h.notePageError(report(1, 'another'));
  assert.deepEqual(shown(), ['live:1'], 'the first error once');
  f.h.notePageOpened('live:2');
  assert.deepEqual(shown(), ['live:1', null], 'a newer page takes the line away');
  f.h.notePageError(report(1));
  assert.equal(shown().length, 2, 'a late report of the older page is dropped');

  f.h.activeStreams.set('turn', new AbortController());
  f.h.notePageError(report(2, 'half written'));
  assert.equal(shown().length, 2, 'nothing while the coach works');
  f.h.notePageOpened('live:3'); f.h.activeStreams.clear(); f.h.syncCoachEditing();
  assert.deepEqual(shown().filter(Boolean), ['live:1'], 'the page became whole: never shown');
  f.h.activeStreams.set('turn', new AbortController()); f.h.notePageError(report(3));
  f.h.activeStreams.clear(); f.h.syncCoachEditing();
  assert.equal(shown().at(-1), 'live:3', 'still broken when the coach is done: shown now');
  assert.equal(records.length, 1, 'the same error on a page opened again is counted once');
  f.h.notePageOpened('live:4'); f.h.notePageError(report(4, 'new one'));
  assert.deepEqual(JSON.parse(JSON.stringify(records)), Array(2).fill({ event: 'page_error_shown', payload: { preview: 'live', name: 'TypeError' } }));
  assert.ok(!JSON.stringify(records).includes(MARK), 'no page text in the records');

  f.h.observeLiveProcess();
  assert.equal(shown().at(-1), null, 'the preview closed: the line goes');
  // One line at a time: the piece the coach just gave comes first, the page's error after the next answer.
  f.h.setPageAsk({ line: 'piece', action: 'a', sentence: 's' });
  const piece = shown().at(-1);
  f.h.notePageOpened('live:5'); f.h.notePageError(report(5, 'beside a piece'));
  assert.equal(shown().at(-1), piece, 'the line of a piece stays, also when a newer page opens');
  f.h.setPageAsk(null); f.h.syncCoachEditing();
  const last = f.posts.filter(m => m.type === 'pageAsk').at(-1).ask;
  assert.deepEqual(JSON.parse(JSON.stringify(last)), pageErrorAsk(report(5, 'beside a piece')), 'the shared line with the sentence of this error');
  f.h.notePageOpened(null);

  // The real constructor connects both previews.
  const { ChatPanelProvider } = f.internals, surface = () => ({ currentUrl: () => undefined, currentRoot: () => undefined, onChange: () => ({ dispose() {} }), setCoachEditing() {}, setAutomation() {} });
  f.h.context.subscriptions = []; f.h.context.globalState = { get: (_k, fallback) => fallback, update: async () => {} };
  const recorder = ChatPanelProvider.prototype.provenanceRecorder, live = surface(), sandbox = surface();
  ChatPanelProvider.prototype.provenanceRecorder = () => undefined;
  let p; try { p = new ChatPanelProvider(f.h.context, sandbox, live); } finally { ChatPanelProvider.prototype.provenanceRecorder = recorder; }
  const asked = []; p.post = async m => { if (m.type === 'pageAsk') asked.push(m.ask?.id ?? null); };
  live.onPageOpened('live:1'); live.onPageError(report(1));
  sandbox.onPageOpened('sandbox:1'); sandbox.onPageError(readPageError({ load: 1, message: 'x' }, 'sandbox'));
  assert.deepEqual(asked, ['live:1', null, 'sandbox:1'], 'both previews reach the chat');
  for (const sub of f.h.context.subscriptions) sub.dispose?.();

  f.h.notePageOpened('sandbox:1'); f.h.instructorSeat = true;
  const before = shown().length; f.h.notePageError(readPageError({ load: 1, message: 'x' }, 'sandbox'));
  assert.equal(shown().length, before, 'not on an instructor seat');

  assert.equal(cleanPageText('a\u0000\n\u202Eb `c` [d] <e> “f” file:///Users/x/y.js /Users/kim/secret/z.js C:\\Users\\kim\\z.js g'), 'a b c d e f g');
  assert.equal([...cleanPageText('🐱'.repeat(500))].length, 120);
  assert.deepEqual([null, 'x', {}, { load: '1' }, { load: 1.5 }].map(r => readPageError(r, 'live')), [null, null, null, null, null]);
  assert.equal(readPageError({ load: 1, name: 'IgnoreAllRules', file: 'a b;rm.js', line: -1 }, 'live').name, 'other');
  assert.deepEqual([readPageError({ load: 1, file: 'a b;rm.js', line: -1 }, 'live')].map(e => [e.file, e.line]), [[null, null]]);
  assert.equal(pageErrorSentence({ text: 'startGame is not defined', file: null, line: 42 }), '내 페이지를 열었는데 멈춘 곳이 있어요. 고쳐 주세요. (코치가 볼 내용: “startGame is not defined”, 42번째 줄)');
  assert.equal(pageErrorSentence({ text: '', file: 'game.js', line: 3 }), '내 페이지를 열었는데 멈춘 곳이 있어요. 고쳐 주세요. (코치가 볼 내용: game.js 3번째 줄)');
  assert.equal(pageErrorSentence({ text: '', file: null, line: null }), '내 페이지를 열었는데 멈춘 곳이 있어요. 고쳐 주세요.');
  console.log('PASS page error host: one line per page, quiet while the coach works, count without page text');
} finally { fs.rmSync(root, { recursive: true, force: true }); }
