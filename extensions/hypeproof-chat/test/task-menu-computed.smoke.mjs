// CGP-KNOW-R-009 / DES-KNOW-14 (REQ-STUDIO-TASK-MOVE): the rail's task menu measured on the CASCADE in
// headless Chromium.
//   node --experimental-strip-types test/task-menu-computed.smoke.mjs
//   TASK_MENU_SHOTS=<dir> also saves one PNG per combination.
//
// The real webview entry (main.tsx: the real stylesheet order and the real rail markup) is bundled and gets a
// personal task workspace config with two tasks and a host move rule. Two seats: a personal activity whose menu
// lists two destinations (one with a long unbroken name), and a class task whose menu has only the
// aria-disabled move item with its reason. Dark and light, 1420 and 800 px. With the first task's menu open:
//   - every toggle and menu item is a 44px target (width and height of its real box)
//   - every element of the menu that draws text has a computed font-size of at least 14px
//   - the menu stays inside the rail and the viewport; the page does not scroll sideways
//   - the focus ring, forced through the DevTools protocol (no synthetic input), is 2px solid in the ring colour,
//     at the same offset as the rail's own task rows (one ring for the whole list)
// Self-test: the same matrix is rerun with an injected later stylesheet (a more specific rule, an @media rule,
// `outline: none !important`, a name that stops wrapping); each must be caught. Without a headless Chromium
// this prints NOT RUN; FOCUS_REQUIRE_BROWSER=1 (set by CI) makes that a failure.
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findChromium, launch } from './lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER) { console.error('task-menu-computed: no headless Chromium and FOCUS_REQUIRE_BROWSER=1'); process.exit(1); }
  console.log('task-menu-computed NOT RUN: no headless Chromium (set HEADLESS_CHROMIUM, or FOCUS_REQUIRE_BROWSER=1 to fail)');
  process.exit(0);
}
const { build } = await import('esbuild');
const extension = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const webview = path.join(extension, 'webview-ui');
const src = path.join(webview, 'src');

const temp = mkdtempSync(path.join(tmpdir(), 'hps-task-menu-computed-'));
await build({
  entryPoints: [path.join(src, 'main.tsx')], bundle: true, platform: 'browser', jsx: 'automatic', outfile: path.join(temp, 'ui.js'), logLevel: 'error',
  nodePaths: [path.join(webview, 'node_modules')], alias: { react: path.join(webview, 'node_modules/react'), 'react-dom': path.join(webview, 'node_modules/react-dom') },
  loader: { '.svg': 'dataurl', '.woff2': 'dataurl', '.woff': 'dataurl', '.ttf': 'dataurl', '.png': 'dataurl' },
});
const server = createServer((req, res) => {
  const u = req.url.split('?')[0];
  if (u === '/ui.js' || u === '/ui.css') { try { const body = readFileSync(path.join(temp, u)); res.setHeader('content-type', u.endsWith('js') ? 'text/javascript' : 'text/css'); res.end(body); } catch { res.statusCode = 404; res.end(); } return; }
  res.setHeader('content-type', 'text/html');
  res.end('<!doctype html><html lang="ko"><head><meta charset="utf-8"><link rel="stylesheet" href="/ui.css"></head><body><div id="root"></div><script src="/ui.js"></script></body></html>');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/`;

const THEMES = {
  dark: '--vscode-font-size:13px;--vscode-font-family:-apple-system, "Apple SD Gothic Neo", sans-serif;--vscode-sideBar-background:#181818;--vscode-foreground:#cccccc;--vscode-editor-foreground:#cccccc;--vscode-descriptionForeground:#9d9d9d;--vscode-editor-background:#1f1f1f;--vscode-focusBorder:#0078d4;--vscode-input-background:#313131;--vscode-input-foreground:#cccccc;--vscode-panel-border:#2b2b2b;--vscode-button-background:#0078d4;--vscode-button-foreground:#fff;',
  light: '--vscode-font-size:13px;--vscode-font-family:-apple-system, "Apple SD Gothic Neo", sans-serif;--vscode-sideBar-background:#f8f8f8;--vscode-foreground:#3b3b3b;--vscode-editor-foreground:#3b3b3b;--vscode-descriptionForeground:#616161;--vscode-editor-background:#ffffff;--vscode-focusBorder:#005fb8;--vscode-input-background:#ffffff;--vscode-input-foreground:#3b3b3b;--vscode-panel-border:#e5e5e5;--vscode-button-background:#005fb8;--vscode-button-foreground:#fff;',
};
const UX = { coach: { naming_mode: 'fixed', fallback_name: '코치', naming_prompt_md: '', personality_prompt_md: '' }, suggestions: { initial: [], follow_up: [] },
  hints: { short_input: { enabled: false, min_chars: 0, message_md: '' }, roll_input_button: { enabled: false, label: '', probe_md: '' } }, retry_button: { enabled: false, show_counter: false } };
const LONG = '그림'.repeat(40) + 'x'.repeat(60);
const MOVES = {
  personal: { allowed: true, destinations: [{ ref: 'ref-b', name: '그림 연습' }, { ref: 'ref-c', name: LONG }] },
  class: { allowed: false, reason: '수업 작업은 이 수업 활동 안에만 둘 수 있어요. 다른 활동으로 옮길 수 없어요.' },
};
const config = (seat) => ({
  proxyUrl: 'http://controlled.invalid/v1', model: 'sonnet', hasToken: true, coach: { name: '코치', personality: '', configured: true },
  profile: { profile_id: 'synthetic', display_name: '확인', activity_kind: 'personal', observation: null, lesson: null, rehearsal: null, welcome: { greeting_md: '안녕하세요' }, model_selection: null, ux: UX },
  activity: { id: 'a-' + seat, name: '내 작업', kind: 'personal', workspace: '/synthetic', verified: true },
  taskWorkspace: { scope: 's-' + seat, revision: 1, activeTaskId: 't1', sourceSelection: null, tasks: [
    { id: 't1', title: '반 소개 페이지', createdAt: 1, updatedAt: 2, messageCount: 2 },
    { id: 't2', title: '둘째 작업', createdAt: 1, updatedAt: 1, messageCount: 0 },
  ] },
  taskMove: MOVES[seat],
});

const measure = `(() => {
  const vw = document.documentElement.clientWidth;
  const out = { vw, docScroll: document.documentElement.scrollWidth, controls: [], texts: [], overflow: [] };
  const rail = document.querySelector('.tw-rail'), panel = document.querySelector('.tw-task-menu-panel');
  out.open = !!panel; out.toggles = document.querySelectorAll('.tw-task-menu-toggle').length;
  if (!rail || !panel) return out;
  panel.scrollIntoView({ block: 'center' });
  const rb = rail.getBoundingClientRect();
  for (const e of [...document.querySelectorAll('.tw-task-menu-toggle'), panel, ...panel.querySelectorAll('*'), document.querySelector('.tw-move-status')]) {
    if (!e || !e.getClientRects().length) continue;
    const b = e.getBoundingClientRect(), s = getComputedStyle(e);
    if (b.right > Math.min(rb.right, vw) + 0.5 || b.left < rb.left - 0.5) out.overflow.push(e.localName + '.' + e.className + ' ' + Math.round(b.left) + '..' + Math.round(b.right) + ' outside the rail ' + Math.round(rb.left) + '..' + Math.round(rb.right));
    if (e.clientWidth && e.scrollWidth > e.clientWidth + 1) out.overflow.push(e.localName + '.' + e.className + ' content ' + e.scrollWidth + ' wider than its box ' + e.clientWidth);
    if (e.localName === 'button') out.controls.push({ name: (e.getAttribute('aria-label') || e.textContent).slice(0, 30), w: b.width, h: b.height });
    if ([...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) out.texts.push({ name: e.localName + '.' + e.className + ':' + e.textContent.slice(0, 20), size: parseFloat(s.fontSize) });
  }
  const probe = document.createElement('span'); probe.style.color = 'var(--hp-ring-focus-default)'; document.body.append(probe);
  out.ringColor = getComputedStyle(probe).color; probe.remove();
  // CGP-DS-R-022: the task menu uses the shared learner-menu token set, read against the tokens themselves
  // (resolved in the panel's own scope), never against literal pixels.
  const tok = document.createElement('div');
  tok.style.cssText = 'position:absolute;visibility:hidden;padding:var(--ds-c-menu-item-pad-block) var(--ds-c-menu-item-pad-inline);margin-top:var(--ds-c-menu-gutter);min-height:var(--ds-c-menu-item-height);border-radius:var(--hp-radius-menu);border-top-right-radius:var(--hp-radius-menu-item)';
  panel.parentElement.append(tok);
  const t = getComputedStyle(tok), ps = getComputedStyle(panel);
  const item = panel.querySelector('button[role="menuitem"]'), is = item ? getComputedStyle(item) : null;
  out.tokens = {
    gutter: [ps.paddingTop, t.marginTop], radius: [ps.borderTopLeftRadius, t.borderTopLeftRadius],
    itemRadius: [is?.borderTopLeftRadius, t.borderTopRightRadius], itemPadBlock: [is?.paddingTop, t.paddingTop],
    itemPadInline: [is?.paddingInlineStart, t.paddingInlineStart], itemHeight: [is?.minHeight, t.minHeight], align: [is?.textAlign, 'start'],
  };
  tok.remove();
  return out;
})()`;
const RING = ['outline-width', 'outline-style', 'outline-color', 'outline-offset'];

async function runMatrix(b, extraCss, shots) {
  const results = [];
  for (const seat of ['personal', 'class']) for (const theme of ['dark', 'light']) for (const width of [1420, 800]) {
    const where = `${seat}/${theme}/${width}`;
    await b.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
    await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'none' }, { name: 'prefers-color-scheme', value: theme }] });
    const { identifier } = await b.send('Page.addScriptToEvaluateOnNewDocument', { source: `
      window.sent = [];
      window.acquireVsCodeApi = () => ({ postMessage: (m) => window.sent.push(m), getState: () => undefined, setState: () => {} });
      document.addEventListener('DOMContentLoaded', () => { const v = ${JSON.stringify(THEMES[theme])};
        document.documentElement.setAttribute('style', v); document.body.setAttribute('style', v + 'margin:0;background:var(--vscode-sideBar-background);color:var(--vscode-foreground)'); document.body.classList.add('vscode-${theme}'); });` });
    try {
      await b.send('Page.navigate', { url: base });
      for (let i = 0; i < 100 && !(await b.evaluate(`!!window.sent && window.sent.some((m) => m.type === 'ready')`).catch(() => false)); i++) await new Promise((r) => setTimeout(r, 100));
      await b.evaluate(`window.dispatchEvent(new MessageEvent('message', { data: { type: 'config', config: ${JSON.stringify(config(seat))} } }))`);
      for (let i = 0; i < 50 && !(await b.evaluate(`!!document.querySelector('.tw-task-menu-toggle')`)); i++) await new Promise((r) => setTimeout(r, 100));
      // Below 900px the task rail starts collapsed; the learner opens it with the rail toggle first.
      if (width < 900) {
        await b.evaluate(`document.querySelector('.tw-rail-toggle').click()`);
        for (let i = 0; i < 20 && (await b.evaluate(`document.querySelector('.tw-rail-toggle').getAttribute('aria-expanded')`)) !== 'true'; i++) await new Promise((r) => setTimeout(r, 50));
      }
      await b.evaluate(`(() => { document.querySelector('.tw-task-menu-toggle')?.click();
        ${extraCss ? `const s = document.createElement('style'); s.textContent = ${JSON.stringify(extraCss)}; document.head.append(s);` : ''} })()`);
      for (let i = 0; i < 20 && !(await b.evaluate(`!!document.querySelector('.tw-task-menu-panel')`)); i++) await new Promise((r) => setTimeout(r, 50));
      const m = await b.evaluate(measure);
      m.reason = await b.evaluate(`(() => { const item = document.querySelector('.tw-task-menu-panel [aria-disabled="true"]'); const id = item?.getAttribute('aria-describedby'); item?.focus(); return item ? { focusable: !item.disabled, focused: document.activeElement === item, text: id ? document.getElementById(id)?.textContent : null } : null; })()`);
      m.ring = {};
      for (const [name, selector] of [['row', '.tw-task'], ['item', '.tw-task-menu-panel button[role="menuitem"]'], ['toggle', '.tw-task-menu-toggle']]) {
        try { m.ring[name] = await b.focusVisibleStyle(selector, RING); } catch (e) { m.ring[name] = { missing: String(e.message) }; }
      }
      if (shots) {
        const { data } = await b.send('Page.captureScreenshot', { format: 'png' });
        writeFileSync(path.join(shots, `task-menu-${seat}-${theme}-${width}.png`), Buffer.from(data, 'base64'));
        // Forced colours, for the eye only (the matrix above measures with forced-colors none).
        await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }, { name: 'prefers-color-scheme', value: theme }] });
        const forced = await b.send('Page.captureScreenshot', { format: 'png' });
        writeFileSync(path.join(shots, `task-menu-${seat}-${theme}-${width}-forced.png`), Buffer.from(forced.data, 'base64'));
      }
      results.push({ where, seat, ...m });
    } finally { await b.send('Page.removeScriptToEvaluateOnNewDocument', { identifier }); }
  }
  return results;
}

function check(results) {
  const failures = [];
  const expect = (ok, msg) => { if (!ok) failures.push(msg); };
  for (const r of results) {
    expect(r.open, `${r.where}: the task menu did not open`);
    expect(r.toggles === 2, `${r.where}: ${r.toggles} task menu toggles, want one per task`);
    expect(r.docScroll <= r.vw + 0.5, `${r.where}: the page scrolls horizontally (${r.docScroll} > clientWidth ${r.vw})`);
    for (const o of r.overflow ?? []) expect(false, `${r.where}: ${o}`);
    const want = r.seat === 'personal' ? 6 : 5; // two toggles + rename + destinations (or disabled move) + delete
    expect((r.controls ?? []).length === want, `${r.where}: ${(r.controls ?? []).length} buttons measured, want ${want}`);
    for (const c of r.controls ?? []) expect(c.w >= 43.5 && c.h >= 43.5, `${r.where}: ${c.name} target is ${Math.round(c.w)}x${Math.round(c.h)}px, under 44`);
    expect((r.texts ?? []).length >= 2, `${r.where}: only ${(r.texts ?? []).length} text elements measured`);
    for (const t of r.texts ?? []) expect(t.size >= 14, `${r.where}: ${t.name} text is ${t.size}px, under 14`);
    if (r.seat === 'class') {
      expect(r.reason?.focusable && r.reason?.focused, `${r.where}: the disabled move item is not focusable/focused (${JSON.stringify(r.reason)})`);
      expect(r.reason?.text?.startsWith('수업 작업은'), `${r.where}: the reason is not the item's description (${r.reason?.text})`);
    }
    for (const [k, [got, want]] of Object.entries(r.tokens ?? {})) expect(got === want, `${r.where}: task menu ${k} is ${got}, not the shared menu token ${want} (CGP-DS-R-022)`);
    expect(Object.keys(r.tokens ?? {}).length === 7, `${r.where}: menu token geometry not measured`);
    const row = r.ring?.row;
    for (const name of ['item', 'toggle']) {
      const ring = r.ring?.[name];
      if (!ring || ring.missing || !row || row.missing) { expect(false, `${r.where}: ${name}: ${ring?.missing ?? row?.missing}`); continue; }
      expect(ring['outline-style'] === 'solid' && ring['outline-width'] === '2px', `${r.where}: ${name} focus ring is ${ring['outline-style']} ${ring['outline-width']}`);
      expect(ring['outline-color'] === r.ringColor, `${r.where}: ${name} focus ring colour ${ring['outline-color']} is not the ring token ${r.ringColor}`);
      expect(ring['outline-offset'] === row['outline-offset'], `${r.where}: ${name} ring offset ${ring['outline-offset']} differs from the task rows' ${row['outline-offset']}`);
    }
  }
  expect(results.length === 8, `ran ${results.length} of 8 combinations`);
  return failures;
}

const MUTANTS = {
  'a more specific rule shrinks the targets and text': '.tw-workspace .tw-rail .tw-task-menu-panel button[role="menuitem"], .tw-workspace .tw-rail .tw-task-menu-toggle { min-height: 24px !important; min-width: 24px !important; width: 24px !important; height: 24px !important; padding: 0 !important; font-size: 11px !important; }',
  'an @media rule shrinks the reason text': '@media (max-width: 2000px) { .tw-task-menu-reason, .tw-task-menu-heading { font-size: 10px !important; } .tw-task-menu-toggle { min-height: 20px !important; height: 20px !important; } }',
  'outline: none !important removes the ring': 'html body .tw-task-menu-panel button:focus-visible, html body .tw-task-menu-toggle:focus-visible { outline: none !important; }',
  'a name that stops wrapping overflows the rail': '.tw-task-menu-panel button[role="menuitem"], .tw-task-menu-reason { white-space: nowrap !important; overflow-wrap: normal !important; word-break: normal !important; }',
};

const shots = process.env.TASK_MENU_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const b = await launch(bin);
let failures = [];
try {
  const results = await runMatrix(b, '', shots);
  for (const r of results) console.log(r.where, JSON.stringify({ controls: (r.controls ?? []).length, minTarget: Math.round(Math.min(...(r.controls ?? []).map((c) => Math.min(c.w, c.h)))), minText: Math.min(...(r.texts ?? []).map((t) => t.size)),
    rings: Object.fromEntries(Object.entries(r.ring ?? {}).map(([k, v]) => [k, `${v['outline-style']} ${v['outline-width']} ${v['outline-offset']}`])) }));
  failures = check(results);
  for (const [label, css] of Object.entries(MUTANTS)) {
    const caught = check(await runMatrix(b, css));
    if (caught.length === 0) failures.push(`self-test: "${label}" was not caught`);
    else console.log(`  self-test caught: ${label} (${caught.length}: ${caught[0]})`);
  }
} finally { await b.close(); server.close(); rmSync(temp, { recursive: true, force: true }); }
if (failures.length) { console.error(failures.map((f) => '  FAIL ' + f).join('\n')); console.error(`task-menu-computed: ${failures.length} failed`); process.exit(1); }
console.log('PASS task menu computed: the shared menu token set (gutter, radius, item radius, padding, height, start alignment), 44px targets, 14px text, inside the rail, the rows\' 2px focus ring, the class reason on the focusable item; personal and class x dark and light x 1420 and 800; four injected overrides caught');
