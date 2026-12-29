// #5354: the "최신 메시지" button appears only after the reader's own movement (wheel, touch, pointer, key). A step up that the browser makes
// by itself (same height, or a changed height) shows no button. The shipped App, real host messages, synthetic data.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { chatConfig } from './sx-screen-fixtures.mjs';
import { findChromium, launch } from './lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER === '1') throw Error('Chromium required');
  console.log('NOT RUN catchup-needs-reader-hand: no Chromium');
  process.exit(0);
}
const root = fileURLToPath(new URL('../webview-ui/', import.meta.url));
const app = await build({ entryPoints: [root + 'src/main.tsx'], bundle: true, platform: 'browser', format: 'iife', outdir: 'catchup-assets', write: false, loader: { '.svg': 'dataurl' }, logLevel: 'silent' });
const css = app.outputFiles.find(f => f.path.endsWith('.css')).text, script = app.outputFiles.find(f => f.path.endsWith('.js')).text;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const browser = await launch(bin);
const run = code => browser.evaluate(code);
const host = data => run(`window.dispatchEvent(new MessageEvent('message',{data:${JSON.stringify(data)}}))`);
const NODE = `document.querySelector('.hps-messages')`;
const button = () => run(`!!document.querySelector('.hps-catchup')`);
// The transcript is made exactly `height` px tall by a spacer after the real rows; nothing is scrolled by a person.
const heightTo = async height => {
  await run(`(()=>{const n=${NODE};let s=n.querySelector('[data-test-spacer]');if(!s){s=document.createElement('div');s.dataset.testSpacer='1';n.appendChild(s)}s.style.height='0px';s.style.height=Math.max(0,${height}-n.scrollHeight)+'px'})()`);
  await wait(60);
};
// A step by the browser: no input event. The scroll event follows on the next frame.
const moveTo = async top => { await run(`${NODE}.scrollTop=${top}`); await wait(150); };
const toEnd = async () => { await moveTo(await run(`${NODE}.scrollHeight`)); await wait(50); };
const HANDS = {
  wheel: `new WheelEvent('wheel',{bubbles:true,deltaY:-120})`,
  touch: `new Event('touchmove',{bubbles:true})`,
  pointer: `new PointerEvent('pointerdown',{bubbles:true})`,
  key: `new KeyboardEvent('keydown',{bubbles:true,key:'PageUp'})`,
};
const byHand = async (hand, top) => { await run(`${NODE}.dispatchEvent(${HANDS[hand]});${NODE}.scrollTop=${top}`); await wait(150); };
const fromEndBy = async (hand, px) => { await toEnd(); await byHand(hand, await run(`${NODE}.scrollHeight-${NODE}.clientHeight-${px}`)); };
let cases = 0;
const check = async (name, fn) => { await fn(); cases++; console.log(`ok ${name}`); };

try {
  await browser.load(`<html lang="ko"><style>${css}</style><body class="vscode-dark" style="margin:0"><div id="root"></div><script>
    if(!crypto.randomUUID){let n=0;crypto.randomUUID=()=>'00000000-0000-4000-8000-'+String(++n).padStart(12,'0');}window.posted=[];
    window.acquireVsCodeApi=()=>({postMessage(m){posted.push(m)},getState:()=>undefined,setState(){}});</script><script>${script}</script></body></html>`, { width: 1000, height: 700, dark: true, appReady: true });
  await host({ type: 'config', config: chatConfig(3) }); await wait(350);
  await run(`document.querySelector('.hps-input textarea').focus()`); await browser.send('Input.insertText', { text: '동생이 준비물을 자꾸 까먹어요' });
  for (const type of ['keyDown', 'keyUp']) await browser.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) });
  await wait(150);
  const sent = JSON.parse(await run(`JSON.stringify(window.posted.filter(m=>m.type==='sendMessage'))`))[0]; assert.ok(sent, 'the message is sent');
  await host({ type: 'streamStart', streamId: 's1', messageId: 'a1', userMessageId: sent.userMessageId });
  await host({ type: 'streamChunk', streamId: 's1', delta: '좋아요. 먼저 누가 언제 불편한지 정해 봐요.' }); await host({ type: 'streamEnd', streamId: 's1' }); await wait(700);

  // TC-1446
  await check('test_tc_1446_same_height_step_up_without_input_shows_no_button', async () => {
    await heightTo(2200); await toEnd(); await moveTo(1000); assert.equal(await run(`${NODE}.scrollTop`), 1000);
    await wait(1200); await moveTo(800);
    assert.equal(await run(`${NODE}.scrollTop`), 800); assert.equal(await button(), false, 'no input: no button');
  });

  // TC-1447
  await check('test_tc_1447_step_up_right_after_wheel_shows_the_button', async () => {
    await heightTo(2200); await toEnd(); await moveTo(1000); await wait(1200); await byHand('wheel', 800);
    assert.equal(await button(), true, 'wheel then up: button');
    await run(`document.querySelector('.hps-catchup button').click()`); await wait(200);
    assert.equal(await button(), false, 'the button leads to the end and goes');
  });

  // TC-1448
  await check('test_tc_1448_forty_eight_px_from_the_end_is_the_end_and_forty_nine_is_up', async () => {
    await heightTo(2200);
    await fromEndBy('wheel', 48); assert.equal(await button(), false, '48px: end');
    await fromEndBy('wheel', 49); assert.equal(await button(), true, '49px: up');
  });

  // TC-1449
  await check('test_tc_1449_height_change_with_browser_move_and_no_input_shows_no_button', async () => {
    await wait(1200); await toEnd(); await heightTo(2000); await toEnd(); await moveTo(1000); await wait(1200);
    assert.equal(await run(`${NODE}.scrollHeight`), 2000);
    await run(`(()=>{const n=${NODE};n.querySelector('[data-test-spacer]').style.height=(parseFloat(n.querySelector('[data-test-spacer]').style.height)+600)+'px';n.scrollTop=700})()`); await wait(200);
    assert.equal(await run(`${NODE}.scrollHeight`), 2600); assert.equal(await run(`${NODE}.scrollTop`), 700);
    assert.equal(await button(), false, 'the browser moved the place: no button');
  });

  // TC-1450
  await check('test_tc_1450_touch_pointer_and_key_show_the_button_and_an_old_input_does_not', async () => {
    await heightTo(2200);
    for (const hand of ['touch', 'pointer', 'key']) {
      await toEnd(); assert.equal(await button(), false, `${hand}: reset at the end`);
      await fromEndBy(hand, 300); assert.equal(await button(), true, `${hand} then up: button`);
    }
    await toEnd(); await run(`${NODE}.dispatchEvent(${HANDS.wheel})`); await wait(1200);
    await moveTo(await run(`${NODE}.scrollHeight-${NODE}.clientHeight-300`));
    assert.equal(await button(), false, 'an input older than a second: no button');
  });
} finally { await browser.close(); }
console.log(`PASS catchup-needs-reader-hand: ${cases} cases`);
