// REQ-STUDIO-CLASS-CHAT-VISIBLE: an instructor who tries a lesson in the rehearsal seat sees the conversation as the learner will: before and
// after a message, without scrolling. The rehearsal's own controls stay in reach. The shipped App, real host messages, synthetic data.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chatConfig } from './sx-screen-fixtures.mjs';
import { findChromium, launch } from './lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER === '1') throw Error('Chromium required');
  console.log('NOT RUN rehearsal-conversation: no Chromium');
  process.exit(0);
}
const root = fileURLToPath(new URL('../webview-ui/', import.meta.url));
const app = await build({ entryPoints: [root + 'src/main.tsx'], bundle: true, platform: 'browser', format: 'iife', outdir: 'rehearsal-assets', write: false, loader: { '.svg': 'dataurl' }, logLevel: 'silent' });
const css = app.outputFiles.find(f => f.path.endsWith('.css')).text, script = app.outputFiles.find(f => f.path.endsWith('.js')).text;
const evidence = process.env.REHEARSAL_EVIDENCE; if (evidence) mkdirSync(evidence, { recursive: true });
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// The class templates have steps without a work block and no mission of their own (`learning`); a course with a mission has a taller header.
const withMission = structuredClone(chatConfig(3).profile); for (const step of withMission.lesson.content.steps) delete step.ui;
const profile = structuredClone(withMission); delete profile.lesson.content.learning;
const stuck = n => ({ id: 's' + n, expected_stuck: `예상 막힘 ${n}: 학생이 이 단계에서 멈추는 이유를 한 줄로 적은 문장입니다.` });
// Our own lesson plans list two expected sticking points; the Service takes a report of at most sixty.
const OURS = 2, MOST = 60, LEARNER = 0;
// No rows: the learner's own seat with the same lesson.
const seat = (lesson, rows) => rows === LEARNER ? chatConfig(3, { profile: lesson }) : chatConfig(3, { rehearsalSeat: true, rehearsalPanel: { stucks: Array.from({ length: rows }, (_, i) => stuck(i + 1)), route: { rehearsalModel: '모델 가', lessonModel: '모델 나', minor: true } }, profile: { ...lesson, rehearsal: { version: 'm1', judged: false } } });
const answer = '좋아요. 먼저 누가 언제 불편한지 정해 봐요. '.repeat(3);

const browser = await launch(bin);
const run = code => browser.evaluate(code);
const host = data => run(`window.dispatchEvent(new MessageEvent('message',{data:${JSON.stringify(data)}}))`);
const press = async selector => { // a real press in the middle of the control, only where it can be hit
  const at = await run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)}),r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;return {x,y,hit:!!document.elementFromPoint(x,y)&&(e===document.elementFromPoint(x,y)||e.contains(document.elementFromPoint(x,y)))}})()`);
  assert.ok(at.hit, `${selector} can be pressed`);
  for (const type of ['mousePressed', 'mouseReleased']) await browser.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: 1 });
  await wait(150);
};
// The open notes scroll in a box of their own (a small window, the letters of Linux): the wheel over them brings a control into the box.
const wheelTo = async selector => {
  const m = await run(`(()=>{const n=document.querySelector('.hps-rehearsal-notes').getBoundingClientRect(),r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:n.left+n.width/2,y:n.top+n.height/2,by:r.bottom>n.bottom?r.bottom-n.bottom+8:r.top<n.top?r.top-n.top-8:0}})()`);
  if (m.by) { await browser.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: m.x, y: m.y, deltaX: 0, deltaY: m.by }); await wait(400); }
};
const posted = type => run(`JSON.stringify(window.posted.filter(m=>m.type===${JSON.stringify(type)}))`).then(JSON.parse);
const look = () => run(`(()=>{const r=s=>document.querySelector(s)?.getBoundingClientRect(),m=r('.hps-messages'),f=r('.hps-input-area'),h=r('.hp-mission'),b=r('.hps-input-area .hps-btn-send'),s=r('.hps-shell'),band=r('.hps-rehearsal-seat')??h,title=r('.hps-header'),
  top=Math.max(m.top,s.top,h.top<s.top+60?h.bottom:0),bottom=Math.min(m.bottom,f.top),a=[...document.querySelectorAll('.hps-msg-assistant .hps-msg-body')].at(-1)?.getBoundingClientRect();
  return {seen:Math.round(bottom-top),send:[b.top,b.bottom],band:[band.top,band.bottom],title:[title.top,title.bottom],page:document.scrollingElement.scrollHeight,answer:a?{h:Math.round(a.height),seen:Math.round(Math.min(a.bottom,bottom)-Math.max(a.top,top))}:null,wide:document.documentElement.scrollWidth>innerWidth}})()`);

// The header of a lesson with a mission is taller in the letters of Linux (210px measured); on a Mac the 220px hold.
const WITH_MISSION = process.platform === 'darwin' ? 220 : 205;
let cases = 0;
try {
  // width, height, least height of the conversation, lesson, rows of the checklist. Half a small window holds 173px in the letters of Linux, 196px in those of macOS.
  for (const [w, h, floor, lesson, rows] of [[1440, 830, 300, profile, OURS], [1280, 733, 220, profile, OURS], [720, 790, 220, profile, OURS], [944, 533, 180, profile, OURS], [472, 533, 165, profile, OURS], [1280, 733, WITH_MISSION, withMission, OURS], [1280, 733, 220, profile, MOST], [472, 533, 165, profile, MOST],
    [1280, 733, 220, profile, LEARNER], [944, 533, 180, profile, LEARNER], [472, 533, 165, profile, LEARNER]]) {
    const mission = lesson === withMission, learner = rows === LEARNER;
    await browser.load(`<html lang="ko"><style>${css}</style><body class="vscode-dark" style="margin:0"><div id="root"></div><script>
      if(!crypto.randomUUID){let n=0;crypto.randomUUID=()=>'00000000-0000-4000-8000-'+String(++n).padStart(12,'0');}window.posted=[];
      window.acquireVsCodeApi=()=>({postMessage(m){posted.push(m)},getState:()=>undefined,setState(){}});</script><script>${script}</script></body></html>`, { width: w, height: h, dark: true, appReady: true });
    await host({ type: 'config', config: seat(lesson, rows) }); await wait(350);
    const check = async when => {
      const m = await look(), tag = `${learner ? 'learner, ' : ''}${w}x${h}${mission ? ', a lesson with a mission' : ''}${rows > OURS ? `, ${rows} rows to check` : ''}, ${when}`;
      console.log(`${tag}: conversation ${m.seen}px${m.answer ? `, answer ${m.answer.seen} of ${m.answer.h}px` : ''}`);
      assert.ok(m.seen >= floor, `${tag}: ${m.seen}px of the conversation can be seen`);
      assert.ok(m.send[0] >= 0 && m.send[1] <= h && m.page <= h, `${tag}: the send button is on the screen: ${JSON.stringify(m)}`);
      assert.ok((learner || (m.band[0] >= 0 && m.band[1] <= h)) && !m.wide, `${tag}: the rehearsal band is on the screen`);
      assert.ok(m.title[0] >= -1 || m.title[1] <= 1, `${tag}: the title row is whole or gone, not cut: ${m.title}`);
      return m;
    };
    await check('before a message');
    let turns = 0;
    const send = async text => {
      await run(`document.querySelector('.hps-input textarea').focus()`); await browser.send('Input.insertText', { text });
      for (const type of ['keyDown', 'keyUp']) await browser.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) });
      await wait(150);
      const sent = (await posted('sendMessage'))[turns++]; assert.ok(sent, `${w}x${h}: message ${turns} is sent`);
      return sent;
    };
    const reply = async sent => {
      const streamId = 's' + turns;
      await host({ type: 'streamStart', streamId, messageId: 'a' + turns, userMessageId: sent.userMessageId }); await host({ type: 'streamChunk', streamId, delta: answer }); await host({ type: 'streamEnd', streamId }); await wait(700);
    };
    await reply(await send('동생이 준비물을 자꾸 까먹어요'));
    const after = await check('after an answer');
    assert.ok(after.answer?.h > 20 && after.answer.seen >= Math.min(after.answer.h, floor) - 1, `${w}x${h}: the answer is read without scrolling: ${JSON.stringify(after.answer)}`);
    if (evidence) { const shot = await browser.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(`${evidence}/${w}x${h}.png`, Buffer.from(shot.data, 'base64')); }

    if (!learner) {
      // The checklist: opened, its button puts the learner's words into the message box, and a mark is kept.
      assert.equal(await run(`document.querySelector('.hps-rehearsal-notes').open`), false, 'the notes start closed');
      assert.match(await run(`document.querySelector('.hps-rehearsal-notes > summary').textContent`), new RegExp(`^예상 막힘 점검 ${rows}개 · 수업과 다른 모델$`), 'the closed row says what waits in it, and that the models differ');
      // Seen in the app: opened, the way back stood where the row had been, and a second press there asked to leave the rehearsal.
      const places = () => run(`JSON.stringify(['.hps-rehearsal-notes > summary','.hps-rehearsal-seat > button'].map(s=>{const r=document.querySelector(s).getBoundingClientRect();return [r.left,r.top,r.right,r.bottom].map(Math.round)}))`);
      const closed = await places(); await press('.hps-rehearsal-notes > summary');
      // Where scroll bars take room (Linux) one appears and the row's end moves by its width; the button stays under the pointer.
      const [was, now] = [closed, await places()].map(p => JSON.parse(p).flat());
      assert.ok(was.every((v, i) => Math.abs(v - now[i]) <= (i % 2 ? 0 : i === 2 ? 30 : 15)), `${w}x${h}: opening the notes moves neither their row nor the way back: ${was} -> ${now}`);
      await press('.hps-rehearsal-check-row button');
      assert.equal(await run(`document.querySelector('.hps-input textarea').value`), stuck(1).expected_stuck, `${w}x${h}: the expected words are in the message box`);
      for (const control of ['.hps-rehearsal-check-row button[aria-pressed]', '.hps-rehearsal-notes > summary']) { await wheelTo(control); await press(control); }
    }
    // A longer talk, read from its beginning with the guidance open: what the learner sends next, and its answer, are on the screen.
    await run(`document.querySelector('.hps-input textarea').select()`); await browser.send('Input.insertText', { text: '' });
    for (const text of ['누나도 가끔 잊어요', '학교 가기 전에 보면 좋겠어요', '그림이 있으면 좋겠어요']) await reply(await send(text));
    await press('.hps-conversation-support > summary');
    await run(`document.querySelector('.hps-messages').scrollTop=0;document.querySelector('.hps-shell').scrollTop=0`); await wait(150);
    const newest = await send('이제 만들어 줘'); await wait(700);
    const own = await run(`(()=>{const e=[...document.querySelectorAll('.hps-msg-user')].at(-1),r=e.getBoundingClientRect(),y=r.top+r.height/2,x=r.right-24,at=document.elementFromPoint(x,y);return {text:e.textContent,top:r.top,bottom:r.bottom,hit:!!at&&e.contains(at)}})()`);
    assert.ok(own.text.includes('이제 만들어 줘') && own.hit, `${w}x${h}: the message just sent is on the screen: ${JSON.stringify(own)}`);
    await reply(newest);
    const last = (await look()).answer;
    assert.ok(last.seen >= Math.min(last.h, floor) - 1, `${w}x${h}: the newest answer is on the screen: ${JSON.stringify(last)}`);
    await run(`document.querySelector('.hps-shell').scrollTop=0`); await wait(100); await press('.hps-conversation-support > summary');
    // A reader who scrolls up while an answer is written keeps the place; "최신 메시지" leads to the answer.
    const slow = await send('알람도 넣어 줘');
    // The message the learner reads, by its place on the screen: rows above it may still change their height.
    const read = () => run(`(()=>{const m=document.querySelector('.hps-messages').getBoundingClientRect();window.read??=[...document.querySelectorAll('.hps-msg-body')].find(e=>e.getBoundingClientRect().bottom>m.top+8);return window.read.isConnected?Math.round(window.read.getBoundingClientRect().top):'the row is gone'})()`);
    // What the reader reads may settle by two small steps when the answer ends, never jump (hundreds of px): in a narrow window the hint in the
    // message box goes from two lines to one (24px), and an older answer at the upper edge gets its row of buttons back (24px, 28px in CI).
    const stays = (before, now, what) => assert.ok(Math.abs(now - before) <= 60, `${w}x${h}: ${what}: ${before} -> ${now}`);
    await host({ type: 'streamStart', streamId: 'slow', messageId: 'slow', userMessageId: slow.userMessageId }); await wait(500);
    const m = await run(`(()=>{const m=document.querySelector('.hps-messages').getBoundingClientRect(),f=document.querySelector('.hps-input-area').getBoundingClientRect();return {x:m.left+m.width/2,y:(m.top+Math.min(m.bottom,f.top))/2}})()`);
    await browser.send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...m, deltaX: 0, deltaY: -260 }); await wait(400);
    await run(`delete window.read;0`); const place = await read(); // a new row in every window: the page object outlives the page
    assert.equal(typeof place, 'number', `${w}x${h}: a row that is on the page is read`);
    await host({ type: 'streamChunk', streamId: 'slow', delta: answer }); await host({ type: 'streamEnd', streamId: 'slow' }); await wait(700);
    stays(place, await read(), 'a reader who scrolled up is not pulled away by the answer');
    await press('.hps-catchup button'); await wait(200);
    const back = (await look()).answer;
    assert.ok(back.seen >= Math.min(back.h, floor) - 1 && !(await run(`!!document.querySelector('.hps-catchup')`)), `${w}x${h}: the way to the newest answer: ${JSON.stringify(back)}`);
    // The same with one turn of the wheel while the answer grows line by line, as in the app: no moment with an unchanged height.
    const grown = await send('더 길게 말해 줘');
    await host({ type: 'streamStart', streamId: 'grown', messageId: 'grown', userMessageId: grown.userMessageId }); await wait(300);
    await run(`window.grow=setInterval(()=>window.dispatchEvent(new MessageEvent('message',{data:{type:'streamChunk',streamId:'grown',delta:'한 줄이 더 왔어요.\\n\\n'}})),16);0`); await wait(900);
    await browser.send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...m, deltaX: 0, deltaY: -260 }); await wait(500);
    await run(`clearInterval(window.grow);delete window.read;0`); const midway = await read(); assert.equal(typeof midway, 'number', `${w}x${h}: a row that is on the page is read`);
    await host({ type: 'streamEnd', streamId: 'grown' }); await wait(700);
    stays(midway, await read(), 'one turn of the wheel while the answer grows: the place is kept when it ends');
    await press('.hps-catchup button'); await wait(200);
    // The same for the guidance above the conversation, read while the answer comes.
    await press('.hps-conversation-support > summary');
    const guided = await send('색도 바꿔 줘');
    await host({ type: 'streamStart', streamId: 'guided', messageId: 'guided', userMessageId: guided.userMessageId }); await wait(300);
    await run(`document.querySelector('.hps-shell').scrollTop=0`); await wait(100);
    await host({ type: 'streamChunk', streamId: 'guided', delta: answer }); await host({ type: 'streamEnd', streamId: 'guided' }); await wait(700);
    assert.equal(await run(`document.querySelector('.hps-shell').scrollTop`), 0, `${w}x${h}: a learner who reads the guidance is not pulled away by the answer`);
    await press('.hps-conversation-support > summary');
    if (learner) { cases++; continue; }
    // The report: under the row that names it, and it still says what was drawn.
    assert.match(await run(`document.querySelector('.hps-conversation-support > summary').textContent`), /리허설 결과 보내기/);
    await press('.hps-conversation-support > summary');
    await run(`document.querySelector('[data-rehearsal-send]').scrollIntoView({block:'center'})`); await press('[data-rehearsal-send]');
    const [report] = await posted('rehearsalSend');
    assert.equal(report.steps.length, 1); assert.ok(report.steps[0].visited && (!mission || report.mission.completion.length > 0), `${w}x${h}: ${JSON.stringify(report)}`);
    assert.deepEqual(report.checklist, [{ id: 's1', verdict: 'fits' }]);
    await run(`document.querySelector('.hps-conversation-support').open=false;document.querySelector('.hps-shell').scrollTop=0`); await wait(100);
    await press('.hps-rehearsal-seat > button'); assert.equal((await posted('rehearsalSeatEnd')).length, 1, `${w}x${h}: the way back`);
    cases++;
  }
} finally { await browser.close(); }
console.log(`PASS rehearsal-conversation: ${cases} windows, the conversation and the answer are on the screen, a reader keeps the place, checklist, report and way back in reach`);
