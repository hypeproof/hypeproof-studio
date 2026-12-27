// UX W6 (option A): one click on a coach question option sends it; the pencil edits it in the composer; digit keys only move focus.
import { click, mountPoint, document } from './fixtures/mini-dom.mjs';
import React from 'react';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createRoot } from 'react-dom/client';
import { findChromium, launch } from './lib/headless-chromium.mjs';
import { ReplyChoices } from '../webview-ui/src/ReplyChoices';
import { ChatPanel } from '../webview-ui/src/ChatPanel';
import { rules } from './fixtures/stylesheet-rules.mjs';
import { staticTokens } from './lib/expand-design-tokens.mjs';
import { missingTaskFolderNotice } from '../src/missingTaskFolder';
import type { ChatConfig, ChatMessage } from '../src/protocol';

const act = (React as unknown as { act: (fn: () => unknown) => Promise<void> }).act;
const noop = () => {};
const question = { before: '계속할까요?', after: '', options: [{ number: 1, label: '예' }, { number: 2, label: '아니오' }, { number: 3, label: '나중에' }] };
const key = (el: any, k: string, extra: Record<string, unknown> = {}) => el.dispatchEvent({ type: 'keydown', key: k, bubbles: true, cancelable: true, keyCode: k === 'Enter' ? 13 : 0, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...extra });
const byClass = (host: any, name: string) => host.findAll((e: any) => (e.getAttribute('class') ?? '').split(/\s+/).includes(name));
const byTag = (host: any, tag: string) => host.findAll((e: any) => e.tagName === tag);

async function standalone(props: Record<string, unknown>) {
  const host = mountPoint(), root = createRoot(host as unknown as HTMLElement);
  await act(() => root.render(<ReplyChoices question={question} onSend={noop} onEdit={noop} onWrite={noop} {...props} />));
  return { host, options: () => byClass(host, 'hps-choice-option'), pencils: () => byClass(host, 'hps-choice-edit'), close: async () => { await act(() => root.unmount()); document.body.removeChild(host); } };
}

// ---- CSS: sizes come from tokens, never new literals.
const chatDetails = readFileSync('webview-ui/src/chatDetails.css', 'utf8');
const expand = staticTokens(readFileSync('webview-ui/src/designTokens.css', 'utf8'));
const expanded = rules(expand(chatDetails));
const tokens = rules(expand(readFileSync('webview-ui/src/tokens.css', 'utf8')));
const tokenValue = (name: string): string => {
  for (const r of tokens) if (!r.media && r.decls[name]) return r.decls[name];
  // The text-size step is 0px at the default text size (tokens.css); chat shells add 2px/4px for larger text.
  if (name === '--hp-font-step') return '0px';
  throw new Error(`token ${name} not found`);
};
const px = (value: string): number => {
  let v = value.trim();
  for (let i = 0; i < 6 && /var\(/.test(v); i++) v = v.replace(/var\((--[\w-]+)\)/g, (_m, n) => tokenValue(n));
  const calc = /^calc\((.*)\)$/.exec(v);
  if (calc) return calc[1].split('+').reduce((sum, part) => sum + px(part), 0);
  const m = /^(-?\d*\.?\d+)px$/.exec(v);
  if (!m) throw new Error(`not a px value: ${value}`);
  return +m[1];
};
const declOf = (cls: string, prop: string) => {
  const hit = expanded.filter(r => !r.media && r.selectors.some(s => s.split(/\s+/).at(-1)!.replace(/:.*$/, '').endsWith(`.${cls}`) && !/:/.test(s.split(/\s+/).at(-1)!)) && r.decls[prop]);
  return hit.at(-1)?.decls[prop];
};
const rawBlock = (cls: string) => chatDetails.split('\n').filter(l => new RegExp(`\\.${cls}\\b`).test(l)).join('\n');

// ---- ChatPanel fixtures
const PROPS = {
  messages: [] as ChatMessage[], streaming: false, streamingId: null, error: null, errorRequestId: null, errorRunbookUrl: null, canRetryLast: false,
  pageNotice: null, aiNotice: null, stopNotice: null, openWorldId: null, publish: null, incomingImage: null,
  onSend: noop, onRetry: noop, onRetryLast: noop, onDismissError: noop, onCancel: noop, onClear: noop,
  onSetToken: noop, onSettings: noop, onRunCode: noop, onNamingRitual: noop, onSaveCoach: noop,
  onReportProblem: noop, onInstallUpdate: noop, onDismissUpdate: noop, onPublish: noop,
};
const UX = {
  coach: { naming_mode: 'fixed' as const, fallback_name: 'HypeProof', naming_prompt_md: '', personality_prompt_md: '' },
  suggestions: { initial: [], follow_up: [] },
  hints: { short_input: { enabled: false, min_chars: 0, message_md: '' }, roll_input_button: { enabled: false, label: '', probe_md: '' } },
  retry_button: { enabled: false, show_counter: false },
};
const personal = {
  model: 'claude-sonnet-5', hasToken: true, proxyUrl: 'http://localhost:8787',
  coach: { name: 'HypeProof', personality: '', configured: true },
  profile: { profile_id: 'class-a', activity_kind: 'personal', observation: null, lesson: null, rehearsal: null, welcome: { greeting_md: '안녕하세요' }, model_selection: null, ux: UX },
  activity: { id: 'p1', name: '내 작업', kind: 'personal', workspace: '/tmp/p', verified: true },
  taskWorkspace: { scope: 's', revision: 1, activeTaskId: 't1', tasks: [{ id: 't1', title: '작업', createdAt: 1, updatedAt: 1, messageCount: 0 }], sourceSelection: null },
} as unknown as ChatConfig;
const asked = '계속할까요? 하나 골라 주세요.\n1. 예\n2. 아니오\n\n편하게 골라 주세요.';
const messages: ChatMessage[] = [{ id: 'u1', role: 'user', content: '골라줘', createdAt: 1 }, { id: 'a1', role: 'assistant', content: asked, createdAt: 2 }];
const composer = (host: any) => byTag(host, 'TEXTAREA')[0];
async function panel(config: ChatConfig, sent: string[]) {
  const host = mountPoint(), root = createRoot(host as unknown as HTMLElement);
  const render = (ms = messages) => root.render(<ChatPanel {...PROPS} config={config} messages={ms} onSend={(v: string) => { sent.push(v); }} />);
  await act(() => render());
  return { host, render: (ms?: ChatMessage[]) => act(() => render(ms)), close: async () => { await act(() => root.unmount()); document.body.removeChild(host); } };
}

// ---- The pencil's real box and click target, on the cascade in headless Chromium (the real stylesheet order of main.tsx).
// Without a headless Chromium this returns null and prints NOT RUN; FOCUS_REQUIRE_BROWSER=1 (set by CI) makes that a failure.
const DARK = '--vscode-font-size:13px;--vscode-font-family:-apple-system, "Apple SD Gothic Neo", sans-serif;--vscode-sideBar-background:#181818;--vscode-foreground:#cccccc;--vscode-editor-foreground:#cccccc;--vscode-descriptionForeground:#9d9d9d;--vscode-editor-background:#1f1f1f;--vscode-focusBorder:#0078d4;--vscode-input-background:#313131;--vscode-input-foreground:#cccccc;--vscode-panel-border:#2b2b2b;--vscode-button-background:#0078d4;--vscode-button-foreground:#fff;';
const measurePencil = `(() => {
  const p = document.querySelectorAll('#probe .hps-choice-edit')[0];
  if (!p) return { found: false };
  p.scrollIntoView({ block: 'center' });
  const r = p.getBoundingClientRect();
  const hits = (x, y) => { const e = document.elementFromPoint(x, y); return !!e && (e === p || p.contains(e)); };
  const cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2;
  // Hit testing follows border-radius, so the target's extent is read at the middle of each edge (left, right, top, bottom, centre).
  return { found: true, w: r.width, h: r.height, left: r.left, top: r.top, right: r.right, bottom: r.bottom, cy, radius: getComputedStyle(p).borderTopLeftRadius,
    inside: [[r.left + 0.5, cy], [r.right - 0.5, cy], [cx, r.top + 0.5], [cx, r.bottom - 0.5], [cx, cy]].map(([x, y]) => hits(x, y)),
    outside: [[r.left - 1, cy], [r.right + 1, cy], [cx, r.top - 1], [cx, r.bottom + 1]].map(([x, y]) => hits(x, y)) };
})()`;
async function pencilInBrowser(): Promise<any[] | null> {
  const bin = findChromium();
  if (!bin) {
    if (process.env.FOCUS_REQUIRE_BROWSER === '1') throw new Error('reply-choices-send: no headless Chromium and FOCUS_REQUIRE_BROWSER=1');
    console.log('reply-choices-send pencil click target NOT RUN: no headless Chromium (set HEADLESS_CHROMIUM, or FOCUS_REQUIRE_BROWSER=1 to fail)');
    return null;
  }
  const extension = process.cwd();
  const { build } = createRequire(path.join(extension, 'package.json'))('esbuild');
  const webview = path.join(extension, 'webview-ui');
  const temp = mkdtempSync(path.join(tmpdir(), 'hps-reply-choices-'));
  const fns = Object.keys(PROPS).filter(k => typeof (PROPS as Record<string, unknown>)[k] === 'function');
  const data = Object.fromEntries(Object.entries(PROPS).filter(([k]) => !fns.includes(k)));
  // The real webview entry (stylesheet order) plus the real ChatPanel with a completed coach question, in #probe.
  const contents = `import './main';
import { createRoot } from 'react-dom/client';
import { ChatPanel } from './ChatPanel';
const fns = Object.fromEntries(${JSON.stringify(fns)}.map((n) => [n, () => {}]));
window.sent = [];
createRoot(document.getElementById('probe')).render(<ChatPanel {...${JSON.stringify(data)}} {...fns} config={${JSON.stringify(personal)}} messages={${JSON.stringify(messages)}} onSend={(v) => { window.sent.push(v); }} />);`;
  await build({
    stdin: { contents, resolveDir: path.join(webview, 'src'), loader: 'tsx', sourcefile: 'reply-choices-probe.tsx' },
    bundle: true, platform: 'browser', jsx: 'automatic', outfile: path.join(temp, 'ui.js'), logLevel: 'error',
    nodePaths: [path.join(webview, 'node_modules')], alias: { react: path.join(webview, 'node_modules/react'), 'react-dom': path.join(webview, 'node_modules/react-dom') },
    loader: { '.svg': 'dataurl', '.woff2': 'dataurl', '.woff': 'dataurl', '.ttf': 'dataurl', '.png': 'dataurl' },
  });
  const server = createServer((req, res) => {
    const u = (req.url ?? '').split('?')[0];
    if (u === '/ui.js' || u === '/ui.css') { try { const body = readFileSync(path.join(temp, u)); res.setHeader('content-type', u.endsWith('js') ? 'text/javascript' : 'text/css'); res.end(body); } catch { res.statusCode = 404; res.end(); } return; }
    res.setHeader('content-type', 'text/html');
    res.end(`<!doctype html><html lang="ko" style='${DARK}'><head><meta charset="utf-8"><link rel="stylesheet" href="/ui.css"></head><body class="vscode-dark" style='${DARK}margin:0;background:var(--vscode-sideBar-background);color:var(--vscode-foreground)'><div id="root" hidden></div><div id="probe"></div><script>window.acquireVsCodeApi = () => ({ postMessage() {}, getState() {}, setState() {} });</script><script src="/ui.js"></script></body></html>`);
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as any).port}/`;
  const b: any = await launch(bin);
  const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
  const results: any[] = [];
  try {
    for (const width of [1420, 800, 320]) {
      await b.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
      await b.send('Page.navigate', { url: base });
      for (let i = 0; i < 100 && !(await b.evaluate(`!!document.querySelector('#probe .hps-choice-edit')`).catch(() => false)); i++) await wait(100);
      const m = await b.evaluate(measurePencil);
      if (m.found) {
        const press = async (x: number, y: number) => {
          for (const type of ['mousePressed', 'mouseReleased']) await b.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
          await wait(50);
          return b.evaluate(`({ composer: document.querySelector('#probe textarea')?.value ?? null, sent: window.sent.slice() })`);
        };
        // A real click 1px right of the pencil does nothing; one 1px inside its left edge edits '예' without sending.
        m.outsideClick = await press(m.right + 1, m.cy);
        m.edgeClick = await press(m.left + 1, m.cy);
      }
      results.push({ width, ...m });
    }
  } finally { await b.close(); server.close(); rmSync(temp, { recursive: true, force: true }); }
  return results;
}

// TC-0538
async function test_tc_0538_two_clicks_send_once_and_enter_sends_once() {
  // A send that is still in progress: the second click on '예' is ignored.
  const sent: string[] = [];
  let finish: (ok: boolean) => void = noop;
  const v = await standalone({ onSend: (t: string) => { sent.push(t); return new Promise<boolean>(r => { finish = r; }); } });
  await act(() => { click(v.options()[0]); click(v.options()[0]); });
  assert.deepEqual(sent, ['예'], 'two clicks send once with the option text');
  await act(async () => { finish(true); await Promise.resolve(); });
  await act(() => click(v.options()[0]));
  assert.deepEqual(sent, ['예'], 'a completed send is not repeated');
  await v.close();

  // Enter on a focused option sends that option once; a held or doubled Enter does not repeat it.
  const enter: string[] = [];
  const e = await standalone({ onSend: (t: string) => { enter.push(t); return true; } });
  e.options()[1].focus();
  await act(() => { key(e.options()[1], 'Enter'); key(e.options()[1], 'Enter'); });
  assert.deepEqual(enter, ['아니오'], 'Enter sends the focused option once');
  await e.close();

  // Retry: a refused send, or one that throws, does not block the next attempt for good.
  let attempts = 0;
  const r = await standalone({ onSend: () => ++attempts > 1 });
  await act(() => click(r.options()[0]));
  await act(() => click(r.options()[0]));
  assert.equal(attempts, 2, 'a refused send can be retried');
  await act(() => click(r.options()[0]));
  assert.equal(attempts, 2, 'after the send went out, further clicks do nothing');
  await r.close();
  let rejected = 0;
  const j = await standalone({ onSend: () => { rejected++; return rejected === 1 ? Promise.reject(new Error('offline')) : Promise.resolve(true); } });
  await act(async () => { click(j.options()[0]); await Promise.resolve(); await Promise.resolve(); });
  await act(() => click(j.options()[0]));
  assert.equal(rejected, 2, 'a rejected send can be retried');
  await j.close();

  // Korean composition: Enter while composing sends nothing.
  const ime: string[] = [];
  const c = await standalone({ onSend: (t: string) => { ime.push(t); return true; } });
  c.options()[0].focus();
  for (const extra of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }]) await act(() => key(c.options()[0], 'Enter', extra));
  await act(() => c.options()[0].dispatchEvent({ type: 'compositionstart', bubbles: true, data: '' }));
  await act(() => key(c.options()[0], 'Enter'));
  assert.equal(ime.length, 0, 'IME/repeat/composition Enter never sends');
  await c.close();

  // The real screen: a click sends the option text once through ChatPanel's send, and the draft stays.
  const panelSent: string[] = [];
  const p = await panel({ ...personal, activityDraft: { text: '내 생각', images: [], queued: null } } as unknown as ChatConfig, panelSent);
  await act(() => { click(byClass(p.host, 'hps-choice-option')[0]); click(byClass(p.host, 'hps-choice-option')[0]); });
  assert.deepEqual(panelSent, ['예'], 'ChatPanel sends the option once');
  assert.equal(composer(p.host).value, '내 생각', 'one-click send leaves the draft alone');
  // A new coach answer shows its own options; nothing from before is sent again.
  await p.render([...messages, { id: 'a2', role: 'assistant', content: '또 물을게요. 골라 주세요.\n1. 좋아요\n2. 싫어요', createdAt: 3 }]);
  assert.deepEqual(panelSent, ['예'], 'a new answer sends nothing by itself');
  assert.deepEqual(byClass(p.host, 'hps-choice-option').map((o: any) => o.textContent.includes('좋아요')), [true, false]);
  await p.close();
}

// TC-0539
async function test_tc_0539_pencil_edits_without_sending_and_is_exactly_40px() {
  const sent: string[] = [], edited: string[] = [];
  const v = await standalone({ onSend: (t: string) => { sent.push(t); return true; }, onEdit: (t: string) => { edited.push(t); } });
  assert.equal(v.pencils().length, 3, 'one pencil beside each option');
  await act(() => click(v.pencils()[0]));
  assert.deepEqual(sent, [], 'pencil does not send');
  assert.deepEqual(edited, ['예']);
  await act(() => click(v.options()[0]));
  assert.deepEqual(sent, ['예'], 'the option itself still sends after a pencil press');
  await v.close();

  const panelSent: string[] = [];
  const p = await panel(personal, panelSent);
  await act(() => click(byClass(p.host, 'hps-choice-edit')[0]));
  assert.deepEqual(panelSent, [], 'pencil in the real screen does not send');
  assert.equal(composer(p.host).value, '예', 'composer holds the option text for editing');
  await p.close();
  const kept = await panel({ ...personal, activityDraft: { text: '내 생각', images: [], queued: null } } as unknown as ChatConfig, panelSent);
  await act(() => click(byClass(kept.host, 'hps-choice-edit')[1]));
  assert.deepEqual(panelSent, [], 'no send with an existing draft');
  assert.ok(composer(kept.host).value.includes('내 생각') && composer(kept.host).value.endsWith('아니오'), 'existing draft kept, option text added for editing');
  await kept.close();

  // Exactly 40 x 40 px (not a lower bound), tokens only.
  for (const prop of ['width', 'height']) assert.equal(px(declOf('hps-choice-edit', prop)!), 40, `pencil ${prop} is exactly 40px`);
  for (const prop of ['min-width', 'min-height', 'max-width', 'max-height']) {
    const value = declOf('hps-choice-edit', prop);
    if (value) assert.equal(px(value), 40, `pencil ${prop}, when set, is 40px`);
  }
  assert.doesNotMatch(rawBlock('hps-choice-edit'), /\b\d*\.?\d+px\b/, 'no literal px on the pencil');

  // The rendered box and the click target, measured in Chromium: exactly 40 x 40 px (31.75 px fails), the target
  // spans the full 40px on both axes, 1px outside does not hit it, and a real click at its edge edits without sending.
  const measured = await pencilInBrowser();
  if (measured) {
    assert.equal(measured.length, 3, 'every width ran');
    for (const m of measured) {
      assert.ok(m.found, `${m.width}px: the pencil renders`);
      assert.ok(Math.abs(m.w - 40) < 0.01 && Math.abs(m.h - 40) < 0.01, `${m.width}px: the pencil box is ${m.w}x${m.h}px, not exactly 40x40`);
      assert.deepEqual(m.inside, [true, true, true, true, true], `${m.width}px: the click target spans all 40px across and down (radius ${m.radius})`);
      assert.deepEqual(m.outside, [false, false, false, false], `${m.width}px: the click target does not reach past the 40px box`);
      assert.deepEqual(m.outsideClick, { composer: '', sent: [] }, `${m.width}px: a click 1px outside the pencil does nothing`);
      assert.deepEqual(m.edgeClick, { composer: '예', sent: [] }, `${m.width}px: a click at the pencil's edge edits '예' without sending`);
    }
  }
}

// A task folder that went missing blocks the composer's send; a one-click option obeys the same gate.
async function option_click_with_missing_task_folder_sends_nothing() {
  const sent: string[] = [];
  const p = await panel(personal, sent);
  const w = (globalThis as unknown as { window: { dispatchEvent(e: unknown): boolean } }).window;
  const notice = missingTaskFolderNotice('/gone');
  await act(async () => {
    w.dispatchEvent({ type: 'message', bubbles: false, data: { type: 'config', config: { activity: personal.activity, taskWorkspace: personal.taskWorkspace } } });
    w.dispatchEvent({ type: 'message', bubbles: false, data: { type: 'missingTaskFolder', activityId: 'p1', taskId: 't1', notice } });
  });
  assert.ok(composer(p.host).hasAttribute('readonly'), 'the missing-folder state is shown');
  await act(() => click(byClass(p.host, 'hps-choice-option')[0]));
  assert.deepEqual(sent, [], 'no send without a task folder');
  await act(async () => { w.dispatchEvent({ type: 'message', bubbles: false, data: { type: 'missingTaskFolder', activityId: 'p1', taskId: 't1', notice: null } }); });
  await act(() => click(byClass(p.host, 'hps-choice-option')[0]));
  assert.deepEqual(sent, ['예'], 'once the folder is back, the refused pick can be sent');
  await p.close();
}

// TC-0540
async function test_tc_0540_digit_keys_move_focus_without_sending() {
  const sent: string[] = [];
  const v = await standalone({ onSend: (t: string) => { sent.push(t); return true; } });
  v.options()[0].focus();
  await act(() => key(v.options()[0], '2'));
  assert.ok(document.activeElement === v.options()[1], 'key 2 focuses the second option');
  assert.equal(sent.length, 0, 'key 2 does not send');
  await act(() => key(v.options()[1], '4'));
  assert.ok(document.activeElement === v.options()[1], 'key 4 changes nothing with 3 options');
  await act(() => key(v.options()[1], '0'));
  assert.ok(document.activeElement === v.options()[1], 'key 0 changes nothing');
  await act(() => key(v.options()[1], '3'));
  assert.ok(document.activeElement === v.options()[2], 'key 3 focuses the third option');
  assert.equal(sent.length, 0);
  await v.close();
  // Through the real screen too.
  const panelSent: string[] = [];
  const p = await panel(personal, panelSent);
  const options = () => byClass(p.host, 'hps-choice-option');
  options()[0].focus();
  await act(() => key(options()[0], '2'));
  assert.ok(document.activeElement === options()[1]);
  assert.deepEqual(panelSent, []);
  await p.close();
}

// TC-0541
async function test_tc_0541_no_send_link_and_options_use_16px_type_scale_and_40px_height() {
  const v = await standalone({});
  assert.equal(v.host.findAll((e: any) => /선택한 답변 보내기/.test(e.textContent ?? '')).length, 0, 'the confirm link is gone');
  assert.equal(v.options().length, 3);
  await v.close();
  const size = declOf('hps-choice-option', 'font-size');
  assert.equal(size, 'var(--hp-font-body)', 'option text uses the body type-scale token');
  assert.equal(px(size!), 16, 'the token is 16px');
  const height = declOf('hps-choice-option', 'min-height') ?? declOf('hps-choice-option', 'height');
  assert.ok(px(height!) >= 40, 'option height is at least 40px');
  assert.doesNotMatch(rawBlock('hps-choice-option'), /\b\d*\.?\d+px\b|#[\da-f]{3,8}\b|rgba?\(/i, 'no literal size or fill on options');
  assert.equal(declOf('hps-choice-option', 'text-decoration'), undefined);
}

async function run() {
  // One PASS line per case: test/reply-choices-suite.test.mjs (TC-0542) reads them from the tsx runner's output.
  for (const test of [test_tc_0538_two_clicks_send_once_and_enter_sends_once, test_tc_0539_pencil_edits_without_sending_and_is_exactly_40px,
    test_tc_0540_digit_keys_move_focus_without_sending, test_tc_0541_no_send_link_and_options_use_16px_type_scale_and_40px_height,
    option_click_with_missing_task_folder_sends_nothing]) {
    await test();
    console.log(`PASS ${test.name}`);
  }
  console.log('reply-choices-send: one send, pencil, digit/Enter keyboard, sizes PASS');
}
run().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });
