// CGP-LEARN-R-017 / REQ-CGP-LEARN-17 (DES-CGP-LEARN-17): keyboard triage of the /manage help-request queue, run on the
// REAL served page in headless Chromium with real key events through CDP (page-level input only: no OS input, no window).
// (a) J/K and ↓/↑ move the selection, Enter opens, E saves the open request as 답변 완료 and opens the next one;
// (b) "?" shows the inline shortcut sheet; (c) no shortcut fires in a text field or while Hangul is composing.
// Also measured: the selected row's 2px ring at >= 3:1, 44px targets for every action, forced colours, a re-render that
// keeps focus on the same request, a double press, and an answer that resolves after the instructor moved on.
// Without a browser this prints NOT RUN; with FOCUS_REQUIRE_BROWSER=1 (CI) a missing browser fails.
import assert from 'node:assert/strict';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { findChromium, launch } from '../../extensions/hypeproof-chat/test/lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER) { console.error('help-triage.browser: no headless Chromium and FOCUS_REQUIRE_BROWSER=1'); process.exit(1); }
  console.log('  NOT RUN  help-triage.browser (no headless Chromium)');
  process.exit(0);
}
const { default: app } = await import('../src/index.ts');
// The harness loads the page into about:blank, an insecure context without crypto.randomUUID (the served https page has it);
// without this shim the page's script stops at its first randomUUID call and never wires its handlers.
const SHIM = '<script>if (!crypto.randomUUID) crypto.randomUUID = () => "00000000-0000-4000-8000-" + String(Math.random()).slice(2, 14).padEnd(12, "0");</script>';
const served = await (await app.fetch(new Request('https://chalk.test/manage'), { ENVIRONMENT: 'test' })).text();
assert.ok(served.includes('<head>'), 'served /manage has a <head>');
const html = served.replace('<head>', '<head>' + SHIM);

// Page fixture: three open help requests in the open class, a mocked Service behind the page's own fetch, and the page's
// real renderHelp/openShare/answerAndNext. `refresh` is counted, not run (no network in this test).
const SETUP = `(() => {
  const now = Math.floor(Date.now() / 1000);
  const mk = (id, n) => ({ id, kind: 'help', session_id: 'S1', student_id: '학생-' + id, status: 'received', revision: 1, created_at: now - 60 * n, expires_at: now + 3600, feedback: '', next_action: '' });
  window.__shares = { r1: mk('r1', 1), r2: mk('r2', 2), r3: mk('r3', 3) };
  window.__calls = []; window.__gate = null; window.__refreshes = 0;
  window.fetch = async (url, opts = {}) => {
    const method = opts.method || 'GET', id = decodeURIComponent(String(url).split('/').pop());
    __calls.push({ url: String(url), method, body: opts.body ? JSON.parse(opts.body) : null });
    if (__gate) await __gate;
    const row = __shares[id];
    if (method === 'PUT') { const b = JSON.parse(opts.body); row.status = b.status; row.revision++; row.feedback = b.feedback; row.next_action = b.next_action; }
    return { ok: true, status: 200, json: async () => ({ ...row, content: { question: '질문 ' + id } }) };
  };
  refresh = () => { __refreshes++; };
  connected = true; cohort = 'c1'; board = { session: { session_id: 'S1' }, seats: [] };
  helpRows = Object.values(__shares).map((r) => ({ ...r })); helpState = 'ok'; helpCounts = { open: 3, answered: 0 }; helpExpanded = true;
  renderHelp(); return document.querySelectorAll('#ops-help-list li[data-help-id]').length;
})()`;

const KEYS = {
  j: { key: 'j', code: 'KeyJ', windowsVirtualKeyCode: 74, text: 'j' },
  k: { key: 'k', code: 'KeyK', windowsVirtualKeyCode: 75, text: 'k' },
  e: { key: 'e', code: 'KeyE', windowsVirtualKeyCode: 69, text: 'e' },
  ㅓ: { key: 'ㅓ', code: 'KeyJ', windowsVirtualKeyCode: 74, text: 'ㅓ' },
  down: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 },
  up: { key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 },
  enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
  '?': { key: '?', code: 'Slash', windowsVirtualKeyCode: 191, text: '?', modifiers: 8 },
  esc: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
  ime: { key: 'Process', code: 'KeyJ', windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 },
  ctrlJ: { key: 'j', code: 'KeyJ', windowsVirtualKeyCode: 74, modifiers: 2 },
};
async function press(b, name) {
  const k = KEYS[name];
  await b.send('Input.dispatchKeyEvent', { type: k.text ? 'keyDown' : 'rawKeyDown', ...k });
  await b.send('Input.dispatchKeyEvent', { type: 'keyUp', ...k, text: undefined });
  await new Promise((r) => setTimeout(r, 30));
}
const focused = (b) => b.evaluate(`(() => { const a = document.activeElement; const li = a && a.closest('#ops-help-list li[data-help-id]'); return { id: li ? li.dataset.helpId : null, el: a ? (a.id || a.className || a.tagName) : null }; })()`);
const settle = () => new Promise((r) => setTimeout(r, 120));
// WCAG relative luminance contrast of two rgb() strings (alpha ignored: the ring and the panels are opaque).
const contrast = (a, b) => { const lum = (c) => { const [r, g, bl] = c.match(/[\d.]+/g).slice(0, 3).map(Number).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; }; const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
// Each action target is measured where it is drawn and hit-tested at its centre, so a pointer or a finger lands on it.
const SIZES = `[...document.querySelectorAll('#ops-help-list li[data-help-id] button, #ops-help-keys-toggle, #answer-next')].filter((e) => e.getBoundingClientRect().height > 0).map((e) => { e.scrollIntoView({ block: 'center', inline: 'nearest' }); const r = e.getBoundingClientRect(); return { name: e.id || e.className, h: r.height, w: r.width, font: parseFloat(getComputedStyle(e).fontSize), hit: e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) }; })`;
const GEOMETRY = `(() => {
  const li = document.activeElement.closest('#ops-help-list li[data-help-id]'), s = getComputedStyle(li);
  let n = li, under = 'rgba(0, 0, 0, 0)';
  while (n && (under = getComputedStyle(n).backgroundColor) === 'rgba(0, 0, 0, 0)') n = n.parentElement;
  const sizes = ${SIZES};
  return { width: s.outlineWidth, style: s.outlineStyle, color: s.outlineColor, under, sizes, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
})()`;

let checks = 0;
const check = (cond, msg) => { assert.ok(cond, msg); checks++; };

// Behaviour at 1420px.
{
  const b = await launch(bin);
  try {
    await b.load(html, { width: 1420, height: 900 });
    assert.equal(await b.evaluate(SETUP), 3, 'three open help requests render as triage rows');
    await b.evaluate(`document.querySelector('#ops-help-list li[data-help-id="r1"] .help-open').focus()`);
    // (a) next / previous with J/K, the arrows and the Korean 2-set letter on the J key; the ends do not wrap.
    await press(b, 'j'); check((await focused(b)).id === 'r2', 'J moves to the next request');
    await press(b, 'down'); check((await focused(b)).id === 'r3', '↓ moves to the next request');
    await press(b, 'down'); check((await focused(b)).id === 'r3', '↓ on the last request stays');
    await press(b, 'k'); check((await focused(b)).id === 'r2', 'K moves to the previous request');
    await press(b, 'up'); check((await focused(b)).id === 'r1', '↑ moves to the previous request');
    await press(b, 'ㅓ'); check((await focused(b)).id === 'r2', 'the J key in Hangul 2-set (ㅓ) moves too');
    // (c) composition and modifiers never move the selection.
    await press(b, 'ime'); check((await focused(b)).id === 'r2', 'keyCode 229 (IME processing) moves nothing');
    await b.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', code: 'KeyJ', isComposing: true, bubbles: true, cancelable: true }))`);
    check((await focused(b)).id === 'r2', 'isComposing moves nothing');
    await press(b, 'ctrlJ'); check((await focused(b)).id === 'r2', 'Ctrl+J is left to the browser');
    // A re-render (the 10 s refresh) keeps the selection on the same request.
    await b.evaluate(`renderHelp()`); check((await focused(b)).id === 'r2', 'a re-render keeps focus on the selected request');
    // Geometry of the selected row and the triage targets.
    const g = await b.evaluate(GEOMETRY);
    check(g.width === '2px' && g.style === 'solid', `selected row ring 2px solid (${g.width} ${g.style})`);
    check(contrast(g.color, g.under) >= 3, `selected row ring ${g.color} on ${g.under} = ${contrast(g.color, g.under).toFixed(2)}:1 >= 3:1`);
    // E before anything is open says what to do and saves nothing.
    await press(b, 'e');
    check((await b.evaluate(`document.getElementById('ops-help-key-status').textContent`)).includes('먼저 요청을 열어'), 'E with no open request explains Enter first');
    check((await b.evaluate(`__calls.length`)) === 0, 'E with no open request calls nothing');
    // Enter opens the selected request (the native button).
    await press(b, 'enter'); await settle();
    let st = await b.evaluate(`({ open: !document.getElementById('detail').hidden, title: document.getElementById('detail-title').textContent, next: !document.getElementById('answer-next').hidden, focus: document.activeElement.id, get: __calls.filter((c) => c.method === 'GET').map((c) => c.url.split('/').pop()) })`);
    check(st.open && st.title.includes('학생-r2') && st.get.join() === 'r2', 'Enter opens the selected request: ' + JSON.stringify(st));
    check(st.next && st.focus === 'detail-title', 'the open request offers 답변 완료로 저장하고 다음 요청 and takes focus');
    // E without a next action refuses, saves nothing and puts the cursor in the field.
    await press(b, 'e');
    st = await b.evaluate(`({ puts: __calls.filter((c) => c.method === 'PUT').length, focus: document.activeElement.id, msg: document.getElementById('detail-status').textContent })`);
    check(st.puts === 0 && st.focus === 'next-action' && st.msg.includes('다음 조치'), 'E without a next action saves nothing: ' + JSON.stringify(st));
    // (c) In the text field every key is typing: J, E and ? are letters there.
    await press(b, 'j'); await press(b, 'e'); await press(b, '?');
    st = await b.evaluate(`({ value: document.getElementById('next-action').value, focus: document.activeElement.id, sheet: document.getElementById('ops-help-keys').hidden, puts: __calls.filter((c) => c.method === 'PUT').length })`);
    check(st.value === 'je?' && st.focus === 'next-action' && st.sheet === true && st.puts === 0, 'keys in a textarea type text and trigger nothing: ' + JSON.stringify(st));
    // A real Hangul composition in the field (CDP IME) ends as text, nothing fires.
    await b.send('Input.imeSetComposition', { text: 'ㅎ', selectionStart: 1, selectionEnd: 1 });
    await b.send('Input.insertText', { text: '학생에게 다시 설명' });
    await b.evaluate(`document.getElementById('feedback-text').value = '단계 2를 다시 봐요'`);
    st = await b.evaluate(`({ value: document.getElementById('next-action').value, puts: __calls.filter((c) => c.method === 'PUT').length })`);
    check(st.value.endsWith('학생에게 다시 설명') && st.puts === 0, 'IME text lands in the field and saves nothing: ' + JSON.stringify(st));
    // E from a non-text control of the open record: saves r2 as answered (bound revision) and opens the next request r3.
    await b.evaluate(`document.querySelector('#feedback > button:not([id])').focus()`);
    await press(b, 'e'); await settle();
    st = await b.evaluate(`({ put: __calls.filter((c) => c.method === 'PUT').map((c) => ({ id: c.url.split('/').pop(), ...c.body })), title: document.getElementById('detail-title').textContent, rows: [...document.querySelectorAll('#ops-help-list li[data-help-id]')].map((l) => l.dataset.helpId), say: document.getElementById('ops-help-key-status').textContent, refreshes: __refreshes, select: document.getElementById('review-state').value })`);
    check(st.put.length === 1 && st.put[0].id === 'r2' && st.put[0].status === 'answered' && st.put[0].expected_revision === 1 && st.put[0].next_action.endsWith('학생에게 다시 설명'), 'E saves the open request as answered: ' + JSON.stringify(st.put));
    check(st.title.includes('학생-r3') && st.rows.join() === 'r1,r3' && st.say.includes('다음 요청을 열었어요') && st.refreshes === 1, 'E advances to the next request: ' + JSON.stringify(st));
    // Double press on the next request: one save only.
    await b.evaluate(`document.getElementById('next-action').value = '다음 조치 r3'; window.__release = null; window.__gate = new Promise((r) => { window.__release = r; })`);
    // Focus stays on an enabled control of the record (the answer button disables itself while saving).
    await b.evaluate(`document.querySelector('#feedback > button:not([id])').focus()`);
    await press(b, 'e'); await press(b, 'e');
    await b.evaluate(`document.getElementById('answer-next').click()`);
    check((await b.evaluate(`__calls.filter((c) => c.method === 'PUT').length`)) === 2, 'a double press while saving sends one request');
    // The instructor moves on while that save is in flight: nothing advances under them.
    await b.evaluate(`window.__gate = null; openShare('r1')`); await settle();
    const before = await b.evaluate(`({ gets: __calls.filter((c) => c.method === 'GET').length, say: document.getElementById('ops-help-key-status').textContent })`);
    await b.evaluate(`document.getElementById('ops-help-key-status').textContent = ''; __release()`); await settle();
    const after = await b.evaluate(`({ gets: __calls.filter((c) => c.method === 'GET').length, say: document.getElementById('ops-help-key-status').textContent })`);
    check(after.gets === before.gets && after.say === '', 'the late save opens nothing and announces no advance: ' + JSON.stringify({ before, after }));
    st = await b.evaluate(`({ title: document.getElementById('detail-title').textContent, rows: [...document.querySelectorAll('#ops-help-list li[data-help-id]')].map((l) => l.dataset.helpId), puts: __calls.filter((c) => c.method === 'PUT').length })`);
    check(st.title.includes('학생-r1') && st.rows.join() === 'r1' && st.puts === 2, 'a save that lands after the instructor opened another request does not move them: ' + JSON.stringify(st));
    // Mouse path: the 44px button answers the last request; with nothing left the saved record stays open with the message.
    await b.evaluate(`document.getElementById('next-action').value = '마지막'; document.getElementById('answer-next').click()`); await settle();
    st = await b.evaluate(`({ open: !document.getElementById('detail').hidden, focus: document.activeElement.id, say: document.getElementById('detail-status').textContent, again: !document.getElementById('answer-next').hidden, puts: __calls.filter((c) => c.method === 'PUT').map((c) => c.url.split('/').pop()) })`);
    check(st.open && !st.again && st.focus === 'detail-title' && st.say.includes('남은 응답할 요청이 없어요') && st.puts.join() === 'r2,r3,r1', 'answering the last request keeps the saved record open and says the queue is empty: ' + JSON.stringify(st));
  } finally { await b.close(); }
}

// (b) "?" sheet, and geometry at 1420 and 800 px in the dark and light schemes, then forced colours (DES-CGP-LEARN-17).
for (const [width, forcedColors, dark] of [[1420, false, true], [800, false, true], [1420, false, false], [800, false, false], [800, true, true]]) {
  const b = await launch(bin);
  const at = `${width}px ${forcedColors ? 'forced' : dark ? 'dark' : 'light'}`;
  try {
    await b.load(html, { width, height: 900, forcedColors, dark });
    await b.evaluate(SETUP);
    await b.evaluate(`document.querySelector('#ops-help-list li[data-help-id="r1"] .help-open').focus()`);
    await press(b, '?');
    let st = await b.evaluate(`(() => { const k = document.getElementById('ops-help-keys'), t = document.getElementById('ops-help-keys-toggle'); return { shown: !k.hidden && getComputedStyle(k).display !== 'none' && k.getBoundingClientRect().height > 0, text: k.textContent, expanded: t.getAttribute('aria-expanded'), modal: !!k.closest('dialog'), focus: (document.activeElement.closest('li[data-help-id]') || {}).dataset?.helpId }; })()`);
    check(st.shown && st.expanded === 'true' && !st.modal && st.focus === 'r1', `? opens the inline sheet without moving focus at ${at}`);
    for (const word of ['J', 'K', '↓', '↑', 'Enter', 'E', '?', '답변 완료', '글자를 쓰는 칸']) check(st.text.includes(word), `the sheet lists ${word}`);
    await press(b, '?');
    check(await b.evaluate(`document.getElementById('ops-help-keys').hidden`), '? again closes the sheet');
    await b.evaluate(`document.getElementById('ops-help-keys-toggle').click()`);
    check(!(await b.evaluate(`document.getElementById('ops-help-keys').hidden`)), 'the 단축키 button opens the sheet by mouse');
    await b.evaluate(`document.getElementById('ops-help-keys-toggle').click()`);
    check(await b.evaluate(`document.getElementById('ops-help-keys').hidden`), 'the 단축키 button closes the sheet by mouse');
    await b.evaluate(`document.getElementById('ops-help-keys-toggle').click()`);
    await b.evaluate(`document.querySelector('#ops-help-list li[data-help-id="r1"] .help-open').focus()`);
    await press(b, 'esc');
    check(await b.evaluate(`document.getElementById('ops-help-keys').hidden && document.activeElement.id === 'ops-help-keys-toggle'`), `Esc closes the sheet and returns focus to the 단축키 button at ${at}`);
    await b.evaluate(`document.querySelector('#ops-help-list li[data-help-id="r1"] .help-open').focus()`);
    await b.evaluate(`openShare('r1')`); await settle();
    await b.evaluate(`document.querySelector('#ops-help-list li[data-help-id="r2"] .help-open').focus()`);
    const g = await b.evaluate(GEOMETRY);
    check(g.width === '2px' && g.style === 'solid', `ring 2px solid at ${at}`);
    if (!forcedColors) check(contrast(g.color, g.under) >= 3, `ring ${g.color} on ${g.under} = ${contrast(g.color, g.under).toFixed(2)}:1 >= 3:1 at ${at}`);
    check(g.sizes.length >= 5, 'open, seat-less rows, toggle and answer button measured: ' + g.sizes.length);
    for (const s of g.sizes) { check(s.h >= 43.5 && s.w >= 43.5, `${s.name} ${s.w}x${s.h}px >= 44x44 at ${at}`); check(s.hit, `${s.name} is hit at its centre at ${at}`); check(s.font >= 12, `${s.name} font ${s.font}px`); }
    check(g.overflow <= 0, `no horizontal page scroll at ${at} (${g.overflow})`);
    if (process.env.HELP_TRIAGE_PNG) {
      const { writeFileSync } = await import('node:fs');
      await b.evaluate(`document.getElementById('ops-help').scrollIntoView({ block: 'start' })`);
      const shot = await b.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      writeFileSync(`${process.env.HELP_TRIAGE_PNG}/help-triage-${width}${forcedColors ? '-forced' : dark ? '' : '-light'}.png`, Buffer.from(shot.data, 'base64'));
    }
  } finally { await b.close(); }
}
// DES-CGP-LEARN-17: every triage action without a keyboard, by touch taps (CDP tap gestures at the target's centre, page
// input only) at 800px light: the 단축키 button opens and closes the sheet, a row's 요청 열기 selects and opens it, and the
// 44px 답변 완료로 저장하고 다음 요청 button saves and opens the next request.
{
  const b = await launch(bin);
  try {
    await b.load(html, { width: 800, height: 900, dark: false });
    await b.evaluate(SETUP);
    await b.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    const tap = async (sel) => {
      const r = await b.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      // Raw touch points, not synthesizeTapGesture: the gesture synthesizer produced no click on Linux CI (#3087).
      await b.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: r.x, y: r.y }] });
      await b.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await settle();
    };
    // A synthesized tap reaches the page asynchronously (later on slow CI hosts): wait for the expected state, not a fixed delay.
    const until = async (expr, ms = 3000) => { const end = Date.now() + ms; for (;;) { if (await b.evaluate(`!!(${expr})`)) return true; if (Date.now() > end) return false; await new Promise((r) => setTimeout(r, 25)); } };
    await tap('#ops-help-keys-toggle');
    check(await until(`!document.getElementById('ops-help-keys').hidden`), 'a tap on 단축키 opens the sheet');
    await tap('#ops-help-keys-toggle');
    check(await until(`document.getElementById('ops-help-keys').hidden`), 'a second tap on 단축키 closes the sheet');
    await tap('#ops-help-list li[data-help-id="r2"] .help-open');
    await until(`!document.getElementById('detail').hidden && document.getElementById('detail-title').textContent.includes('학생-r2')`);
    let st = await b.evaluate(`({ open: !document.getElementById('detail').hidden, title: document.getElementById('detail-title').textContent, next: !document.getElementById('answer-next').hidden, get: __calls.filter((c) => c.method === 'GET').map((c) => c.url.split('/').pop()) })`);
    check(st.open && st.title.includes('학생-r2') && st.next && st.get.join() === 'r2', 'a tap on a row opens that request: ' + JSON.stringify(st));
    // With touch emulation on, (pointer: coarse) matches: the targets keep 44x44 and stay hittable on a touch screen.
    check(await b.evaluate(`matchMedia('(pointer: coarse)').matches`), 'touch emulation reports a coarse pointer');
    const sizes = await b.evaluate(SIZES);
    check(sizes.some((t) => t.name === 'answer-next') && sizes.length >= 5, 'touch targets measured: ' + sizes.map((t) => t.name).join());
    for (const t of sizes) check(t.h >= 43.5 && t.w >= 43.5 && t.hit, `${t.name} ${t.w}x${t.h}px >= 44x44 and hittable under touch`);
    await b.evaluate(`document.getElementById('next-action').value = '터치로 답변'`);
    await tap('#answer-next');
    await until(`document.getElementById('detail-title').textContent.includes('학생-r3')`);
    st = await b.evaluate(`({ put: __calls.filter((c) => c.method === 'PUT').map((c) => ({ id: c.url.split('/').pop(), status: c.body.status })), title: document.getElementById('detail-title').textContent })`);
    check(st.put.length === 1 && st.put[0].id === 'r2' && st.put[0].status === 'answered' && st.title.includes('학생-r3'), 'a tap on 답변 완료로 저장하고 다음 요청 saves and opens the next request: ' + JSON.stringify(st));
  } finally { await b.close(); }
}
// Feedback drafts survive opening another shared record (REQ-0240..0243). The page's own openShare, the 피드백 저장 form, the
// 답변 완료 button and 연결 해제 are driven; the mocked Service keeps one revision per request.
const FIELDS = `({ title: document.getElementById('detail-title').textContent, feedback: document.getElementById('feedback-text').value, next: document.getElementById('next-action').value, state: document.getElementById('review-state').value, kept: document.getElementById('draft-kept').hidden ? '' : document.getElementById('draft-kept').textContent })`;
async function withPage(name, body) {
  console.log(`  run  chalk/test/help-triage.browser.mjs#${name}`);
  const b = await launch(bin);
  try {
    await b.load(html, { width: 1420, height: 900 });
    assert.equal(await b.evaluate(SETUP), 3);
    const open = async (id) => { await b.evaluate(`openShare(${JSON.stringify(id)})`); await settle(); };
    const type = (feedback, next, state) => b.evaluate(`(() => { document.getElementById('feedback-text').value = ${JSON.stringify(feedback)}; document.getElementById('next-action').value = ${JSON.stringify(next)}; document.getElementById('review-state').value = ${JSON.stringify(state)}; })()`);
    const save = async () => { await b.evaluate(`document.getElementById('feedback').requestSubmit(document.querySelector('#feedback > button:not([id])'))`); await settle(); };
    await body({ b, open, type, save, fields: () => b.evaluate(FIELDS) });
  } finally { await b.close(); }
  console.log(`  ok  ${name}`);
}

await withPage('test_req_0240_unsaved_draft_returns_when_revision_is_unchanged', async ({ b, open, type, fields }) => {
  await open('r1'); await type('A 피드백', 'A 다음 조치', 'answered');
  await open('r2');
  let f = await fields();
  check(f.title.includes('학생-r2') && f.feedback === '' && f.next === '' && f.state === 'reviewing' && f.kept === '', 'B shows only its own server values: ' + JSON.stringify(f));
  await open('r1');
  f = await fields();
  check(f.title.includes('학생-r1') && f.feedback === 'A 피드백' && f.next === 'A 다음 조치' && f.state === 'answered' && f.kept === '', 'A gets its draft back: ' + JSON.stringify(f));
  check((await b.evaluate(`__calls.filter((c) => c.method === 'PUT').length`)) === 0, 'returning to A saves nothing');
  await open('r2');
  check((await fields()).feedback === '', 'B still does not show A text after the round trip');
});

await withPage('test_req_0240_late_reopen_answer_does_not_reach_the_record_opened_meanwhile', async ({ b, open, type, fields }) => {
  await open('r1'); await type('A 피드백', 'A 다음 조치', 'answered');
  await open('r2');
  await b.evaluate(`window.__release = null; window.__gate = new Promise((r) => { window.__release = r; }); openShare('r1')`);
  await b.evaluate(`window.__gate = null; openShare('r2')`); await settle();
  await b.evaluate(`__release()`); await settle();
  let f = await fields();
  check(f.title.includes('학생-r2') && f.feedback === '' && f.next === '' && f.state === 'reviewing' && f.kept === '', 'the late answer for A leaves B untouched: ' + JSON.stringify(f));
  await open('r1');
  f = await fields();
  check(f.feedback === 'A 피드백' && f.next === 'A 다음 조치' && f.state === 'answered', 'A\'s kept draft was not consumed by the late answer: ' + JSON.stringify(f));
});

await withPage('test_req_0241_saved_value_wins_over_the_old_draft', async ({ b, open, type, save, fields }) => {
  await open('r1'); await type('초안 하나', '조치 하나', 'reviewing');
  await open('r2'); await open('r1');
  await type('저장한 글', '저장한 조치', 'reviewing'); await save();
  check((await b.evaluate(`__calls.filter((c) => c.method === 'PUT').length`)) === 1, 'the save form sent one PUT');
  await open('r2'); await open('r1');
  let f = await fields();
  check(f.feedback === '저장한 글' && f.next === '저장한 조치' && f.kept === '', 'after save A shows the server value and no draft: ' + JSON.stringify(f));
  // 답변 완료로 저장하고 다음 요청 (E) for A, then back to A.
  await type('', '답변 조치', 'reviewing');
  await b.evaluate(`document.getElementById('answer-next').click()`); await settle();
  check((await fields()).title.includes('학생-r2'), 'E opened the next request');
  await open('r1');
  f = await fields();
  check(f.next === '답변 조치' && f.state === 'answered' && f.kept === '', 'after E, A shows the saved values and no revived draft: ' + JSON.stringify(f));
});

await withPage('test_req_0242_changed_revision_shows_server_value_and_keeps_the_draft_readable', async ({ b, open, type, fields }) => {
  await open('r1'); await type('쓰던 피드백', '쓰던 조치', 'answered');
  await open('r2');
  await b.evaluate(`Object.assign(__shares.r1, { revision: 2, feedback: '다른 강사 피드백', next_action: '다른 강사 조치', status: 'reviewing' })`);
  await open('r1');
  let f = await fields();
  check(f.feedback === '다른 강사 피드백' && f.next === '다른 강사 조치' && f.state === 'reviewing', 'the fields show the server value: ' + JSON.stringify(f));
  check(f.kept.includes('쓰던 피드백') && f.kept.includes('쓰던 조치'), 'the unsaved draft stays readable: ' + JSON.stringify(f));
  await open('r2'); await open('r1');
  f = await fields();
  check(f.feedback === '다른 강사 피드백' && f.kept.includes('쓰던 피드백') && f.kept.includes('쓰던 조치'), 'it is still there after another round trip: ' + JSON.stringify(f));
  check(!f.kept.includes('다른 강사'), 'the kept text is the draft, not the server value');
});

await withPage('test_req_0242_unknown_save_result_keeps_the_draft_readable', async ({ b, open, type, save, fields }) => {
  await open('r1'); await type('보내던 피드백', '보내던 조치', 'answered');
  await b.evaluate(`(() => { const f = window.fetch; window.fetch = (u, o = {}) => (o.method === 'PUT' ? Promise.reject(new TypeError('offline')) : f(u, o)); })()`);
  await save();
  check((await b.evaluate(`document.getElementById('detail-status').textContent`)).includes('저장 결과를 확인하지 못했습니다'), 'the lost answer is reported');
  await open('r2');
  // The Service did apply the save before the answer was lost.
  await b.evaluate(`Object.assign(__shares.r1, { revision: 2, feedback: '보내던 피드백', next_action: '보내던 조치', status: 'answered' })`);
  await open('r1');
  const f = await fields();
  check(f.feedback === '보내던 피드백' && f.kept.includes('보내던 피드백') && f.kept.includes('보내던 조치'), 'server value in the fields, draft still readable: ' + JSON.stringify(f));
});

await withPage('test_req_0240_late_save_answer_changes_neither_the_open_record_nor_the_draft', async ({ b, open, type, save, fields }) => {
  await open('r1'); await type('저장 중 글', '저장 중 조치', 'answered');
  await b.evaluate(`window.__release = null; window.__gate = new Promise((r) => { window.__release = r; })`);
  await save();
  await b.evaluate(`window.__gate = null; openShare('r2')`); await settle();
  await type('B 글', 'B 조치', 'reviewing');
  await b.evaluate(`__release()`); await settle();
  let f = await fields();
  check(f.title.includes('학생-r2') && f.feedback === 'B 글' && f.next === 'B 조치' && f.state === 'reviewing' && f.kept === '', 'the late save answer leaves B alone: ' + JSON.stringify(f));
  await open('r1');
  f = await fields();
  check(f.feedback === '저장 중 글' && f.next === '저장 중 조치', 'the server holds the saved text for A: ' + JSON.stringify(f));
});

await withPage('test_req_0243_disconnect_clears_every_kept_draft', async ({ b, open, type, fields }) => {
  await open('r1'); await type('지울 글 A', '지울 조치 A', 'answered');
  await open('r2'); await type('지울 글 B', '지울 조치 B', 'answered');
  await open('r1');
  await b.evaluate(`document.getElementById('disconnect').click()`); await settle();
  assert.equal(await b.evaluate(SETUP), 3);
  for (const id of ['r1', 'r2']) {
    await open(id);
    const f = await fields();
    check(f.feedback === '' && f.next === '' && f.state === 'reviewing' && f.kept === '', `${id} shows no old draft after 연결 해제: ` + JSON.stringify(f));
  }
});

// The Service applies a PUT at once and its success answer is held until __release(): the save is on the server while the
// instructor keeps working on the page.
const holdPutAnswer = (b) => b.evaluate(`(() => { const f = window.fetch; window.__release = null; const gate = new Promise((r) => { window.__release = r; }); window.fetch = async (u, o = {}) => { const res = await f(u, o); if (o.method === 'PUT') await gate; return res; }; })()`);
const putCount = (b) => b.evaluate(`__calls.filter((c) => c.method === 'PUT').length`);

// Scenario review:32022:REQ-0241:1
await withPage('test_req_0241_save_answered_after_opening_b_does_not_revive_the_draft', async ({ b, open, type, save, fields }) => {
  await open('r1'); await type('저장할 피드백', '저장할 조치', 'answered');
  await holdPutAnswer(b); await save();
  check((await putCount(b)) === 1, 'the save form sent one PUT');
  await open('r2');
  check((await fields()).title.includes('학생-r2'), 'B is open while the save answer is pending');
  await b.evaluate(`__release()`); await settle();
  await open('r1');
  const f = await fields();
  check(f.feedback === '저장할 피드백' && f.next === '저장할 조치' && f.state === 'answered' && f.kept === '', 'A shows the saved value and no kept draft: ' + JSON.stringify(f));
});

// Scenario review:32022:REQ-0241:2
await withPage('test_req_0241_answer_next_answered_after_opening_b_does_not_revive_the_draft', async ({ b, open, type, fields }) => {
  await open('r1'); await type('답변 피드백', '답변 조치', 'reviewing');
  await holdPutAnswer(b);
  await b.evaluate(`document.getElementById('answer-next').click()`); await settle();
  check((await putCount(b)) === 1, '답변 완료로 저장하고 다음 요청 sent one PUT');
  await open('r2');
  await b.evaluate(`__release()`); await settle();
  check((await fields()).title.includes('학생-r2'), 'the late answer leaves B open');
  await open('r1');
  const f = await fields();
  check(f.feedback === '답변 피드백' && f.next === '답변 조치' && f.state === 'answered' && f.kept === '', 'A shows the saved value as answered and no kept draft: ' + JSON.stringify(f));
});

// Scenario review:32022:REQ-0241:3
await withPage('test_req_0241_save_answered_after_closing_the_record_does_not_revive_the_draft', async ({ b, open, type, save, fields }) => {
  await open('r1'); await type('닫기 전 피드백', '닫기 전 조치', 'answered');
  await holdPutAnswer(b); await save();
  await b.evaluate(`document.getElementById('close-detail').click()`); await settle();
  check(await b.evaluate(`document.getElementById('detail').hidden`), 'the record is closed while the save answer is pending');
  await b.evaluate(`__release()`); await settle();
  await open('r1');
  const f = await fields();
  check(f.feedback === '닫기 전 피드백' && f.next === '닫기 전 조치' && f.kept === '', 'A shows the saved value and no kept draft: ' + JSON.stringify(f));
});

// Scenario review:32022:REQ-0241:4
await withPage('test_req_0241_answer_next_answered_after_closing_the_record_does_not_revive_the_draft', async ({ b, open, type, fields }) => {
  await open('r1'); await type('닫기 전 답변', '닫기 전 답변 조치', 'reviewing');
  await holdPutAnswer(b);
  await b.evaluate(`document.getElementById('answer-next').click()`); await settle();
  await b.evaluate(`document.getElementById('close-detail').click()`); await settle();
  await b.evaluate(`__release()`); await settle();
  check(await b.evaluate(`document.getElementById('detail').hidden`), 'the late answer opens nothing after 기록 닫기');
  await open('r1');
  const f = await fields();
  check(f.feedback === '닫기 전 답변' && f.next === '닫기 전 답변 조치' && f.state === 'answered' && f.kept === '', 'A shows only the saved values: ' + JSON.stringify(f));
});

// Scenario review:32022:REQ-0242:1
await withPage('test_req_0242_second_revision_conflict_keeps_both_drafts', async ({ b, open, type, fields }) => {
  await open('r1'); await type('첫 초안 피드백', '첫 초안 조치', 'answered');
  await open('r2');
  await b.evaluate(`Object.assign(__shares.r1, { revision: 2, feedback: '서버 2 피드백', next_action: '서버 2 조치' })`);
  await open('r1');
  let f = await fields();
  check(f.feedback === '서버 2 피드백' && f.kept.includes('첫 초안 피드백') && f.kept.includes('첫 초안 조치'), 'the first draft is kept beside revision 2: ' + JSON.stringify(f));
  await type('둘째 초안 피드백', '둘째 초안 조치', 'reviewing');
  await open('r2');
  await b.evaluate(`Object.assign(__shares.r1, { revision: 3, feedback: '서버 3 피드백', next_action: '서버 3 조치' })`);
  await open('r1');
  f = await fields();
  check(f.feedback === '서버 3 피드백' && f.next === '서버 3 조치', 'the fields show revision 3: ' + JSON.stringify(f));
  check(f.kept.includes('첫 초안 피드백') && f.kept.includes('첫 초안 조치') && f.kept.includes('둘째 초안 피드백') && f.kept.includes('둘째 초안 조치'), 'both drafts stay readable: ' + JSON.stringify(f));
});

// Scenario review:32022:REQ-0242:2
await withPage('test_req_0242_text_written_while_saving_survives_the_late_save_answer', async ({ b, open, type, save, fields }) => {
  await open('r1'); await type('보낸 피드백', '보낸 조치', 'reviewing');
  await holdPutAnswer(b); await save();
  await type('추가 피드백', '추가 조치', 'reviewing');
  await open('r2'); await open('r1');
  let f = await fields();
  check(f.feedback === '보낸 피드백' && f.kept.includes('추가 피드백') && f.kept.includes('추가 조치'), 'the server value is in the fields, the later text is kept: ' + JSON.stringify(f));
  await b.evaluate(`__release()`); await settle();
  f = await fields();
  check(f.feedback === '보낸 피드백' && f.kept.includes('추가 피드백') && f.kept.includes('추가 조치'), 'the late save answer does not delete the later text: ' + JSON.stringify(f));
  await open('r2'); await open('r1');
  f = await fields();
  check(f.feedback === '보낸 피드백' && f.next === '보낸 조치' && f.kept.includes('추가 피드백') && f.kept.includes('추가 조치') && !f.kept.includes('보낸'), 'after reopening, the later text is still readable: ' + JSON.stringify(f));
});

// Scenario review:32022:REQ-0242:3
await withPage('test_req_0242_text_written_while_answering_survives_the_late_answer', async ({ b, open, type, fields }) => {
  await open('r1'); await type('답변 보낸 피드백', '답변 보낸 조치', 'reviewing');
  await holdPutAnswer(b);
  await b.evaluate(`document.getElementById('answer-next').click()`); await settle();
  await type('답변 후 추가 피드백', '답변 후 추가 조치', 'answered');
  await open('r2'); await open('r1');
  let f = await fields();
  check(f.feedback === '답변 보낸 피드백' && f.state === 'answered' && f.kept.includes('답변 후 추가 피드백') && f.kept.includes('답변 후 추가 조치'), 'the later text is kept beside the server value: ' + JSON.stringify(f));
  await b.evaluate(`__release()`); await settle();
  f = await fields();
  check(f.title.includes('학생-r1') && f.kept.includes('답변 후 추가 피드백'), 'the late answer neither moves the instructor nor deletes the later text: ' + JSON.stringify(f));
  await open('r2'); await open('r1');
  f = await fields();
  check(f.feedback === '답변 보낸 피드백' && f.next === '답변 보낸 조치' && f.kept.includes('답변 후 추가 피드백') && f.kept.includes('답변 후 추가 조치'), 'after reopening, the later text is still readable: ' + JSON.stringify(f));
});

await withPage('test_req_0243_disconnect_during_a_save_clears_kept_drafts_and_the_late_answer_revives_none', async ({ b, open, type, save, fields }) => {
  await open('r1'); await type('해제 전 초안', '해제 전 조치', 'answered');
  await open('r2');
  await b.evaluate(`Object.assign(__shares.r1, { revision: 2, feedback: '서버 피드백', next_action: '서버 조치' })`);
  await open('r1');
  check((await fields()).kept.includes('해제 전 초안'), 'a draft is kept before 연결 해제');
  await type('저장 중 초안', '저장 중 조치', 'reviewing');
  await holdPutAnswer(b); await save();
  await b.evaluate(`document.getElementById('disconnect').click()`); await settle();
  await b.evaluate(`__release()`); await settle();
  assert.equal(await b.evaluate(SETUP), 3);
  for (const id of ['r1', 'r2']) {
    await open(id);
    const f = await fields();
    check(f.feedback === '' && f.next === '' && f.kept === '', `${id} shows no kept draft after 연결 해제 and the late answer: ` + JSON.stringify(f));
  }
});

console.log(`help-triage.browser: J/K/arrows, Enter, E answer-and-advance, ? sheet, text-field and IME guards, 2px ring dark/light, 44x44 targets, touch taps (${checks} checks) PASS`);
