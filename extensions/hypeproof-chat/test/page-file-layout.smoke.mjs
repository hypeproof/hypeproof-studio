// REQ-STUDIO-PAGE-FILE — the button "내가 만든 화면 파일로 저장" stands beside "내가 만든 화면 열기" and takes no height from the
// conversation. Mounted ChatPanel, shipped stylesheet, headless Chromium: the transcript is measured with the button and
// again with the one button that stood there before. Then the line that answers a press, one line at a time.
//   FOCUS_REQUIRE_BROWSER=1 node --experimental-strip-types test/page-file-layout.smoke.mjs
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chatConfig, chatPanelProps } from './sx-screen-fixtures.mjs';
import { THEMES } from './lib/vscode-default-themes.mjs';
import { findChromium, launch } from './lib/headless-chromium.mjs';
import { pageFileAsk, pageFileKey, pageFileSaved } from '../src/pageFileView.ts';

const bin = findChromium();
if (!bin) { if (process.env.FOCUS_REQUIRE_BROWSER === '1') throw Error('Chromium required'); console.log('NOT RUN page file layout: no Chromium'); process.exit(0); }
const root = fileURLToPath(new URL('..', import.meta.url)), evidence = process.env.PAGE_FILE_EVIDENCE;
if (evidence) mkdirSync(evidence, { recursive: true });
const props = chatPanelProps({ messages: [{ id: 'u1', role: 'user', content: '게임을 만들어줘', createdAt: 1 }, { id: 'a1', role: 'assistant', content: '첫 화면을 만들었어요. '.repeat(20), createdAt: 2 }] });
const callbacks = Object.entries(props).filter(([, v]) => typeof v === 'function').map(([k]) => `${k}:()=>{}`).join(',');
const data = Object.fromEntries(Object.entries(props).filter(([, v]) => typeof v !== 'function'));
const bundle = async (options, ext) => (await build({ bundle: true, write: false, outdir: 'out', loader: { '.svg': 'dataurl' }, logLevel: 'silent', ...options })).outputFiles.find((f) => f.path.endsWith(ext)).text;
const css = await bundle({ entryPoints: [`${root}/webview-ui/src/main.tsx`] }, '.css');
const js = await bundle({ format: 'iife', define: { 'process.env.NODE_ENV': '"production"' }, stdin: { loader: 'tsx', resolveDir: `${root}/webview-ui`, contents: `import React from 'react';import{createRoot}from'react-dom/client';import{ChatPanel}from'./src/ChatPanel';
const root=createRoot(document.getElementById('root'));const data=${JSON.stringify(data)};window.mount=config=>root.render(<ChatPanel {...data} {...{${callbacks}}} config={config}/>);` } }, '.js');

// A class template has steps and no mission of its own; a course with a mission has a taller header. No work blocks in either.
// The seat is the one of class-chat-visible-layout: every entry a class seat draws in its header is here.
const plain = chatConfig(3, { aiCapabilities: [{ id: 'file.write', label: '파일 만들기', allowed: true }, { id: 'shell', label: '명령 실행', allowed: false }], effort: undefined });
for (const step of plain.profile.lesson.content.steps) delete step.ui;
const { course_id, version, sha256 } = plain.profile.lesson;
plain.studentGoal = { lesson: { course_id, version, sha256 }, activity: plain.activity?.id ?? null, goal: '환자가 혼자 예약을 마친다', criteria: ['한 명이 해 본다'], revision: 1, status: 'active' };
plain.lessonCapabilityEntry = { id: 'entry', seen: true };
const mission = structuredClone(plain);
delete plain.profile.lesson.content.learning;
const before = structuredClone(plain); // the learner has not written an own goal yet
delete before.studentGoal;

const vars = Object.entries(THEMES['Light+']).filter(([k, v]) => typeof v === 'string' && !['kind', 'file'].includes(k)).map(([k, v]) => `--vscode-${k.replaceAll('.', '-')}:${v}`).join(';');
const b = await launch(bin), wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));
let sizes = 0;
try {
  const until = async (what, js) => { for (let i = 0; i < 100; i++) { if (await b.evaluate(js)) return; await wait(); } throw Error(`never happened: ${what}`); };
  const host = (message) => b.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:${JSON.stringify(message)}}))`);
  const shot = async (name) => { if (evidence) writeFileSync(`${evidence}/${name}.png`, Buffer.from((await b.send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
  async function open(config, width, height, textSize, hangul = 0) {
    await b.load(`<html style="${vars}"><style>${css}</style><body class="vscode-light" style="margin:0"><div id="root"></div><script>window.posted=[];window.acquireVsCodeApi=()=>({postMessage:m=>posted.push(m),getState:()=>({}),setState(){}})</script><script>${js.replaceAll('</script', '<\\/script')}</script></body></html>`, { width, height, dark: false });
    await b.evaluate(`mount(${JSON.stringify({ ...config, textSize })})`);
    await until('the class header is drawn', "!!document.querySelector('.hp-mission-foot')");
    assert.equal(await b.evaluate("document.querySelector('.hp-mission-save')"), null, 'no button before there is a page');
    await host({ type: 'pageCardsState', cards: [{ turnId: 't0', anchorId: 'a1', pages: [{ path: 'old.html', kind: 'added' }] }, { turnId: 't1', anchorId: 'a1', pages: [{ path: 'index.html', kind: 'added' }] }] });
    await until('the button is drawn', "!!document.querySelector('.hp-mission-save')");
    // `hangul`: how wide one Korean letter is, in em, whatever font this host has (CI has no Korean one). Blanks stay as they are.
    if (hangul) await b.evaluate(`(()=>{const s=document.createElement('span');s.textContent='가'.repeat(10);s.style.position='absolute';document.querySelector('.hp-mission-pages > span').append(s);
      const add=${hangul}*parseFloat(getComputedStyle(s).fontSize)-s.getBoundingClientRect().width/10;s.remove();
      document.head.append(Object.assign(document.createElement('style'),{textContent:'*{letter-spacing:'+add+'px!important;word-spacing:'+-add+'px!important}'}))})()`);
    await wait();
  }
  const measure = `(()=>{const q=s=>document.querySelector(s),save=q('.hp-mission-save'),page=q('.hp-mission-page'),box=e=>e.getBoundingClientRect();
    const room=()=>Math.round(Math.min(box(q('.hps-messages')).bottom,box(q('.hps-input-area')).top)-box(q('.hps-messages')).top);
    const seen=e=>[...e.childNodes].filter(n=>n.nodeType===3||box(n).width>1).map(n=>n.textContent).join('');
    const out={page:seen(page),save:seen(save),height:Math.min(box(page).height,box(save).height),width:Math.min(box(page).width,box(save).width),
      cut:[page,save].some(e=>e.scrollWidth>e.clientWidth)||box(save).right>box(q('.hp-mission-pages')).right+1||document.documentElement.scrollWidth>innerWidth,together:box(save).right>box(page).right||box(save).top>box(page).top,with:room()};
    const pair=q('.hp-mission-pages'),alone=document.createElement('button');alone.className='hp-cta-quiet hp-mission-page';alone.textContent=page.textContent;
    pair.replaceWith(alone);out.without=room();out.alone=box(alone).width;alone.replaceWith(pair);return out})()`;

  // The pair takes the room of the one button that stood there before, so the header breaks its lines at the same places and the
  // conversation keeps every pixel: at each size, and with narrow and wide Korean letters, since the fonts of a class computer are
  // not the fonts of this host (CI lost 16 px at 800 where another host lost none, 2026-12-25).
  const lost = [];
  // REQ-STUDIO-LINK-BUTTON — a class that may make test links has a third button in the same room.
  const three = `(()=>{const box=e=>e.getBoundingClientRect(),all=[...document.querySelectorAll('.hp-mission-pages button')].filter(e=>box(e).width),group=box(document.querySelector('.hp-mission-pages')),top=box(document.querySelector('.hps-messages')).top;
    return {group:group.width,em:parseFloat(getComputedStyle(all[0]).fontSize),letter:(()=>{const s=document.createElement('span');s.textContent='가'.repeat(10);s.style.position='absolute';document.querySelector('.hp-mission-pages > span').append(s);const r=box(s).width/10/parseFloat(getComputedStyle(s).fontSize);s.remove();return r})(),names:all.map(e=>[...e.childNodes].filter(n=>n.nodeType===3||box(n).width>1).map(n=>n.textContent).join('').trim()),room:Math.round(Math.min(box(document.querySelector('.hps-messages')).bottom,box(document.querySelector('.hps-input-area')).top)-top),
      small:Math.min(...all.flatMap(e=>[box(e).width,box(e).height])),cut:all.some(e=>e.scrollWidth>e.clientWidth)||box(all.at(-1)).right>group.right+1||document.documentElement.scrollWidth>innerWidth}})()`;
  const NAMES = ['화면 열기 | 파일로 저장 | 보여 줄 링크 만들기', '화면 열기 | 파일로 저장 | 링크 만들기', '화면 열기 | 저장 | 링크 만들기', '열기 | 저장 | 링크'], seenNames = new Set();
  const SIZES = [[320, 733], [350, 733], [390, 733], [390, 600], [420, 733], [448, 733], [472, 533], [512, 600], [560, 733], [600, 733], [606, 733], [643, 701], [650, 733], [690, 733], [735, 733], [800, 733], [900, 733], [944, 533], [1024, 600], [1200, 733], [1286, 701], [1470, 805]];
  for (const [name, config] of Object.entries({ plain, mission, before })) for (const [w, h] of SIZES) for (const [size, hangul] of [['base', 0], ['base', 0.6], ['base', 0.8], ['base', 0.865], ['base', 1], ['large', 0], ['xlarge', 0]]) {
    const at = `${name} ${w}x${h} ${size}${hangul ? ` letters of ${hangul} em` : ''}`;
    await open(config, w, h, size, hangul);
    const m = await b.evaluate(measure);
    if (evidence) console.log(at, JSON.stringify(m));
    if (m.with !== m.without) lost.push(`${at}: ${m.without} to ${m.with} px`);
    assert.ok(['화면 열기', '내가 만든 화면 열기'].includes(m.page) && ['저장', '파일로 저장', '내가 만든 화면 파일로 저장'].includes(m.save), `${at}: ${m.page} | ${m.save}`);
    if (w === 1470 && size === 'base' && !hangul && name === 'plain') assert.deepEqual([m.page, m.save], ['내가 만든 화면 열기', '내가 만든 화면 파일로 저장'], `${at}: the whole names where there is room`);
    assert.ok(m.height >= 43.9 && m.width >= 43.9 && !m.cut && m.together, `${at}: ${JSON.stringify(m)}`);
    if (size === 'base' && !hangul && name !== 'before' && [390, 606, 800, 1024].includes(w)) await shot(`${name}-${w}x${h}`);
    await b.evaluate(`mount(${JSON.stringify({ ...config, textSize: size, testLinks: true })})`);
    await until('the link button is drawn', "!!document.querySelector('.hp-mission-link')");
    await wait();
    const t = await b.evaluate(three);
    if (t.room < m.with) lost.push(`${at}, link button: ${m.with} to ${t.room} px`);
    // Where three buttons have no room the third steps back, but never with letters as wide as those of macOS (0.865 em).
    const stepped = t.names.length === 2 && t.letter < 0.86;
    if (!(t.small >= 43.9 && !t.cut && (stepped || NAMES.includes(t.names.join(' | '))))) lost.push(`${at}, link button: ${JSON.stringify(t)}`);
    if (!stepped) seenNames.add(t.names.join(' | '));
    if (size === 'base' && !hangul && name !== 'before' && [390, 606, 800, 1024, 1200].includes(w)) await shot(`link-${name}-${w}x${h}`);
    sizes++;
  }
  assert.deepEqual(lost, [], 'the conversation loses height to a button, or a name is cut');
  assert.equal(seenNames.size, NAMES.length, `every form of the names was seen: ${[...seenNames]}`);

  // The whole name is there for a screen reader, also where only the last word is drawn.
  await open(mission, 390, 733, 'base', 0.92); // letters as wide as in a Korean font, so all three buttons are drawn
  const { nodes } = await b.send('Accessibility.getFullAXTree');
  const names = nodes.filter((n) => n.role?.value === 'button').map((n) => n.name?.value);
  for (const name of ['내가 만든 화면 열기', '내가 만든 화면 파일로 저장']) assert.ok(names.includes(name), `${name} in ${JSON.stringify(names)}`);

  assert.equal(await b.evaluate("document.querySelector('.hp-mission-link')"), null, 'no link button where the host does not allow new links');
  await b.evaluate(`mount(${JSON.stringify({ ...mission, textSize: 'base', testLinks: true })})`);
  await until('the link button', "!!document.querySelector('.hp-mission-link')");
  const withLink = (await b.send('Accessibility.getFullAXTree')).nodes.filter((n) => n.role?.value === 'button').map((n) => n.name?.value);
  assert.ok(withLink.includes('보여 줄 링크 만들기'), JSON.stringify(withLink));
  await b.evaluate("posted.length=0;document.querySelector('.hp-mission-link').click()");
  assert.deepEqual(await b.evaluate("posted.filter(m=>m.type.startsWith('publish')).map(({type,page})=>({type,page}))"), [{ type: 'publishOpen', page: { turnId: 't1', path: 'index.html' } }]);

  // A press names the newest page; while the save window is open a press does nothing, and the button keeps its place.
  await b.evaluate("posted.length=0;document.querySelector('.hp-mission-save').click()");
  const sent = () => b.evaluate("posted.filter(m=>m.type.startsWith('pageFile'))");
  assert.deepEqual((await sent()).map(({ type, turnId, path }) => ({ type, turnId, path })), [{ type: 'pageFileSave', turnId: 't1', path: 'index.html' }]);
  await host({ type: 'pageFileState', view: null, saving: true });
  await until('the button is held', "document.querySelector('.hp-mission-save').getAttribute('aria-disabled')==='true'");
  await b.evaluate("document.querySelector('.hp-mission-save').click()");
  assert.equal((await sent()).length, 1);

  // One line at a time: the answer to the press stands before the page's own line, which comes back afterwards.
  const lines = () => b.evaluate("[...document.querySelectorAll('.hps-preview-recovery')].map(e=>e.getAttribute('data-testid'))");
  await host({ type: 'pageAsk', ask: { id: 'ask-1', line: '화면이 멈춘 곳이 있어요.', action: '고쳐 달라고 쓰기', sentence: '고쳐 줘' } });
  await until('the page line', "!!document.querySelector('[data-testid=page-ask]')");
  const answers = { saved: pageFileSaved(null, '용암 뛰기.html', false, true), ask: pageFileAsk(['고양이.png'], false, true), key: pageFileKey(true) };
  for (const [kind, view] of Object.entries(answers)) {
    await host({ type: 'pageFileState', view: { id: kind, ...view }, saving: false });
    await until(kind, `document.querySelector('[data-testid=page-file]')?.dataset.kind==='${kind}'`);
    assert.deepEqual(await lines(), ['page-file']);
    assert.equal(await b.evaluate("[...document.querySelectorAll('[data-testid=page-file] button')].map(e=>e.textContent).join()"), view.actions.map((a) => a.label).join());
    assert.ok(await b.evaluate("[...document.querySelectorAll('[data-testid=page-file] button')].every(e=>e.getBoundingClientRect().height>=43.9)"));
  }
  await host({ type: 'pageFileState', view: { id: 'q', ...pageFileAsk(['a.js'], true, true) }, saving: false });
  await until('the question', "document.querySelector('[data-testid=page-file]').textContent.includes('강사에게 말해 주세요')");
  await b.evaluate("posted.length=0;document.querySelectorAll('[data-testid=page-file] button')[1].click()");
  assert.deepEqual((await sent()).map(({ type, id, action }) => ({ type, id, action })), [{ type: 'pageFilePress', id: 'q', action: 'stop' }]);
  await host({ type: 'pageFileState', view: null, saving: false });
  await until('the page line again', "!!document.querySelector('[data-testid=page-ask]')");
  assert.deepEqual(await lines(), ['page-ask']);
  // A preview that does not come goes first.
  await host({ type: 'pageFileState', view: { id: 'k', ...pageFileKey(true) }, saving: false });
  await until('the answer', "!!document.querySelector('[data-testid=page-file]')");
  await host({ type: 'previewRecovery', signals: { server: 'stopped', status: null, path: '/', needsNetwork: false } });
  await until('the preview line alone', "!document.querySelector('[data-testid=page-file]')");
  assert.equal((await lines()).length, 1);

  // The whole answer is on the screen, its last words and its buttons too: under the header that stays, above the message box.
  for (const [name, config, w, h] of [['plain', plain, 390, 733], ['mission', mission, 390, 733], ['mission', mission, 1024, 600]]) for (const [kind, view] of Object.entries(answers)) {
    await open(config, w, h, 'base');
    await host({ type: 'pageFileState', view: { id: kind, ...view }, saving: false });
    await until(kind, "!!document.querySelector('[data-testid=page-file]')");
    await wait();
    const [head, top, bottom, box] = await b.evaluate("(()=>{const r=s=>document.querySelector(s).getBoundingClientRect(),l=r('[data-testid=page-file]');return [r('.hp-mission').bottom,l.top,l.bottom,r('.hps-input-area').top].map(Math.round)})()");
    assert.ok(top >= head - 1 && bottom <= box + 1, `${name} ${w}x${h} ${kind}: header to ${head}, answer ${top} to ${bottom}, message box from ${box}`);
    await shot(`line-${name}-${w}x${h}-${kind}`);
  }
} finally { await b.close(); }
console.log(`page file layout: ${sizes} sizes without a lost pixel, the lines and the press passed`);
