import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readdirSync, rmSync, symlinkSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename, dirname } from 'node:path';
import { createUpdateDownloadDir, isUpdateDownloadDir, removeUpdateDownloadDir, sweepUpdateDownloads, UPDATE_OWNER_FILE, ORPHAN_MIN_AGE_MS } from '../src/updateDownloads.ts';
import { StagedUpdate } from '../src/stagedUpdate.ts';

// #5430: update downloads in the OS temp folder. Disposable fixture folders stand in for it.
const root = mkdtempSync(join(tmpdir(), 'hps-downloads-'));
try {
  const tmp = join(root, 'T'); mkdirSync(tmp);
  const me = 'a'.repeat(64), other = 'b'.repeat(64);
  const now = Date.now();
  const age = (dir, ms) => { const t = new Date(now - ms); utimesSync(dir, t, t); };
  const old = ORPHAN_MIN_AGE_MS + 60_000;

  // ---- guard: only hps-update-* directly under the temp folder
  assert.equal(isUpdateDownloadDir(join(tmp, 'hps-update-1.0.0-abc'), tmp), true);
  assert.equal(isUpdateDownloadDir(join(tmp, 'other-1.0.0-abc'), tmp), false, 'other prefix');
  assert.equal(isUpdateDownloadDir(join(tmp, 'x', 'hps-update-1.0.0-abc'), tmp), false, 'nested');
  assert.equal(isUpdateDownloadDir(join(root, 'hps-update-1.0.0-abc'), tmp), false, 'outside the temp folder');
  assert.equal(isUpdateDownloadDir(tmp, tmp), false, 'the temp folder itself');
  const outside = join(root, 'hps-update-9.9.9-outside'); mkdirSync(outside);
  assert.equal(removeUpdateDownloadDir(outside, tmp), false); assert.ok(existsSync(outside), 'never removed outside the temp folder');
  console.log('PASS download folder guard');

  // ---- creation writes the owner mark
  const created = createUpdateDownloadDir(tmp, '1.0.0', me);
  assert.ok(isUpdateDownloadDir(created, tmp));
  assert.deepEqual(readdirSync(created), [UPDATE_OWNER_FILE]);
  rmSync(created, { recursive: true });
  console.log('PASS owner mark at creation');

  // ---- sweep: each protection condition, with a known answer
  const plant = (name, { mark, files = [], ms = old } = {}) => {
    const dir = join(tmp, name); mkdirSync(dir);
    if (mark) writeFileSync(join(dir, UPDATE_OWNER_FILE), mark);
    for (const f of files) writeFileSync(join(dir, f), '');
    age(dir, ms); return dir;
  };
  plant('hps-update-1.0.1-mine', { mark: me, files: ['install-on-quit.sh'] });            // removed: own, nothing points to it
  const waiting = plant('hps-update-1.0.2-waiting', { mark: me, files: ['install-on-quit.sh'] }); // kept: staged
  plant('hps-update-1.0.3-young', { mark: me, ms: 60_000 });                               // kept: may be in preparation
  plant('hps-update-1.0.4-other', { mark: other, files: ['install-on-quit.sh'] });          // kept: another app's
  plant('hps-update-1.0.5-legacy-mac', { files: ['install-on-quit.sh', 'install-when-idle.sh'] }); // kept: may be waiting
  plant('hps-update-1.0.6-legacy-win', { files: ['install-on-quit.ps1'] });                  // kept: may be waiting (Windows)
  plant('hps-update-1.0.7-remnant', { files: ['update.zip'] });                              // removed: never staged
  plant('unrelated-folder', { mark: me });                                                    // kept: not a download
  writeFileSync(join(tmp, 'hps-update-1.0.8.log'), 'log');                                    // kept: a file
  const target = join(root, 'link-target'); mkdirSync(target); writeFileSync(join(target, UPDATE_OWNER_FILE), me); age(target, old);
  // Windows without symlink rights cannot plant the link; the other cases still run.
  let linked = true;
  try { symlinkSync(target, join(tmp, 'hps-update-1.0.9-link'), 'dir'); } catch (e) { if (e.code !== 'EPERM') throw e; linked = false; } // kept: a symlink
  const removed = sweepUpdateDownloads({ tmp, keep: waiting, owner: me, now });
  assert.deepEqual(removed.sort(), ['hps-update-1.0.1-mine', 'hps-update-1.0.7-remnant']);
  assert.deepEqual(readdirSync(tmp).sort(), ['hps-update-1.0.2-waiting', 'hps-update-1.0.3-young', 'hps-update-1.0.4-other', 'hps-update-1.0.5-legacy-mac', 'hps-update-1.0.6-legacy-win', 'hps-update-1.0.8.log', ...(linked ? ['hps-update-1.0.9-link'] : []), 'unrelated-folder']);
  assert.ok(existsSync(join(target, UPDATE_OWNER_FILE)), 'a symlink target is never followed');
  console.log('PASS sweep removes only own orphans and unfinished downloads; keeps the waiting, young, foreign, legacy-staged, files and links');

  // ---- the reported case: the staged record is lost between two stagings of the same version
  const tmp2 = join(root, 'T2'); mkdirSync(tmp2);
  const record = new StagedUpdate(join(root, 'storage'));
  const stage = () => {
    const dir = createUpdateDownloadDir(tmp2, '2026.1228.0', me);
    const quit = join(dir, 'install-on-quit.sh'); writeFileSync(quit, '#!/bin/bash\n');
    const app = join(dir, 'HypeProof Studio.app'); mkdirSync(app);
    record.stage('darwin', quit, [app], '2026.1228.0'); return dir;
  };
  const first = stage(); age(first, old);
  rmSync(join(root, 'storage'), { recursive: true });                // review cleanup deleted the Dev state
  assert.equal(record.stagedVersion(), null);
  const second = stage();
  assert.equal(readdirSync(tmp2).length, 2, 'two downloads before the sweep');
  const keep = record.stagedScript() && dirname(record.stagedScript());
  assert.deepEqual(sweepUpdateDownloads({ tmp: tmp2, keep, owner: me, now }), [basename(first)]);
  assert.deepEqual(readdirSync(tmp2), [basename(second)], 'one download remains: the staged one');
  console.log('PASS lost record: the next start keeps only the staged download');
} finally { rmSync(root, { recursive: true, force: true }); }
