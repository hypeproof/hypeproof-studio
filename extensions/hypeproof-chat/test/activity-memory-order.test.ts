// REQ-0624: memory entries with the same modified time are listed by name; grouping tool steps does not change this.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ActivityMemory, MEMORY_FOLDER } from '../src/activityMemory.ts';

// TC-0683
test('test_tc_0683_memory_entries_with_the_same_modified_time_are_listed_by_name', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'memory-order-'));
  try {
    const dir = path.join(root, ...MEMORY_FOLDER);
    fs.mkdirSync(dir, { recursive: true });
    const when = new Date('2026-12-01T00:00:00Z');
    // Written in the order B2, A2: the listing must not follow the write order.
    for (const name of ['B2.md', 'A2.md']) { fs.writeFileSync(path.join(dir, name), `기억 ${name}`); fs.utimesSync(path.join(dir, name), when, when); }
    const listing = await new ActivityMemory(root).list();
    assert.deepEqual(listing.entries.map(e => e.name), ['A2.md', 'B2.md']);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// TC-0818
test('test_tc_0772_same_modified_time_b2_then_a2_is_listed_a2_b2', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'memory-order-'));
  try {
    const dir = path.join(root, ...MEMORY_FOLDER);
    fs.mkdirSync(dir, { recursive: true });
    const when = new Date('2026-12-02T00:00:00Z');
    for (const name of ['B2.md', 'A2.md']) { fs.writeFileSync(path.join(dir, name), `기억 ${name}`); fs.utimesSync(path.join(dir, name), when, when); }
    const listing = await new ActivityMemory(root).list();
    assert.deepEqual(listing.entries.map(e => e.name), ['A2.md', 'B2.md'], 'the same time is listed by name, not by write order');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// Equal modified times retain the existing ascending name order, newer entries come first.
test('test_tc_1090_memory_list_orders_b2_a2_c1_by_time_then_name', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'memory-order-'));
  try {
    const dir = path.join(root, ...MEMORY_FOLDER);
    fs.mkdirSync(dir, { recursive: true });
    for (const [name, time] of [['B2.md', 2000], ['A2.md', 2000], ['C1.md', 1000]] as const) {
      const file = path.join(dir, name);
      fs.writeFileSync(file, `기억 ${name}`);
      fs.utimesSync(file, new Date(time), new Date(time));
    }
    const listing = await new ActivityMemory(root).list();
    assert.deepEqual(listing.entries.map(e => e.name), ['A2.md', 'B2.md', 'C1.md']);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// REQ-1133: use the public list path with the requirement's exact timestamps.
test('test_tc_1178_memory_list_orders_c2_a2_b2_by_time_then_name', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'memory-order-'));
  try {
    const dir = path.join(root, ...MEMORY_FOLDER);
    fs.mkdirSync(dir, { recursive: true });
    for (const [name, time] of [['B2.md', 100], ['A2.md', 100], ['C2.md', 200]] as const) {
      const file = path.join(dir, name);
      fs.writeFileSync(file, `기억 ${name}`);
      fs.utimesSync(file, new Date(time), new Date(time));
    }
    const listing = await new ActivityMemory(root).list();
    assert.deepEqual(listing.entries.map(e => e.name), ['C2.md', 'A2.md', 'B2.md']);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
