// A thinking row that never got its end (a child's seat is not sent the thought, so none comes) is stored the way the
// screen showed it: done after a turn that ended well. Before, reopening the conversation showed "응답 준비 중단" in red
// above a complete answer. A stopped or failed turn still stores it as an error.
// Run: node --experimental-strip-types test/thinking-stored-outcome.smoke.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { build } from 'esbuild';
import { emptyTimeline, timelineStart, timelineDelta, timelineTool } from '../src/chatTimeline.ts';

const require = createRequire(import.meta.url), file = new URL('../src/chatPanelProvider.ts', import.meta.url).pathname;
const bundle = await build({ entryPoints: [file], bundle: true, platform: 'node', format: 'cjs', external: ['vscode'], write: false, logLevel: 'error' });
const module = { exports: {} };
vm.runInNewContext(bundle.outputFiles[0].text, { module, exports: module.exports, require: id => id === 'vscode' ? {} : require(id), console, Buffer, process, setTimeout, clearTimeout, AbortSignal, URL, TextEncoder, TextDecoder });
const proto = module.exports.ChatPanelProvider.prototype;

function finished(outcome) {
  let t = timelineStart(emptyTimeline(), 'answer', 1000);
  t = timelineTool(t, { id: 'think-0', icon: '', label: '응답 준비 중 · 120 토큰', state: 'running', at: 1000 }, 1000);
  t = timelineTool(t, { id: 'toolu_1', icon: '', label: '파일 고치기', state: 'running', at: 2000 }, 2000);
  t = timelineDelta(t, '점프를 더 높게 바꿨어요.', 3000);
  const host = Object.assign(Object.create(proto), { turnTimelines: new Map([['turn', t]]) });
  const items = host.finishTurnItems('turn', 'answer', '점프를 더 높게 바꿨어요.', [], '코치', outcome), of = id => items.find(m => m.id.startsWith(id)).tool;
  assert.equal(items.at(-1).content, '점프를 더 높게 바꿨어요.');
  assert.ok(!items.some(m => m.stopped || m.elapsedTurn), 'nothing else of the stored turn changes');
  return [of('think-0').state, of('toolu_1').state];
}
assert.deepEqual(finished('done'), ['done', 'running'], 'only the thinking row is closed');
assert.deepEqual(finished(undefined), ['error', 'running'], 'a stopped or failed turn keeps the red row');
// The one place that stores a turn that ran to its end says so, and not when the turn ended in an error.
assert.match(readFileSync(file, 'utf8'), /effectiveCoachName,\n\s*\(spoolStatus as "ok" \| "error"\) === "error" \? undefined : "done",\n\s*\);\n\s*await this\.appendHistory\(\[userLine\(historyText\), \.\.\.finishedItems\]\);/);
console.log('ok the stored thinking row follows the end of the turn');
