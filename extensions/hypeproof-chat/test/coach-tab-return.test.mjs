// REQ-STUDIO-COACH-TAB-RETURN: a closed "AI와 작업" tab in an otherwise empty window opens again.
//   node --experimental-strip-types --test test/coach-tab-return.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CoachTabReturn } from '../src/coachTabReturn.ts';

const world = (tabs) => {
  const w = { tabs, open: false, reopened: 0, queue: [] };
  w.back = new CoachTabReturn({ tabs: () => w.tabs, coachOpen: () => w.open, later: run => w.queue.push(run),
    reopen: async () => { w.reopened++; if (w.fails) throw Error('no profile'); } });
  w.settle = async () => { while (w.queue.length) w.queue.shift()(); await Promise.resolve(); };
  return w;
};

test('the last tab was the conversation: it opens again, once', async () => {
  const w = world(0); w.back.coachClosed(); w.back.tabsChanged(); await w.settle();
  assert.equal(w.reopened, 1);
  w.back.tabsChanged(); await w.settle(); assert.equal(w.reopened, 1);
});

test('another tab is still open: nothing happens until that one closes too', async () => {
  const w = world(1); w.back.coachClosed(); await w.settle(); assert.equal(w.reopened, 0);
  w.tabs = 0; w.back.tabsChanged(); await w.settle(); assert.equal(w.reopened, 1);
});

test('the conversation is on screen elsewhere, or came back by itself: nothing to do', async () => {
  const w = world(0); w.open = true; w.back.coachClosed(); await w.settle(); assert.equal(w.reopened, 0);
  w.open = false; w.back.tabsChanged(); await w.settle(); assert.equal(w.reopened, 0);
});

test('an empty window before any conversation was closed is left alone, and a failed reopen does not repeat', async () => {
  const w = world(0); w.back.tabsChanged(); await w.settle(); assert.equal(w.reopened, 0);
  w.fails = true; w.back.coachClosed(); await w.settle(); w.back.tabsChanged(); await w.settle(); assert.equal(w.reopened, 1);
});
