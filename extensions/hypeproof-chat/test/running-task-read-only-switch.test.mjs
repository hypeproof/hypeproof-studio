// running-task-read-only-switch: production App → taskSelect/sendMessage → real host and disk store.
// Only platform/profile/model transport boundaries are scripted; no replacement stream or persistence helpers.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { MessageChannel } from 'node:worker_threads';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { createRunningTaskHarness } from './running-task-harness.mjs';
const require = createRequire(import.meta.url), extension = fileURLToPath(new URL('..', import.meta.url));
const web = await build({ entryPoints: [join(extension, 'test/running-task-screen.tsx')], bundle: true, platform: 'node', format: 'cjs', write: false,
  alias: { react: join(extension, 'webview-ui/node_modules/react'), 'react-dom': join(extension, 'webview-ui/node_modules/react-dom') },
  loader: { '.css': 'empty', '.svg': 'empty' }, jsx: 'automatic', external: ['vscode'] });
globalThis.window = { acquireVsCodeApi: () => ({ postMessage: message => globalThis.taskScreenPosts.push(message), getState() {}, setState() {} }) };
globalThis.taskScreenPosts = [];
const module = { exports: {} };
// Bundled React's async act fallback leaves MessageChannel ports open after unmount.
// Keep real scheduling during every test, then release only this bundle's channels.
const channels = new Set();
after(() => {
  for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
  channels.clear();
});
class ScreenMessageChannel extends MessageChannel {
  constructor() { super(); channels.add(this); }
}
new Function('module', 'exports', 'require', 'MessageChannel', web.outputFiles[0].text)(module, module.exports, require, ScreenMessageChannel);
const profile = { profile_id: 'synthetic-personal', activity_kind: 'personal', coach_runtime: 'proxy', lesson: null, observation: null, rehearsal: null,
  welcome: { greeting_md: '안녕하세요' }, model_selection: null,
  ux: { coach: { naming_mode: 'fixed', fallback_name: 'HypeProof', naming_prompt_md: '', personality_prompt_md: '' }, suggestions: { initial: [], follow_up: [] },
    hints: { short_input: { enabled: false, min_chars: 0, message_md: '' }, roll_input_button: { enabled: false, label: '', probe_md: '' } }, retry_button: { enabled: false, show_counter: false } } };
const copy = value => JSON.parse(JSON.stringify(value));
const tick = () => new Promise(resolve => setTimeout(resolve, 5));
async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'running-task-read-only-switch-'));
  let transport, finish, starts = 0, cancellations = 0, screen;
  const incoming = [], requests = [], pending = new Set(), errors = [];
  const f = await createRunningTaskHarness(directory, m => incoming.push(m), { profile, runtime: async args => {
    starts++; transport = args;
    args.signal?.addEventListener('abort', () => { cancellations++; });
    await new Promise(resolve => { finish = resolve; });
    return { text: '가나다', toolUses: [] };
  } });
  const a = f.store.getView().activeTaskId;
  await f.store.rename(a, '실행 작업');
  await f.store.saveDraft(a, { text: '시작 질문', images: [], queued: null });
  await f.store.create('수학', { taskId: a, revision: f.store.getView().revision });
  const b = f.store.getView().activeTaskId;
  await f.store.append(b, [{ id: 'saved-question', role: 'user', content: '분수 질문', createdAt: 1 }, { id: 'saved-answer', role: 'assistant', content: '분모를 확인해요.', createdAt: 2 }]);
  await f.store.saveDraft(b, { text: '질문', images: [], queued: null });
  const originalB = copy(f.store.getTask(b));
  await f.store.select(a, { taskId: b, revision: f.store.getView().revision });
  globalThis.taskScreenPosts = [];
  screen = await module.exports.mountScreen();
  // The ready handshake is supplied by the fixture's profile boundary, just like postConfig in the existing task harness.
  globalThis.taskScreenPosts.length = 0;
  await f.h.postConfig(); await f.h.postHistory();
  async function pump() {
    for (let i = 0; i < 8; i++) {
      while (incoming.length) await screen.receive(incoming.shift());
      while (globalThis.taskScreenPosts.length) {
        const message = globalThis.taskScreenPosts.shift(); requests.push(copy(message));
        // Other product surfaces request optional data on mount; only this flow's real messages are needed here.
        if (!['sendMessage', 'retryMessage', 'taskSelect', 'taskCreate', 'saveActivityDraft', 'queueState'].includes(message.type)) continue;
        const work = f.handle(message).catch(e => errors.push(e)).finally(() => pending.delete(work)); pending.add(work);
      }
      await tick();
    }
    if (errors.length) throw errors.shift();
  }
  async function until(predicate, description) {
    for (let i = 0; i < 100; i++) { await pump(); if (predicate()) return; }
    assert.fail(`${description}; host events: ${JSON.stringify(f.posts.slice(-8))}`);
  }
  const row = id => screen.all('.tw-task').find(el => el.querySelector(`#tw-task-meta-${id}`));
  const select = async id => { await screen.click(row(id)); await pump(); };
  const sendButton = () => {
    // mini-dom splits selectors on whitespace, including spaces in attribute values.
    const buttons = screen.all('button').filter(el => el.getAttribute('aria-label') === '메시지 보내기');
    assert.equal(buttons.length, 1, 'exactly one visible send button');
    return buttons[0];
  };
  const newButton = () => screen.all('.tw-new')[0];
  const input = () => screen.all('textarea')[0];
  t.after(async () => {
    finish?.();
    try { await until(() => pending.size === 0, 'host requests settle'); }
    finally { await screen.close(); await rm(directory, { recursive: true, force: true }); }
  });
  await pump();
  assert.ok(sendButton() && !sendButton().hasAttribute('disabled'), 'valid stored A draft is sendable');
  await screen.click(sendButton()); await until(() => !!transport, 'the real send must enter the transport');
  transport.onDelta('가'); await pump();
  return { ...f, directory, a, b, originalB, screen, select, row, pump, until, sendButton, newButton, input, requests,
    counts: () => ({ starts, cancellations }), delta: async text => { transport.onDelta(text); await pump(); },
    end: async () => { finish(); await until(() => f.posts.some(p => p.type === 'streamEnd') && pending.size === 0, 'normal completion'); },
  };
}

// TC-0883
test('tc_0883 running-task-read-only-switch opens the saved title and conversation read-only', async t => {
  const f = await fixture(t); await f.select(f.b);
  assert.match(f.screen.title(), /수학/); assert.match(f.screen.text(), /분수 질문/);
  assert.doesNotMatch(f.screen.text(), /가/);
  assert.ok(f.input().hasAttribute('readonly') || f.input().hasAttribute('disabled'));
  assert.equal(f.input().value, '질문');
  assert.equal(f.screen.all('button').some(e => /수정/.test(e.textContent) && !e.hasAttribute('disabled')), false);
  assert.deepEqual(copy(f.store.getTask(f.b)), f.originalB);
});

// TC-0884
test('tc_0884 running-task-read-only-switch keeps the spinner on A until normal completion', async t => {
  const f = await fixture(t); await f.select(f.b);
  assert.equal(f.row(f.b).getAttribute('aria-current'), 'page');
  assert.equal(f.row(f.a).querySelectorAll('[data-running-task]').length, 1);
  assert.equal(f.row(f.b).querySelectorAll('[data-running-task]').length, 0);
  await f.end();
  assert.equal(f.screen.all('[data-running-task]').length, 0);
});

// TC-0885
test('tc_0885 running-task-read-only-switch blocks new work and button/Enter sends then restores them', async t => {
  const f = await fixture(t); await f.select(f.b);
  assert.equal(f.input().value, '질문');
  assert.ok(f.newButton().hasAttribute('disabled')); assert.ok(f.sendButton().hasAttribute('disabled'));
  const sent = f.requests.filter(m => m.type === 'sendMessage').length;
  await f.screen.click(f.sendButton()); await f.screen.click(f.newButton()); await f.screen.enter(f.input()); await f.pump();
  assert.equal(f.requests.filter(m => m.type === 'sendMessage').length, sent);
  assert.equal(f.requests.filter(m => m.type === 'taskCreate').length, 0);
  await f.end();
  await f.until(() => !f.newButton().hasAttribute('disabled') && !f.sendButton().hasAttribute('disabled'), 'B becomes editable after completion');
  assert.match(f.screen.title(), /수학/); assert.equal(f.input().value, '질문');
  assert.equal(f.input().hasAttribute('readonly') || f.input().hasAttribute('disabled'), false);
});

// TC-0915
test('tc_0915 running-task-read-only-switch sends one real taskSelect for B once A ends and B becomes editable', async t => {
  const f = await fixture(t); await f.select(f.b);
  const selects = () => f.requests.filter(m => m.type === 'taskSelect' && m.id === f.b).length;
  const before = selects();
  await f.pump();
  assert.equal(selects(), before, 'no automatic selection while A runs');
  await f.end();
  await f.until(() => !f.input().hasAttribute('readonly') && !f.input().hasAttribute('disabled'), 'B becomes editable');
  assert.equal(selects(), before + 1);
  assert.match(f.screen.title(), /수학/);
  assert.equal(f.store.getView().activeTaskId, f.b);
});

// TC-0887
test('tc_0887 running-task-read-only-switch uses a vscode stand-in with env.appName and handleSend sends nothing for B', async t => {
  const f = await fixture(t); await f.select(f.b); assert.match(f.screen.title(), /수학/);
  const count = f.store.getView().tasks.length;
  for (const taskId of [f.a, f.b]) {
    await f.handle({ type: 'taskCreate', activityId: f.activity.id, taskId });
    await f.handle({ type: 'sendMessage', activityId: f.activity.id, taskId, text: 'hi', history: [], userMessageId: `forbidden-${taskId}` });
  }
  assert.equal(f.store.getView().tasks.length, count);
  assert.deepEqual(f.counts(), { starts: 1, cancellations: 0 });
  assert.deepEqual(copy(f.store.getTask(f.b)), f.originalB);
});

// TC-0886
test('tc_0886 running-task-read-only-switch preserves the real host stream across B and back to A', async t => {
  const f = await fixture(t); assert.match(f.screen.text(), /가/);
  await f.select(f.b); assert.match(f.screen.title(), /수학/); assert.match(f.screen.text(), /분수 질문/);
  await f.delta('나'); assert.doesNotMatch(f.screen.text(), /가나/);
  await f.select(f.a); assert.match(f.screen.text(), /가나/);
  await f.delta('다'); assert.match(f.screen.text(), /가나다/);
  // Completion while reading B must still persist only to A.
  await f.select(f.b); await f.end();
  const disk = new f.store.constructor(f.directory, 'synthetic-personal-a');
  assert.equal(disk.getTask(f.a).messages.filter(m => m.role === 'assistant').at(-1)?.content, '가나다');
  // Reopen via the same store root used by the fixture, not merely a UI transcript.
  assert.deepEqual(copy(f.store.getTask(f.b)), f.originalB);
  assert.deepEqual(f.counts(), { starts: 1, cancellations: 0 });
  assert.equal(f.posts.filter(m => m.type === 'streamStart').length, 1);
  assert.equal(f.posts.filter(m => m.type === 'streamStopped').length, 0);
  assert.deepEqual(copy(disk.getTask(f.b)), f.originalB);
});

test('running-task-read-only-switch draft failure and repeated selection preserve the running answer and existing B', async t => {
  const f = await fixture(t), save = f.store.saveDraft.bind(f.store);
  f.store.saveDraft = async () => { throw Error('synthetic draft write failure'); };
  await f.handle(f.scoped({ type: 'saveActivityDraft', draft: { text: '보존할 초안', images: [], queued: null } }));
  assert.ok(f.posts.some(m => m.type === 'taskWorkspaceError' && m.draftSaveFailed));
  await f.select(f.b); await f.select(f.b); await f.delta('나'); await f.select(f.a);
  assert.match(f.screen.text(), /가나/); assert.deepEqual(f.counts(), { starts: 1, cancellations: 0 });
  assert.deepEqual(copy(f.store.getTask(f.b)), f.originalB);
  f.store.saveDraft = save;
  await f.select(f.b); await f.delta('다'); await f.end();
  assert.equal(f.store.getTask(f.a).messages.filter(m => m.role === 'assistant').at(-1)?.content, '가나다');
  assert.deepEqual(copy(f.store.getTask(f.b)), f.originalB);
});
