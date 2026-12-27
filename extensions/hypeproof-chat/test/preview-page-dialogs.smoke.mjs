// REQ-1328..1331: in Studio's own preview (a sandbox without modals) alert/confirm/prompt show their text inside the page,
// confirm answers false and prompt null with a Korean notice. Drawn by the REAL PreviewProvider, run in Chromium with the
// preview's own iframe sandbox. The live preview server is left unchanged.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { findChromium, launch } from './lib/headless-chromium.mjs';

const require = createRequire(import.meta.url);
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hp-page-dialogs-')));
const bundle = await build({ stdin: { contents: "export * from './src/previewProvider.ts'; export { LiveServer } from './src/liveServer.ts'; export { PREVIEW_IFRAME_SANDBOX } from './src/cspBuilder.ts';", resolveDir: new URL('..', import.meta.url).pathname }, bundle: true, write: false, platform: 'node', format: 'cjs', external: ['vscode'], logLevel: 'silent' });
let receive; const messages = [];
const panel = { webview: { cspSource: 'vscode-webview://test', html: '', postMessage: (m) => { messages.push(m); }, onDidReceiveMessage: (fn) => { receive = fn; }, asWebviewUri: (u) => u }, onDidDispose() {}, onDidChangeViewState: () => ({ dispose() {} }), reveal() {}, dispose() {} };
const vscode = { ViewColumn: { One: 1, Two: 2, Beside: -2 }, Uri: { joinPath: (...p) => p.join('/'), file: (p) => ({ fsPath: p }) }, RelativePattern: class {}, commands: { executeCommand: async () => {} }, EventEmitter: class { event = () => ({ dispose() {} }); fire() {} },
  workspace: { workspaceFolders: [{ uri: { fsPath: root } }], createFileSystemWatcher: () => ({ onDidChange() {}, onDidCreate() {}, onDidDelete() {}, dispose() {} }) }, window: { createWebviewPanel: () => panel } };
const module = { exports: {} };
vm.runInNewContext(bundle.outputFiles[0].text, { module, exports: module.exports, require: (id) => (id === 'vscode' ? vscode : require(id)), console, Buffer, URL, setTimeout, clearTimeout, setInterval, clearInterval, process });
const { PreviewProvider, LiveServer, PREVIEW_IFRAME_SANDBOX } = module.exports;
const preview = new PreviewProvider({ subscriptions: [] });
const drawn = async (html) => { await preview.show(html); receive({ type: 'previewReady' }); return messages.filter((m) => m.type === 'renderPreview').at(-1).html; };

const bin = findChromium(); if (!bin) throw Error('Chromium required: the page dialogs were not checked');
const browser = await launch(bin); await browser.leaveBlank();
const wait = (ms = 150) => new Promise((r) => setTimeout(r, ms));
const NOTICE = '답할 수 없어요';
/** Draw `html` as the preview does, in its sandbox; the page's `report()` result and its visible text come back. */
async function run(html, height = 300) {
  const srcdoc = await drawn(html);
  await browser.load(`<!doctype html><body style="margin:0"><iframe id="f" style="border:0;width:600px;height:${height}px" sandbox="${PREVIEW_IFRAME_SANDBOX}"></iframe><script>window.said=[];addEventListener('message',e=>{if(e.data&&'say' in e.data)said.push(e.data.say)});document.getElementById('f').srcdoc=${JSON.stringify(srcdoc).replaceAll('<', '\\u003c')}</script></body>`);
  await wait(500);
  return browser.evaluate('said');
}
const report = `parent.postMessage({say:{r:window.r,err:window.err||null,text:document.body?document.body.innerText:''}},'*');`;
const page = (script) => `<!doctype html><html><head></head><body><p>화면</p><script>try{${script}}catch(e){window.err=String(e)}setTimeout(function(){${report}},100)</script></body></html>`;

let live;
try {
  // TC-1369
  {
    const [s] = await run(page('window.r=alert("저장했어요");'));
    assert.equal(s.err, null); assert.equal(s.r, undefined); assert.ok(s.text.includes('저장했어요'), s.text);
    const [t] = await run(page('alert("하나");alert("둘");alert("셋");'));
    assert.equal(t.err, null); for (const w of ['하나', '둘', '셋']) assert.ok(t.text.includes(w), t.text);
    console.log('PASS test_tc_1369_alert_text_is_visible_in_the_page');
  }
  // TC-1370
  {
    const [s] = await run(page('window.r=confirm("진짜 지울 거야?");'));
    assert.equal(s.err, null); assert.equal(s.r, false);
    assert.ok(s.text.includes('진짜 지울 거야?') && s.text.includes(NOTICE), s.text);
    console.log('PASS test_tc_1370_confirm_returns_false_and_shows_question_and_notice');
  }
  // TC-1371
  {
    const [s] = await run(page('window.r=prompt("이름은?","민수");'));
    assert.equal(s.err, null); assert.equal(s.r, null);
    assert.ok(s.text.includes('이름은?') && s.text.includes(NOTICE), s.text);
    console.log('PASS test_tc_1371_prompt_returns_null_and_shows_question_and_notice');
  }
  // TC-1406
  {
    const probe = `var bt=document.getElementById('bottom');bt.scrollIntoView({block:'end'});var r=bt.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);var bx=document.getElementById('hp-dialog-box');var pos=bx?getComputedStyle(bx).position:'none';window.r={hit:hit===bt,pos:pos};`;
    const html = `<!doctype html><html><head></head><body><script>alert("하나");alert("둘");alert("셋");alert("넷");</script><div style="height:900px">늘어난 칸</div><button id="bottom" style="width:100px;height:30px">아래 버튼</button><script>setTimeout(function(){try{${probe}}catch(e){window.err=String(e)}${report}},100)</script></body></html>`;
    for (const h of [300, 900]) {
      const [s] = await run(html, h);
      assert.equal(s.err, null); assert.equal(s.r.hit, true, `the bottom button is covered at height ${h}`);
      assert.ok(s.r.pos !== 'fixed' && s.r.pos !== 'sticky' && s.r.pos !== 'none', `the box position is ${s.r.pos}`);
    }
    console.log('PASS test_tc_1406_bottom_button_is_its_own_centre_element_and_box_is_in_flow_in_a_small_window');
  }
  // TC-1407
  {
    const [s] = await run(page('window.r=confirm("지울까요?");'));
    assert.equal(s.err, null); assert.equal(s.r, false);
    assert.ok(s.text.includes('답할 수 없어요'), s.text);
    assert.ok(!s.text.includes('페이지 안에서 답할 수 없어요'), s.text);
    assert.ok(s.text.includes('버튼'), s.text);
    console.log('PASS test_tc_1407_notice_has_no_contradiction_and_points_to_a_button');
  }
  // TC-1408
  {
    for (const h of [900, 300]) {
      const [c] = await run(page('window.r=confirm("크기 확인?");alert("한 줄");'), h);
      assert.equal(c.err, null); assert.equal(c.r, false);
      assert.ok(c.text.includes('크기 확인?') && c.text.includes('한 줄') && c.text.includes(NOTICE), c.text);
    }
    console.log('PASS test_tc_1408_dialog_smoke_passes_in_a_large_and_a_small_window');
  }
  // TC-1372
  {
    const [a] = await run(`<p>조각</p><script>window.r=confirm("조각에서?");${report}</script>`);
    assert.equal(a.r, false, 'a page without head and html');
    const [b] = await run(`<!doctype html><html><head><script>window.r=confirm("로드 중?");alert("일찍");</script></head><body><p>몸</p><script>setTimeout(function(){${report}},100)</script></body></html>`);
    assert.equal(b.r, false, 'confirm during load'); assert.ok(b.text.includes('로드 중?') && b.text.includes('일찍') && b.text.includes(NOTICE), b.text);
    fs.writeFileSync(path.join(root, 'index.html'), `<!doctype html><html><head><script>window.r=confirm("x");</script></head><body></body></html>`);
    live = new LiveServer(); const base = await live.ensure(root);
    const served = await (await fetch(base)).text();
    assert.ok(!served.includes('hp-dialog'), 'the live server output carries no dialog stand-in');
    assert.ok(served.includes('window.r=confirm("x");'), 'the live page still has its own script');
    console.log('PASS test_tc_1372_headless_and_load_time_pages_get_the_stand_in_live_server_unchanged');
  }
} finally { await browser.close(); if (live) await live.stop(); fs.rmSync(root, { recursive: true, force: true }); }
