import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { chatConfig } from './sx-screen-fixtures.mjs';
import { THEMES } from './lib/vscode-default-themes.mjs';
import { findChromium, launch } from './lib/headless-chromium.mjs';

const dir = fileURLToPath(new URL('../webview-ui/', import.meta.url));
const assets = await build({ entryPoints: [dir + 'src/main.tsx'], bundle: true, write: false,
  outdir: 'thinking-assets', loader: { '.svg': 'dataurl' }, logLevel: 'silent' });
const css = assets.outputFiles.find(f => f.path.endsWith('.css')).text;
const script = (await build({ stdin: { contents: `import React from 'react';import{createRoot}from'react-dom/client';import{App}from'./src/App';
window.thinkingRoot=createRoot(document.getElementById('root'));window.thinkingRoot.render(<App/>);`,
  resolveDir: dir, loader: 'tsx' }, bundle: true, format: 'iife', write: false, outdir: 'thinking-app',
  loader: { '.svg': 'dataurl' }, logLevel: 'silent' })).outputFiles.find(f => f.path.endsWith('.js')).text;
const bin = findChromium();
assert.ok(bin, 'TC-0837 requires headless Chromium');
const b = await launch(bin);
const waitFor = async (expr) => {
  for (const end = Date.now() + 10000; ; ) {
    if (await b.evaluate(`!!(${expr})`)) return;
    if (Date.now() > end) throw Error(`Timed out: ${expr}`);
    await new Promise(resolve => setTimeout(resolve, 20));
  }
};
const send = data => b.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:${JSON.stringify(data)}}))`);

async function test_tc_0837_thinkingRowLiveTimer_completed_row_geometry() {
  for (const seat of ['personal', 'classroom']) for (const dark of [false, true]) for (const width of [320, 800, 1420]) {
    const tag = `tc_0837 ${seat}/${dark ? 'dark' : 'light'}/${width}`;
    const vars = Object.entries(THEMES[dark ? 'Dark+' : 'Light+'])
      .filter(([k, v]) => typeof v === 'string' && !['kind', 'file'].includes(k))
      .map(([k, v]) => `--vscode-${k.replaceAll('.', '-')}:${v}`).join(';');
    await b.load(`<html lang="ko" style="${vars}"><style>${css}</style><body class="${dark ? 'vscode-dark' : 'vscode-light'}"><div id="root"></div>
<script>
// Model bridge connectivity explicitly; the runner keeps the real network disabled.
window.fixtureOnline=false;Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>window.fixtureOnline});
// about:blank lacks the secure-context UUID API that App.send uses in the real webview.
if(!crypto.randomUUID){let n=0;crypto.randomUUID=()=>'00000000-0000-4000-8000-'+String(++n).padStart(12,'0');}
window.thinkingClock=0;Date.now=()=>window.thinkingClock;window.sent=[];window.acquireVsCodeApi=()=>({postMessage:m=>sent.push(m),getState:()=>undefined,setState:()=>{}});</script>
<script>${script}</script></body></html>`, { width, height: 1000, dark, appReady: true });
    const config = chatConfig(3, { activity: { ...chatConfig().activity, kind: seat },
      profile: { ...chatConfig().profile, lesson: null },
      taskWorkspace: seat === 'personal' ? { scope: 'synthetic', revision: 1, activeTaskId: 'task',
        tasks: [{ id: 'task', title: '시간 확인', createdAt: 1, updatedAt: 1, messageCount: 0 }], sourceSelection: null } : undefined });
    await send({ type: 'config', config }); await waitFor('document.querySelector("textarea")');
    assert.equal(await b.evaluate(`!!document.querySelector('.hps-shell[data-chat-detail="personal"]')`), seat === 'personal', tag);
    // The learner submits through ChatPanel -> App -> host, then the real bridge delivers tool events.
    await b.evaluate('document.querySelector("textarea").focus()');
    await b.send('Input.insertText', { text: '합성 예제를 설명해 주세요' });
    await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await waitFor('document.body.innerText.includes("지금은 인터넷이 끊겨서 보내지 않았어요")');
    assert.equal(await b.evaluate('window.sent.filter(m=>m.type==="sendMessage").length'), 0, `${tag}: offline does not send`);
    assert.equal(await b.evaluate('document.querySelector("textarea").value'), '합성 예제를 설명해 주세요', `${tag}: offline preserves draft`);
    await b.evaluate('window.fixtureOnline=true;window.dispatchEvent(new Event("online"))');
    await waitFor('!document.body.innerText.includes("인터넷 연결이 끊겼어요")');
    assert.equal(await b.evaluate('window.sent.filter(m=>m.type==="sendMessage").length'), 0, `${tag}: reconnect does not auto-send`);
    await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await waitFor('window.sent.some(m=>m.type==="sendMessage")');
    const sentMessages = await b.evaluate('window.sent.filter(m=>m.type==="sendMessage")');
    assert.equal(sentMessages.length, 1, `${tag}: Enter submits exactly once`);
    assert.equal(sentMessages[0].text, '합성 예제를 설명해 주세요', `${tag}: typed text reaches the host`);
    const { userMessageId } = sentMessages[0];
    assert.match(userMessageId, /^local-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i, `${tag}: App assigns the submitted message ID`);
    await send({ type: 'streamStart', streamId: 'synthetic-run', messageId: 'answer', userMessageId });
    await send({ type: 'toolLog', streamId: 'synthetic-run', id: 'think-0', icon: '💭', label: '합성 생각 내용', state: 'running', at: 0 });
    await waitFor(`document.querySelector('.hps-tool-label')?.textContent==='생각하는 중 · 0초'`);
    await b.evaluate('window.thinkingClock=3000');
    await send({ type: 'toolLog', streamId: 'synthetic-run', id: 'think-0', icon: '💭', label: '합성 생각 내용', state: 'done', at: 3000 });
    await send({ type: 'streamEnd', streamId: 'synthetic-run' });
    await waitFor(`document.querySelector('.hps-thinking-details .hps-tool-label')?.textContent==='3초 생각함'`);
    const m = await b.evaluate(`(()=>{
      const row=document.querySelector('.hps-thinking-details summary');row.scrollIntoView({block:'center'});
      const label=row.querySelector('.hps-tool-label'),icon=row.querySelector('.hps-tool-mark svg');
      const range=document.createRange();range.selectNodeContents(label);
      const text=range.getBoundingClientRect(),arrow=icon.getBoundingClientRect(),box=label.getBoundingClientRect();
      const hit=document.elementFromPoint((text.left+text.right)/2,(text.top+text.bottom)/2);
      return {label:label.textContent,gap:arrow.left-text.right,boxGap:arrow.left-box.right,
        sameLine:Math.min(text.bottom,arrow.bottom)>Math.max(text.top,arrow.top),
        visible:text.width>0&&arrow.width>0&&text.left>=0&&arrow.right<=innerWidth&&label.contains(hit),
        unclipped:label.scrollWidth<=label.clientWidth};})()`);
    assert.equal(m.label, '3초 생각함', tag);
    assert.ok(m.sameLine && m.visible && m.unclipped, `${tag}: visible on one line ${JSON.stringify(m)}`);
    assert.ok(m.gap >= 0 && m.gap <= 24, `${tag}: text-to-chevron gap ${m.gap}px`);
    assert.ok(m.boxGap >= 0 && m.boxGap <= 24, `${tag}: label-to-chevron gap ${m.boxGap}px`);
    await b.evaluate(`document.querySelector('.hps-thinking-details summary').click()`);
    await waitFor(`document.querySelector('.hps-thinking-details').open`);
    assert.equal(await b.evaluate(`document.querySelector('.hps-thinking-details pre').textContent`), '합성 생각 내용', tag);
    await b.evaluate('window.thinkingRoot.unmount()');
    console.log(`PASS ${tag}`);
  }
}
try { await test_tc_0837_thinkingRowLiveTimer_completed_row_geometry(); }
finally { await b.close(); }
