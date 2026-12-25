// REQ-STUDIO-LINK-BUTTON — from the button in the class header to a link on the screen, in the mounted App with the shipped
// stylesheet: the form comes into view when it is asked for, asks for the period only, and the new link stands there with its QR
// code and its copy button at once, under the header and above the message box.
//   FOCUS_REQUIRE_BROWSER=1 node --experimental-strip-types test/link-button-layout.smoke.mjs
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chatConfig } from './sx-screen-fixtures.mjs';
import { THEMES } from './lib/vscode-default-themes.mjs';
import { findChromium, launch } from './lib/headless-chromium.mjs';
import { publishStart } from '../src/publishStart.ts';
import { qrDataUrl } from '../src/testQr.ts';

const bin = findChromium();
if (!bin) { if (process.env.FOCUS_REQUIRE_BROWSER === '1') throw Error('Chromium required'); console.log('NOT RUN link button layout: no Chromium'); process.exit(0); }
const root = fileURLToPath(new URL('..', import.meta.url)), evidence = process.env.LINK_BUTTON_EVIDENCE;
if (evidence) mkdirSync(evidence, { recursive: true });
const bundle = async (options, ext) => (await build({ bundle: true, write: false, outdir: 'out', loader: { '.svg': 'dataurl' }, logLevel: 'silent', ...options })).outputFiles.find((f) => f.path.endsWith(ext)).text;
const css = await bundle({ entryPoints: [`${root}/webview-ui/src/main.tsx`] }, '.css');
const js = await bundle({ format: 'iife', define: { 'process.env.NODE_ENV': '"production"' }, stdin: { loader: 'tsx', resolveDir: `${root}/webview-ui`, contents: "import React from 'react';import{createRoot}from'react-dom/client';import{App}from'./src/App';createRoot(document.getElementById('root')).render(<App/>);" } }, '.js');

// The founder lane: seven steps, an adult class that may make links.
const config = chatConfig(3, { effort: undefined, testLinks: true });
const { content } = config.profile.lesson;
delete content.learning;
content.steps = ['예약 문제와 가설 정하기', '첫 예약 앱 만들기', '중복 신청·정원·취소 시험하기', '테스트 링크 공유하기', '피드백 반영하고 각자 판단 기록하기', '다음 판정 정하기', '내 작업 돌아보기'].map((title, i) => ({ id: `s${i}`, title, instructions: title, acceptance: title }));
const V = (c) => `sha256:${c.repeat(64)}`, DAY = 86_400_000, NOW = Date.now();
const url = (c) => `https://prj-0123456789abcdef-try.hypeproof.test/l/${c.repeat(22)}/`;
const test = (version, c, current) => ({ id: `e${c}`, week: 1, question: 'q', method: 'task_test', success_criteria: ['c'], hypothesis: 'h', product_version_id: version, current_version: current, status: 'running', sessions: null,
  links: [{ id: `l${c}`, channel: null, share_url: url(c), qr: qrDataUrl(url(c)), expires_at: NOW + DAY, state: 'live' }] });
const view = (over = {}) => ({ available: true, reason: null, new_link_refusal: null, project: { id: 'p', title: 't' }, version: { id: V('a'), files: [{ path: 'index.html', bytes: 9 }], manifest_added: [], refusal: null, refusal_lines: [] },
  verification: { state: 'not_verified', open: [] }, hypotheses: [], experiments: [], timing: null, notice: null, target: { key: 'k', page: 'index.html' }, publish_notice: { version: '1', acknowledged: true }, start: publishStart({ week: 1, experiments: [], hypotheses: [], brief: '## 가설\n정원이 6명인 수업에서 같은 별칭으로 두 번 신청해도 남은 자리는 한 개만 줄어든다.' }), ...over });

const vars = Object.entries(THEMES['Light+']).filter(([k, v]) => typeof v === 'string' && !['kind', 'file'].includes(k)).map(([k, v]) => `--vscode-${k.replaceAll('.', '-')}:${v}`).join(';');
const b = await launch(bin), wait = (ms = 80) => new Promise((r) => setTimeout(r, ms));
let shots = 0;
try {
  const until = async (what, js) => { for (let i = 0; i < 100; i++) { if (await b.evaluate(js)) return; await wait(); } throw Error(`never happened: ${what}`); };
  const host = async (message) => { await b.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:${JSON.stringify(message)}}))`); await wait(); };
  const shot = async (name) => { if (evidence) { writeFileSync(`${evidence}/${name}.png`, Buffer.from((await b.send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); shots++; } };
  const sent = (type) => b.evaluate(`posted.filter(m=>m.type===${JSON.stringify(type)})`);
  const press = async (selector) => { assert.ok(await b.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`), selector); await b.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`); await wait(); };
  // Each named part is whole between the header that stays and the message box, or the message says where it is.
  const seen = async (what, selectors) => {
    const [top, bottom, parts] = await b.evaluate(`(()=>{const r=s=>document.querySelector(s)?.getBoundingClientRect(),l=r('.hps-messages'),all=${JSON.stringify(selectors)}.map(s=>[s,r(s)&&Math.round(r(s).top),r(s)&&Math.round(r(s).bottom),r(s)&&Math.round(r(s).height)]);
      return [Math.round(Math.max(r('.hp-mission').bottom,l.top)),Math.round(Math.min(r('.hps-input-area').top,l.bottom)),all]})()`);
    for (const [name, a, z, h] of parts) assert.ok(h > 0 && a >= top - 1 && z <= bottom + 1, `${what}: ${name} stands from ${a} to ${z}, free from ${top} to ${bottom}`);
  };
  // The window of a class laptop is 1280x733; the app's own title and tab rows leave 666 px, and with a goal row and a
  // tip the message box is 267 px high and lies over the end of the talk (measured in the built app).
  for (const [w, h] of [[390, 733], [533, 733], [1280, 733], [1280, 666]]) {
    const at = `${w}x${h}`;
    await b.load(`<html style="${vars}"><style>${css}</style><body class="vscode-light" style="margin:0"><div id="root"></div><script>window.posted=[];window.acquireVsCodeApi=()=>({postMessage:m=>posted.push(m),getState:()=>({}),setState(){}})</script><script>${js.replaceAll('</script', '<\\/script')}</script></body></html>`, { width: w, height: h });
    if (h === 666) await b.evaluate("document.head.append(Object.assign(document.createElement('style'),{textContent:'.hps-shell .hps-input-area{min-height:267px;box-sizing:border-box}'}))");
    await until(`${at}: the screen listens`, "posted.some(m=>m.type==='ready')"); // a loaded host mounts later than the first message
    await host({ type: 'config', config });
    await host({ type: 'history', messages: [{ id: 'u1', role: 'user', content: '예약 앱을 만들어줘', createdAt: 1 }, { id: 'a1', role: 'assistant', content: '첫 화면을 만들었어요. '.repeat(40), createdAt: 2 }] });
    assert.equal(await b.evaluate("document.querySelector('.hp-mission-link')"), null, `${at}: no button before there is a page`);
    await host({ type: 'pageCardsState', cards: [{ turnId: 't1', anchorId: 'a1', pages: [{ path: 'index.html', kind: 'added' }] }] });
    await until(`${at}: the button`, "!!document.querySelector('.hp-mission-link')");
    await press('.hp-mission-link');
    assert.deepEqual((await sent('publishOpen')).map((m) => m.page), [{ turnId: 't1', path: 'index.html' }]);

    await host({ type: 'publishState', view: view(), opened: true });
    await seen(`${at}, the form`, ['.hps-publish > header', '.hps-publish-lead', '[data-testid="publish-submit"]', '[data-testid="publish-missing"]']);
    if (h === 666) assert.ok(await b.evaluate("document.querySelector('.hps-messages').getBoundingClientRect().bottom-document.querySelector('.hps-input-area').getBoundingClientRect().top") > 20, 'the case is real: the message box lies over the talk');
    await shot(`${at}-1-form`);
    // The four lines stand open: a proposal the person can change, never behind a fold (D356).
    for (const name of ['가설', '질문', '방법', '성공 기준']) assert.ok(await b.evaluate(`(()=>{const e=document.querySelector('.hps-publish-words [aria-label="${name}"]');return !!e&&!!e.value&&!e.closest('details')&&!e.disabled&&e.getBoundingClientRect().height>0})()`), `${at}: ${name}`);
    assert.ok(await b.evaluate("(()=>{const r=s=>document.querySelector(s).getBoundingClientRect(),end=Math.min(r('.hps-messages').bottom,r('.hps-input-area').top);return end-r('.hps-publish-send').bottom<=1})()"), `${at}: no line of the form shows under the row with the press`);
    await seen(`${at}, the first proposed line`, w > 600 ? ['.hps-publish-words [aria-label="가설"]'] : []);
    assert.ok(await b.evaluate("(()=>{const r=s=>document.querySelector(s).getBoundingClientRect();return r('.hps-publish-send').top-r('.hps-publish-words [aria-label=\"가설\"]').top>=16})()"), `${at}: the first proposed line is not under the row with the press`);
    assert.match(await b.evaluate("document.querySelector('.hps-publish-words').textContent"), /고쳐도 돼요/);
    assert.equal(await b.evaluate("document.querySelector('[data-testid=publish-missing]').textContent"), '아직 정하지 않은 것: 링크 기간');
    assert.equal(await b.evaluate("document.querySelectorAll('[name=publish-expiry]:checked').length"), 0, 'no period is set for the person');
    assert.equal(await b.evaluate("[...document.querySelectorAll('.hps-publish-form .hps-publish-expiry small')].filter(e=>/월.*일.*시까지$/.test(e.textContent)).length"), 4, 'each period names the day it ends');
    assert.equal(await b.evaluate("document.querySelector('.hps-publish').scrollWidth<=document.querySelector('.hps-publish').clientWidth"), true, `${at}: nothing is wider than the form`);
    await b.evaluate("(()=>{window.dispatchEvent(new Event('wheel'));const l=document.querySelector('.hps-messages');l.scrollTop+=document.querySelector('.hps-publish-form .hps-publish-expiry').getBoundingClientRect().top-l.getBoundingClientRect().top-8})()"); await wait();
    await seen(`${at}, the period`, ['[data-testid="publish-expiry-1"]', '[data-testid="publish-submit"]']);
    await shot(`${at}-1b-period`);
    assert.equal(await b.evaluate("document.querySelector('.hps-publish').contains(document.activeElement)"), true, `${at}: the keyboard goes along`);
    const submit = '[data-testid="publish-submit"]';
    assert.equal(await b.evaluate(`document.querySelector('${submit}').disabled`), true, 'no period is chosen for the person (CR-19)');
    await press('[data-testid="publish-expiry-1"]');
    assert.equal(await b.evaluate(`document.querySelector('${submit}').disabled`), false, `${at}: the period is all that is asked`);
    await press(submit);
    const { form } = (await sent('publishSubmit')).at(-1);
    assert.equal(form.hypothesis, '정원이 6명인 수업에서 같은 별칭으로 두 번 신청해도 남은 자리는 한 개만 줄어든다.'); assert.ok(form.question && form.success_criteria.length && form.method); assert.equal(form.expires_in_days, 1);

    const made = view({ experiments: [test(V('a'), 'x', true)] });
    await host({ type: 'publishState', view: made, shareUrl: url('x') });
    const READY = ['[data-testid="publish-ready-qr"]', '[data-testid="publish-ready-copy"]', '[data-testid="publish-share-url"]'];
    await seen(`${at}, the new link`, READY);
    assert.match(await b.evaluate("document.querySelector('[data-testid=publish-ready]').textContent"), /링크를 만들었어요/);
    await shot(`${at}-2-link`);
    await host({ type: 'publishState', view: made }); // the refresh every 15 seconds
    await seen(`${at}, after a refresh`, READY);
    assert.equal(await b.evaluate(`!!document.querySelector('${submit}').closest('details:not([open])')`), true, 'with a link of this page the form waits in a fold');
    await press(READY[1]);
    assert.deepEqual((await sent('publishCopy')).map(({ versionId, linkId }) => ({ versionId, linkId })), [{ versionId: V('a'), linkId: 'lx' }]);
    await host({ type: 'publishState', view: made, copied: 'lx' });
    assert.match(await b.evaluate("document.querySelector('[data-testid=publish-ready]').textContent"), /복사했어요/);

    // The page was repaired: the old link says that it keeps the old page, and the form offers the new one with the same words.
    const start = publishStart({ week: 1, experiments: [{ week: 1, question: 'q', method: 'task_test', success_criteria: ['c'], hypothesis_id: 'h1' }], hypotheses: [{ id: 'h1' }] });
    await host({ type: 'publishState', view: view({ version: { ...view().version, id: V('b') }, hypotheses: [{ id: 'h1', statement: 'h' }], start, experiments: [test(V('a'), 'x', false)] }), opened: true });
    assert.match(await b.evaluate("document.querySelector('[data-testid=publish-ready-old]').textContent"), /고치기 전 화면을 그대로 보여 줘요/);
    assert.doesNotMatch(await b.evaluate("document.querySelector('[data-testid=publish-ready]').textContent"), /링크를 만들었어요/);
    assert.equal(await b.evaluate(`document.querySelector('${submit}').textContent`), '고친 화면으로 새 링크 만들기');
    await seen(`${at}, the old link`, ['[data-testid="publish-ready-old"]', '[data-testid="publish-old-off"]']);
    assert.equal(await b.evaluate("document.querySelector('[data-testid=publish-ready-qr]')"), null, `${at}: the code of the old page is not the one held up`);
    await shot(`${at}-3-repaired`);
    await press('[data-testid="publish-expiry-3"]'); await press(submit);
    assert.deepEqual((({ hypothesis_id, question, success_criteria }) => ({ hypothesis_id, question, success_criteria }))((await sent('publishSubmit')).at(-1).form), { hypothesis_id: 'h1', question: 'q', success_criteria: ['c'] });
    await host({ type: 'publishState', view: view({ version: { ...view().version, id: V('b') }, hypotheses: [{ id: 'h1', statement: 'h' }], start, experiments: [test(V('b'), 'y', true), test(V('a'), 'x', false)] }), shareUrl: url('y') });
    await seen(`${at}, the link of the repaired page`, READY);
    assert.equal(await b.evaluate("document.querySelector('[data-testid=publish-share-url]').textContent"), url('y'));
    assert.equal(await b.evaluate("document.querySelector('[data-testid=publish-ready-old]')"), null);
    // The old one goes on until the person switches it off, in the same place.
    assert.match(await b.evaluate("document.querySelector('[data-testid=publish-earlier]').textContent"), /아직 열려 있어요.*xxxx/s);
    await shot(`${at}-3b-both`);
    assert.deepEqual(await sent('publishRevoke'), [], 'nothing is switched off by itself');
    await press('[data-testid="publish-old-off"]');
    assert.deepEqual((await sent('publishRevoke')).map((m) => m.linkId), ['lx']);

    // The Service said no: the reason stands in the form that was sent.
    await host({ type: 'publishState', view: view(), error: '공개 주소가 아직 준비되지 않았어요. 강사에게 알려 주세요.', opened: true });
    await seen(`${at}, a refusal`, ['[data-testid="publish-error"]']);
    assert.equal(await b.evaluate("document.querySelector('[data-testid=publish-ready]')"), null);
    await shot(`${at}-4-refusal`);
  }

  // The talk still glides to its newest message when the form is asked for (a slow computer, a quick press): the form wins.
  for (const gap of [0, 40, 120, 250]) {
    await b.load(`<html style="${vars}"><style>${css}</style><body class="vscode-light" style="margin:0"><div id="root"></div><script>window.posted=[];window.acquireVsCodeApi=()=>({postMessage:m=>posted.push(m),getState:()=>({}),setState(){}})</script><script>${js.replaceAll('</script', '<\\/script')}</script></body></html>`, { width: 390, height: 733 });
    await until('the screen listens', "posted.some(m=>m.type==='ready')");
    await host({ type: 'config', config });
    const talk = Array.from({ length: 30 }, (_, i) => ({ id: `m${i}`, role: i % 2 ? 'assistant' : 'user', content: '첫 화면을 만들었어요. '.repeat(30), createdAt: i }));
    await b.evaluate(`(async()=>{const say=data=>window.dispatchEvent(new MessageEvent('message',{data}));say(${JSON.stringify({ type: 'history', messages: talk })});await new Promise(r=>setTimeout(r,${gap}));say(${JSON.stringify({ type: 'publishState', view: view(), opened: true })})})()`);
    await wait(gap + 1500);
    await seen(`the form, asked for ${gap} ms after a message`, ['.hps-publish > header']);
    await b.evaluate("(()=>{window.dispatchEvent(new Event('wheel'));const l=document.querySelector('.hps-messages');l.scrollTop=0})()"); await wait(300);
    assert.equal(await b.evaluate("document.querySelector('.hps-messages').scrollTop"), 0, 'afterwards the talk scrolls freely');
  }

  // Other panels leave a strip of the talk: the row with the press does not lie over the period it waits for.
  await b.evaluate("document.head.append(Object.assign(document.createElement('style'),{textContent:'.hps-shell .hps-input-area{min-height:400px;box-sizing:border-box}'}))"); await wait(300);
  const free = await b.evaluate("document.querySelector('.hps-input-area').getBoundingClientRect().top-document.querySelector('.hps-messages').getBoundingClientRect().top");
  assert.ok(free > 20 && free < 160, `the case is real: ${free} px of the talk are free`);
  await b.evaluate(`(()=>{const l=document.querySelector('.hps-messages'),e=document.querySelector('[data-testid="publish-expiry-3"]');l.scrollTop+=e.getBoundingClientRect().bottom-document.querySelector('.hps-input-area').getBoundingClientRect().top+8})()`); await wait(200);
  const [hit, there] = await b.evaluate(`(()=>{const q=s=>document.querySelector(s),y=s=>{const r=q(s).getBoundingClientRect();return [s,Math.round(r.top),Math.round(r.bottom)]},e=q('[data-testid="publish-expiry-3"]'),r=e.getBoundingClientRect(),h=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
    return [h===e||!!h?.closest('label')?.contains(e),JSON.stringify([h?.className,q('.hps-publish').hasAttribute('data-low'),q('.hps-publish').style.cssText,...['[data-testid="publish-expiry-3"]','.hps-publish-send','.hps-messages','.hps-input-area','.hp-mission','.hps-shell'].map(y),q('.hps-shell').scrollTop])]})()`);
  assert.ok(hit, `the period can be pressed in a strip of the talk: ${there}`);
} finally { await b.close(); }
console.log(`PASS link button layout: from the button to a link on the screen at four sizes${shots ? `, ${shots} pictures` : ''}`);
