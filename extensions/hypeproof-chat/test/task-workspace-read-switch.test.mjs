// task-workspace-read-switch: the production TaskWorkspace reading task B while owner task A runs.
// The switch to B must wait for a quiet end of A's run; A's unread failure notice is never skipped.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { MessageChannel } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { build } from 'esbuild';
const require = createRequire(import.meta.url), extension = fileURLToPath(new URL('..', import.meta.url));
const web = await build({ entryPoints: [join(extension, 'test/task-workspace-read-switch-screen.tsx')], bundle: true, platform: 'node', format: 'cjs', write: false,
  alias: { react: join(extension, 'webview-ui/node_modules/react'), 'react-dom': join(extension, 'webview-ui/node_modules/react-dom') },
  loader: { '.css': 'empty', '.svg': 'empty' }, jsx: 'automatic', external: ['vscode'] });
globalThis.window = { acquireVsCodeApi: () => ({ postMessage: message => globalThis.screenPosts.push(message), getState() {}, setState() {} }) };
globalThis.screenPosts = [];
const channels = new Set();
after(() => { for (const channel of channels) { channel.port1.close(); channel.port2.close(); } channels.clear(); });
class ScreenMessageChannel extends MessageChannel { constructor() { super(); channels.add(this); } }
const module = { exports: {} };
new Function('module', 'exports', 'require', 'MessageChannel', web.outputFiles[0].text)(module, module.exports, require, ScreenMessageChannel);

const selects = () => globalThis.screenPosts.filter(m => m.type === 'taskSelect');
async function reading(t, state) {
  globalThis.screenPosts = [];
  const screen = await module.exports.mountWorkspace(state);
  t.after(() => screen.close());
  await screen.openRead();
  assert.ok(screen.all('.tw-conversation').some(el => /분수 질문/.test(el.textContent)), 'B is shown read-only');
  assert.equal(selects().length, 0, 'nothing is selected while A still runs');
  return screen;
}
const dismiss = screen => screen.all('button').find(el => el.textContent === '알림 닫기');
const notice = screen => screen.all('[role="alert"]').some(el => /연결이 끊겼어요/.test(el.textContent));

// TC-0912
test('tc_0912 task-workspace-read-switch an ended-with-error run posts no taskSelect and keeps the error notice', async t => {
  const screen = await reading(t, { busy: true, runState: 'running', error: null });
  await screen.set({ busy: false, runState: 'error', error: '연결이 끊겼어요' });
  await screen.set({ busy: false, runState: 'error', error: '연결이 끊겼어요' });
  assert.equal(selects().length, 0);
  assert.ok(notice(screen), 'the failure notice stays visible');
  assert.ok(dismiss(screen), 'the notice can be dismissed');
  // A direct click in the list stays possible while the notice is up and posts its own selection.
  const row = screen.all('.tw-task').find(el => el.querySelector('#tw-task-meta-t2'));
  assert.equal(row.hasAttribute('disabled'), false);
  await screen.click(row);
  assert.deepEqual(selects().map(m => m.id), ['t2']);
});

// TC-0913
test('tc_0913 task-workspace-read-switch a run that ends without error posts one taskSelect for B', async t => {
  const screen = await reading(t, { busy: true, runState: 'running', error: null });
  await screen.set({ busy: true, runState: 'approval' });
  await screen.set({ busy: false, runState: 'done' });
  await screen.set({ busy: false, runState: 'done' });
  assert.deepEqual(selects().map(m => m.id), ['t2']);
});

// TC-0914
test('tc_0914 task-workspace-read-switch dismissing the error notice posts one taskSelect for B', async t => {
  const screen = await reading(t, { busy: true, runState: 'running', error: null });
  await screen.set({ busy: false, runState: 'error', error: '연결이 끊겼어요' });
  assert.equal(selects().length, 0);
  await screen.click(dismiss(screen));
  assert.deepEqual(selects().map(m => m.id), ['t2']);
  assert.equal(notice(screen), false);
  await screen.set({ busy: false, runState: 'error' });
  assert.deepEqual(selects().map(m => m.id), ['t2'], 'no second selection');
});
