// REQ-STUDIO-TRIAL-BUSY (#5316) — what the learner can really see while the Service refuses. The real App with the
// shipped CSS in headless Chromium, class, children's and trial seat, in the class column (304 px) and at 1280x800, light
// and dark, with a conversation longer than the window. "In view" is asked of the pixels (elementFromPoint), because the
// quiet-turn hint used to be in the page and below its edge.
// - the waiting line is above the message box, whole, 14px or more, readable, with nothing over it;
// - the quiet-turn hint of a normal turn comes into view at 20 s, and stays away from a reader who scrolled up;
// - on a lesson seat one button is Lime: region A's Primary, or 다시 보내기 while it can be pressed;
// - after 90 s the button is in view; with a wait the Service named it is locked and still readable.
// Run: node --experimental-strip-types test/turn-delay-browser.smoke.mjs   (TURN_DELAY_EVIDENCE=<folder> keeps pictures)
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chatConfig } from './sx-screen-fixtures.mjs';
import { THEMES } from './lib/vscode-default-themes.mjs';
import { findChromium, launch } from './lib/headless-chromium.mjs';
import { TURN_DELAY_END_TEXT, TURN_DELAY_TEXT } from '../src/turnDelay.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const asset = await build({ entryPoints: [`${root}/webview-ui/src/main.tsx`], bundle: true, write: false, outdir: 'out', loader: { '.svg': 'dataurl' }, logLevel: 'silent' });
const css = asset.outputFiles.find((f) => f.path.endsWith('.css')).text;
const js = asset.outputFiles.find((f) => f.path.endsWith('.js')).text;
const bin = findChromium();
if (!bin) throw Error('Chromium required: the waiting line was not checked');
const browser = await launch(bin), evidence = process.env.TURN_DELAY_EVIDENCE;
if (evidence) mkdirSync(evidence, { recursive: true });
const wait = (ms = 120) => new Promise((r) => setTimeout(r, ms));
const until = async (expr, ms = 4000) => { const end = Date.now() + ms; for (;;) { if (await browser.evaluate(`!!(${expr})`)) return true; if (Date.now() > end) return false; await wait(40); } };
const host = (msg) => browser.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:${JSON.stringify(msg)}}))`);
const shot = async (name) => { if (!evidence) return; const s = await browser.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(`${evidence}/${name}.png`, Buffer.from(s.data, 'base64')); };
/** Whole element inside the window, and it is what the pixel at its middle belongs to. */
const seen = (sel) => browser.evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return {found:false};const r=e.getBoundingClientRect(),h=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
  return {found:true,whole:r.width>0&&r.height>0&&r.top>=-0.5&&r.bottom<=innerHeight+0.5&&r.left>=-0.5&&r.right<=innerWidth+0.5,top:!!h&&(e===h||e.contains(h)||h.contains(e)&&h.closest('footer,section,.hps-error-banner')!==null),box:[r.left,r.top,r.right,r.bottom].map(Math.round)}})()`);
// Scrolling is smooth, so the state is awaited; it fails when it never comes.
const inView = async (sel, label) => { let s; for (const end = Date.now() + 4000; ;) { s = await seen(sel); if (s.found && s.whole && s.top || Date.now() > end) break; await wait(40); } assert.ok(s.found && s.whole && s.top, `${label}: in view ${JSON.stringify(s)}`); };
const lum = (c) => { const [r, g, b] = c.match(/[\d.]+/g).map(Number).slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = ([a, b]) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
/** Text colour and what is behind it, with every half-transparent layer mixed in. */
const colours = (sel) => browser.evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(sel)}),layers=[];for(let n=e;n;n=n.parentElement){const [r,g,b,a=1]=getComputedStyle(n).backgroundColor.match(/[\\d.]+/g).map(Number);layers.push([r,g,b,a]);if(a===1)break}
  let c=[255,255,255];for(const [r,g,b,a] of layers.reverse())c=[r,g,b].map((v,i)=>v*a+c[i]*(1-a));return [getComputedStyle(e).color,'rgb('+c.join(',')+')']})()`);

const base = chatConfig(3);
// A lesson with region A's Primary, under the App's own Lime button colour (SX-04 is about that colour).
const LESSON = structuredClone(base);
const LIME = ';--vscode-button-background:#B5F20F;--vscode-button-foreground:#0F0F10';
// The class templates' shape (class-chat-visible-layout.smoke.mjs): steps without a work block, no mission of their own.
for (const step of base.profile.lesson.content.steps) delete step.ui;
delete base.profile.lesson.content.learning;
const seat = (kind, over = {}, layout) => ({ ...base, profile: { ...base.profile, ...over, activity_kind: kind, ...(kind === 'trial' ? { lesson: null } : {}), ...(layout ? { ux: { ...base.profile.ux, ...layout } } : {}) }, activity: { ...base.activity, kind } });
const SEATS = { class: seat('classroom'), children: seat('classroom', { audience: 'child' }, { coach_layout: 'compact' }), trial: seat('trial') };
const history = Array.from({ length: 8 }, (_, i) => [
  { id: `u${i}`, role: 'user', content: `질문 ${i + 1}: 꽃 가게 페이지에 사진을 넣어 주세요`, createdAt: 2 * i + 1 },
  { id: `a${i}`, role: 'assistant', content: '사진 자리를 만들었어요. 어떤 꽃을 먼저 보여 주고 싶은가요? '.repeat(5), createdAt: 2 * i + 2 },
]).flat();
const open = async (config, width, height, dark, over = '') => {
  const vars = Object.entries(THEMES[dark ? 'Dark+' : 'Light+']).filter(([k, v]) => typeof v === 'string' && !['kind', 'file'].includes(k)).map(([k, v]) => `--vscode-${k.replaceAll('.', '-')}:${v}`).join(';') + over;
  // A window of its own for each case: load() writes into the same window, where the App of the case before still listens.
  await browser.leaveBlank();
  await browser.load(`<html style="${vars}"><style>${css}</style><body class="${dark ? 'vscode-dark' : 'vscode-light'}" style="margin:0"><div id="root"></div><script>let ids=0;crypto.randomUUID??=()=>'id-'+(++ids);window.posted=[];const real=Date.now.bind(Date);window.skip=0;Date.now=()=>real()+window.skip;window.acquireVsCodeApi=()=>({postMessage:m=>posted.push(m),getState:()=>({}),setState:()=>{}});</script><script>${js.replaceAll('</script', '<\\/script')}</script></body></html>`, { width, height, dark });
  await wait(); await host({ type: 'config', config }); await host({ type: 'history', messages: history }); await wait();
  await browser.evaluate(`document.querySelector('.hps-shell textarea').focus()`);
  await browser.send('Input.insertText', { text: '꽃 가게 페이지를 만들어 주세요' });
  await wait();
  for (const type of ['keyDown', 'keyUp']) await browser.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  if (!(await until(`posted.some(m=>m.type==='sendMessage')`))) { await shot('not-sent'); assert.fail(`the question did not go out: ${await browser.evaluate(`JSON.stringify([posted.map(m=>m.type),document.activeElement.className,document.querySelector('.hps-shell textarea')?.value])`)}`); }
  await host({ type: 'streamStart', streamId: 's1', messageId: 'm1' }); await wait(500);
};
let cases = 0;
try {
  for (const [name, config] of Object.entries(SEATS)) for (const dark of [false, true]) for (const [width, height] of [[304, 740], [1280, 800]]) {
    const label = `${name}/${dark ? 'dark' : 'light'}/${width}`;
    await open(config, width, height, dark);
    assert.ok(await browser.evaluate(`(()=>{const m=document.querySelector('.hps-messages');return m.scrollHeight>m.clientHeight+100})()`), `${label}: the conversation is longer than its window (control)`);
    // The waiting line.
    await host({ type: 'turnDelay', streamId: 's1', state: 'refused' }); await wait();
    assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid=turn-delay]')`), false, `${label}: nothing at the first refusal`);
    await host({ type: 'turnDelay', streamId: 's1', state: 'waiting' }); await wait(300);
    await inView('[data-testid=turn-delay]', `${label}: waiting line`);
    const m = await browser.evaluate(`(()=>{const e=document.querySelector('[data-testid=turn-delay]'),t=e.querySelector('.hps-busy-banner-text'),r=e.getBoundingClientRect(),b=document.querySelector('.hps-shell textarea').getBoundingClientRect();return {text:e.textContent,above:r.bottom<=b.top+0.5,font:parseFloat(getComputedStyle(t).fontSize),cut:t.scrollWidth>t.clientWidth+1||e.scrollHeight>e.clientHeight+1,wide:document.documentElement.scrollWidth>innerWidth}})()`);
    assert.ok(await until(`(()=>{const m=document.querySelector('.hps-messages');return m.scrollHeight-m.clientHeight-m.scrollTop<2})()`), `${label}: the line does not cover the end of the conversation`);
    assert.equal(m.text, TURN_DELAY_TEXT); assert.ok(m.above && m.font >= 14 && !m.cut && !m.wide, `${label}: ${JSON.stringify(m)}`);
    assert.ok(contrast(await colours('[data-testid=turn-delay] .hps-busy-banner-text')) >= 4.5, `${label}: contrast`);
    // 25 quiet seconds later the hint does not come as a second text.
    await browser.evaluate('void(window.skip+=25000)'); await wait(1300);
    assert.equal(await browser.evaluate(`!!document.querySelector('.hps-long-step')`), false, `${label}: one text at a time`);
    await shot(`${name}-${dark ? 'dark' : 'light'}-${width}-5s`);
    // The Service answers again but stays quiet: now the hint speaks, and it is in view.
    await host({ type: 'turnDelay', streamId: 's1', state: 'clear' });
    assert.ok(await until(`document.querySelector('.hps-long-step')`), `${label}: the quiet-turn hint`); await wait(700);
    await inView('.hps-long-step', `${label}: quiet-turn hint`);
    // The end.
    await host({ type: 'turnDelay', streamId: 's1', state: 'waiting' });
    await host({ type: 'streamError', streamId: 's1', error: TURN_DELAY_END_TEXT, activityUnavailable: { cause: 'outage', audience: 'classroom' }, retry: true, retryAfterSeconds: 40 }); await wait(700);
    await inView('.hps-error-banner-retry', `${label}: button`);
    const b = await browser.evaluate(`(()=>{const e=document.querySelector('.hps-error-banner-retry');return {text:e.textContent,off:e.disabled}})()`);
    assert.match(b.text, /^다시 보내기 \((40|3\d)초\)$/); assert.equal(b.off, true);
    await shot(`${name}-${dark ? 'dark' : 'light'}-${width}-locked`);
    const c = await colours('.hps-error-banner-retry'); assert.ok(contrast(c) >= 4.5, `${label}: the locked button is readable ${c}`);
    await browser.evaluate('void(window.skip+=41000)');
    assert.ok(await until(`!document.querySelector('.hps-error-banner-retry').disabled`), `${label}: unlocked`);
    assert.equal(await browser.evaluate(`posted.filter(m=>m.type==='retryMessage').length`), 0, `${label}: nothing sent by itself`);
    await inView('.hps-error-banner-retry', `${label}: button`); await shot(`${name}-${dark ? 'dark' : 'light'}-${width}-90s`);
    await browser.evaluate(`(()=>{const b=document.querySelector('.hps-error-banner-retry');b.click();b.click()})()`);
    assert.ok(await until(`posted.some(m=>m.type==='retryMessage')`)); await wait();
    assert.equal(await browser.evaluate(`posted.filter(m=>m.type==='retryMessage').length`), 1, `${label}: one request per press`);
    cases++;
  }
  // One Lime button on a lesson seat: region A's Primary, until 다시 보내기 can be pressed.
  for (const dark of [false, true]) for (const [width, height] of [[304, 740], [1280, 800]]) {
    const label = `lesson/${dark ? 'dark' : 'light'}/${width}`, step = '.hp-mission .hp-cta-primary', retry = '.hps-error-banner .hps-error-banner-retry';
    const lime = () => browser.evaluate(`[...document.querySelectorAll('.hps-shell *')].filter(e=>getComputedStyle(e).backgroundColor==='rgb(181, 242, 15)'&&e.getClientRects().length).map(e=>e.matches(${JSON.stringify(step)})?'step':e.matches(${JSON.stringify(retry)})?'retry':e.className||e.tagName)`);
    const only = async (want, when) => { let l; for (const end = Date.now() + 3000; ;) { l = await lime(); if (l.join() === want || Date.now() > end) break; await wait(40); } assert.deepEqual(l, [want], `${label}: one Lime button ${when}`); };
    const place = () => browser.evaluate(`[...document.querySelectorAll('.hp-mission, .hp-mission *')].map(e=>{const r=e.getBoundingClientRect();return [e.tagName,e.textContent.slice(0,20),e.getAttribute('aria-current'),r.left,r.top,r.width,r.height].join()}).join(' | ')`);
    const look = (sel) => browser.evaluate(`(()=>{const c=getComputedStyle(document.querySelector(${JSON.stringify(sel)}));return {ring:c.boxShadow,weight:+c.fontWeight}})()`);
    await open(LESSON, width, height, dark, LIME); await only('step', 'while the turn runs'); const at = await place();
    await host({ type: 'streamError', streamId: 's1', error: TURN_DELAY_END_TEXT, activityUnavailable: { cause: 'outage', audience: 'classroom' }, retry: true, retryAfterSeconds: 40 });
    assert.ok(await until(`document.querySelector(${JSON.stringify(retry)})?.disabled`), `${label}: locked`); await only('step', 'while 다시 보내기 is locked');
    await browser.evaluate('void(window.skip+=41000)'); await only('retry', 'when 다시 보내기 can be pressed');
    for (const sel of [retry, step]) { const c = await colours(sel); assert.ok(contrast(c) >= 4.5, `${label}: ${sel} is readable ${c}`); }
    assert.equal(await place(), at, `${label}: the lesson header does not move by a pixel`);
    const now = await look(step), next = await look('.hp-mission-action:not(.hp-mission-action-now) button');
    assert.ok(/inset/.test(now.ring) && next.ring === 'none' && now.weight > next.weight, `${label}: the current step stands out from the next ${JSON.stringify([now, next])}`);
    for (const word of ['문제 보내기', '닫기']) assert.ok(await browser.evaluate(`[...document.querySelectorAll('.hps-error-banner button')].some(e=>e.textContent.includes('${word}'))`), `${label}: ${word}`);
    await inView(retry, `${label}: button`); await shot(`lesson-${dark ? 'dark' : 'light'}-${width}-90s`);
    await browser.evaluate(`[...document.querySelectorAll('.hps-error-banner button')].find(e=>e.textContent.includes('닫기')).click()`);
    assert.ok(await until(`!document.querySelector('.hps-error-banner')`)); await only('step', 'after the notice is closed');
    cases++;
  }
  // 멈추기 while refused: the notice and its button are in view.
  await open(SEATS.class, 304, 740, true);
  await host({ type: 'turnDelay', streamId: 's1', state: 'waiting' }); await host({ type: 'streamStopped', streamId: 's1' }); await wait(700);
  await inView('[data-testid=stop-resend]', 'stop notice button'); await shot('class-dark-304-stopped');
  assert.match(await browser.evaluate(`document.querySelector('.hps-stop-notice').textContent`), /^답변을 멈췄어요\. 다시 보내거나 새로 적어 주세요\.다시 보내기$/);
  // A reader who scrolled up is not pulled down by the hint.
  await open(SEATS.class, 1280, 800, false);
  await browser.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 300, y: 300, deltaX: 0, deltaY: -600 }); await wait(500);
  const at = await browser.evaluate(`document.querySelector('.hps-messages').scrollTop`);
  await browser.evaluate('void(window.skip+=25000)'); assert.ok(await until(`document.querySelector('.hps-long-step')`)); await wait(700);
  const after = await browser.evaluate(`document.querySelector('.hps-messages').scrollTop`);
  assert.ok(Math.abs(after - at) < 2, `a reader further up stays there (${at} -> ${after})`);
  console.log(`PASS turn-delay browser: ${cases} seat/theme/width cases, stop notice, reader kept`);
} finally { await browser.close(); }
