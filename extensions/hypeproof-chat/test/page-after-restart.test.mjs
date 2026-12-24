// REQ-STUDIO-PAGE-WAY-BACK (#5108): after Studio is opened again, the page this learner made last is still offered and
// opens. The real provider twice on the same stored state; only VS Code APIs are fixtures.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createTaskHarness } from './task-workspace-harness.mjs';

const KEY = 'hps.pageCard.newest.v1';
/** One start of Studio in `root`, with what the last one stored. */
async function start(root, work, memory) {
  const f = await createTaskHarness(root), shown = [];
  f.h.resolveCoachCwd = () => work;
  f.h.preview = { show: async (html) => { shown.push(html); }, watchForReload() {} };
  if (memory !== undefined) await f.h.context.workspaceState.update(KEY, JSON.parse(JSON.stringify(memory)));
  const cards = async () => { await f.handle(f.scoped({ type: 'pageCardsRequest' })); return f.posts.filter((m) => m.type === 'pageCardsState').at(-1).cards; };
  const turn = async (id, files) => { const point = await f.h.beginTurnRestore(id); for (const [name, text] of Object.entries(files)) await writeFile(join(work, name), text); await f.h.endTurnRestore(point, id, `msg-${id}`); };
  return { f, shown, cards, turn, memory: () => f.h.context.workspaceState.get(KEY) };
}

test('the newest page is offered again after a restart, and only where it belongs', async () => {
  const root = await mkdtemp(join(tmpdir(), 'page-restart-')), work = join(root, 'work'), other = join(root, 'other');
  try {
    await mkdir(work); await mkdir(other); await writeFile(join(other, 'index.html'), 'somebody else');
    const first = await start(root, work);
    await writeFile(join(work, 'given.html'), 'a page that was there before');
    assert.deepEqual(await first.cards(), [], 'a page nobody made here is not offered');
    await first.turn('t1', { 'index.html': 'one' });
    await first.turn('t2', { 'about.html': 'about', 'index.html': 'two' });
    await first.turn('t3', { 'style.css': 'body{}' });
    const memory = first.memory();
    assert.equal(memory.length, 1, 'one page per task');
    assert.ok(!JSON.stringify(memory).includes('two'), 'names only, no content');

    const again = await start(root, work, memory);
    assert.deepEqual(await again.cards(), [{ turnId: 't2', anchorId: 'msg-t2', pages: [{ path: 'index.html', kind: 'changed' }] }]);
    await writeFile(join(work, 'index.html'), 'as it is now');
    await again.f.handle(again.f.scoped({ type: 'pageCardOpen', turnId: 't2', path: 'index.html' }));
    assert.deepEqual(again.shown, ['as it is now'], 'the press opens the file as it is now');
    await again.turn('t4', { 'index.html': 'four' });
    assert.deepEqual((await again.cards()).map((c) => c.turnId), ['t2', 't4'], 'a new page comes after it and is the newest');

    assert.deepEqual(await (await start(root, other, memory)).cards(), [], 'another folder: not offered');
    const elsewhere = await start(root, work, memory); elsewhere.f.h.pageCardScope = () => 'another-activity';
    assert.deepEqual(await elsewhere.cards(), [], 'another activity: not offered');
    const task = await start(root, work, memory); task.f.h.turnRestoreTaskKey = () => 'another-task';
    assert.deepEqual(await task.cards(), [], 'another task: not offered');
    for (const broken of ['x', [null, 3, { key: 1 }], { length: 1 }]) assert.deepEqual(await (await start(root, work, broken)).cards(), [], 'a broken memory offers nothing');
    await rm(join(work, 'index.html'));
    assert.deepEqual(await (await start(root, work, memory)).cards(), [], 'the page is gone: not offered');
    await symlink(join(other, 'index.html'), join(work, 'index.html'));
    assert.deepEqual(await (await start(root, work, memory)).cards(), [], 'a link to another folder: not offered');
  } finally { await rm(root, { recursive: true, force: true }); }
});
