// REQ-STUDIO-PAGE-REOPEN — a second provider over the same window storage and task files stands for Studio opened again.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createTaskHarness } from './task-workspace-harness.mjs';

const PAGE = '<!doctype html><title>my game</title>';
const KEY = 'hps.pageCards.v1';

const token = (u) => `${Buffer.from(JSON.stringify({ c: 'class-1', u })).toString('base64url')}.signature`;
const settle = () => new Promise((r) => setTimeout(r, 25));

async function setup(run) {
  const root = await mkdtemp(join(tmpdir(), 'page-card-reopen-'));
  try {
    const work = join(root, 'work');
    await mkdir(work);
    const state = new Map();
    const open = async ({ activity, person = 'learner-a' } = {}) => {
      let f;
      f = await createTaskHarness(root, (m) => {
        if (m.type === 'activityFreeze' && m.nonce) void f.handle(f.scoped({ type: 'saveActivityDraft', nonce: m.nonce, draft: { text: '', images: [], queued: null } }));
      }, { workspaceState: state });
      if (activity) f.h.pageCardScope = () => activity;
      f.connections.token = async () => person && token(person);
      const shown = [];
      f.h.resolveCoachCwd = () => work;
      f.h.preview = { show: async (html) => { shown.push(html); }, watchForReload: () => {} };
      const cards = async () => { f.h.postPageCards(); await settle(); return f.posts.filter((m) => m.type === 'pageCardsState').at(-1).cards; };
      const turn = async (id, files) => {
        const point = await f.h.beginTurnRestore(id);
        for (const [name, text] of Object.entries(files)) await writeFile(join(work, name), text);
        await f.h.endTurnRestore(point, id, `msg-${id}`);
        await settle();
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
  assert.ok(!stored.includes('learner-a') && !stored.includes(token('learner-a')), 'the person is a digest only');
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
  assert.deepEqual(await (await open({ activity: 'another-activity' })).cards(), []);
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

test('a shared computer: the next learner is not offered the page, the first one still is', () => setup(async ({ state, open }) => {
  await (await open()).turn('t1', { 'index.html': PAGE });
  const next = await open({ person: 'learner-b' });
  assert.deepEqual(await next.cards(), []);
  await next.f.handle(next.f.scoped({ type: 'pageCardOpen', turnId: 't1', path: 'index.html' }));
  assert.deepEqual(next.shown, [], 'nor by asking for it');
  assert.deepEqual(await (await open({ person: null })).cards(), [], 'nobody signed in');
  assert.deepEqual((await (await open()).cards()).map((c) => c.turnId), ['t1'], 'the same person again');
  assert.equal(state.get(KEY).length, 1);
}));

test('leaving the seat takes the page away at once', () => setup(async ({ open }) => {
  const f = await open();
  await f.turn('t1', { 'index.html': PAGE });
  assert.equal((await f.cards()).length, 1);
  await f.f.connections.disconnect();
  assert.deepEqual(await f.cards(), []);
}));

test('clearing the conversation or deleting the task takes the page away for good; the file stays', () => setup(async ({ work, state, open }) => {
  const f = await open();
  await f.turn('t1', { 'index.html': PAGE });
  Object.assign(f.f.h, { hasActiveStream: () => false, historyKey: () => 'history', turnRequestScope: () => 'scope', aiDisclosure: { noticeForHistoryClear: () => '' } });
  f.f.vscode.window.showWarningMessage = async () => '대화 지우기';
  await f.f.h.clearHistory();
  assert.deepEqual(await f.cards(), []);
  assert.equal(state.get(KEY).length, 0);
  assert.deepEqual(await (await open()).cards(), []);
  assert.equal(await readFile(join(work, 'index.html'), 'utf8'), PAGE);

  await f.turn('t2', { 'index.html': `${PAGE}2` });
  assert.equal(state.get(KEY).length, 1);
  await f.f.handle(f.f.scoped({ type: 'taskDelete', id: f.f.store.getView().activeTaskId, requestId: 'r-1' }));
  assert.equal(f.f.posts.findLast((m) => m.type === 'taskDeleteResult').deleted, true, JSON.stringify(f.f.posts.filter((m) => m.type === 'taskWorkspaceError')));
  assert.equal(state.get(KEY).length, 0);
}));

test('a page changed outside Studio opens as it is now', () => setup(async ({ work, open }) => {
  await (await open()).turn('t1', { 'index.html': PAGE });
  await writeFile(join(work, 'index.html'), '<title>changed</title>');
  const after = await open();
  assert.equal((await after.cards()).length, 1);
  await after.f.handle(after.f.scoped({ type: 'pageCardOpen', turnId: 't1', path: 'index.html' }));
  assert.deepEqual(after.shown, ['<title>changed</title>']);
}));
