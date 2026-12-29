// REQ-STUDIO-CLASS-CHAT-VISIBLE — a learner's class seat with a lesson keeps the conversation on the screen. Measured in
// the released app (v2026.1223.0, "창업 레인", 1280x800 window): the lesson rail stood 1,250px tall between the header and
// the transcript, so the transcript was 24px high and 650px under the window's edge, and no answer could be read.
// Mounted ChatPanel, shipped stylesheet, headless Chromium, with every rail block the class seat draws.
// Fails without a browser: a layout nobody measured has not passed.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chatConfig, chatPanelProps } from './sx-screen-fixtures.mjs';
import { THEMES } from './lib/vscode-default-themes.mjs';
import { findChromium, launch } from './lib/headless-chromium.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const messages = [
  { id: 'u1', role: 'user', content: '치과 예약을 받는 간단한 페이지를 만들어줘', createdAt: 1 },
  { id: 'a1', role: 'assistant', content: '첫 화면을 만들었어요. 날짜와 시간을 고르고 신청해 보세요. '.repeat(6), createdAt: 2 },
];
const props = chatPanelProps({ messages });
const callbacks = Object.entries(props).filter(([, v]) => typeof v === 'function').map(([k]) => `${k}:()=>{}`).join(',');
const data = Object.fromEntries(Object.entries(props).filter(([, v]) => typeof v !== 'function'));
const asset = await build({ entryPoints: [`${root}/webview-ui/src/main.tsx`], bundle: true, write: false, outdir: 'out', loader: { '.svg': 'dataurl' }, logLevel: 'silent' });
const css = asset.outputFiles.find((f) => f.path.endsWith('.css')).text;
const js = (await build({ stdin: { contents: `import React from 'react';import{createRoot}from'react-dom/client';import{ChatPanel}from'./src/ChatPanel';import{DoctorNoticeLine}from'./src/ProblemReportDialog';
const root=createRoot(document.getElementById('root'));const data=${JSON.stringify(data)};
window.mount=(config,notice,messages)=>root.render(<>{notice&&<DoctorNoticeLine notice={{id:'n',code:'sdk_missing',text:'알림',fix:{label:'다시 받기'}}} onAnswer={()=>{}}/>}<ChatPanel {...data} {...(messages?{messages}:{})} {...{${callbacks}}} config={config}/></>);`, loader: 'tsx', resolveDir: `${root}/webview-ui` }, bundle: true, write: false, loader: { '.svg': 'dataurl', '.css': 'empty' }, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'silent' })).outputFiles[0].text;

const bin = findChromium();
if (!bin) throw Error('Chromium required: the class chat layout was not checked');
const browser = await launch(bin), evidence = process.env.CLASS_CHAT_EVIDENCE;
if (evidence) mkdirSync(evidence, { recursive: true });
const delay = (ms = 120) => new Promise((r) => setTimeout(r, ms));
const lesson = chatConfig(3, { aiCapabilities: [{ id: 'file.write', label: '파일 만들기', allowed: true }, { id: 'shell', label: '명령 실행', allowed: false }], effort: undefined });
// A step's work block (its `ui`) is the learner's work and keeps the open rail; the fold is for lessons without one.
const withBlock = structuredClone(lesson);
for (const step of lesson.profile.lesson.content.steps) delete step.ui;
assert.ok(withBlock.profile.lesson.content.steps[0].ui, 'the fixture\'s first step has a work block');
// The class templates have steps but no mission of their own (`learning`); a course with completion conditions has a taller header.
const withMission = structuredClone(lesson);
delete lesson.profile.lesson.content.learning;
assert.ok(withMission.profile.lesson.content.learning, 'the fixture has a mission');
const { course_id, version, sha256 } = lesson.profile.lesson;
lesson.studentGoal = { lesson: { course_id, version, sha256 }, activity: lesson.activity?.id ?? null, goal: '환자가 혼자 예약을 마친다', criteria: ['한 명이 해 본다'], revision: 1, status: 'active' };
// Every class seat draws "AI 안내" in the header once the list was read; it took a row of its own at half width.
lesson.lessonCapabilityEntry = { id: 'entry', seen: true };
const friends = ['초코', '나비', '붕붕', '뽀로', '찍찍', '햄찌', '앵무', '도토', '라쿤'].map((guest, i) => ({ id: `w${i}`, guest, emoji: '🐕', chip: guest, aliases: [] }));
const card = { object_id: 'o1', revision: 1, kind: 'notice', title: '오늘 공지', body: '3시에 다시 모여요', links: [], received_at: 1, is_new: true, withdrawn: false };
const inbox = { run: 'r', student: 's', generation: 1, ended: false, offline: false, cards: [card], unread: 1 };
const measure = `(()=>{const q=s=>document.querySelector(s),r=e=>{if(!e)return null;const b=e.getBoundingClientRect();return {top:b.top,bottom:b.bottom,h:b.height}};
  const a=[...document.querySelectorAll('.hps-msg-assistant')].at(-1);
  return {vh:innerHeight,messages:r(q('.hps-messages')),input:r(q('.hps-shell textarea')),footer:r(q('.hps-input-area')),answer:r(a),
    fold:q('.hps-conversation-support')?{open:q('.hps-conversation-support').open,h:r(q('.hps-conversation-support')).h,goal:!!q('.hps-conversation-support .hp-rail-goal'),lesson:!!q('.hps-conversation-support .hp-rail-lesson'),done:!!q('.hps-conversation-support .hps-lesson-done')}:null,
    settings:!!q('.hps-conversation-settings'),goalText:q('.hps-goal-strip-text')?.getBoundingClientRect().width,undoRoom:(()=>{const u=q('.hps-undo-toast'),f=q('.hps-input-area');if(!u)return 0;const a=f.offsetHeight,d=u.style.display;u.style.display='none';const b=f.offsetHeight;u.style.display=d;return a-b})(),inboxInFold:!!q('.hps-conversation-support .hp-inbox[data-inbox-generation]'),inbox:!!q('.hp-inbox[data-inbox-generation]'),
    small:[...document.querySelectorAll('.hps-conversation-support > summary,.hps-conversation-settings > summary')].filter(e=>e.getBoundingClientRect().height<43.9).length,
    wide:document.documentElement.scrollWidth>innerWidth}})()`;
const open = (width, height, dark) => {
  const vars = Object.entries(THEMES[dark ? 'Dark+' : 'Light+']).filter(([k, v]) => typeof v === 'string' && !['kind', 'file'].includes(k)).map(([k, v]) => `--vscode-${k.replaceAll('.', '-')}:${v}`).join(';');
  return browser.load(`<html style="${vars}"><style>${css}</style><body class="${dark ? 'vscode-dark' : 'vscode-light'}" style="margin:0"><div id="root"></div><script>window.posted=[];window.acquireVsCodeApi=()=>({postMessage:m=>posted.push(m),getState:()=>({}),setState:()=>{}});</script><script>${js}</script></body></html>`, { width, height, dark });
};
let cases = 0;
try {
  for (const dark of [false, true]) for (const [width, height, floor] of [[1200, 733, 240], [1470, 805, 300], [800, 733, 390], [720, 790, 440], [600, 733, 260], [690, 733, 240]]) for (const notice of [false, true]) {
    const tag = `${dark ? 'dark' : 'light'} ${width}x${height}${notice ? ' with a notice above' : ''}`;
    await open(width, height, dark);
    // 600px: a page is open beside the conversation (half of a 1200px window), here with the nine friends of the children's class.
    const seat = width === 600 ? { ...lesson, profile: { ...lesson.profile, worlds: friends } } : lesson;
    await browser.evaluate(`mount(${JSON.stringify(seat)},${notice})`); await delay();
    const m = await browser.evaluate(measure);
    if (evidence) { const shot = await browser.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(`${evidence}/${tag.replaceAll(' ', '-')}.png`, Buffer.from(shot.data, 'base64')); }
    // What counts is the part the composer does not cover (it sticks to the lower edge over the conversation).
    const seen = Math.min(m.messages.bottom, m.footer.top) - m.messages.top;
    console.log(`${tag}: ${Math.round(seen)}px, floor ${notice ? floor - 90 : floor}`);
    assert.ok(seen >= (notice ? floor - 90 : floor), `${tag}: ${seen}px of the conversation can be seen`);
    assert.ok(m.messages.top >= 0 && m.messages.bottom <= m.vh + 1, `${tag}: the conversation is inside the window: ${JSON.stringify(m.messages)}`);
    assert.ok(m.answer.top < m.messages.bottom - 40 && m.answer.bottom > m.messages.top + 40, `${tag}: the last answer is on screen: ${JSON.stringify(m.answer)}`);
    assert.ok(m.input.bottom <= m.vh + 1 && m.footer.bottom <= m.vh + 1, `${tag}: the composer is wholly on screen: ${JSON.stringify([m.input, m.footer])}`);
    assert.deepEqual([m.fold?.open, m.fold?.goal, m.fold?.lesson, m.fold?.done, m.settings, m.small, m.wide], [false, true, true, true, true, 0, false], `${tag}: guidance and settings are folded, whole and reachable`);
    assert.ok(m.goalText >= 100 && m.undoRoom === 0, `${tag}: the own goal can be read, and the empty undo line takes no room: ${m.goalText}px, ${m.undoRoom}px high`);
    // Open the guidance: it scrolls in itself and the conversation keeps a floor.
    await browser.evaluate(`document.querySelector('.hps-conversation-support').open=true`); await delay();
    const o = await browser.evaluate(measure);
    assert.ok(o.messages.h >= 200, `${tag}: with the guidance open the conversation keeps ${o.messages.h}px`);
    cases++;
    if (notice) continue;
    // Open the learner's own goal above the composer: it scrolls in its own box, the conversation stays.
    await browser.evaluate(`document.querySelector('.hps-conversation-support').open=false;document.querySelector('.hps-goal-strip').click()`); await delay();
    const g = await browser.evaluate(measure);
    if (width >= 1000) assert.ok(g.messages.h >= 200 && g.footer.top - g.messages.top >= 20, `${tag}: with the own goal open the conversation is still seen: ${JSON.stringify([g.messages, g.footer])}`);
    await browser.evaluate(`document.querySelector('.hps-goal-strip').click()`); await delay();
    // An instructor's message is drawn above the fold, never inside it.
    await browser.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:{type:'inboxState',inbox:${JSON.stringify(inbox)}}}))`); await delay();
    const i = await browser.evaluate(measure);
    assert.deepEqual([i.inbox, i.inboxInFold], [true, false], `${tag}: the instructor's message is outside the fold`);
  }
  for (const [width, floor] of [[1200, 180], [600, 60]]) {
    await open(width, 733, false); await browser.evaluate(`mount(${JSON.stringify(withMission)},false)`); await delay();
    const h = await browser.evaluate(measure), seen = h.footer.top - h.messages.top;
    assert.ok(seen >= floor, `${width}px, a course with completion conditions: ${seen}px of the conversation can be seen`);
  }
  // Small class laptops (1024x600 and 1366x768, whole and beside a page), larger text and a lesson with long texts.
  const long = structuredClone(lesson);
  for (const step of long.profile.lesson.content.steps) { step.hint = '무엇이 불편한지 한 문장으로 적어 보고, 누가 그 일을 겪는지도 함께 적어 보세요. '.repeat(6); step.title = `${step.title ?? '단계'} 아주 긴 이름을 가진 단계예요 끝까지 읽어 주세요`; }
  const inFold = `(()=>{const t=document.querySelector('.hps-lesson-tip');return t&&{fold:!!t.closest('.hps-conversation-support'),buttons:[...t.querySelectorAll('button')].map(b=>b.getAttribute('aria-label')??b.textContent)}})()`;
  const TIP = ['입력창에 넣기', '팁 그만 보기', '이 단계 도움말 닫기'];
  for (const [name, config, less] of [['', lesson, 0], ['large text', { ...lesson, textSize: 'large' }, 55], ['largest text', { ...lesson, textSize: 'xlarge' }, 60], ['long lesson', long, 110]])
    for (const [w, h, most] of [[944, 533, 235], [472, 533, 220], [1286, 701, 220], [643, 701, 320]]) {
      // The largest text in half a small window: in the letters of Windows the hint in the empty box takes a third line (153px there).
      const floor = w === 472 && name === 'largest text' ? most - 15 : most;
      const tag = `${w}x${h} ${name}`;
      await open(w, h, false); await browser.evaluate(`mount(${JSON.stringify(config)},false)`); await delay();
      const m = await browser.evaluate(measure), seen = Math.min(m.messages.bottom, m.footer.top) - m.messages.top;
      if (evidence) { const shot = await browser.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(`${evidence}/s-${tag.trim().replaceAll(' ', '-')}.png`, Buffer.from(shot.data, 'base64')); }
      console.log(`${tag}: ${Math.round(seen)}px, floor ${floor - less}`);
      assert.ok(seen >= floor - less, `${tag}: ${seen}px of the conversation can be seen`);
      assert.ok(m.input.bottom <= m.vh && m.footer.bottom <= m.vh + 1 && !m.wide && m.small === 0, `${tag}: composer whole, nothing cut: ${JSON.stringify([m.input, m.footer, m.wide, m.small])}`);
      assert.deepEqual(await browser.evaluate(inFold), { fold: w < 900 || h <= 640, buttons: TIP }, `${tag}: the tip keeps its buttons, in the fold where room is short`);
      cases++;
    }
  // A line above the chat, on seats without the fold too: a step with a work block, and a class without a lesson. The page is no
  // taller than the window (1024x600 and a page beside it, half of a 14 inch MacBook), so the composer stays whole.
  const noLesson = structuredClone(lesson); delete noLesson.profile.lesson; delete noLesson.studentGoal;
  for (const [name, config] of [['a work block', withBlock], ['no lesson', noLesson], ['the lesson', lesson]]) for (const [w, h] of [[944, 533], [472, 533], [720, 790]]) {
    await open(w, h, false); await browser.evaluate(`mount(${JSON.stringify(config)},true)`); await delay();
    const [page, top, foot, line, talk] = await browser.evaluate(`(()=>{const r=s=>document.querySelector(s).getBoundingClientRect();return [document.scrollingElement.scrollHeight,r('.hps-input-area').top,r('.hps-input-area').bottom,r('.hps-problem-offer').height,r('.hps-messages').height]})()`);
    assert.ok(talk >= 219, `${w}x${h}, ${name}, a line above the chat: the conversation keeps ${talk}px`);
    assert.ok(page <= h && top > line && foot <= h + 1 && line > 20, `${w}x${h}, ${name}, a line above the chat: the page is ${page}px tall, the composer stands from ${top}px to ${foot}px, the line is ${line}px`);
    cases++;
  }
  // The keyboard, there: whatever Tab reaches outside the composer comes to rest between the sticky header and the sticky
  // composer, whole (what lies on top at five of its points). A step with a work block too: a low window gives its header
  // lower or no sticking, so no button lies under it.
  const focused = `(()=>{const e=document.activeElement,foot=document.querySelector('.hps-input-area');if(!e||e===document.body||foot.contains(e))return null;const r=e.getBoundingClientRect();
    const hit=[[.5,.5],[.1,.15],[.9,.15],[.1,.85],[.9,.85]].filter(([x,y])=>{const h=document.elementFromPoint(r.left+r.width*x,r.top+r.height*y);return h&&(e.contains(h)||h.contains(e)&&!h.matches('.hps-input-area,.hp-mission,#root'))}).length;
    const shell=document.querySelector('.hps-shell'),cs=getComputedStyle(shell),rail=e.closest('.hp-rail-lesson'),rr=rail&&rail.getBoundingClientRect();
    return {box:[Math.round(r.left),Math.round(r.right),innerWidth],over:[[.1,.15],[.9,.15],[.1,.85],[.9,.85]].map(([x,y])=>{const h=document.elementFromPoint(r.left+r.width*x,r.top+r.height*y);return h&&(h.className||h.tagName)}),what:(e.getAttribute('aria-label')||e.textContent||e.className).trim().slice(0,30),at:[Math.round(r.top),Math.round(r.bottom)],composer:Math.round(foot.getBoundingClientRect().top),hit,pad:[cs.scrollPaddingTop,cs.scrollPaddingBottom],scroll:[shell.scrollTop,shell.scrollHeight,shell.clientHeight],rail:rr&&[Math.round(rr.top),Math.round(rr.bottom),rail.scrollTop],list:(l=>l&&[Math.round(l.getBoundingClientRect().top),Math.round(l.getBoundingClientRect().bottom),l.scrollTop,l.scrollHeight,l.clientHeight,getComputedStyle(l).overflowY])(e.closest('.hps-messages')),parent:e.parentElement.className}})()`;
  // The panel scrolls smoothly, after mounting and to a focused control, so a box read at once can be one in motion. This
  // waits until the focused element and everything that scrolls around it stood still for some frames in a row. It decides
  // nothing about the layout: what never comes to rest fails here, what rests in the wrong place fails in the check after it.
  // The limit counts frames, not seconds: a busy machine draws a frame only every few seconds while nothing moves.
  const atRest = async (frames, tag) => assert.equal((await browser.send('Runtime.evaluate', { returnByValue: true, awaitPromise: true, expression: `new Promise(done=>{let last='',same=0,drawn=0;
    const look=()=>{const e=document.activeElement,r=e.getBoundingClientRect(),p=[scrollX,scrollY,r.left,r.top,r.width,r.height];for(let n=document.querySelector('.hps-messages');n;n=n.parentElement)p.push(n.scrollTop);for(let n=e;n;n=n.parentElement)p.push(n.scrollTop,n.scrollLeft);
      const now=p.join();same=now===last?same+1:0;last=now;same>=${frames}?done(true):++drawn>600?done(false):requestAnimationFrame(look)};requestAnimationFrame(look)})` })).result.value, true, `${tag}: the panel comes to rest`);
  // Tab and Shift+Tab through the panel; every stop outside the composer must be wholly in sight.
  const walk = async (name, config, w, h, notice, conversation) => {
    await open(w, h, false); await browser.evaluate(`mount(${JSON.stringify(config)},${notice}${conversation ? ',' + JSON.stringify(conversation) : ''})`); await delay();
    await atRest(10, `${w}x${h}, ${name}`);
    let stops = 0;
    // Per direction: how many stops were checked, and whether one of them was a control of the last answer (the far end).
    const way = { forward: 0, back: 0, lastAnswer: [false, false] };
    // No fixed number of presses: every stop is visited until the message box is reached (Tab) or focus comes back to an
    // element already visited or leaves the page (Shift+Tab). The cap below only keeps a broken loop from hanging.
    for (const modifiers of [0, 8]) {
      // The message box has the focus once the panel opens, so Tab starts from the top of the page (a point that is no stop
      // itself); Shift+Tab starts where Tab ended, at the message box.
      await browser.evaluate(`window.visited=new Set()`);
      if (!modifiers) await browser.evaluate(`(()=>{let s=document.getElementById('walk-start');if(!s){s=document.createElement('div');s.id='walk-start';s.tabIndex=-1;s.style.cssText='position:fixed;top:0;left:0;width:0;height:0';document.body.prepend(s)}s.focus()})()`);
      let ended = false;
      for (let i = 0; i < 400 && !ended; i++) {
        for (const type of ['rawKeyDown', 'keyUp']) await browser.send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers });
        const state = await browser.evaluate(`(()=>{const e=document.activeElement,dup=window.visited.has(e);window.visited.add(e);return {dup,body:e===document.body,composer:!!e.closest('.hps-input-area'),lastAnswer:!!e.closest('.hps-msg')&&e.closest('.hps-msg')===[...document.querySelectorAll('.hps-msg-assistant')].at(-1)}})()`);
        if (state.dup || state.body || (state.composer && !modifiers)) { ended = true; break; }
        if (!state.composer) await atRest(3, `${w}x${h}, ${name}, stop ${stops + 1}`);
        const f = await browser.evaluate(focused); if (!f) continue;
        way[modifiers ? 'back' : 'forward']++; if (state.lastAnswer) way.lastAnswer[modifiers ? 1 : 0] = true;
        stops++; assert.equal(f.hit, 5, `${w}x${h}, ${name}, ${notice ? 'a line above the chat' : 'no line above'}: ${modifiers ? 'Shift+Tab' : 'Tab'} brings "${f.what}" wholly into sight: ${JSON.stringify(f)}`);
      }
      assert.ok(ended, `${w}x${h}, ${name}: ${modifiers ? 'Shift+Tab' : 'Tab'} did not come to an end`);
    }
    console.log(`  keyboard ${w}x${h} ${name}: ${way.forward} stops by Tab, ${way.back} by Shift+Tab`);
    // The fewest controls before the message box are a seat without a lesson's: eight, each way.
    assert.ok(stops >= 16,`${w}x${h}, ${name}: the keyboard reached ${stops} controls`);
    assert.ok(way.forward >= 8 && way.back >= 8,`${w}x${h}, ${name}: both Tab and Shift+Tab check the controls before the message box: ${JSON.stringify(way)}`); cases++;
    return { stops, ...way };
  };
  for (const [name, config] of [['no lesson', noLesson], ['the lesson', lesson], ['a lesson with a mission', withMission]]) for (const [w, h] of [[944, 533], [472, 533], [720, 790]]) await walk(name, config, w, h, true);
  // TC-1363
  await (async function test_tc_1363_keyboard_check_covers_a_work_block_step() { for (const [w, h] of [[944, 533], [472, 533], [720, 790]]) await walk('a work block', withBlock, w, h, true); console.log('ok test_tc_1363_keyboard_check_covers_a_work_block_step'); })();
  const blockWalk = async (name, w, h) => { for (const notice of [false, true]) await walk(name, withBlock, w, h, notice); console.log(`ok ${name}`); };
  // TC-1360
  await blockWalk('test_tc_1360_944x533_work_block_has_no_covered_stops', 944, 533);
  // TC-1361
  await blockWalk('test_tc_1361_472x533_work_block_has_no_covered_stops', 472, 533);
  // TC-1362
  await blockWalk('test_tc_1362_720x790_work_block_has_no_covered_stops', 720, 790);
  // Half of a 1024px window is under 480px wide: the coach's state stands beside the name, not on it. And in a low window the
  // empty message box is one line, grows with the text and stops at three (the rest scrolls), so no typed line is lost.
  await open(472, 533, false); await browser.evaluate(`mount(${JSON.stringify(lesson)},false)`); await delay();
  const [name, state] = await browser.evaluate(`['.hps-coach-name','.hps-run-state'].map(s=>{const b=document.querySelector(s).getBoundingClientRect();return [b.left,b.right,b.top,b.bottom]})`);
  assert.ok(name[1] <= state[0] + 1 && name[1] - name[0] >= 28, `472x533: the state is beside the name: ${JSON.stringify([name, state])}`);
  await open(944, 533, false); await browser.evaluate(`mount(${JSON.stringify(lesson)},false)`); await delay();
  const box = (lines) => browser.evaluate(`(()=>{const t=document.querySelector('.hps-shell textarea');t.value=${JSON.stringify('가\n'.repeat(lines - 1) + '가')};return [t.offsetHeight,t.scrollHeight>t.clientHeight]})()`);
  const [one, three, nine] = [await box(1), await box(3), await box(9)];
  assert.ok(one[0] === 44 && three[0] >= 60 && !three[1] && nine[0] <= three[0] + 4 && nine[1], `944x533: the message box: ${JSON.stringify([one, three, nine])}`);
  cases += 2;
  // A mission without completion conditions, and a connection that is not confirmed: both stay readable at every size.
  const authored = structuredClone(withMission); delete authored.profile.lesson.content.learning.completion;
  authored.activity = { ...(authored.activity ?? { id: 'a', kind: 'classroom', workspace: '/tmp/w' }), name: '수업', verified: false };
  const words = `(()=>{const r=e=>{if(!e)return null;const b=e.getBoundingClientRect(),c=getComputedStyle(e);return b.height>=12&&b.width>=60&&c.clipPath==='none'};return [r(document.querySelector('.hp-mission-sentence')),r(document.querySelector('.hp-mission-activity')),document.querySelector('.hp-mission-activity [role=status]')?.textContent??null]})()`;
  for (const [size, less] of [[undefined, 0], ['xlarge', 1]]) for (const [w, h] of [[1200, 733], [600, 733], [944, 533], [472, 533]]) {
    const tag = `${w}x${h} mission and connection line${size ? ' largest text' : ''}`;
    await open(w, h, false); await browser.evaluate(`mount(${JSON.stringify({ ...authored, ...(size ? { textSize: size } : {}) })},false)`); await delay();
    const [mission, activity, status] = await browser.evaluate(words);
    assert.deepEqual([mission, activity], [true, true], tag); assert.match(status, /연결을 확인하지 못했습니다/, tag);
    const m = await browser.evaluate(measure), seen = Math.min(m.messages.bottom, m.footer.top) - m.messages.top;
    if (evidence) { const shot = await browser.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(`${evidence}/m-${tag.replaceAll(' ', '-')}.png`, Buffer.from(shot.data, 'base64')); }
    console.log(`${tag}: ${Math.round(seen)}px`);
    assert.ok(seen >= (less ? 60 : 95), `${tag}: ${seen}px of the conversation can be seen`);
    assert.ok(m.footer.bottom <= m.vh + 1, `${tag}: the composer is whole`);
    cases++;
  }
  // A long mission and the largest text, in the windows of small class laptops: it wraps instead of running out of the
  // header, and what the composer and the header leave of the last answer can really be seen (hit test, not boxes).
  const wordy = structuredClone(authored);
  wordy.profile.lesson.content.learning.mission = '우리 동네에서 혼자 지내는 어르신이 약 먹는 시간을 잊지 않게 도와주는 작은 화면을 만들고 옆 친구가 말없이 써 보게 한 다음 하나를 고쳐요';
  const sight = `(()=>{const m=document.querySelector('.hp-mission'),box=m.getBoundingClientRect();
    const rows=['.hp-mission-sentence','.hp-mission-activity'].map(s=>{const b=document.querySelector(s).getBoundingClientRect();return b.left>=box.left-1&&b.right<=box.right+1});
    const list=document.querySelector('.hps-messages'),l=list.getBoundingClientRect();let seen=0;
    for(let y=Math.ceil(l.top);y<l.bottom&&y<innerHeight;y+=2){const e=document.elementFromPoint(l.left+l.width/2,y);if(e&&list.contains(e))seen+=2}
    const last=[...m.querySelectorAll('button')].filter(b=>b.offsetHeight>0).at(-1);last?.focus();const k=last?.getBoundingClientRect();
    return {box:Math.round(box.height),reach:!k||(k.top>=box.top-1&&k.bottom<=box.bottom+1),rows,over:m.scrollWidth-m.clientWidth,text:document.querySelector('.hp-mission-sentence').textContent,seen}})()`;
  for (const [size, floor] of [[undefined, 90], ['xlarge', 40]]) for (const [w, h] of [[1200, 653], [600, 653], [944, 533], [472, 533]]) {
    const tag = `${w}x${h} long mission${size ? ' largest text' : ''}`;
    await open(w, h, false); await browser.evaluate(`mount(${JSON.stringify({ ...wordy, ...(size ? { textSize: size } : {}) })},false)`); await delay();
    const s = await browser.evaluate(sight);
    if (evidence) { const shot = await browser.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(`${evidence}/w-${tag.replaceAll(' ', '-')}.png`, Buffer.from(shot.data, 'base64')); }
    console.log(`${tag}: ${s.seen}px of the conversation in sight, header ${s.box}px`); assert.equal(s.reach, true, `${tag}: the last header button comes into sight with the keyboard`);
    assert.match(s.text, /어르신/, tag); assert.deepEqual([s.rows, s.over <= 0], [[true, true], true], `${tag}: nothing runs out of the header: ${JSON.stringify(s)}`);
    assert.ok(s.seen >= floor, `${tag}: ${s.seen}px of the conversation in sight`);
    cases++;
  }
  // A step with a work block and a long mission: the header does not scroll in a box of its own, so the mission is whole in it.
  const wordyBlock = structuredClone(withBlock);
  wordyBlock.profile.lesson.content.learning.mission = wordy.profile.lesson.content.learning.mission;
  delete wordyBlock.profile.lesson.content.learning.completion;
  wordyBlock.activity = authored.activity;
  // A class that has talked a while: thirty questions and answers, each answer with its own button, so far more than
  // thirty controls stand before the message box (the issue measured 86 stops).
  const talked = Array.from({ length: 30 },(_, i) => [
    { id: `tu${i}`, role: 'user', content: `${i + 1}번째 질문: 예약 화면의 이 부분을 고쳐 줄래?`, createdAt: 10 + i * 2 },
    { id: `ta${i}`, role: 'assistant', content: `${i + 1}번째 답: 날짜를 고르는 칸을 크게 바꿨어요. 직접 눌러 보고 알려 주세요.`, createdAt: 11 + i * 2 },
  ]).flat();
  // TC-1409
  // Scenario review:64012:REQ-1364:1
  // Scenario review:64012:TC-1409:1
  await (async function test_tc_1409_every_tab_stop_of_a_work_block_is_wholly_in_sight() {
    for (const [w, h] of [[944, 533], [472, 533], [720, 790]]) for (const notice of [false, true]) {
      // walk() fails on the first stop that is not wholly in sight, and when either direction does not come to an end.
      const r = await walk('a work block with a long mission and a long conversation', wordyBlock, w, h, notice, talked);
      assert.ok(r.forward > 30 && r.back > 30, `${w}x${h}: more than 30 stops each way are checked: ${JSON.stringify(r)}`);
      assert.deepEqual(r.lastAnswer, [true, true], `${w}x${h}: both walks pass the last answer's controls (Tab after its 30th press, Shift+Tab before going on to the header):${JSON.stringify(r)}`);
    }
    console.log('ok test_tc_1409_every_tab_stop_of_a_work_block_is_wholly_in_sight');
  })();
  // TC-1410
  await (async function test_tc_1410_work_block_header_does_not_scroll_on_its_own() {
    await open(472, 533, false); await browser.evaluate(`mount(${JSON.stringify(wordyBlock)},false)`); await delay();
    const s = await browser.evaluate(`(()=>{const m=document.querySelector('.hp-mission');const own=m.scrollHeight>m.clientHeight+1;const last=[...m.querySelectorAll('button')].filter(b=>b.offsetHeight>0).at(-1),k=last?.getBoundingClientRect(),b=m.getBoundingClientRect();
      const r=document.createRange();r.selectNodeContents(document.querySelector('.hp-mission-sentence'));const l=[...r.getClientRects()].at(-1);
      return {scroll:m.scrollHeight,client:m.clientHeight,own,button:!k||(k.top>=b.top-1&&k.bottom<=b.bottom+1),words:l.bottom<=b.bottom+1,text:document.querySelector('.hp-mission-sentence').textContent}})()`);
    assert.deepEqual([s.own, s.button, s.words], [false, true, true], `472x533: a work block's long mission is whole in its header: ${JSON.stringify(s)}`);
    assert.match(s.text, /어르신/);
    console.log('ok test_tc_1410_work_block_header_does_not_scroll_on_its_own');
  })();
  // TC-1411
  await (async function test_tc_1411_work_block_keeps_the_conversation_and_every_focus_in_sight() {
    const long2 = structuredClone(wordyBlock);
    for (const step of long2.profile.lesson.content.steps) { step.hint = '무엇이 불편한지 한 문장으로 적어 보고, 누가 그 일을 겪는지도 함께 적어 보세요. '.repeat(6); step.title = `${step.title ?? '단계'} 아주 긴 이름을 가진 단계예요 끝까지 읽어 주세요`; }
    for (const [w, h, floor] of [[944, 533, 125], [472, 533, 110], [643, 701, 210]]) for (const size of [undefined, 'xlarge']) {
      const config = { ...long2, ...(size ? { textSize: size } : {}) };
      await open(w, h, false); await browser.evaluate(`mount(${JSON.stringify(config)},false)`); await delay();
      // The panel of a work block scrolls as a whole in a low window: the conversation keeps its floor of height.
      const m = await browser.evaluate(measure);
      assert.ok(m.messages.h >= floor, `${w}x${h} ${size ?? 'normal'}: the conversation is ${m.messages.h}px high`);
      assert.ok(m.footer.bottom <= m.vh + 1 && !m.wide, `${w}x${h} ${size ?? 'normal'}: the composer is whole`);
      await walk(`a long lesson with a work block ${size ?? ''}`, config, w, h, false);
    }
    console.log('ok test_tc_1411_work_block_keeps_the_conversation_and_every_focus_in_sight');
  })();
  // By keyboard alone, beside a page: open the guidance, reach the tip, put it into the message.
  await open(600, 733, false); await browser.evaluate(`mount(${JSON.stringify(lesson)},false)`); await delay();
  const key = async (k, code, vk, text) => { for (const type of ['keyDown', 'keyUp']) await browser.send('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk, ...(type === 'keyDown' && text ? { text } : {}) }); await delay(30); };
  const at = () => browser.evaluate(`document.activeElement===document.body?'':document.activeElement.className+'|'+document.activeElement.textContent`);
  const tabTo = async (want) => { for (let i = 0; i < 40; i++) { if ((await at()).includes(want)) return; await key('Tab', 'Tab', 9); } assert.fail(`${want} cannot be reached by keyboard`); };
  await browser.evaluate(`document.activeElement?.blur()`);
  await tabTo('수업 안내 · 도움'); await key('Enter', 'Enter', 13, '\r');
  assert.equal((await browser.evaluate(measure)).fold.open, true, 'Enter opens the guidance');
  await tabTo('hps-lesson-tip-use'); await key('Enter', 'Enter', 13, '\r'); await delay();
  assert.equal(await browser.evaluate(`document.querySelector('.hps-shell textarea').value.includes(${JSON.stringify(lesson.profile.lesson.content.steps[0].hint.slice(0, 8))})`), true, 'the tip is in the message');
  // A long mission in a low window: Tab stops at the header itself, and the arrow keys bring its first and last words and
  // the connection line into sight. A header that shows everything is no stop.
  const part = (sel, end) => `(()=>{const box=document.querySelector('.hp-mission').getBoundingClientRect(),r=document.createRange();r.selectNodeContents(document.querySelector('${sel}'));const l=[...r.getClientRects()].at(${end ? -1 : 0});return l.top>=box.top-1&&l.bottom<=box.bottom+1})()`;
  for (const [size, w, h] of [['xlarge', 944, 533], ['xlarge', 472, 533], [undefined, 472, 400]]) {
    const tag = `${w}x${h} ${size ?? 'normal'} text, header by keyboard`;
    await open(w, h, false); await browser.evaluate(`mount(${JSON.stringify({ ...wordy, ...(size ? { textSize: size } : {}) })},false)`); await delay();
    assert.equal(await browser.evaluate(`(()=>{const m=document.querySelector('.hp-mission');return m.scrollHeight>m.clientHeight+1})()`), true, `${tag}: it scrolls`);
    await browser.evaluate(`document.activeElement?.blur()`);
    for (let i = 0; i < 40 && !(await browser.evaluate(`document.activeElement===document.querySelector('.hp-mission')`)); i++) await key('Tab', 'Tab', 9);
    assert.equal(await browser.evaluate(`document.activeElement===document.querySelector('.hp-mission')`), true, `${tag}: Tab reaches the header`);
    assert.equal(await browser.evaluate(`document.activeElement.matches(':focus-visible')&&getComputedStyle(document.activeElement).outlineStyle`), 'solid', `${tag}: the ring shows it`);
    const want = { 'first words': part('.hp-mission-sentence', false), 'last words': part('.hp-mission-sentence', true), 'connection line': part('.hp-mission-activity [role=status]', true) }, seen = new Set();
    for (let i = 0; i < 40 && seen.size < 3; i++) { for (const [name, ask] of Object.entries(want)) if (await browser.evaluate(ask)) seen.add(name); await key('ArrowDown', 'ArrowDown', 40); await delay(60); }
    assert.deepEqual([...seen].sort(), Object.keys(want).sort(), `${tag}: every part comes into sight`);
    cases++;
  }
  await open(1200, 733, false); await browser.evaluate(`mount(${JSON.stringify(authored)},false)`); await delay();
  assert.equal(await browser.evaluate(`document.querySelector('.hp-mission').hasAttribute('tabindex')`), false, 'a header that shows everything is no stop');
  await open(600, 733, false); await browser.evaluate(`mount(${JSON.stringify(lesson)},false)`); await delay();
  // Stop and turn on again, both in the fold.
  await browser.evaluate(`document.querySelector('.hps-lesson-tip-stop').click()`); await delay();
  assert.equal(await browser.evaluate(`!!document.querySelector('.hps-conversation-support .hps-lesson-tips-off button')`), true, 'the way back to tips is in the fold too');
  assert.equal(await browser.evaluate(`window.posted.some(m=>m.type==='setLessonTips'&&m.on===false)`), true);
  // The page is closed: the tip returns above the message without a new mount.
  await browser.evaluate(`mount(${JSON.stringify({ ...lesson, lessonTips: true })},false)`);
  await browser.evaluate(`document.querySelector('.hps-lesson-tips-off button').click()`);
  await browser.send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 733, deviceScaleFactor: 1, mobile: false }); await delay(250);
  assert.deepEqual(await browser.evaluate(inFold), { fold: false, buttons: TIP }, 'with room again the tip is above the message');
  // The window changes size while a tip button has the focus: the focus goes with it, both ways.
  const resize = async (width) => { await browser.send('Emulation.setDeviceMetricsOverride', { width, height: 733, deviceScaleFactor: 1, mobile: false }); await delay(250); };
  const held = `(()=>{const e=document.activeElement;return [e.className,!!e.closest('.hps-conversation-support[open]'),e.contains(document.elementFromPoint(e.getBoundingClientRect().left+e.offsetWidth/2,e.getBoundingClientRect().top+e.offsetHeight/2))]})()`;
  await browser.evaluate(`document.querySelector('.hps-conversation-support').open=false;document.querySelector('.hps-lesson-tip-stop').focus()`);
  const [button] = await browser.evaluate(held);
  await resize(600); assert.deepEqual(await browser.evaluate(held), [button, true, true], 'smaller: the same button, in the opened guidance');
  await resize(1200); assert.deepEqual(await browser.evaluate(held), [button, false, true], 'larger: the same button, above the message');
  await browser.evaluate(`document.querySelector('.hps-conversation-support').open=false;document.querySelector('.hps-shell textarea').focus()`);
  await resize(600); assert.equal(await browser.evaluate(`document.activeElement.tagName+document.querySelector('.hps-conversation-support').open`), 'TEXTAREAfalse', 'focus elsewhere: nothing opens');
  await resize(1200);
  // Another lesson in the same panel: a former lesson's work block does not keep its rail open.
  const next = structuredClone(lesson); next.profile.lesson.course_id += '-next'; next.profile.lesson.sha256 = 'b'.repeat(64);
  await browser.evaluate(`mount(${JSON.stringify(withBlock)},false)`); await delay();
  assert.equal((await browser.evaluate(measure)).fold, null, 'the lesson with a work block keeps its rail');
  await browser.evaluate(`mount(${JSON.stringify(next)},false)`); await delay();
  assert.equal((await browser.evaluate(measure)).fold?.open, false, 'the next lesson without one is folded');
  // An instructor's rehearsal of the lesson folds as the learner's seat does; with a work block it keeps the open rail.
  await browser.evaluate(`mount(${JSON.stringify({ ...lesson, rehearsalSeat: true })},false)`); await delay();
  assert.equal((await browser.evaluate(measure)).fold?.open, false, 'rehearsal seat: folded');
  await browser.evaluate(`mount(${JSON.stringify({ ...withBlock, rehearsalSeat: true })},false)`); await delay();
  assert.equal((await browser.evaluate(measure)).fold, null, 'rehearsal seat, a lesson with a work block: no fold');
  await browser.evaluate(`mount(${JSON.stringify(withBlock)},false)`); await delay();
  assert.equal((await browser.evaluate(measure)).fold, null, 'a lesson with a work block: no fold');
  console.log(`PASS class-chat-visible-layout: ${cases} theme/size cases, conversation and composer on screen, guidance and settings folded, instructor message outside the fold`);
} finally { await browser.close(); }
