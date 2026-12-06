// UX W6 (option A): one click on a coach question option sends it; the pencil edits it in the composer; digit keys only move focus.
import { click, mountPoint, document } from './fixtures/mini-dom.mjs';
import React from 'react';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRoot } from 'react-dom/client';
import { ReplyChoices } from '../webview-ui/src/ReplyChoices';
import { ChatPanel } from '../webview-ui/src/ChatPanel';
import { rules } from './fixtures/stylesheet-rules.mjs';
import { staticTokens } from './lib/expand-design-tokens.mjs';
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
  await test_tc_0538_two_clicks_send_once_and_enter_sends_once();
  await test_tc_0539_pencil_edits_without_sending_and_is_exactly_40px();
  await test_tc_0540_digit_keys_move_focus_without_sending();
  await test_tc_0541_no_send_link_and_options_use_16px_type_scale_and_40px_height();
  console.log('reply-choices-send: one send, pencil, digit/Enter keyboard, sizes PASS');
}
run().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });
