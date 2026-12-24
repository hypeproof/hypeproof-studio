// REQ-STUDIO-PAGE-REOPEN — a second provider over the same window storage and task files stands for Studio opened again.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createTaskHarness } from './task-workspace-harness.mjs';

const PAGE = '<!doctype html><title>my game</title>';
const KEY = 'hps.pageCards.v1';

async function setup(run) {
  const root = await mkdtemp(join(tmpdir(), 'page-card-reopen-'));
  try {
    const work = join(root, 'work');
    await mkdir(work);
    const state = new Map();
    const open = async (activity) => {
      const f = await createTaskHarness(root, () => {}, { workspaceState: state });
      if (activity) f.h.pageCardScope = () => activity;
      const shown = [];
      f.h.resolveCoachCwd = () => work;
      f.h.preview = { show: async (html) => { shown.push(html); }, watchForReload: () => {} };
      const cards = async () => { f.h.postPageCards(); return f.posts.filter((m) => m.type === 'pageCardsState').at(-1).cards; };
      const turn = async (id, files) => {
        const point = await f.h.beginTurnRestore(id);
        for (const [name, text] of Object.entries(files)) await writeFile(join(work, name), text);
        await f.h.endTurnRestore(point, id, `msg-${id}`);
      };
      return { f, shown, cards, turn };
    };
    await run({ root, work, state, open });
  } finally { await rm(root, { recursive: true, force: true }); }
}

test('opened again: the page made last is offered, opens on a press only, and is not doubled', () => setup(async ({ state, open }) => {
  const before = await open();
  await before.turn('t1', { 'first.html': PAGE });
  await before.turn('t2', { 'index.html': PAGE });
  const after = await open();
  assert.deepEqual(await after.cards(), [
    { turnId: 't1', anchorId: 'msg-t1', pages: [{ path: 'first.html', kind: 'added' }] },
    { turnId: 't2', anchorId: 'msg-t2', pages: [{ path: 'index.html', kind: 'added' }] },
  ]);
  assert.deepEqual(after.shown, [], 'nothing opens by itself');
  await after.f.handle(after.f.scoped({ type: 'pageCardOpen', turnId: 't2', path: 'index.html' }));
  assert.deepEqual(after.shown, [PAGE]);
  await after.turn('t3', { 'third.html': PAGE });
  assert.deepEqual((await after.cards()).map((c) => c.turnId), ['t1', 't2', 't3'], 'a new turn stays the newest');
  const stored = JSON.stringify(state.get(KEY));
  assert.ok(!stored.includes('my game') && !stored.includes('doctype'), 'no page content is stored');
}));

test('a new turn before the panel asks keeps the earlier pages older', () => setup(async ({ open }) => {
  await (await open()).turn('t1', { 'index.html': PAGE });
  const after = await open();
  await after.turn('t2', { 'second.html': PAGE });
  assert.deepEqual((await after.cards()).map((c) => c.turnId), ['t1', 't2']);
}));

test('a page of another activity, another folder or no turn is not offered', () => setup(async ({ root, work, open }) => {
  await writeFile(join(work, 'given.html'), PAGE);
  assert.deepEqual(await (await open()).cards(), [], 'a page that was only there');
  await (await open()).turn('t1', { 'index.html': PAGE });
  assert.deepEqual(await (await open('another-activity')).cards(), []);
  const teacher = await open();
  teacher.f.h._instructorMode = { isInstructor: true };
  assert.deepEqual(await teacher.cards(), [], 'the instructor surface has no page cards');
  const elsewhere = await open();
  const other = join(root, 'other');
  await mkdir(other); await writeFile(join(other, 'index.html'), PAGE);
  elsewhere.f.h.resolveCoachCwd = () => other;
  assert.deepEqual(await elsewhere.cards(), []);
  assert.equal((await (await open()).cards()).length, 1, 'the activity itself still has it');
}));

test('a page that is gone or became a link is not offered; an older one still is', () => setup(async ({ root, work, open }) => {
  const before = await open();
  await before.turn('t1', { 'first.html': PAGE });
  await before.turn('t2', { 'gone.html': PAGE });
  await before.turn('t3', { 'link.html': PAGE });
  await rm(join(work, 'gone.html'));
  await writeFile(join(root, 'outside.html'), PAGE);
  await rm(join(work, 'link.html')); await symlink(join(root, 'outside.html'), join(work, 'link.html'));
  assert.deepEqual((await (await open()).cards()).map((c) => c.turnId), ['t1']);
}));

test('the store keeps the last five of a task, and a damaged store offers nothing', () => setup(async ({ state, open }) => {
  const before = await open();
  for (let i = 1; i <= 7; i++) await before.turn(`t${i}`, { [`p${i}.html`]: PAGE });
  assert.deepEqual((await (await open()).cards()).map((c) => c.turnId), ['t3', 't4', 't5', 't6', 't7']);
  const good = state.get(KEY).at(-1);
  state.set(KEY, [null, { ...good, pages: [{ path: '../outside.html', kind: 'added' }] }, { ...good, pages: 'x' }]);
  assert.deepEqual(await (await open()).cards(), []);
  state.set(KEY, 'broken');
  assert.deepEqual(await (await open()).cards(), []);
}));
