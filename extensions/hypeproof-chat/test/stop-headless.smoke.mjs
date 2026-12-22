import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { stopHeadless } from './lib/stop-headless.mjs';

function browser() {
  return Object.assign(new EventEmitter(), {
    pid: 1, exitCode: null, signalCode: null, signals: [],
    kill(signal) { this.signals.push(signal); return true; },
  });
}

const slow = browser();
let cleaned = false;
const stopping = stopHeadless(slow).then(() => { cleaned = true; });
await new Promise(resolve => setTimeout(resolve, 400));
assert.equal(cleaned, false, 'a profile must survive a browser that exits after 300 ms');
slow.emit('exit', 0);
await stopping;
assert.equal(cleaned, true);
assert.deepEqual(slow.signals, ['SIGTERM']);

for (const status of [{ exitCode: 0 }, { signalCode: 'SIGTERM' }, { pid: undefined }]) {
  const done = Object.assign(browser(), status);
  await stopHeadless(done);
  assert.deepEqual(done.signals, []);
}
const stuck = browser();
stuck.kill = function(signal) {
  this.signals.push(signal);
  if (signal === 'SIGKILL') this.emit('exit', null, signal);
};
await stopHeadless(stuck, 15);
assert.deepEqual(stuck.signals, ['SIGTERM', 'SIGKILL']);

const silent = browser();
await assert.rejects(stopHeadless(silent, 15, 15), /Keeping its profile/);
const broken = browser();
broken.kill = function() { this.emit('error', new Error('signal failed')); };
await assert.rejects(stopHeadless(broken), /signal failed/);
for (const child of [slow, stuck, silent, broken]) {
  assert.equal(child.listenerCount('error') + child.listenerCount('exit'), 0);
}
console.log('stop-headless.smoke: ok');
