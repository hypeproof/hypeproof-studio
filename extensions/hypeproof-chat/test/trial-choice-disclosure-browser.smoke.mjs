// TC-0066..TC-0070 on the learner's path: the real start page host (src/startPage.ts) talks to the
// real webview bundle in headless Chromium, on a synthetic Service. Visibility is measured in the
// page (layout, CSS, hit testing), and the choice is pressed with real mouse input.
//
// Run: node --experimental-strip-types test/trial-choice-disclosure-browser.smoke.mjs
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { writeFileSync } from 'node:fs';
import { build } from 'esbuild';
import { findChromium, launch } from './lib/headless-chromium.mjs';
import { THEMES } from './lib/vscode-default-themes.mjs';

const require = createRequire(import.meta.url);
const CODE_LINE = '지금은 발급받은 체험 코드가 있어야 시작할 수 있습니다.';
const bin = findChromium();
if (!bin && process.env.FOCUS_REQUIRE_BROWSER === '1') throw new Error('Chromium required');
const browserTest = bin ? {} : { skip: 'NOT RUN: no Chromium' };
const sleep = ms => new Promise(r => setTimeout(r, ms));

let browser, hostCode, css, js;
before(async () => {
  if (!bin) return;
  const root = fileURLToPath(new URL('..', import.meta.url));
  const host = await build({ stdin: { contents: "export * from './src/startPage.ts';", resolveDir: root, loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', external: ['vscode'], write: false });
  hostCode = host.outputFiles[0].text;
  const app = await build({ entryPoints: [root + 'webview-ui/src/main.tsx'], bundle: true, platform: 'browser', format: 'iife', outdir: 'start-assets', write: false, loader: { '.svg': 'dataurl', '.woff2': 'dataurl', '.woff': 'dataurl', '.ttf': 'dataurl', '.png': 'dataurl' }, logLevel: 'silent' });
  css = app.outputFiles.find(f => f.path.endsWith('.css')).text;
  js = app.outputFiles.find(f => f.path.endsWith('.js')).text;
  browser = await launch(bin);
});
after(async () => { await browser?.close(); });

function pageHtml() {
  const vars = Object.entries(THEMES['Dark+']).filter(([k, v]) => typeof v === 'string' && !['kind', 'file'].includes(k)).map(([k, v]) => `--vscode-${k.replaceAll('.', '-')}:${v}`).join(';');
  return `<!doctype html><html data-surface="start" style="${vars}"><style>${css}</style><body class="vscode-dark"><div id="root"></div><script>window.__toHost=[];window.acquireVsCodeApi=()=>({postMessage(m){window.__toHost.push(m)},getState(){},setState(){}});</script><script>${js}</script></body></html>`;
}

// `answer` is what GET /trial/offer does: { body }, { status }, { thrown: true }, { html: true }, and optionally { held: promise }.
const CLASS = { activity_kind: 'classroom', profile_id: 'synthetic', display_name: 'Synthetic class', ux: { coach: { naming_mode: 'fixed', fallback_name: 'Coach' } }, welcome: {}, series_index: 1, series_total: 1 };
async function openStartPage(answer, { width = 800, height = 900, age, account } = {}) {
  const reads = [], failures = [];
  const service = async (url, init = {}) => {
    const u = new URL(url);
    if (u.pathname === '/v1/profile' && answer.profile) return new Response(JSON.stringify(answer.profile), { status: 200 });
    if (u.pathname !== '/v1/trial/offer') return new Response('{}', { status: 404 });
    reads.push({ authorization: new Headers(init.headers).get('authorization') });
    if (answer.held) await answer.held;
    if (answer.thrown) throw new Error('service unreachable');
    if (answer.html) return new Response('<html>Wi-Fi</html>', { status: 200 });
    return answer.body ? new Response(JSON.stringify(answer.body), { status: 200 }) : new Response('{}', { status: answer.status ?? 404 });
  };
  const saved = new Map(age ? [['hypeproofChat.freeStart.age.v1', age]] : []);
  const ctx = { globalState: { get: (k, d) => saved.has(k) ? saved.get(k) : d, update: async (k, v) => { if (v === undefined) saved.delete(k); else saved.set(k, v); } }, workspaceState: { keys: () => [], get: (_k, d) => d, update: async () => {} }, secrets: { get: async () => undefined, store: async () => {}, delete: async () => {} }, extension: { packageJSON: { version: 'test' } }, subscriptions: [] };
  const chat = { openInEditor: async () => {}, ensureProfile: async () => null, profileFailure: () => null, invalidateProfile() {}, refreshConfig() {}, hasActiveStream: () => false, setConnectionChanging() {}, coachDisplayName: () => 'Coach', coachNameIsChosen: () => true };
  const vscodeStub = { workspace: { workspaceFolders: [], getConfiguration: () => ({ get: (key, fallback) => key === 'proxyUrl' ? 'https://service.test/v1' : fallback }) }, window: {}, commands: { executeCommand: async () => {} }, Uri: { parse: s => s }, env: {} };
  const hostTimer = (fn, ms, ...args) => { const t = setTimeout(fn, ms, ...args); t.unref?.(); return t; };
  const module = { exports: {} };
  vm.runInNewContext(hostCode, { module, exports: module.exports, require: id => id === 'vscode' ? vscodeStub : require(id), console, Buffer, AbortSignal, URL, process, TextEncoder, fetch: service, Response, Headers, Date, JSON, structuredClone, setTimeout: hostTimer, clearTimeout });
  const host = new module.exports.StartPage(ctx, chat, async () => false, undefined, account ? { view: () => account, refreshView: async () => {}, approvalIdentity: () => undefined } : undefined);
  let live = true;
  host.panel = { webview: { postMessage: async msg => { if (live) await browser.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:${JSON.stringify(msg)}}))`); return true; } } };
  await browser.load(pageHtml(), { width, height, dark: true, appReady: 'start' });
  const pump = (async () => {
    while (live) {
      for (const msg of await browser.evaluate('window.__toHost.splice(0)')) Promise.resolve(host.handle(msg)).catch(e => failures.push(e));
      await sleep(20);
    }
  })();
  return { reads, close: async () => { live = false; await pump; assert.deepEqual(failures, [], 'the host handled every webview message'); } };
}

const SNAPSHOT = `(()=>{
  const button=[...document.querySelectorAll('button.studio-choice')].find(b=>b.textContent.replace('→','').trim()==='AI 체험하기');
  if(!button)return {button:false,codeForm:!!document.getElementById('course-code')};
  const id=button.getAttribute('aria-describedby'),note=id?document.getElementById(id):null;
  if(note)note.scrollIntoView({block:'center',behavior:'instant'});
  const lines=note?[...note.querySelectorAll('span')].map(el=>{
    const r=el.getBoundingClientRect(),s=getComputedStyle(el),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
    const shown=el.checkVisibility({opacityProperty:true,visibilityProperty:true})&&r.width>0&&r.height>0&&r.top>=0&&r.left>=0&&r.bottom<=innerHeight&&r.right<=innerWidth&&!!hit&&(hit===el||el.contains(hit))&&s.color!=='rgba(0, 0, 0, 0)'&&parseFloat(s.fontSize)>0;
    return {text:el.innerText.trim(),shown};
  }):[];
  return {button:true,enabled:!button.disabled,describedBy:id,noteId:note?note.id:null,codeForm:!!document.getElementById('course-code'),lines};
})()`;

// Waits until the unclicked choice is enabled and shows exactly these lines on screen.
async function expectNoteBeforeChoice(expected, label) {
  const want = { button: true, enabled: true, describedBy: 'trial-entry-note', noteId: 'trial-entry-note', codeForm: false, lines: expected.map(text => ({ text, shown: true })) };
  let seen;
  for (const end = Date.now() + 8000; Date.now() < end; await sleep(25)) {
    seen = await browser.evaluate(SNAPSHOT);
    if (JSON.stringify(seen) === JSON.stringify(want)) return;
  }
  assert.deepEqual(seen, want, label);
}

async function pressButton(name) {
  const box = await browser.evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.replace('→','').trim()===${JSON.stringify(name)});if(!b)return null;b.scrollIntoView({block:'center',behavior:'instant'});const r=b.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()`);
  assert.ok(box, `${name} is on screen`);
  await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y });
  await browser.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: 1 });
  await browser.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: 1 });
}

async function waitForCodeForm(open) {
  for (const end = Date.now() + 5000; Date.now() < end; await sleep(20)) {
    if (await browser.evaluate(`!!document.getElementById('course-code')`) === open) return;
  }
  assert.fail(open ? 'the code form opens' : 'the code form closes');
}

async function expectAnswerShows(answer, expected, label, options) {
  const page = await openStartPage(answer, options);
  try {
    await expectNoteBeforeChoice(expected, label);
    assert.equal(page.reads.length, 1, `${label}: one read`);
    assert.equal(page.reads[0].authorization, null, `${label}: no credential`);
  } finally { await page.close(); }
}

test('test_tc_0066_code_line_on_screen_without_allowance_when_no_numbers_are_offered', browserTest, async () => {
  await expectAnswerShows({ status: 404 }, [CODE_LINE], 'no offer');
  await expectAnswerShows({ body: { entry: 'open' } }, [CODE_LINE], 'open entry without numbers');
});

test('test_tc_0067_advertised_allowance_on_screen_before_choice', browserTest, async () => {
  await expectAnswerShows({ body: { entry: 'code', duration_hours: 48, request_limit: 50 } }, [CODE_LINE, '체험 2일 · AI 요청 50번'], '48 h, 50 requests');
  for (const width of [320, 800, 1420]) {
    await expectAnswerShows({ body: { entry: 'code', duration_hours: 1.5, request_limit: 1000 } }, [CODE_LINE, '체험 1시간 30분 · AI 요청 1,000번'], `1.5 h, 1000 requests at ${width}px`, { width });
  }
});

test('test_tc_0068_partial_or_zero_allowance_is_omitted_on_screen', browserTest, async () => {
  await expectAnswerShows({ body: { entry: 'code', duration_hours: 48 } }, [CODE_LINE], 'duration only');
  await expectAnswerShows({ body: { entry: 'code', duration_hours: 48, request_limit: 0 } }, [CODE_LINE], 'zero requests');
});

test('test_tc_0069_late_offer_note_is_visible_before_click_and_after_returning', browserTest, async () => {
  let release;
  const held = new Promise(r => { release = r; });
  const page = await openStartPage({ held, body: { entry: 'code', duration_hours: 48, request_limit: 50 } });
  try {
    // Nothing about a trial while the offer is out (#4287), before the host's first paint and after it (1.5 s).
    const words = new Set();
    for (const end = Date.now() + 2500; Date.now() < end; await sleep(25)) words.add((await browser.evaluate(CARD))?.text ?? '');
    for (const text of words) { assert.doesNotMatch(text, /체험/, 'no trial before the answer'); assert.ok(!text.includes('연결이 되지 않아요'), 'and no claim that the connection failed'); }
    assert.equal((await cardWhen(c => c.label !== null, 'before the late offer')).label, '참여 코드');
    await sleep(100);
    assert.equal(page.reads.length, 1, 'a slow Service is read once');
    release();
    await expectNoteBeforeChoice([CODE_LINE, '체험 2일 · AI 요청 50번'], 'after the late offer, still unclicked');
    assert.equal(page.reads.length, 1, 'the late answer does not trigger another read');

    await pressButton('AI 체험하기');
    await waitForCodeForm(true);
    await pressButton('시작 방법 다시 선택');
    await waitForCodeForm(false);
    await expectNoteBeforeChoice([CODE_LINE, '체험 2일 · AI 요청 50번'], 'after returning to the choice');
  } finally { release(); await page.close(); }
});

// #4287 — no usable answer: nothing about a trial, the ordinary code field, and one sentence that says what to do.
const OFFLINE_LINE = '지금 연결이 되지 않아요. 인터넷을 확인한 뒤 받은 참여 코드를 입력해 주세요.';
const CARD = `(()=>{const c=document.querySelector('.studio-connect');if(!c)return null;return {text:c.innerText,label:document.querySelector('label[for=course-code]')?.textContent??null,
  focused:document.activeElement?.id??null,typed:document.getElementById('course-code')?.value??null,submit:[...c.querySelectorAll('button[type=submit]')].some(b=>!b.disabled)}})()`;
async function cardWhen(done, label) {
  let seen;
  for (const end = Date.now() + 8000; Date.now() < end; await sleep(25)) { seen = await browser.evaluate(CARD); if (seen && done(seen)) return seen; }
  assert.fail(`${label}: ${JSON.stringify(seen)}`);
}
async function expectOfflineCard(label) {
  const seen = await cardWhen(c => c.text.includes(OFFLINE_LINE), `${label}: says what is wrong and what to do`);
  assert.equal(seen.label, '참여 코드', label);
  assert.doesNotMatch(seen.text, /체험/, `${label}: no trial`);
}

test('test_tc_0070_unreadable_offer_shows_the_code_field_and_no_trial', browserTest, async () => {
  for (const [answer, label] of [[{ status: 500 }, 'HTTP 500'], [{ thrown: true }, 'no connection'], [{ html: true }, 'sign-in page of a network']]) {
    const page = await openStartPage(answer);
    try {
      await expectOfflineCard(label);
      assert.equal(page.reads.length, 1, `${label}: one read`);
      assert.equal(page.reads[0].authorization, null, `${label}: no credential`);
    } finally { await page.close(); }
  }
});

test('a class code typed after the connection is back works in the same window', browserTest, async () => {
  const answer = { thrown: true };
  const page = await openStartPage(answer, { width: 1280, height: 800 });
  try {
    await expectOfflineCard('offline');
    if (process.env.START_PAGE_SHOT) writeFileSync(process.env.START_PAGE_SHOT, Buffer.from((await browser.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    await browser.evaluate(`document.getElementById('course-code').focus()`);
    await browser.send('Input.insertText', { text: 'synthetic-class-' });
    // Back online while the learner types: the free offer is read again, but the field and its text stay.
    Object.assign(answer, { thrown: false, body: { entry: 'open', claim: '/v1/free/claim', available: true }, profile: CLASS });
    await browser.evaluate(`window.dispatchEvent(new Event('online'))`);
    await cardWhen(c => !c.text.includes(OFFLINE_LINE), 'the sentence goes away');
    await browser.send('Input.insertText', { text: 'code' });
    const typed = await browser.evaluate(CARD);
    assert.deepEqual([typed.typed, typed.focused, typed.submit], ['synthetic-class-code', 'course-code', true]);
    assert.equal(page.reads.length, 2, 'read once more, not in a loop');
    await pressButton('코드 확인하기');
    await cardWhen(c => c.text.includes('이 활동으로 시작할까요?') && c.text.includes(CLASS.display_name), 'the class is found');
  } finally { await page.close(); }
});

test('without typing, the free start appears by itself once the connection is back', browserTest, async () => {
  const answer = { thrown: true };
  const page = await openStartPage(answer);
  try {
    await expectOfflineCard('offline');
    Object.assign(answer, { thrown: false, body: { entry: 'open', claim: '/v1/free/claim', available: true } });
    await browser.evaluate(`window.dispatchEvent(new Event('online'))`);
    await cardWhen(c => c.label === null && !c.text.includes(OFFLINE_LINE) && c.text.includes('14세'), 'the free card');
  } finally { await page.close(); }
});

test('a code being typed stays when the slow answer brings the free start', browserTest, async () => {
  let release;
  const held = new Promise(r => { release = r; });
  const page = await openStartPage({ held, body: { entry: 'open', claim: '/v1/free/claim', available: true }, profile: CLASS });
  try {
    await cardWhen(c => c.label === '참여 코드', 'before the answer');
    // The field opens for typing with the host's first paint.
    for (const end = Date.now() + 5000; Date.now() < end && await browser.evaluate(`document.getElementById('course-code').disabled`); await sleep(20));
    await browser.evaluate(`document.getElementById('course-code').focus()`);
    await browser.send('Input.insertText', { text: 'synthetic-class-' });
    release();
    await cardWhen(c => c.text.includes('돌아가기'), 'the answer has arrived');
    await browser.send('Input.insertText', { text: 'code' });
    const typed = await browser.evaluate(CARD);
    assert.deepEqual([typed.typed, typed.focused], ['synthetic-class-code', 'course-code']);
    await pressButton('코드 확인하기');
    await cardWhen(c => c.text.includes(CLASS.display_name), 'the class is found');
  } finally { release(); await page.close(); }
});

// TUX-SP-15 with #4287 — "under 14" was answered on this computer, and the offer has no answer (yet).
const SIGNED_OUT = { status: 'signedOut' };
const PAGE = `(()=>({google:/Google/.test(document.body.innerText),question:/나의 질문/.test(document.body.innerText),primary:[...document.querySelectorAll('.studio-start .studio-primary')].map(b=>b.textContent.replace('→','').trim()),card:document.querySelector('.studio-connect')?.innerText??''}))()`;
async function pageWhen(done, label) {
  let seen;
  for (const end = Date.now() + 8000; Date.now() < end; await sleep(25)) { seen = await browser.evaluate(PAGE); if (seen && done(seen)) return seen; }
  assert.fail(`${label}: ${JSON.stringify(seen)}`);
}

test('after "under 14" a start without a connection shows the code field and nothing that leads to Google', browserTest, async () => {
  for (const [width, height] of [[1280, 800], [390, 844]]) {
    const other = await openStartPage({ thrown: true }, { width, height, account: SIGNED_OUT });
    try { assert.equal((await pageWhen(p => p.card.includes(OFFLINE_LINE), 'control')).google, true, 'control: without that answer the sign-in is there'); } finally { await other.close(); }
    const answer = { thrown: true };
    const page = await openStartPage(answer, { width, height, account: SIGNED_OUT, age: 'under14' });
    try {
      await expectOfflineCard('under 14, offline');
      if (process.env.UNDER14_SHOT) writeFileSync(`${process.env.UNDER14_SHOT}-${width}.png`, Buffer.from((await browser.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
      const seen = await browser.evaluate(PAGE);
      assert.deepEqual([seen.google, seen.question, seen.primary], [false, false, ['코드 확인하기']], `${width}px`);
      // The connection is back: the page says why this person needs a class code, and has the way back.
      Object.assign(answer, { thrown: false, body: { entry: 'open', claim: '/v1/free/claim', available: true } });
      await browser.evaluate(`window.dispatchEvent(new Event('online'))`);
      const back = await pageWhen(p => p.card.includes('보호자와 함께 시작해 주세요'), 'under 14, connected');
      assert.deepEqual([back.google, back.question, back.primary], [false, false, ['참여 코드가 있어요']], `${width}px`);
      await pressButton('나이를 잘못 눌렀어요');
      assert.equal((await pageWhen(p => p.card.includes('만 14세 이상인가요?'), 'the question again')).google, true, 'and the sign-in with it');
    } finally { await page.close(); }
  }
});

test('after "under 14" nothing leads to Google while a slow Service has not answered', browserTest, async () => {
  let release;
  const held = new Promise(r => { release = r; });
  const page = await openStartPage({ held, body: { entry: 'open', claim: '/v1/free/claim', available: true } }, { account: SIGNED_OUT, age: 'under14' });
  try {
    // The host's first paint comes after its short wait for the offer; only then does it name the account.
    for (const end = Date.now() + 8000; Date.now() < end && await browser.evaluate(`document.getElementById('course-code')?.disabled !== false`); await sleep(20));
    const seen = await browser.evaluate(PAGE);
    assert.deepEqual([seen.google, seen.question, seen.primary], [false, false, ['코드 확인하기']]);
    assert.ok(!seen.card.includes('연결이 되지 않아요'), 'no claim that the connection failed');
    release();
    await pageWhen(p => p.card.includes('보호자와 함께 시작해 주세요'), 'the under-14 card');
  } finally { release(); await page.close(); }
});
