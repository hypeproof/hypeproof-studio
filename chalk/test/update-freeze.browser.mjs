// CGP-SHELL-R-003 / CGP-SHELL-D-002 (DES-SHELL-02) — the cohort update freeze on /console, in real headless Chromium.
// The served console page; synthetic Lab connection, state and Service answers only.
//   badge "업데이트 고정 ~M/D" on the cohort row: amber, lock icon, a visible edge, ≥4.5:1, ≥14px
//   two labelled date inputs, operable from the keyboard, the range announced (aria-describedby + aria-live)
//   save → PUT {from, until} → state re-read → badge; 고정 풀기 → DELETE → no badge; Service refusals in Korean
//   a security-critical latest release is labelled; a connection without can_start_session reads only
//   44px controls, 14px text, no page overflow at 390px
// Font-independent: no assertion depends on a measured text width.
//   node --experimental-strip-types test/update-freeze.browser.mjs
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { findChromium, launch } from '../../extensions/hypeproof-chat/test/lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER) throw new Error('update-freeze: Chromium required');
  console.log('NOT RUN update-freeze browser: no Chromium');
  process.exit(0);
}
const { default: app } = await import('../src/index.ts');
const kst = (offset) => new Date(Date.now() + 9 * 3600e3 + offset * 86400e3).toISOString().slice(0, 10);
const md = (day) => { const [, m, d] = day.split('-').map(Number); return m + '/' + d; };
const view = (from, until) => ({ from, until, starts_at: new Date(Date.parse(from + 'T00:00:00+09:00')).toISOString(), ends_at: new Date(Date.parse(until + 'T00:00:00+09:00') + 86400e3).toISOString(), set_by: 'synthetic-teacher', set_at: new Date().toISOString() });

const cohorts = ['frozen-class', 'reader-class'];
const scopes = [
  { cohort: 'frozen-class', profiles: ['track-0'], can_start_session: true, max_session_hours: 4, max_hours: 12 },
  { cohort: 'reader-class', profiles: ['track-1'], can_start_session: false, max_session_hours: 4, max_hours: 12 },
];
const status = { connected: true, configured: true, member: { name: 'Synthetic instructor', handle: 'synthetic' }, expires_at: new Date(Date.now() + 3600e3).toISOString(), scopes };
const world = { freeze: { 'frozen-class': view(kst(0), kst(5)), 'reader-class': view(kst(0), kst(3)) }, refuse: null, requests: [] };
const errors = [];
const server = createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks).toString('utf8');
  world.requests.push({ method: req.method, path: req.url, body });
  try {
    let response;
    // world.delayMs holds back the clear (DELETE) and the state re-read, like a slow Service.
    if (world.delayMs && (req.method === 'DELETE' || (req.method === 'GET' && req.url.endsWith('/state')))) await new Promise(done => setTimeout(done, world.delayMs));
    const m = /^\/admin\/cohorts\/([^/]+)\/(state|update-freeze)$/.exec(req.url);
    if (req.url === '/console') response = await app.fetch(new Request('http://127.0.0.1/console'), { ENVIRONMENT: 'test' });
    else if (req.url === '/connect/status') response = Response.json(status);
    else if (req.url === '/workshop/boa-tokens') response = Response.json({ targets: [] });
    else if (req.url === '/studio/latest-release') response = Response.json({ version: '2026.1112.0', checked_at: null, security_critical: true, source: 'test' });
    else if (req.url === '/favicon.ico') response = new Response(null, { status: 204 });
    else if (req.url.startsWith('/admin/cohorts/') && req.url.endsWith('/lab-tokens')) response = Response.json({ tokens: [] });
    else if (m && m[2] === 'state' && req.method === 'GET' && world.stateFail) response = new Response('{}', { status: 502 });
    else if (m && m[2] === 'update-freeze' && req.method === 'PUT' && world.drop) { req.socket.destroy(); return; }
    else if (m && m[2] === 'state' && req.method === 'GET') {
      const i = cohorts.indexOf(m[1]);
      response = Response.json({ id: m[1], session: null, paused: false, roster_size: 0, scope: scopes[i], profiles: [{ id: 'track-' + i, display_name: '수업 ' + (i + 1) }], update_freeze: world.freeze[m[1]] ?? null });
    } else if (m && m[2] === 'update-freeze' && m[1] === 'frozen-class' && (req.method === 'PUT' || req.method === 'DELETE')) {
      if (world.refuse) response = Response.json({ error: 'invalid update freeze range', reason: world.refuse }, { status: 400 });
      else if (req.method === 'PUT') { const b = JSON.parse(body); world.freeze['frozen-class'] = view(b.from, b.until); response = Response.json({ update_freeze: world.freeze['frozen-class'] }); }
      else { delete world.freeze['frozen-class']; response = Response.json({ update_freeze: null }); }
    } else throw new Error('Unexpected fixture path ' + req.method + ' ' + req.url);
    res.writeHead(response.status, { ...Object.fromEntries(response.headers), 'content-security-policy': "connect-src 'self'; img-src 'self' data:; font-src 'self'; form-action 'none'" });
    res.end(await response.text());
  } catch (error) { errors.push(error.message); res.writeHead(500); res.end('{}'); }
});
const sockets = new Set();
server.on('connection', s => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
await new Promise(done => server.listen(0, '127.0.0.1', done));

let browser;
const wait = ms => new Promise(done => setTimeout(done, ms));
// evalDelayMs makes every evaluation slow, like a busy machine; a test turns it on and must turn it off in finally.
let evalDelayMs = 0;
const ev = async (expr) => { const result = await browser.evaluate(expr); if (evalDelayMs) await wait(evalDelayMs); return result; };
// The page state a failure should leave behind: URL, body text, and whether the target exists and is enabled.
// The target is looked up again by selector, so a block replaced meanwhile is still reported.
async function pageState(selector) {
  const state = await ev(`(() => { const e=${selector ? `document.querySelector(${JSON.stringify(selector)})` : 'null'}; return { url: location.href, text: document.body.innerText.replace(/\\s+/g,' ').slice(0,600), selector: ${JSON.stringify(selector ?? null)}, exists: !!e, enabled: e ? !e.disabled : null } })()`).catch(error => ({ unreadable: String(error?.message ?? error) }));
  return JSON.stringify(state, null, 1);
}
async function until(expression, label, { selector, timeout = 20000 } = {}) {
  const deadline = Date.now() + timeout;
  for (;;) {
    if (await ev(expression).catch(() => false)) return;
    if (Date.now() >= deadline) break;
    await wait(25);
  }
  throw new Error('Timed out: ' + label + '\n' + await pageState(selector));
}
// Sends the mouse only when the target exists, is enabled and is the topmost element at the click point,
// read twice in a row so a layout shift between reading and sending is noticed.
async function click(selector, { timeout = 4000 } = {}) {
  const probe = () => ev(`(() => { const e=document.querySelector(${JSON.stringify(selector)}); if(!e) return {ok:false,why:'missing'}; if(e.disabled) return {ok:false,why:'disabled'};
    e.scrollIntoView({block:'center'}); const r=e.getBoundingClientRect(), x=r.x+r.width/2, y=r.y+r.height/2, t=document.elementFromPoint(x,y);
    return t && (t===e||e.contains(t)) ? {ok:true,x,y} : {ok:false,why:'covered by '+(t?t.tagName+(t.id?'#'+t.id:''):'nothing')}; })()`);
  const deadline = Date.now() + timeout;
  let seen;
  for (;;) {
    const a = await probe();
    if (a.ok) {
      await wait(40);
      const b = await probe();
      if (b.ok && b.x === a.x && b.y === a.y) {
        for (const type of ['mousePressed', 'mouseReleased']) await browser.send('Input.dispatchMouseEvent', { type, x: b.x, y: b.y, button: 'left', clickCount: 1 });
        return;
      }
      seen = b.ok ? { ok: false, why: 'moved' } : b;
    } else seen = a;
    if (Date.now() >= deadline) break;
    await wait(25);
  }
  throw new Error('click failed: ' + selector + ' (' + seen.why + ')\n' + await pageState(selector));
}
async function press(key, code) {
  for (const type of ['keyDown', 'keyUp']) await browser.send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code });
}
// WCAG relative luminance contrast of two computed rgb() colours.
const CONTRAST = `(()=>{const L=c=>{const v=c.match(/[\\d.]+/g).slice(0,3).map(Number).map(x=>{x/=255;return x<=.03928?x/12.92:((x+.055)/1.055)**2.4});return .2126*v[0]+.7152*v[1]+.0722*v[2]};
  const bgOf=e=>{for(let n=e;n;n=n.parentElement){const b=getComputedStyle(n).backgroundColor;if(b&&!/rgba\\(0, 0, 0, 0\\)|transparent/.test(b))return b}return getComputedStyle(document.body).backgroundColor};
  return (e)=>{const a=L(getComputedStyle(e).color),b=L(bgOf(e));return (Math.max(a,b)+.05)/(Math.min(a,b)+.05)}})()`;
const badge = (cohort) => ev(`(() => { const b=document.querySelector('[data-freeze-badge="${cohort}"]'); if(!b) return null; const s=getComputedStyle(b), r=b.getBoundingClientRect();
  const warn=getComputedStyle(document.documentElement).getPropertyValue('--hp-warn').trim(); const probe=document.createElement('span'); probe.style.color='var(--hp-warn)'; document.body.append(probe); const warnRgb=getComputedStyle(probe).color; probe.remove();
  return { text:b.textContent.trim(), inLegend:!!b.closest('legend'), svg:!!b.querySelector('svg'), color:s.color, warnRgb, border:s.borderTopStyle+' '+parseFloat(s.borderTopWidth)+' '+s.borderTopColor, font:parseFloat(s.fontSize), contrast:${CONTRAST}(b), height:r.height }; })()`);

try {
  browser = await launch(bin);
  for (const width of [1280, 390]) {
    world.freeze['frozen-class'] = view(kst(0), kst(5)); world.refuse = null;
    await browser.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
    const loaded = browser.waitForEvent(e => e.method === 'Page.loadEventFired', 'console navigation');
    await browser.send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/console` });
    await loaded;
    await until("document.querySelectorAll('[data-freeze]').length===2", width + ': freeze blocks');
    const name = String(width);

    // Badge on the cohort row (DES-SHELL-02).
    const b = await badge('frozen-class');
    assert.ok(b, name + ': badge drawn');
    assert.equal(b.text, '업데이트 고정 ~' + md(kst(5)), name + ': badge words');
    assert.ok(b.inLegend && b.svg, name + ': on the cohort row, with the lock icon');
    if (process.env.DEBUG_FREEZE) console.log(JSON.stringify(await ev("(()=>{const e=document.querySelector('[data-freeze-badge]');const out=[];for(const sh of document.styleSheets){let rs;try{rs=sh.cssRules}catch{continue}for(const r of rs){if(r.selectorText&&e.matches(r.selectorText))out.push(r.cssText.slice(0,160))}}return out})()"),null,1));
    assert.equal(b.color, b.warnRgb, name + ': amber is the page warn ink');
    assert.match(b.border, /^solid 1 /, name + ': a visible 1px edge (high-contrast)');
    assert.ok(b.font >= 14, name + ': badge text ≥14px');
    assert.ok(b.contrast >= 4.5, name + ': badge contrast ' + b.contrast.toFixed(2));
    assert.ok((await badge('reader-class'))?.text.startsWith('업데이트 고정 ~'), name + ': a read-only connection still sees the badge');

    // Security-critical latest release is labelled.
    await until("!document.querySelector('[data-freeze=\"frozen-class\"] [data-freeze-security]').hidden", name + ': security label');
    assert.match(await ev("document.querySelector('[data-freeze=\"frozen-class\"] [data-freeze-security]').textContent"), /v2026\.1112\.0는 보안 업데이트예요\. 업데이트 고정 중에도 학생에게 안내돼요\./);

    // Read-only connection: no controls.
    assert.equal(await ev("document.querySelectorAll('[data-freeze=\"reader-class\"] input,[data-freeze=\"reader-class\"] button').length"), 0, name + ': no controls without can_start_session');

    // Controls: labelled date inputs that describe the range; 44px; 14px.
    const controls = await ev(`(() => { const box=document.querySelector('[data-freeze="frozen-class"]');
      const ins=[...box.querySelectorAll('input')], btns=[...box.querySelectorAll('button')], range=box.querySelector('[data-freeze-range]');
      return { group: box.getAttribute('role')+'|'+document.getElementById(box.getAttribute('aria-labelledby'))?.textContent,
        inputs: ins.map(i=>({type:i.type,label:i.labels[0]?.textContent,described:i.getAttribute('aria-describedby')===range.id,h:i.getBoundingClientRect().height,font:parseFloat(getComputedStyle(i).fontSize)})),
        buttons: btns.map(x=>({text:x.textContent,h:x.getBoundingClientRect().height,font:parseFloat(getComputedStyle(x).fontSize)})),
        live: range.getAttribute('aria-live'), range: range.textContent, overflow: document.documentElement.scrollWidth-innerWidth }; })()`);
    assert.equal(controls.group, 'group|Studio 업데이트 고정', name + ': a named group');
    assert.deepEqual(controls.inputs.map(i => [i.type, i.label, i.described]), [['date', '시작일', true], ['date', '마지막 날', true]], name + ': two labelled date inputs that point at the range text');
    assert.ok(controls.inputs.every(i => i.h >= 44 && i.font >= 14), name + ': inputs 44px, 14px');
    assert.deepEqual(controls.buttons.map(x => x.text), ['고정 기간 바꾸기', '고정 풀기'], name + ': actions');
    assert.ok(controls.buttons.every(x => x.h >= 44 && x.font >= 14), name + ': buttons 44px, 14px');
    assert.equal(controls.live, 'polite', name + ': range is announced');
    assert.ok(controls.range.startsWith('고정 기간: ') && controls.range.endsWith('(6일)'), name + ': range text ' + controls.range);
    assert.ok(controls.overflow <= 0.5, name + ': no horizontal page scroll');

    // Keyboard: Tab reaches the last-day input, ArrowUp changes the day, the range text follows.
    await click('h1');
    for (let n = 0; n < 60 && !await ev("document.activeElement?.matches('[data-freeze=\"frozen-class\"] [data-freeze-until]')"); n++) await press('Tab', 9);
    assert.ok(await ev("document.activeElement.matches('[data-freeze-until]')"), name + ': Tab reaches the date input');
    const before = await ev("document.querySelector('[data-freeze-until]').value");
    await press('ArrowUp', 38);
    await until(`document.querySelector('[data-freeze-until]').value!==${JSON.stringify(before)}`, name + ': ArrowUp changes the date');
    assert.notEqual(await ev("document.querySelector('[data-freeze-range]').textContent"), controls.range, name + ': the range text follows the keyboard change');

    // Refusal from the Service, in Korean; nothing else changes.
    world.refuse = 'freeze_range_past';
    await ev("(()=>{const u=document.querySelector('[data-freeze-until]');u.value=" + JSON.stringify(kst(9)) + ";u.dispatchEvent(new Event('input',{bubbles:true}))})()");
    await click('[data-freeze-save]');
    await until("document.querySelector('[data-freeze-msg]').textContent.length>0", name + ': refusal shown');
    assert.equal(await ev("document.querySelector('[data-freeze-msg]').textContent"), '마지막 날이 이미 지났어요. 오늘이나 그 뒤로 골라 주세요.');
    world.refuse = null;

    // Save: PUT {from, until}, then the badge follows the re-read state.
    const puts = world.requests.filter(r => r.method === 'PUT').length;
    await click('[data-freeze-save]');
    await until(`document.querySelector('[data-freeze-badge="frozen-class"]')?.textContent.trim()==='업데이트 고정 ~${md(kst(9))}'`, name + ': badge after save');
    const put = world.requests.filter(r => r.method === 'PUT').at(-1);
    assert.equal(world.requests.filter(r => r.method === 'PUT').length, puts + 1);
    assert.equal(put.path, '/admin/cohorts/frozen-class/update-freeze');
    assert.deepEqual(JSON.parse(put.body), { from: kst(0), until: kst(9) });
    assert.match(await ev("document.querySelector('[data-freeze-msg]').textContent"), /^저장했어요\./);

    // Client-side refusal: more than 60 days never reaches the Service.
    const count = world.requests.length;
    await ev("(()=>{const u=document.querySelector('[data-freeze-until]');u.value=" + JSON.stringify(kst(70)) + ";u.dispatchEvent(new Event('input',{bubbles:true}))})()");
    assert.match(await ev("document.querySelector('[data-freeze-range]').textContent"), /최대 60일까지 고정할 수 있어요\.$/);
    await click('[data-freeze-save]');
    assert.equal(await ev("document.querySelector('[data-freeze-msg]').textContent"), '최대 60일까지 고정할 수 있어요.');
    assert.equal(world.requests.length, count, 'a 71-day range is refused before the Service');

    // Clear: DELETE, the badge goes, the form offers a new freeze.
    await click('[data-freeze-clear]');
    await until("!document.querySelector('[data-freeze-badge=\"frozen-class\"]')", name + ': badge cleared');
    assert.equal(world.requests.filter(r => r.method === 'DELETE').at(-1).path, '/admin/cohorts/frozen-class/update-freeze');
    assert.equal(await ev("document.querySelector('[data-freeze=\"frozen-class\"] [data-freeze-save]').textContent"), '업데이트 고정하기');
    assert.equal(await ev("document.querySelector('[data-freeze=\"frozen-class\"] [data-freeze-until]').value"), '', 'no freeze: the last day is empty');
    console.log(`  ok   ${name}px: badge (${b.contrast.toFixed(2)}:1, ${b.font}px, ${b.height.toFixed(1)}px tall), security label, read-only scope, labelled keyboard date range (inputs ${controls.inputs.map(i => i.h.toFixed(0)).join('/')}px, buttons ${controls.buttons.map(x => x.h.toFixed(0)).join('/')}px), save/refuse/clear`);
  }
  // Re-read failures and dropped connections after a save (REQ-0025..0028).
  const reload = async () => {
    world.stateFail = false; world.drop = false; world.delayMs = 0;
    world.freeze['frozen-class'] = view(kst(0), kst(5));
    const loaded = browser.waitForEvent(e => e.method === 'Page.loadEventFired', 'console navigation');
    await browser.send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/console` });
    await loaded;
    await until("document.querySelectorAll('[data-freeze]').length===2", 'freeze blocks');
  };
  const setUntil = (day) => ev("(()=>{const u=document.querySelector('[data-freeze=\"frozen-class\"] [data-freeze-until]');u.value=" + JSON.stringify(day) + ";u.dispatchEvent(new Event('input',{bubbles:true}))})()");
  const msgText = () => ev("document.querySelector('[data-freeze=\"frozen-class\"] [data-freeze-msg]').textContent");
  const tests = {
    async test_req_0025_0026_save_succeeds_but_state_reread_fails_keeps_saved_freeze() {
      await reload();
      await setUntil(kst(8));
      world.stateFail = true;
      await click('[data-freeze-save]');
      await until("/저장했어요/.test(document.querySelector('[data-freeze=\"frozen-class\"] [data-freeze-msg]').textContent)", 'saved message');
      const b = await badge('frozen-class');
      assert.equal(b?.text, '업데이트 고정 ~' + md(kst(8)));
      assert.equal(await ev("document.querySelectorAll('[data-freeze=\"frozen-class\"] [data-freeze-clear]').length"), 1);
      assert.equal(await ev("document.querySelector('[data-freeze=\"frozen-class\"] [data-freeze-from]').value"), kst(0));
      assert.equal(await ev("document.querySelector('[data-freeze=\"frozen-class\"] [data-freeze-until]').value"), kst(8));
      assert.match(await msgText(), /최신 상태를 다시 읽지 못했/);
    },
    async test_req_0027_clear_succeeds_but_state_reread_fails_shows_no_badge() {
      await reload();
      world.stateFail = true;
      await click('[data-freeze="frozen-class"] [data-freeze-clear]');
      await until("/고정을 풀었어요/.test(document.querySelector('[data-freeze=\"frozen-class\"] [data-freeze-msg]').textContent)", 'cleared message', { selector: '[data-freeze="frozen-class"] [data-freeze-msg]', timeout: 30000 });
      assert.equal(await badge('frozen-class'), null);
    },
    // TC-0215
    async test_tc_0215_until_timeout_carries_url_text_and_target_state() {
      await reload();
      const error = await until("!!document.querySelector('#no-such-element')", 'never there', { selector: '#no-such-element', timeout: 200 }).then(() => null, e => e);
      assert.ok(error, 'until must throw');
      assert.ok(error.message.startsWith('Timed out: never there'), error.message);
      assert.match(error.message, /http:\/\/127\.0\.0\.1:\d+\/console/, 'URL in the dump');
      assert.match(error.message, /#no-such-element/, 'selector in the dump');
      assert.match(error.message, /"exists": false/, 'existence in the dump');
      assert.match(error.message, /"enabled": null/, 'enabled in the dump');
      assert.match(error.message, /업데이트 고정/, 'body text in the dump');
      const thrown = await until("document.querySelector('#no-such-element').click()", 'throwing expression', { selector: '#no-such-element', timeout: 200 }).then(() => null, e => e);
      assert.ok(thrown instanceof Error && thrown.message.startsWith('Timed out: throwing expression'), String(thrown?.message));
    },
    // TC-0220
    async test_tc_0220_until_default_timeout_outlasts_a_condition_that_turns_true_after_five_seconds() {
      await reload();
      evalDelayMs = 100;
      try {
        const start = Date.now();
        await ev('window.__ready=Date.now()+5000');
        await until('Date.now()>=window.__ready', 'ready after five seconds');
        assert.ok(Date.now() - start >= 5000, 'waited for the condition');
      } finally { evalDelayMs = 0; }
    },
    // TC-0221
    async test_tc_0221_saved_message_wait_passes_when_answers_are_slow_and_evaluations_take_100ms() {
      await reload();
      await setUntil(kst(8));
      world.stateFail = true; world.delayMs = 5000;
      evalDelayMs = 100;
      try {
        await click('[data-freeze-save]');
        await until("/저장했어요/.test(document.querySelector('[data-freeze=\"frozen-class\"] [data-freeze-msg]').textContent)", 'saved message');
      } finally { evalDelayMs = 0; world.delayMs = 0; }
      assert.equal((await badge('frozen-class'))?.text, '업데이트 고정 ~' + md(kst(8)));
    },
    // TC-0222
    async test_tc_0222_until_with_explicit_timeout_fails_fast_with_label_url_and_target_state() {
      await reload();
      evalDelayMs = 100;
      try {
        const start = Date.now();
        const error = await until("!!document.querySelector('#no-such-element')", 'never there', { selector: '#no-such-element', timeout: 200 }).then(() => null, e => e);
        const elapsed = Date.now() - start;
        assert.ok(error, 'until must throw');
        assert.ok(elapsed < 1500, 'failed within the timeout plus a few evaluations: ' + elapsed + 'ms');
        assert.ok(error.message.startsWith('Timed out: never there'), error.message);
        assert.match(error.message, /http:\/\/127\.0\.0\.1:\d+\/console/, 'URL in the dump');
        assert.match(error.message, /"exists": false/, 'existence in the dump');
        assert.match(error.message, /"enabled": null/, 'enabled in the dump');
      } finally { evalDelayMs = 0; }
    },
    // TC-0216
    async test_tc_0216_click_waits_for_disabled_button_then_clicks_once() {
      await reload();
      await ev("(()=>{window.__hits=0;const b=document.createElement('button');b.id='tc0216';b.textContent='x';b.disabled=true;b.style.cssText='position:fixed;top:4px;left:4px;z-index:99999;width:120px;height:48px';b.addEventListener('click',()=>window.__hits++);document.body.append(b)})()");
      try {
        const pending = click('#tc0216', { timeout: 10000 });
        await wait(400);
        assert.equal(await ev('window.__hits'), 0, 'no click while disabled');
        await ev("document.getElementById('tc0216').disabled=false");
        await pending;
        await wait(100);
        assert.equal(await ev('window.__hits'), 1, 'exactly one click once enabled');
      } finally { await ev("document.getElementById('tc0216')?.remove()"); }
    },
    // TC-0217
    async test_tc_0217_click_waits_while_overlay_covers_button() {
      await reload();
      await ev("(()=>{window.__hits=0;const b=document.createElement('button');b.id='tc0217';b.textContent='x';b.style.cssText='position:fixed;top:4px;left:4px;z-index:99998;width:120px;height:48px';b.addEventListener('click',()=>window.__hits++);const o=document.createElement('div');o.id='tc0217-cover';o.style.cssText='position:fixed;top:0;left:0;width:400px;height:200px;z-index:99999';document.body.append(b,o)})()");
      try {
        const pending = click('#tc0217', { timeout: 10000 });
        await wait(400);
        assert.equal(await ev('window.__hits'), 0, 'no click while covered');
        await ev("document.getElementById('tc0217-cover').remove()");
        await pending;
        await wait(100);
        assert.equal(await ev('window.__hits'), 1, 'one click after the overlay is gone');
      } finally { await ev("document.getElementById('tc0217')?.remove();document.getElementById('tc0217-cover')?.remove()"); }
    },
    // TC-0218
    async test_tc_0218_clear_with_responses_delayed_five_seconds_shows_message_and_no_badge() {
      await reload();
      world.stateFail = true; world.delayMs = 5000;
      try {
        await click('[data-freeze="frozen-class"] [data-freeze-clear]');
        await until("/고정을 풀었어요/.test(document.querySelector('[data-freeze=\"frozen-class\"] [data-freeze-msg]').textContent)", 'cleared message after delayed responses', { selector: '[data-freeze="frozen-class"] [data-freeze-msg]', timeout: 30000 });
      } finally { world.delayMs = 0; }
      assert.equal(await badge('frozen-class'), null);
    },
    async test_req_0028_dropped_put_shows_korean_retry_and_reenables_save() {
      await reload();
      await setUntil(kst(7));
      world.drop = true;
      await click('[data-freeze-save]');
      await until("document.querySelector('[data-freeze=\"frozen-class\"] [data-freeze-msg]').textContent.length>0", 'error message');
      const text = await msgText();
      assert.ok(!/Failed to fetch/i.test(text), text);
      assert.match(text, /다시 시도/);
      assert.equal(await ev("document.querySelector('[data-freeze=\"frozen-class\"] [data-freeze-save]').disabled"), false);
    },
    async test_req_0028_retry_after_dropped_put_then_reread_failure_shows_saved_period() {
      await reload();
      await setUntil(kst(7));
      world.drop = true;
      await click('[data-freeze-save]');
      await until("document.querySelector('[data-freeze=\"frozen-class\"] [data-freeze-msg]').textContent.length>0", 'error message');
      world.drop = false; world.stateFail = true;
      await click('[data-freeze-save]');
      await until("/저장했어요/.test(document.querySelector('[data-freeze=\"frozen-class\"] [data-freeze-msg]').textContent)", 'saved message');
      assert.equal((await badge('frozen-class'))?.text, '업데이트 고정 ~' + md(kst(7)));
      assert.equal(await ev("document.querySelector('[data-freeze=\"frozen-class\"] [data-freeze-until]').value"), kst(7));
      assert.match(await msgText(), /최신 상태를 다시 읽지 못했/);
    },
  };
  for (const [name, fn] of Object.entries(tests)) { await fn(); console.log('  ok   ' + name); }
  assert.deepEqual(errors, [], 'only fixture paths were requested');
} finally {
  if (browser) await browser.close();
  for (const s of sockets) s.destroy();
  await new Promise(done => server.close(done));
}
console.log('PASS update-freeze browser: DES-SHELL-02 badge and date-range control at 1280 and 390');
