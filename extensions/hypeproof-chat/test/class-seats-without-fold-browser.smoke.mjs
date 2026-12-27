// REQ-STUDIO-CLASS-CHAT-VISIBLE: the two class seats whose rail does not fold - a class without a lesson, and a lesson with a work
// block. Seen in the app at 1280x800: 24px of conversation, and the composer over the answer. The shipped App, synthetic data.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chatConfig } from './sx-screen-fixtures.mjs';
import { findChromium, launch } from './lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) throw Error('Chromium required: the two class seats were not checked');
const root = fileURLToPath(new URL('../webview-ui/', import.meta.url));
const app = await build({ entryPoints: [root + 'src/main.tsx'], bundle: true, platform: 'browser', format: 'iife', outdir: 'class-seat-assets', write: false, loader: { '.svg': 'dataurl' }, logLevel: 'silent' });
const css = app.outputFiles.find(f => f.path.endsWith('.css')).text, script = app.outputFiles.find(f => f.path.endsWith('.js')).text;
const evidence = process.env.CLASS_SEATS_EVIDENCE; if (evidence) mkdirSync(evidence, { recursive: true });
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// What the app draws under the conversation of such a seat: the model the teacher set, the thinking depth, the usage panel; and above it the list of what the AI can do.
const model_selection = { revision: 'hps-model-selection/1', runtime: 'agent-sdk', provider: 'anthropic', default: 'claude-haiku-5-5', source: 'profile', choices: [{ alias: 'claude-haiku-5-5', id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', effort: { default: 'medium', allowed: ['low', 'medium'] } }] };
const effort = { value: 'medium', source: 'course', allowed: ['low', 'medium'], locked: false };
// The teacher fixed both: each has its reason beside it.
const cohortSettings = { model: true, effort: true };
const base = chatConfig(3);
const aiCapabilities = [{ key: 'read', label: '작업 폴더의 파일 읽기', on: true }, { key: 'write', label: '작업 폴더의 파일 고치기', on: true, asks: true }];
const work = chatConfig(3, { effort, cohortSettings, aiCapabilities, profile: { ...base.profile, activity_kind: 'classroom', model_selection } });
const rehearsal = { ...work, rehearsalSeat: true, rehearsalPanel: { stucks: [{ id: 's1', expected_stuck: '예상 막힘 하나' }], route: { rehearsalModel: '모델 가', lessonModel: '모델 나', minor: true } }, profile: { ...work.profile, rehearsal: { version: 'm1', judged: false } } };
const rows = structuredClone(work); delete rows.profile.lesson;
assert.ok(work.profile.lesson.content.steps[0].ui, 'the first step has a work block');
// The learner has written a goal: it shares the row over the message box.
const { course_id, version, sha256 } = work.profile.lesson;
work.studentGoal = { lesson: { course_id, version, sha256 }, activity: work.activity.id, goal: '동생이 준비물을 혼자 챙긴다', criteria: ['한 명이 해 본다'], revision: 1, status: 'active' };

const help = { generation: 1, draft_key: 'synthetic', availability: { state: 'unknown' }, seat: null, draft: { question: '', turnId: null, duration: 30, updated_at: 0 }, turns: [], envelope: null, current: [], history: [], refresh: { state: 'never', at: null }, note: null };
// An invited track has no classroom mark of its own.
const invited = structuredClone(rows); delete invited.profile.activity_kind; invited.profile.invite_track = { name: '초대 수업' }; invited.activity.kind = 'personal';
const answer = '좋아요. 먼저 누가 언제 불편한지 정해 봐요. '.repeat(3);

const browser = await launch(bin);
const run = code => browser.evaluate(code);
const host = data => run(`window.dispatchEvent(new MessageEvent('message',{data:${JSON.stringify(data)}}))`);
const look = () => run(`(()=>{const q=s=>document.querySelector(s),r=s=>{const e=q(s);if(!e)return null;const b=e.getBoundingClientRect();return [Math.round(b.top),Math.round(b.bottom)]},m=q('.hps-messages'),l=m.getBoundingClientRect();
  let seen=0;for(let y=Math.max(0,Math.ceil(l.top));y<l.bottom&&y<innerHeight;y+=2){const e=document.elementFromPoint(l.left+l.width/2,y);if(e&&m.contains(e))seen+=2}
  const b=[...document.querySelectorAll('.hps-msg-assistant .hps-msg-body')].at(-1)?.getBoundingClientRect();let read=0;
  if(b)for(let y=Math.ceil(b.top)+1;y<b.bottom;y+=2){const e=y>=0&&y<innerHeight&&document.elementFromPoint(b.left+8,y);if(e&&m.contains(e))read+=2}
  return {seen,read,answer:b?Math.round(b.height):null,field:r('.hps-input-area textarea'),foot:r('.hps-input-area'),block:r('.hp-step-work'),rail:r('.hps-class-work'),page:document.scrollingElement.scrollHeight,wide:document.documentElement.scrollWidth>innerWidth,
    settings:q('.hps-conversation-settings')?.open??null,goal:Math.round(q('.hps-goal-strip-text')?.getBoundingClientRect().width??0),rows:[...document.querySelectorAll('.hp-help > summary,.hps-artifact-approval > summary')].map(e=>{const p=e.parentElement.getBoundingClientRect(),s=e.getBoundingClientRect();return [Math.round(p.height),Math.round(s.height)]})}})()`);
const press = async selector => {
  const at = await run(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(),x=r.left+40,y=r.top+r.height/2,h=document.elementFromPoint(x,y);return {x,y,hit:!!h?.closest(${JSON.stringify(selector)})}})()`);
  assert.ok(at.hit, `${selector} can be pressed`);
  for (const type of ['mousePressed', 'mouseReleased']) await browser.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: 1 });
  await wait(200);
};
let cases = 0; const failed = [];
const check = (ok, what) => { if (!ok) { failed.push(what); console.log('not ok', what); } };
try {
  // Seat, window (1280x733 is the panel of a 1280x800 window, 944x533 the one of a 1024x600 laptop), least height of the conversation.
  for (const [name, config, w, h, floor] of [['no lesson', rows, 1280, 733, 220], ['no lesson', rows, 944, 533, 180], ['an invited track without a lesson', invited, 1280, 733, 220], ['a work block', work, 1280, 733, 200], ['a work block', work, 944, 533, 180], ['a rehearsed work block', rehearsal, 1280, 733, 200], ['a rehearsed work block', rehearsal, 944, 533, 180]]) {
    const isRows = !config.profile.lesson, tag = `${name}, ${w}x${h}`, low = h < 641;
    await browser.load(`<html lang="ko"><style>${css}</style><body class="vscode-dark" style="margin:0"><div id="root"></div><script>
      if(!crypto.randomUUID){let n=0;crypto.randomUUID=()=>'00000000-0000-4000-8000-'+String(++n).padStart(12,'0');}window.posted=[];
      window.acquireVsCodeApi=()=>({postMessage(m){posted.push(m)},getState:()=>undefined,setState(){}});</script><script>${script}</script></body></html>`, { width: w, height: h, dark: true, appReady: true });
    await host({ type: 'config', config }); await wait(150); await host({ type: 'helpState', help, activityId: config.activity.id }); await wait(400);
    const shot = async (when) => { if (evidence) { const s = await browser.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(`${evidence}/${tag.replaceAll(/[ ,]+/g, '-')}-${when}.png`, Buffer.from(s.data, 'base64')); } };
    const before = await look(); console.log(tag, 'before a message', JSON.stringify(before)); await shot('before');
    assert.equal(before.rows.length, 2, `${tag}: help and approval are drawn, as in the app`);
    // A low window has no room for the block and the conversation together: there the panel scrolls, and only a message brings it into sight.
    if (!(low && !isRows)) check(before.seen >= floor, `${tag}: ${before.seen}px of the conversation before a message`);
    check(before.settings === false, `${tag}: the settings are one closed row`);
    if (config === work) check(before.goal >= 100, `${tag}: the learner's goal can be read: ${before.goal}px`);
    if (isRows) check(before.rows.every(([box, line]) => box <= 46 && line >= 44), `${tag}: help and approval are one row each: ${JSON.stringify(before.rows)}`);
    else if (!low) {
      // The box starts at the step: its guidance row and the top of the block are there without scrolling. A rehearsal has a band more.
      const top = await run(`(()=>{const b=document.querySelector('.hps-class-work')?.getBoundingClientRect()??{top:0,bottom:innerHeight,height:0},w=document.querySelector('.hp-step-work'),r=w.getBoundingClientRect(),h=document.elementFromPoint(r.left+r.width/2,r.top+20);return {box:Math.round(b.height),above:Math.round(r.top-b.top),shown:Math.round(Math.min(r.bottom,b.bottom)-r.top),of:Math.round(r.height),hit:!!h&&w.contains(h)}})()`);
      console.log(tag, 'the block', JSON.stringify(top)); check(top.hit && top.shown >= (config === rehearsal ? 60 : 110), `${tag}: the work block is in sight without scrolling: ${JSON.stringify(top)}`);
    }
    await run(`document.querySelector('.hps-input textarea').focus()`); await browser.send('Input.insertText', { text: '동생이 준비물을 자꾸 까먹어요' });
    for (const type of ['keyDown', 'keyUp']) await browser.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) });
    await wait(200);
    const sent = JSON.parse(await run(`JSON.stringify(window.posted.find(m=>m.type==='sendMessage')??null)`)); assert.ok(sent, `${tag}: the message is sent`);
    await host({ type: 'streamStart', streamId: 's', messageId: 'a', userMessageId: sent.userMessageId }); await host({ type: 'streamChunk', streamId: 's', delta: answer }); await host({ type: 'streamEnd', streamId: 's' }); await wait(700);
    const after = await look(); console.log(tag, 'after an answer', JSON.stringify(after)); await shot('after');
    check(after.seen >= floor, `${tag}: ${after.seen}px of the conversation after an answer`);
    check(after.read >= after.answer - 6, `${tag}: the whole answer is in sight without scrolling: ${after.read} of ${after.answer}px`);
    check(after.field[0] >= 0 && after.field[1] <= h && after.foot[1] <= h + 1 && after.page <= h && !after.wide, `${tag}: the message box is whole: ${JSON.stringify(after)}`);
    if (isRows) {
      if (low) await run(`document.querySelector('.hps-shell').scrollTop=0`);
      await press('.hp-help > summary');
      assert.equal(await run(`document.querySelector('.hp-help').open`), true, `${tag}: one press opens the help request`);
      const open = await look(), field = await run(`(()=>{const e=document.querySelector('[data-help-question]');e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect(),h=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return h===e})()`);
      await shot('help-open'); check(field && open.foot[1] <= h + 1 && open.field[0] >= 0, `${tag}: with help open its question can be written and the message box is whole: ${field} ${JSON.stringify(open)}`);
      await run(`document.querySelector('.hp-help > summary').scrollIntoView({block:'nearest'})`);
      await press('.hp-help > summary');
    }
    if (!isRows) {
      // Every control of the block comes into sight in its own box, clear of the header and the composer.
      const hidden = await run(`(()=>{const out=[];for(const e of document.querySelectorAll('.hps-class-work :is(button,summary,textarea,input,select)')){if(!e.checkVisibility()||!e.offsetHeight||e.disabled||(e.closest('details:not([open])')&&e.closest('details:not([open])')!==(e.matches('summary')&&e.parentElement)))continue;e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect(),h=document.elementFromPoint(r.left+r.width/2,r.top+Math.min(r.height,40)/2);if(!h||!(e.contains(h)||h.contains(e)&&h.closest('.hps-class-work')))out.push([(e.textContent||e.className).slice(0,30),Math.round(r.top),Math.round(r.bottom),h?.className].join('/'))}return out})()`);
      check(!hidden.length, `${tag}: controls of the block that stay hidden: ${hidden}`);
      if (!low) check((await look()).seen >= floor, `${tag}: working in the block leaves the conversation where it is`);
    }
    // One press on the settings row shows both of the teacher's reasons whole, and the message box stays.
    if (low) await run(`document.querySelector('.hps-shell').scrollTop=1e6`);
    await press('.hps-conversation-settings > summary');
    const reasons = await run(`[...document.querySelectorAll('.hps-conversation-settings select')].map(s=>{const e=document.getElementById(s.getAttribute('aria-describedby'));if(!e)return 'none';const r=e.getBoundingClientRect(),x=r.left+Math.min(r.width/2,60);return [r.top+2,r.bottom-2].every(y=>e.contains(document.elementFromPoint(x,y)))?'whole':'cut'})`), opened = await look(); await shot('settings-open');
    console.log(tag, 'settings open', JSON.stringify([reasons, opened.seen, opened.field, opened.foot]));
    check(reasons.length === 2 && reasons.every(r => r === 'whole') && opened.field[0] >= 0 && opened.field[1] <= h && opened.foot[1] <= h + 1, `${tag}: the opened settings show both reasons whole: ${JSON.stringify([reasons, opened])}`);
    cases++;
  }
} finally { await browser.close(); }
assert.deepEqual(failed, [], 'the two seats');
console.log(`PASS class-seats-without-fold: ${cases} windows, the conversation and the answer are in sight, help one press away, the work block open`);
