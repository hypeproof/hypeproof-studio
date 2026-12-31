// #5485 — the rehearsal band stays on screen when the whole panel scrolls. Seen in the Dev app (1440x900, a class seat with a
// lesson): with the guidance and the 강사에게 도움 요청 box open the panel is taller than the window, the first answer scrolls the
// shell, and the coach row and the band went off the top while the lesson header stayed. The band now sticks under the header.
// The shipped App, real host messages, synthetic data (the harness of rehearsal-conversation-browser.smoke.mjs).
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


const HELP = { generation: 1, draft_key: 'k', seat: 'A1', availability: { state: 'ready', assignment: { recipient_id: 'teacher-a', class_run_id: 'run', seat_id: 'A1', grant_id: 'g', class_ends_at: '2099-01-01T00:00:00Z', expires_cap: 4000000000 } }, draft: { question: '', turnId: null, duration: 30, updated_at: 0 }, turns: [], envelope: null, current: [], history: [], refresh: { state: 'ok', at: 1 }, note: null, audit: null };
const work = structuredClone(chatConfig(3).profile);
let cases = 0;
try {
  // width, height, lesson, whether the open boxes make the shell scroll (the case seen in the Dev app)
  for (const [w, h, lesson, scrolls] of [[1440, 900, profile, true], [1440, 760, profile, true], [944, 533, profile, true], [1440, 900, work, false]]) {
    await browser.load(`<html lang="ko"><style>${css}</style><body class="vscode-dark" style="margin:0"><div id="root"></div><script>
      if(!crypto.randomUUID){let n=0;crypto.randomUUID=()=>'00000000-0000-4000-8000-'+String(++n).padStart(12,'0');}window.posted=[];
      window.acquireVsCodeApi=()=>({postMessage(m){posted.push(m)},getState:()=>undefined,setState(){}});</script><script>${script}</script></body></html>`, { width: w, height: h, dark: true, appReady: true });
    await host({ type: 'config', config: seat(lesson, OURS) }); await wait(350);
    await host({ type: 'helpState', help: HELP }); await wait(200);
    await run(`(()=>{for(const d of document.querySelectorAll('.hps-conversation-support, .hps-class-work details, .hp-help'))d.open=true;return 1})()`); await wait(300);
    const tag = `${w}x${h}${lesson === work ? ', a step with a work block' : ''}`;
    let turns = 0;
    for (const text of ['동생이 준비물을 자꾸 까먹어요', '누나도 가끔 잊어요']) {
      await run(`document.querySelector('.hps-input textarea').focus()`); await browser.send('Input.insertText', { text });
      for (const type of ['keyDown', 'keyUp']) await browser.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) });
      await wait(150);
      const sent = (await posted('sendMessage'))[turns++]; assert.ok(sent, `${tag}: message ${turns} is sent`);
      const id = 's' + turns; await host({ type: 'streamStart', streamId: id, messageId: 'a' + turns, userMessageId: sent.userMessageId }); await host({ type: 'streamChunk', streamId: id, delta: answer.repeat(4) }); await host({ type: 'streamEnd', streamId: id }); await wait(700);
      const m = JSON.parse(await run(`(()=>{const r=s=>{const e=document.querySelector(s)?.getBoundingClientRect();return e?[e.top,e.bottom]:null},b=document.querySelector('.hps-rehearsal-seat > button').getBoundingClientRect(),x=b.left+b.width/2,y=b.top+b.height/2,at=document.elementFromPoint(x,y);return JSON.stringify({shell:document.querySelector('.hps-shell').scrollTop,band:r('.hps-rehearsal-seat'),mission:r('.hp-mission'),hit:!!at&&(at===document.querySelector('.hps-rehearsal-seat > button')||document.querySelector('.hps-rehearsal-seat > button').contains(at))})})()`));
      console.log(`${tag}, turn ${turns}: ${JSON.stringify(m)}`);
      // Control: the case of the Dev app does scroll the shell (else the checks below would hold for nothing).
      if (scrolls) assert.ok(m.shell > 0, `${tag}: the open boxes scroll the shell (the Dev case): ${m.shell}`);
      assert.ok(m.band[0] >= 0 && m.band[1] <= h, `${tag}, turn ${turns}: the band is on the screen: ${JSON.stringify(m.band)}`);
      assert.ok(m.band[0] >= m.mission[1] - 1, `${tag}, turn ${turns}: the band is under the lesson header, not behind it: ${JSON.stringify(m)}`);
      assert.ok(m.hit, `${tag}, turn ${turns}: [끝내고 돌아가기] can be pressed`);
    }
    cases++;
  }
} finally { await browser.close(); }
console.log(`PASS rehearsal-band-sticky: ${cases} windows, the band stays under the lesson header and its button can be pressed`);
