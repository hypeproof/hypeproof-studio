// UX W12 (REQ-0619..0622) on the real webview path: the host's history / toolLog messages reach the App, the
// transcript draws one collapsible tool group per turn above the answer, and the shell row inside it copies
// the original command. The copy buttons' computed style is read in headless Chromium (TC-0680):
//   node scripts/run-tsx-tests.mjs tool-group
import { click, mountPoint } from './fixtures/mini-dom.mjs';
import assert from 'node:assert/strict';
import React from 'react';
import { createRoot } from 'react-dom/client';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { createRequire } from 'node:module';
import { TaskWorkspaceStore } from '../src/taskWorkspaceStore';
let App: any;
const posted: any[] = [];
(globalThis.window as any).acquireVsCodeApi = () => ({ postMessage: (m: any) => posted.push(m), getState() {}, setState() {} });
import { coachDegradedNotice, degradedLineId } from '../src/coachIdentity';
import { shellPresentation } from '../src/shellPresentation';
import { THEMES, KIND_CLASS } from './lib/vscode-default-themes.mjs';
import { findChromium, launch } from './lib/headless-chromium.mjs';
for (const name of ['Node', 'Element', 'HTMLElement']) (globalThis as any)[name] ??= (globalThis.window as any).Element;
const act = (React as any).act;
const settle = (fn: () => void) => act(async () => { fn(); await new Promise(r => setTimeout(r, 0)); });

const UX = { coach: { naming_mode: 'fixed', fallback_name: 'HypeProof', naming_prompt_md: '', personality_prompt_md: '' }, suggestions: { initial: [], follow_up: [] },
  hints: { short_input: { enabled: false, min_chars: 0, message_md: '' }, roll_input_button: { enabled: false, label: '', probe_md: '' } }, retry_button: { enabled: false, show_counter: false } };
const CONFIG = { model: 'claude-sonnet-5', hasToken: true, proxyUrl: 'http://localhost:8787', coach: { name: 'HypeProof', personality: '', configured: true },
  profile: { profile_id: 'p', activity_kind: 'personal', observation: null, lesson: null, rehearsal: null, welcome: { greeting_md: '안녕하세요' }, model_selection: null, ux: UX },
  activity: { id: 'p1', name: '내 작업', kind: 'personal', workspace: '/tmp/p', verified: true },
  taskWorkspace: { scope: 's', revision: 1, activeTaskId: 't1', tasks: [{ id: 't1', title: '반 소개 페이지', createdAt: 1, updatedAt: 1, messageCount: 0 }], sourceSelection: null } };

const step = (id: string, label: string, at: number, extra: Record<string, unknown> = {}) => ({ id, role: 'tool', content: '', createdAt: at, tool: { icon: '✍️', label, state: 'done', ...extra } });
const say = (id: string, content: string, at: number) => ({ id, role: 'assistant', content, createdAt: at });

type Clip = { written: string[] };
function stubClipboard(): Clip {
  const clip: Clip = { written: [] };
  Object.defineProperty(globalThis.navigator, 'clipboard', { configurable: true, value: { writeText: (s: string) => { clip.written.push(s); return Promise.resolve(); } } });
  return clip;
}

async function mount(messages: unknown[]) {
  const host: any = mountPoint(), root = createRoot(host);
  const hostMessage = (data: any) => act(async () => { (globalThis.window as any).dispatchEvent({ type: 'message', data, bubbles: false }); });
  await act(async () => root.render(<App />));
  await hostMessage({ type: 'config', config: CONFIG });
  await hostMessage({ type: 'history', messages });
  return { host, root, hostMessage };
}

// TC-0678
async function test_tc_0678_ten_step_turn_is_one_collapsed_group_with_one_copy() {
  {
    const steps = Array.from({ length: 10 }, (_, i) => step(`t${i}`, i < 7 ? `파일 고치기 page${i}.html` : `파일 읽기 page${i}.html`, 10 + i));
    const { host, root } = await mount([
      { id: 'u1', role: 'user', content: '페이지를 고쳐 줘', createdAt: 1 },
      say('a1', '먼저 살펴볼게요.', 2), ...steps.slice(0, 4),
      say('a2', '이어서 고칠게요.', 20), ...steps.slice(4, 7),
      say('a3', '마무리할게요.', 30), ...steps.slice(7),
      say('a4', '모두 고쳤어요.', 40),
    ]);
    const groups = host.querySelectorAll('details.hps-tool-group');
    assert.equal(groups.length, 1, 'one tool group for the whole turn');
    assert.ok(!groups[0].hasAttribute('open'), 'the group starts collapsed');
    const summaries = host.querySelectorAll('.hps-tool-group-summary');
    assert.equal(summaries.length, 1, 'one summary line');
    assert.match(summaries[0].textContent, /파일 7개 고침/);
    assert.equal(host.querySelectorAll('.hps-tool-group .hps-tool-log-line').length, 10, 'all ten steps are inside the group');
    assert.equal(host.querySelectorAll('.hps-tool-log-line').length, 10, 'no step stands outside the group');
    assert.equal(host.querySelectorAll('button.hps-copy-answer').length, 1, 'one turn copy action');
    const interim = host.querySelectorAll('.hps-msg-assistant').filter((m: any) => ['a1', 'a2', 'a3'].includes(m.getAttribute('data-message-id')));
    assert.equal(interim.length, 3, 'the interim sentences are still shown');
    for (const m of interim) assert.equal(m.querySelectorAll('button.hps-copy-answer').length, 0, 'an interim sentence has no copy button');
    const finalMessage = host.querySelector('[data-message-id="a4"]');
    assert.equal(finalMessage.querySelectorAll('button.hps-copy-answer').length, 1, 'the copy action belongs to the answer');
    await act(async () => root.unmount());
  }
  // TC-0678: a turn of one tool step gives the same result.
  {
    const { host, root } = await mount([
      { id: 'u1', role: 'user', content: '페이지를 고쳐 줘', createdAt: 1 },
      say('a1', '먼저 살펴볼게요.', 2), step('t0', '파일 고치기 index.html', 3), say('a2', '고쳤어요.', 4),
    ]);
    assert.equal(host.querySelectorAll('details.hps-tool-group').length, 1);
    assert.ok(!host.querySelector('details.hps-tool-group').hasAttribute('open'));
    assert.equal(host.querySelectorAll('.hps-tool-group-summary').length, 1);
    assert.match(host.querySelector('.hps-tool-group-summary').textContent, /파일 1개 고침/);
    assert.equal(host.querySelectorAll('button.hps-copy-answer').length, 1);
    assert.equal(host.querySelector('[data-message-id="a1"]').querySelectorAll('button.hps-copy-answer').length, 0);
    await act(async () => root.unmount());
  }
  // A turn with no tool step is drawn as before: no group, its answer keeps its copy button.
  {
    const { host, root } = await mount([{ id: 'u1', role: 'user', content: '안녕', createdAt: 1 }, say('a1', '안녕하세요.', 2)]);
    assert.equal(host.querySelectorAll('details.hps-tool-group').length, 0);
    assert.equal(host.querySelectorAll('button.hps-copy-answer').length, 1);
    await act(async () => root.unmount());
  }

}

// TC-0679
async function test_tc_0679_shell_step_shows_plain_line_before_command() {
  {
    const shell = shellPresentation('Bash', { description: '페이지가 열리는지 확인해요', command: 'npm run build' }, true)!;
    const { host, root } = await mount([
      { id: 'u1', role: 'user', content: '확인해 줘', createdAt: 1 },
      step('t2', '명령 실행', 3, { icon: '⌨️', shell }), say('a1', '확인했어요.', 4),
    ]);
    const group = host.querySelector('details.hps-tool-group');
    group.setAttribute('open', '');
    const row = group.querySelector('.hps-shell-row');
    assert.ok(row, 'the shell step is a row inside the group');
    const order = row.findAll((e: any) => e.matches('.hps-shell-purpose, pre')).map((e: any) => e.localName);
    assert.deepEqual(order, ['p', 'pre'], 'the plain-language line comes before the command');
    assert.equal(row.querySelector('.hps-shell-purpose').textContent, '페이지가 열리는지 확인해요');
    assert.match(row.querySelector('pre').textContent, /\$ npm run build/);
    await act(async () => root.unmount());
  }

}

// TC-0681
async function test_tc_0681_copy_gives_the_original_command() {
  {
    const cases: Array<[string, string]> = [
      ['echo a ⏎ b\n', 'echo a ⏎ b'],
      ['npm test\nnpm run build', 'npm test ⏎ npm run build'],
    ];
    for (const [command, shown] of cases) {
      const shell = shellPresentation('Bash', { description: '확인해요', command }, false)!;
      assert.equal(shell.command, shown, 'the display text marks a real line break and keeps a literal mark');
      const { host, root } = await mount([
        { id: 'u1', role: 'user', content: '확인해 줘', createdAt: 1 },
        step('t1', '명령 실행', 2, { icon: '⌨️', shell }), say('a1', '확인했어요.', 3),
      ]);
      assert.equal(host.querySelector('.hps-shell-row pre').textContent, `$ ${shown}`, 'the display keeps the line-break mark');
      const clip = stubClipboard();
      await act(async () => click(host.querySelector('.hps-shell-row button.hps-shell-copy')));
      assert.deepEqual(clip.written, [command], 'the clipboard holds the original command, never the display mark for a line break');
      await settle(() => {});
      await act(async () => root.unmount());
    }
  }
  // Saved in the task store, then the conversation is reopened (a new store reads the file): the copy is still the original.
  {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hps-tool-group-'));
    try {
      const commands = ['echo a ⏎ b\n', 'npm test\nnpm run build\n', 'npm run build'];
      const store = new TaskWorkspaceStore(dir, 'scope');
      await store.initialize();
      const taskId = store.getView().activeTaskId!;
      await store.append(taskId, [{ id: 'u1', role: 'user', content: '확인해 줘', createdAt: 1 } as any,
        ...commands.map((command, i) => step(`t${i}`, '명령 실행', 2 + i, { icon: '⌨️', shell: shellPresentation('Bash', { description: '확인해요', command }, false) }) as any),
        say('a1', '확인했어요.', 9) as any]);
      const reopened = new TaskWorkspaceStore(dir, 'scope');
      await reopened.initialize();
      const history = reopened.getHistory(taskId);
      assert.ok(history.every(m => !m.tool?.shell), 'the task file keeps the earlier schema: a stored shell step is a label');
      const { host, root } = await mount(history);
      host.querySelector('details.hps-tool-group').setAttribute('open', '');
      const rows = host.querySelectorAll('.hps-shell-row');
      assert.equal(rows.length, 3, 'every reopened shell step is a shell row');
      assert.deepEqual(rows.map((r: any) => r.querySelector('pre').textContent), ['$ echo a ⏎ b', '$ npm test ⏎ npm run build', '$ npm run build'], 'the display keeps the line-break mark');
      const clip = stubClipboard();
      for (const r of rows) { r.querySelector('details').setAttribute('open', ''); await act(async () => click(r.querySelector('button.hps-shell-copy'))); await settle(() => {}); }
      assert.deepEqual(clip.written, commands, 'after a reopen the clipboard holds the original commands: real and trailing line breaks, a literal mark untouched');
      await act(async () => root.unmount());
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
  // A conversation saved before the original was kept has only the drawn label: the row still opens and copies what it shows.
  {
    const { host, root } = await mount([{ id: 'u1', role: 'user', content: '확인해 줘', createdAt: 1 },
      step('t1', '확인해요\n$ npm test ⏎ npm run build', 2, { icon: '⌨️' }), say('a1', '확인했어요.', 3)]);
    host.querySelector('details.hps-tool-group').setAttribute('open', '');
    host.querySelector('.hps-shell-row details').setAttribute('open', '');
    assert.equal(host.querySelector('.hps-shell-row pre').textContent, '$ npm test ⏎ npm run build');
    const clip = stubClipboard();
    await act(async () => click(host.querySelector('.hps-shell-row button.hps-shell-copy')));
    assert.deepEqual(clip.written, ['npm test ⏎ npm run build'], 'an old label copies its displayed text; no original is invented');
    await settle(() => {});
    await act(async () => root.unmount());
  }
}
// TC-0813
async function test_tc_0766_ten_step_and_single_step_turns_show_one_collapsed_group_with_summary() {
  const steps = Array.from({ length: 10 }, (_, i) => step(`s${i}`, i < 7 ? `파일 고치기 page${i}.html` : `파일 읽기 page${i}.html`, 10 + i));
  const ten = await mount([
    { id: 'u1', role: 'user', content: '고쳐 줘', createdAt: 1 },
    step('pending-wait', '응답을 기다리고 있어요', 2),
    ...steps,
    step('memwrite-note', '기억에 남겼어요: 예시 페이지', 30),
    say('a1', '모두 고쳤어요.', 40),
  ]);
  assert.equal(ten.host.querySelectorAll('details.hps-tool-group').length, 1);
  assert.ok(!ten.host.querySelector('details.hps-tool-group').hasAttribute('open'), 'collapsed by default');
  assert.equal(ten.host.querySelector('.hps-tool-group-summary').textContent.trim(), '파일 7개 고침 · 파일 3개 확인');
  assert.deepEqual(ten.host.findAll((e: any) => e.matches('details.hps-tool-group, [data-message-id="a1"]')).map((e: any) => e.localName === 'details' ? 'group' : 'answer'), ['group', 'answer'], 'the group stands above the final answer');
  ten.host.querySelector('details.hps-tool-group').setAttribute('open', '');
  const labels = ten.host.querySelectorAll('.hps-tool-group .hps-tool-log-line').map((e: any) => e.textContent);
  assert.equal(labels.length, 10, 'ten steps in one group');
  assert.equal(ten.host.querySelectorAll('.hps-memory-write').length, 1, 'the memory notice remains rendered outside the tool group');
  assert.equal(ten.host.querySelectorAll('.hps-tool-group .hps-memory-write').length, 0, 'memory notices are not grouped tool steps');
  assert.ok(!ten.host.textContent.includes('응답을 기다리고 있어요'), 'completed waiting rows stay hidden');
  assert.deepEqual(labels.map((t: string) => /page(\d)/.exec(t)![1]), ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'], 'the original order');
  await act(async () => ten.root.unmount());
  const one = await mount([{ id: 'u1', role: 'user', content: '고쳐 줘', createdAt: 1 }, step('s0', '파일 고치기 index.html', 2), say('a1', '고쳤어요.', 3)]);
  assert.equal(one.host.querySelectorAll('details.hps-tool-group').length, 1);
  assert.ok(!one.host.querySelector('details.hps-tool-group').hasAttribute('open'));
  assert.equal(one.host.querySelector('.hps-tool-group-summary').textContent.trim(), '파일 1개 고침');
  one.host.querySelector('details.hps-tool-group').setAttribute('open', '');
  assert.match(one.host.querySelector('.hps-tool-group .hps-tool-log-line').textContent, /index.html/);
  await act(async () => one.root.unmount());
}

// TC-0814
// TC-1086
async function test_tc_0767_two_interim_sentences_and_final_answer_have_one_turn_copy() {
  const { host, root } = await mount([
    { id: 'u1', role: 'user', content: '고쳐 줘', createdAt: 1 },
    say('i1', '파일을 확인해요', 2), step('s0', '파일 읽기 a.html', 3), say('i2', '수정하고 있어요', 4), step('s1', '파일 고치기 a.html', 5), say('f1', '완료했어요', 6),
  ]);
  const copies = ['i1', 'i2', 'f1'].map(id => host.querySelector(`[data-message-id="${id}"]`).querySelectorAll('button.hps-copy-answer').length);
  assert.deepEqual(copies, [0, 0, 1]);
  assert.equal(host.querySelectorAll('button.hps-copy-answer').length, 1);
  assert.ok(host.querySelector('[data-message-id="f1"]').textContent.includes('완료했어요'));
  assert.match(host.querySelector('[data-message-id="i1"]').textContent, /파일을 확인해요/, 'interim sentences are kept');
  assert.match(host.querySelector('[data-message-id="i2"]').textContent, /수정하고 있어요/);
  await act(async () => root.unmount());
  await assertLiveUpdatesAndRetries();
}

// Drive Send, host tool updates, Stop / retry and attempt navigation through the real App.
async function assertLiveUpdatesAndRetries() {
  for (const ending of ['error', 'stopped']) {
    const { host, root, hostMessage } = await mount([]);
    const config = { ...CONFIG, profile: { ...CONFIG.profile, ux: { ...UX, retry_button: { enabled: true, show_counter: false } } } };
    await hostMessage({ type: 'config', config });
    await act(async () => {
      const input = host.querySelector('footer textarea');
      input.value = '파일을 확인해 줘';
      input.dispatchEvent({ type: 'input', bubbles: true, cancelable: true, preventDefault() {}, stopPropagation() {} });
    });
    await act(async () => click(host.querySelector('.hps-btn-send')));
    const sent = posted.filter(m => m.type === 'sendMessage').at(-1);
    assert.equal(sent.text, '파일을 확인해 줘');
    await hostMessage({ type: 'streamStart', streamId: 'live-1', messageId: 'live-a1', userMessageId: sent.userMessageId });
    await hostMessage({ type: 'streamChunk', streamId: 'live-1', delta: '먼저 확인해요.' });
    const tool = (id: string, state: string) => hostMessage({ type: 'toolLog', streamId: 'live-1', id, icon: '', label: `파일 읽기 ${id}.txt`, state });
    await tool('first', 'running');
    await hostMessage({ type: 'streamChunk', streamId: 'live-1', delta: '다음 파일을 확인해요.' });
    await tool('second', 'running');
    for (const state of ['done', 'done', 'error', 'error']) await tool('first', state);
    await tool('second', 'done');
    assert.equal(host.querySelectorAll('details.hps-tool-group').length, 1, 'duplicate completions and errors keep one group');
    const labels = () => host.querySelectorAll('.hps-tool-group .hps-tool-log-line').map((e: any) => e.textContent);
    assert.equal(labels().length, 2, 'updates replace steps instead of duplicating them');
    assert.match(labels()[0], /first.txt/); assert.match(labels()[1], /second.txt/);
    assert.equal(host.querySelectorAll('button.hps-copy-answer').length, 0, 'interim text has no copy while tools run');
    await hostMessage({ type: 'streamChunk', streamId: 'live-1', delta: '첫 시도의 답이에요.' });
    if (ending === 'stopped') {
      await act(async () => click(host.querySelector('.hps-btn-stop')));
      assert.equal(posted.filter(m => m.type === 'cancelStream').at(-1).streamId, 'live-1');
      await hostMessage({ type: 'streamStopped', streamId: 'live-1' });
      await act(async () => click(host.findAll((e: any) => e.localName === 'button' && e.getAttribute('aria-label') === '답변 다시 받기')[0]));
    } else {
      await hostMessage({ type: 'streamError', streamId: 'live-1', error: '연결이 끊겼어요', retry: true });
      await act(async () => click(host.querySelector('.hps-error-banner-retry')));
    }
    const retry = posted.filter(m => m.type === 'retryMessage').at(-1);
    assert.ok(retry && retry.userMessageId !== sent.userMessageId, 'retry creates a separate attempt');
    await hostMessage({ type: 'streamStart', streamId: 'live-2', messageId: 'live-a2', userMessageId: retry.userMessageId });
    await hostMessage({ type: 'toolLog', streamId: 'live-2', id: 'retry-step', icon: '', label: '파일 읽기 retry.txt', state: 'done' });
    await hostMessage({ type: 'streamChunk', streamId: 'live-2', delta: '새 시도의 답이에요.' });
    await hostMessage({ type: 'streamEnd', streamId: 'live-2' });
    assert.equal(host.querySelectorAll('details.hps-tool-group').length, 1, 'only the selected attempt is drawn');
    assert.equal(labels().length, 1); assert.match(labels()[0], /retry.txt/);
    assert.equal(host.querySelectorAll('button.hps-copy-answer').length, 1);
    await act(async () => click(host.findAll((e: any) => e.localName === 'button' && e.getAttribute('aria-label') === '이전 답변')[0]));
    const selection = posted.filter(m => m.type === 'selectAnswerAttempt').at(-1);
    assert.equal(selection.rootId, sent.userMessageId);
    assert.equal(selection.attemptId, sent.userMessageId);
    assert.equal(selection.choose, false, 'paging views the old attempt without choosing it');
    await hostMessage({ type: 'answerAttemptSelected', root: { id: selection.rootId, role: 'user', content: sent.text, createdAt: 1, visibleAttemptId: selection.attemptId } });
    assert.equal(host.querySelectorAll('details.hps-tool-group').length, 1);
    assert.equal(labels().length, 2, 'the previous attempt keeps its own two steps');
    assert.match(labels()[0], /first.txt/); assert.match(labels()[1], /second.txt/);
    assert.equal(host.querySelectorAll('button.hps-copy-answer').length, 1);
    assert.ok(host.textContent.includes('첫 시도의 답이에요.') && !host.textContent.includes('새 시도의 답이에요.'));
    await act(async () => root.unmount());
  }
}

// TC-0815
// TC-1088
// TC-1176
async function test_tc_0769_shell_row_shows_mark_and_copies_the_original_command() {
  const cases: Array<[string, string]> = [["echo ' ⏎ '\npwd\n", "echo ' ⏎ ' ⏎ pwd"], ['echo a ⏎ b\n', 'echo a ⏎ b'], ['npm test\nnpm run build', 'npm test ⏎ npm run build']];
  for (const [command, shown] of cases) {
    const shell = shellPresentation('Bash', { description: '현재 폴더 확인', command }, false)!;
    const { host, root } = await mount([{ id: 'u1', role: 'user', content: '확인해 줘', createdAt: 1 }, step('t1', '명령 실행', 2, { icon: '⌨️', shell }), say('a1', '확인했어요.', 3)]);
    host.querySelector('details.hps-tool-group').setAttribute('open', '');
    host.querySelector('.hps-shell-row details').setAttribute('open', '');
    const row = host.querySelector('.hps-shell-row');
    assert.deepEqual(row.findAll((e: any) => e.matches('.hps-shell-purpose, pre')).map((e: any) => e.localName), ['p', 'pre']);
    assert.equal(row.querySelector('.hps-shell-purpose').textContent, '현재 폴더 확인');
    assert.equal(row.querySelector('pre').textContent, `$ ${shown}`);
    const clip = stubClipboard();
    await act(async () => click(host.querySelector('.hps-shell-row button.hps-shell-copy')));
    assert.deepEqual(clip.written, [command], 'the copy keeps a literal mark and the real and trailing line breaks');
    await settle(() => {});
    await act(async () => root.unmount());
  }
}

// The real build in headless Chromium: open the finished group and the command; both copy buttons are
// drawn by computed style, and the command copy stays drawn once the pointer and focus have left the row.
// TC-0672
async function test_tc_0816_group_and_command_copy_buttons_stay_visible_by_computed_style() {
  const bin = findChromium();
  if (!bin) {
    if (process.env.FOCUS_REQUIRE_BROWSER) throw new Error('tool-group: no headless Chromium and FOCUS_REQUIRE_BROWSER=1');
    console.log('test_tc_0816_group_and_command_copy_buttons_stay_visible_by_computed_style: NOT RUN (no headless Chromium)');
    return false;
  }
  // The tsx runner bundles this file to CommonJS and runs it from the extension folder.
  const dir = path.join(process.cwd(), 'webview-ui') + path.sep;
  // Required at run time from the extension folder: the bundler cannot bundle esbuild itself.
  const { build } = createRequire(path.join(process.cwd(), 'package.json'))('esbuild');
  const out = await build({ entryPoints: [dir + 'src/main.tsx'], bundle: true, platform: 'browser', format: 'iife', outdir: 'group-style-assets', write: false, jsx: 'automatic',
    loader: { '.svg': 'dataurl', '.woff2': 'dataurl', '.woff': 'dataurl', '.ttf': 'dataurl', '.png': 'dataurl' }, logLevel: 'silent' });
  const css = out.outputFiles.find((f: any) => f.path.endsWith('.css'))!.text, js = out.outputFiles.find((f: any) => f.path.endsWith('.js'))!.text;
  const t = (THEMES as any)['Dark+'];
  const vars = Object.entries(t).filter(([k, v]) => typeof v === 'string' && !['kind', 'file'].includes(k)).map(([k, v]) => `--vscode-${k.replaceAll('.', '-')}:${v}`).join(';')
    + ';--vscode-font-size:13px;--vscode-font-family:-apple-system, "Apple SD Gothic Neo", sans-serif';
  const html = `<!doctype html><html lang="ko" style='${vars}'><head><meta charset="utf-8"><style>${css}</style></head><body class="${(KIND_CLASS as any)[t.kind]}"><div id="root"></div><script>window.acquireVsCodeApi=()=>({postMessage(){},getState(){},setState(){}});</script><script>${js}</script></body></html>`;
  const b = await launch(bin);
  const ev = (e: string) => b.evaluate(e);
  const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
  try {
    await b.load(html, { width: 800, height: 800, dark: true, appReady: true });
    const shell = shellPresentation('Bash', { description: '페이지가 열리는지 확인해요', command: 'npm run build' }, true);
    const messages = [
      { id: 'u1', role: 'user', content: '고쳐 줘', createdAt: 1 }, step('t2', '명령 실행', 3, { icon: '⌨️', shell }), say('a1', '고쳤어요.', 4)];
    await ev(`window.dispatchEvent(new MessageEvent('message',{data:{type:'config',config:${JSON.stringify(CONFIG)}}}))`); await sleep(80);
    await ev(`window.dispatchEvent(new MessageEvent('message',{data:{type:'history',messages:${JSON.stringify(messages)}}}))`); await sleep(120);
    assert.equal(await ev(`document.querySelector('details.hps-tool-group').open`), false);
    await ev(`document.querySelector('details.hps-tool-group > summary').click()`);
    await ev(`document.querySelector('.hps-tool-group .hps-shell-row details > summary').click()`);
    assert.equal(await ev(`document.querySelector('.hps-tool-group').open && document.querySelector('.hps-shell-row details').open`), true);
    await sleep(60);
    const read = `(() => { const v = (sel) => { const e = document.querySelector(sel); if (!e) return null; const s = getComputedStyle(e), r = e.getBoundingClientRect();
      return { opacity: +s.opacity, visibility: s.visibility, display: s.display, w: r.width, h: r.height }; };
      return { turn: v('button.hps-copy-answer'), command: v('.hps-tool-group button.hps-shell-copy') }; })()`;
    // The pointer rests on the command copy and focus is in it, then both leave the row: nothing is hovered, nothing is focused.
    const at = await ev(`(() => { const e = document.querySelector('.hps-tool-group button.hps-shell-copy'); e.focus(); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
    await sleep(30);
    await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
    await ev(`document.activeElement?.blur?.()`);
    await sleep(30);
    assert.equal(await ev(`!!document.querySelector('.hps-shell-row:hover, .hps-shell-row:focus-within')`), false, 'the pointer and focus have left the shell row');
    const m = await ev(read);
    for (const [name, c] of Object.entries(m) as Array<[string, any]>) {
      assert.ok(c, `${name} copy button exists`);
      assert.ok(c.opacity === 1 && c.visibility === 'visible' && c.display !== 'none' && c.w > 1 && c.h > 1, `${name} copy button is visible by computed style: ${JSON.stringify(c)}`);
    }
    assert.equal(m.command.opacity, 1, 'the command copy opacity is not 0 after the mouse and focus leave the row');
  } finally { await b.close(); }
  console.log('tool-group (computed style): PASS');
}

// TC-1172
async function test_tc_1085_reopened_consecutive_turns_keep_ten_and_one_steps_in_order() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hps-group-turns-'));
  try {
    const store = new TaskWorkspaceStore(dir, 'scope');
    await store.initialize();
    const taskId = store.getView().activeTaskId!;
    await store.append(taskId, [
      { id: 'u1', role: 'user', content: '열 파일을 확인해 줘', createdAt: 1 },
      ...Array.from({ length: 10 }, (_, i) => step(`s${i + 1}`, `파일 읽기 step${i + 1}.txt`, i + 2)),
      say('a1', '열 파일을 확인했어요.', 12),
      { id: 'u2', role: 'user', content: '다음 파일도 확인해 줘', createdAt: 13 },
      step('s11', '파일 읽기 step11.txt', 14), say('a2', '다음 파일도 확인했어요.', 15),
    ] as any);
    const reopened = new TaskWorkspaceStore(dir, 'scope');
    await reopened.initialize();
    const { host, root } = await mount(reopened.getHistory(taskId));
    try {
      const groups = host.querySelectorAll('details.hps-tool-group');
      assert.equal(groups.length, 2);
      assert.deepEqual(groups.map((g: any) => g.hasAttribute('open')), [false, false]);
      assert.deepEqual(groups.map((g: any) => g.querySelector('summary').textContent.trim()), ['파일 10개 확인', '파일 1개 확인']);
      const order = host.findAll((e: any) => e.matches('details.hps-tool-group') || ['a1', 'a2'].includes(e.getAttribute('data-message-id')));
      assert.deepEqual(order.map((e: any) => e.localName === 'details' ? 'group' : e.getAttribute('data-message-id')), ['group', 'a1', 'group', 'a2']);
      for (const group of groups) group.setAttribute('open', '');
      assert.deepEqual(groups.map((g: any) => g.querySelectorAll('.hps-tool-label').map((e: any) => Number(/step(\d+)\.txt/.exec(e.textContent)![1]))), [[1,2,3,4,5,6,7,8,9,10], [11]]);
      assert.equal(host.querySelectorAll('button.hps-copy-answer').length, 2);
    } finally { await act(async () => root.unmount()); }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// Exercise both the existing host-message fixture and the actual composer submission.
// The old, questionless row must stay standalone even while a new live turn is running.
async function test_tc_1173_live_single_shell_step_is_collapsed_and_updates_in_place() {
  for (const viaComposer of [false, true]) {
    const { host, root, hostMessage } = await mount([
      step('legacy-t0', '파일 읽기 legacy.txt', 1),
    ]);
    try {
      let userMessageId = 'u1';
      if (viaComposer) {
        await act(async () => {
          const input = host.querySelector('footer textarea');
          input.value = '현재 폴더를 확인해 줘';
          input.dispatchEvent({ type: 'input', bubbles: true, cancelable: true, preventDefault() {}, stopPropagation() {} });
        });
        await act(async () => click(host.querySelector('.hps-btn-send')));
        const sent = posted.filter(m => m.type === 'sendMessage').at(-1);
        assert.equal(sent.text, '현재 폴더를 확인해 줘');
        userMessageId = sent.userMessageId;
        const question = host.findAll((e: any) => e.getAttribute('data-message-id') === userMessageId)[0];
        assert.ok(question && question.textContent.includes(sent.text), 'Send registers the question in the actual App');
      } else {
        await hostMessage({ type: 'userSent', text: '현재 폴더를 확인해 줘', id: 'u1' });
      }
      await hostMessage({ type: 'streamStart', streamId: 's1', messageId: 'a1', ...(viaComposer ? { userMessageId } : {}) });
      const shell = shellPresentation('Bash', { description: '현재 폴더 확인', command: 'pwd' }, true)!;
      const tool = { type: 'toolLog', streamId: 's1', id: 't1', icon: '', label: '명령 실행', state: 'done', shell };
      await hostMessage(tool);
      const group = host.querySelector('details.hps-tool-group');
      assert.ok(group && !group.hasAttribute('open'), 'one completed Bash step is collapsed before streamEnd');
      assert.equal(host.querySelectorAll('details.hps-tool-group').length, 1);
      assert.equal(group.querySelector('summary').textContent.trim(), '명령 1개 실행');
      assert.equal(group.querySelectorAll('.hps-shell-row').length, 1);
      assert.ok(!group.textContent.includes('legacy.txt'), 'the new live turn does not absorb unowned history');
      const legacy = host.querySelector('.hps-tool-log-line');
      assert.match(legacy.textContent, /legacy.txt/);
      assert.equal(legacy.closest('details.hps-tool-group'), null);
      assert.ok(host.querySelector('.hps-btn-stop'), 'the stream is still active');
      assert.equal(host.querySelectorAll('button.hps-copy-answer').length, 0);
      group.setAttribute('open', '');
      assert.equal(group.querySelector('.hps-shell-purpose').textContent, '현재 폴더 확인');
      assert.equal(group.querySelector('pre').textContent, '$ pwd');
      await hostMessage(tool);
      assert.equal(host.querySelectorAll('details.hps-tool-group').length, 1);
      assert.equal(host.querySelector('.hps-tool-group'), group, 'duplicate completion preserves the opened group');
      assert.ok(group.hasAttribute('open'));
      assert.equal(group.querySelectorAll('.hps-shell-row').length, 1, 'the repeated tool ID is not duplicated');
    } finally { await act(async () => root.unmount()); }
  }
}

// The missing-tool notice (REQ-M30) is a plain line: the turn went on without the tool, so nothing in it failed.
async function test_missing_tool_notice_is_a_plain_line_and_no_failed_step() {
  const notice = coachDegradedNotice('HypeProof', 'classroom');
  const line = (extra: Record<string, unknown>) => ({ id: degradedLineId('s1'), role: 'tool', content: '', createdAt: 2, tool: { icon: '', label: notice, state: 'done', ...extra } });
  const u1 = { id: 'u1', role: 'user', content: '만들어 줘', createdAt: 1 };
  const alone = await mount([u1, line({}), say('a1', '만들었어요.', 9)]);
  assert.equal(alone.host.querySelectorAll('details.hps-tool-group').length, 0, 'a turn with only the notice has no group of steps');
  assert.deepEqual(alone.host.querySelectorAll('.hps-context-note').map((e: any) => e.textContent), [notice], 'one plain line with the whole text');
  assert.equal(alone.host.querySelectorAll('.hps-tool-log-line').length, 0, 'no tool row and no mark');
  assert.ok(!alone.host.textContent.includes('실패'), 'nothing says that something failed');
  await act(async () => alone.root.unmount());
  const steps = await mount([u1, line({}), step('s0', '파일 고치기 index.html', 3), say('a1', '고쳤어요.', 9)]);
  assert.equal(steps.host.querySelector('.hps-tool-group-summary').textContent.trim(), '파일 1개 고침', 'the notice is not counted as a step');
  assert.equal(steps.host.querySelectorAll('.hps-context-note').length, 1);
  await act(async () => steps.root.unmount());
  const failed = await mount([u1, line({}), step('s0', '파일 고치기 index.html', 3, { state: 'error' }), say('a1', '못 고쳤어요.', 9)]);
  assert.equal(failed.host.querySelector('.hps-tool-group-summary').textContent.trim(), '파일 1개 고침 · 실패한 단계 있음', 'control: a step that did fail still says so');
  await act(async () => failed.root.unmount());
}

async function main() {
  ({ App } = await import('../webview-ui/src/App'));
  for (const test of [
    test_tc_1173_live_single_shell_step_is_collapsed_and_updates_in_place,
    test_tc_1085_reopened_consecutive_turns_keep_ten_and_one_steps_in_order,
    test_tc_0766_ten_step_and_single_step_turns_show_one_collapsed_group_with_summary,
    test_tc_0767_two_interim_sentences_and_final_answer_have_one_turn_copy,
    test_tc_0769_shell_row_shows_mark_and_copies_the_original_command,
    test_tc_0678_ten_step_turn_is_one_collapsed_group_with_one_copy,
    test_tc_0679_shell_step_shows_plain_line_before_command,
    test_tc_0681_copy_gives_the_original_command,
    test_missing_tool_notice_is_a_plain_line_and_no_failed_step,
    test_tc_0816_group_and_command_copy_buttons_stay_visible_by_computed_style,
  ]) { const result = await test(); if (result !== false) console.log(`${test.name}: PASS`); }
}
void main().then(() => process.exit(0), e => { console.error(e); process.exit(1); });
