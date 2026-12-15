// #2107: the personal (trial) chat in the real App bundle, headless Chromium.
//   - the "여기서 AI가 할 수 있는 일" disclosure is collapsed by default and toggles with the keyboard;
//   - the whole composer is inside the window at 1418x875 and at the compact 1418x600;
//   - the access recovery line shows only for an actual access failure, never for a free trial whose
//     usage could not be confirmed ({ status: 'unknown' });
//   - screenshots and measurements are written as SYNTHETIC evidence (no real native conversation observed).
// Evidence goes to PERSONAL_CHAT_EVIDENCE, or to a temp folder whose path is printed.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chatConfig } from './sx-screen-fixtures.mjs';
import { findChromium, launch } from './lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) { if (process.env.FOCUS_REQUIRE_BROWSER === '1') throw Error('Chromium required'); console.log('NOT RUN personal chat compact: no Chromium'); process.exit(0); }
const dir = fileURLToPath(new URL('../webview-ui/', import.meta.url));
const app = await build({ entryPoints: [dir + 'src/main.tsx'], bundle: true, platform: 'browser', format: 'iife', outdir: 'personal-assets', write: false, loader: { '.svg': 'dataurl' }, logLevel: 'silent' });
const css = app.outputFiles.find(f => f.path.endsWith('.css')).text, script = app.outputFiles.find(f => f.path.endsWith('.js')).text;
const evidenceDir = process.env.PERSONAL_CHAT_EVIDENCE || mkdtempSync(join(tmpdir(), 'hps-personal-chat-compact-'));
mkdirSync(evidenceDir, { recursive: true });

const b = await launch(bin);
const settle = (ms = 100) => new Promise(r => setTimeout(r, ms));
const send = async (data) => { await b.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:${JSON.stringify(data)}}))`); await settle(); };
const key = async (k, vk, text) => {
  await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: k, windowsVirtualKeyCode: vk, ...(text ? { text, unmodifiedText: text } : {}) });
  await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, windowsVirtualKeyCode: vk });
  await settle();
};
const history = [
  { id: 'u1', role: 'user', content: '안녕하세요', createdAt: 1 },
  { id: 'a1', role: 'assistant', content: '안녕하세요. 무엇을 도와드릴까요?', createdAt: 2 },
];
const workspace = { scope: 'compact-test', revision: 1, activeTaskId: 'task', tasks: [{ id: 'task', title: '새 작업', createdAt: 1, updatedAt: 1, messageCount: 0 }], sourceSelection: null };
const caps = [
  { key: 'read', label: '파일 읽기', on: true }, { key: 'write', label: '파일 쓰기', on: true }, { key: 'shell', label: '명령 실행', on: false },
  { key: 'browser', label: '인터넷 보기', on: true, asks: true }, { key: 'web_search', label: '웹 검색', on: true }, { key: 'memory', label: '기억', on: false },
];
const personal = (access, over = {}) => {
  const base = chatConfig(3);
  return chatConfig(3, { activity: { ...base.activity, kind: 'personal', free: true, name: 'Studio · 내 삶에 AI 더하기' }, profile: { ...base.profile, lesson: null },
    taskWorkspace: workspace, aiCapabilities: caps, access, ...over });
};
const probe = `(()=>{
  const r=(e)=>{if(!e)return null;const q=e.getBoundingClientRect();return {top:q.top,bottom:q.bottom,left:q.left,right:q.right,height:q.height}};
  const toggle=document.querySelector('.hp-ai-can-do > summary'), details=document.querySelector('.hp-ai-can-do');
  const area=document.querySelector('.hps-input-area')||document.querySelector('.hps-input');
  const list=details&&details.querySelector('ul');
  return {innerHeight:window.innerHeight,composer:r(area),textarea:r(document.querySelector('.hps-input textarea')),
    toggleExpanded:toggle?toggle.getAttribute('aria-expanded'):null,toggleFocused:!!toggle&&document.activeElement===toggle,
    detailsVisible:!!list&&list.getBoundingClientRect().height>0&&getComputedStyle(list).visibility!=='hidden'&&details.open,
    accessLine:!!document.querySelector('.hps-access-attention'),accessText:document.querySelector('.hps-access-attention')?.textContent??null,
    sent:(window.__sent||[]).filter(m=>m.type==='sendMessage').length};
})()`;

async function open(access, { width = 1418, height = 875, withHistory = false, over } = {}) {
  await b.load(`<html><style>${css}</style><body class="vscode-dark"><div id="root"></div><script>window.__sent=[];if(!crypto.randomUUID){let n=0;crypto.randomUUID=()=>'00000000-0000-4000-8000-'+String(++n).padStart(12,'0');}window.acquireVsCodeApi=()=>({postMessage:(m)=>{window.__sent.push(m)},getState:()=>undefined,setState:()=>{}});</script><script>${script}</script></body></html>`, { width, height, dark: true, appReady: true });
  await send({ type: 'config', config: personal(access, over) });
  // The App accepts a send only once the host has answered with the conversation history (empty or not).
  await send({ type: 'history', messages: withHistory ? history : [] });
  assert.equal(await b.evaluate(`!!document.querySelector('.hps-shell[data-chat-detail=personal]')`), true, 'personal chat shell');
  await settle(150);
}
const shot = async (name) => { const s = await b.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(evidenceDir, `${name}.png`), Buffer.from(s.data, 'base64')); };
const REQUIRED = { status: 'ready', selected: null, view: { configured: true, required: true, as_of: 0, choices: [{ id: 'class', label: '시험 수업', active: true, available: true, state: 'ready', source_kind: 'cohort', resources: [], allowed: { models: [] }, ends_at: 1900000000000 }] } };
const UNKNOWN = { status: 'unknown', notice: '사용량 미확인 · 새로고침해 주세요.' };

let passed = 0;
const failures = [];
const tc = async (name, fn) => { try { await fn(); passed++; console.log(`ok   ${name}`); } catch (e) { failures.push(name); console.error(`FAIL ${name}: ${e.message.split('\n')[0]}`); } };

const measurements = [];
try {
  // TC-0959
  await tc('test_tc_0959_disclosure_is_collapsed_and_toggles_with_enter', async () => {
    await open(UNKNOWN);
    let s = await b.evaluate(probe);
    assert.equal(s.toggleExpanded, 'false', 'aria-expanded starts false');
    assert.equal(s.detailsVisible, false, 'details hidden by default');
    await b.evaluate(`document.querySelector('.hp-ai-can-do > summary').focus()`);
    await key('Enter', 13, '\r');
    s = await b.evaluate(probe);
    assert.equal(s.toggleExpanded, 'true', 'Enter expands');
    assert.equal(s.detailsVisible, true, 'details visible after Enter');
    assert.equal(s.toggleFocused, true, 'toggle keeps focus');
    await key('Enter', 13, '\r');
    s = await b.evaluate(probe);
    assert.equal(s.toggleExpanded, 'false', 'Enter collapses again');
    assert.equal(s.detailsVisible, false);
    assert.equal(s.toggleFocused, true, 'toggle keeps focus after collapsing');
    await key(' ', 32, ' ');
    s = await b.evaluate(probe);
    assert.equal(s.toggleExpanded, 'true', 'Space expands');
  });

  // TC-0960 / TC-0961 / TC-0965 — the same two states are the synthetic evidence.
  for (const [id, width, height] of [['tc_0960', 1418, 875], ['tc_0961', 1418, 600]]) {
    await tc(`test_${id}_composer_is_fully_inside_${width}x${height}`, async () => {
      await open(UNKNOWN, { width, height });
      const s = await b.evaluate(probe);
      assert.equal(s.toggleExpanded, 'false', 'disclosure collapsed');
      assert.ok(s.composer, 'composer rendered');
      assert.ok(s.composer.top >= 0, `composer top ${s.composer.top} >= 0`);
      assert.ok(s.composer.bottom <= height, `composer bottom ${s.composer.bottom} <= ${height}`);
      assert.ok(s.textarea.bottom <= height && s.textarea.top >= 0, 'textarea inside the window');
      await shot(`personal-${width}x${height}`);
      measurements.push({ viewport: `${width}x${height}`, composerRect: s.composer, disclosureExpanded: s.toggleExpanded, accessLinePresent: s.accessLine });
    });
  }

  // TC-0962
  await tc('test_tc_0962_free_unknown_has_no_access_line_and_sends', async () => {
    await open(UNKNOWN);
    let s = await b.evaluate(probe);
    assert.equal(s.accessLine, false, 'no hps-access-attention for a free trial with unknown access');
    await b.evaluate(`document.querySelector('.hps-input textarea').focus()`);
    await b.send('Input.insertText', { text: '안녕' });
    await settle(150);
    const typed = await b.evaluate(`document.querySelector('.hps-input textarea').value`);
    await key('Enter', 13, '\r');
    for (let i = 0; i < 20 && (await b.evaluate(probe)).sent < 1; i++) await settle(100);
    s = await b.evaluate(probe);
    const posted = await b.evaluate(`JSON.stringify((window.__sent||[]).map(m=>m.type))`);
    assert.equal(s.sent, 1, `the message was sent to the host (typed ${JSON.stringify(typed)}, posted ${posted})`);
    await open({ status: 'unknown' });
    assert.equal((await b.evaluate(probe)).accessLine, false, 'also without the host notice');
  });

  // TC-0963
  await tc('test_tc_0963_non_free_required_access_shows_recovery_and_keeps_draft', async () => {
    await open(REQUIRED, { over: { activity: { ...chatConfig(3).activity, kind: 'personal', free: false, name: 'Studio' } } });
    const s = await b.evaluate(probe);
    assert.equal(s.accessLine, true, 'access recovery line shown');
    assert.match(s.accessText, /이용권 상태를 확인해 주세요\.이용권 확인/);
    await b.evaluate(`document.querySelector('.hps-input textarea').focus()`);
    await b.send('Input.insertText', { text: '초안' });
    // The host refuses a send without the required pass and hands the text back.
    await send({ type: 'inputRejected', text: '초안', notice: '이번 작업에 사용할 이용권을 선택한 뒤 다시 보내 주세요. 입력 내용은 초안에 보관했어요.' });
    assert.equal(await b.evaluate(`document.querySelector('.hps-input textarea').value`), '초안', 'draft kept');
    assert.equal((await b.evaluate(probe)).accessLine, true, 'line stays after the refusal');
  });

  // TC-0964
  await tc('test_tc_0964_free_unknown_with_history_has_no_pass_status_strip', async () => {
    await open({ status: 'unknown' }, { withHistory: true });
    assert.equal(await b.evaluate(`document.querySelectorAll('.hps-msg').length>=2||document.querySelector('.hps-messages').textContent.includes('무엇을 도와드릴까요')`), true, 'history rendered');
    assert.equal((await b.evaluate(probe)).accessLine, false, 'no pass-status strip with history');
  });

  // TC-0965
  await tc('test_tc_0965_evidence_is_recorded_as_synthetic', async () => {
    assert.equal(measurements.length, 2, 'both viewports measured');
    const note = 'SYNTHETIC evidence: headless Chromium with a synthetic config. No real native conversation was observed (real native evidence belongs to release verification).';
    writeFileSync(join(evidenceDir, 'measurements.json'), JSON.stringify({ evidence: 'synthetic', note, measurements }, null, 2));
    const written = JSON.parse(readFileSync(join(evidenceDir, 'measurements.json'), 'utf8'));
    assert.equal(written.evidence, 'synthetic');
    assert.match(written.note, /No real native conversation was observed/);
    for (const m of written.measurements) assert.ok(m.composerRect && 'disclosureExpanded' in m && 'accessLinePresent' in m);
    for (const f of ['personal-1418x875.png', 'personal-1418x600.png']) assert.ok(existsSync(join(evidenceDir, f)), `${f} written`);
    console.log(`evidence (synthetic; no real native conversation observed): ${evidenceDir}`);
  });
} finally { await b.close(); }
if (failures.length) { console.error(`personal-chat-compact: ${failures.length} failed, ${passed} passed`); process.exit(1); }
console.log(`personal-chat-compact: ${passed} passed`);
