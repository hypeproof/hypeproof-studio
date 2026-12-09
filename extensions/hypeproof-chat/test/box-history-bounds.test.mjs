import test from 'node:test';
import assert from 'node:assert/strict';
import * as B from '../src/blockParams.ts';

const box = (padding) => ({ padding, border: 1, margin: 8, layout: 'block' });
const fullHistory = () => ({ past: Array.from({ length: 50 }, (_, i) => box(i)) });

test('test_tc_0399_box_edit_keeps_50_steps_and_drops_oldest', () => {
  assert.equal(B.BOX_HISTORY_MAX, 50);
  let h = { past: [] };
  for (let i = 0; i < 51; i++) h = B.boxEdit(h, box(i), box(i + 1));
  assert.equal(h.past.length, 50);
  assert.equal(h.past[0].padding, 1);
  assert.equal(h.past[49].padding, 50);
});

test('test_tc_0400_box_reset_caps_history_and_null_when_equal', () => {
  const h = fullHistory();
  const r = B.boxReset(h, box(60), box(5));
  assert.ok(r);
  assert.equal(r.history.past.length, 50);
  assert.equal(r.history.past[0].padding, 1);
  assert.equal(r.history.past[49].padding, 60);
  assert.deepEqual(r.values, box(5));
  assert.equal(B.boxReset(h, box(7), box(7)), null);
});

test('test_tc_0401_history_functions_do_not_mutate_input', () => {
  const h = fullHistory();
  const before = JSON.stringify(h);
  B.boxEdit(h, box(100), box(101));
  assert.equal(JSON.stringify(h), before);
  B.boxReset(h, box(100), box(5));
  assert.equal(JSON.stringify(h), before);
  B.boxUndo(h);
  assert.equal(JSON.stringify(h), before);
});

test('test_tc_0402_box_undo_returns_newest_first_then_null', () => {
  const A = box(3), Bv = box(4);
  let h = { past: [A, Bv] };
  const u1 = B.boxUndo(h);
  assert.deepEqual(u1.values, Bv);
  const u2 = B.boxUndo(u1.history);
  assert.deepEqual(u2.values, A);
  assert.equal(B.boxUndo(u2.history), null);
});
