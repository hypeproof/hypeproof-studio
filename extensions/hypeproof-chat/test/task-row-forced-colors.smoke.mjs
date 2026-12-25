// #2779: the selected task row in the personal task rail, in headless Chromium, on the real webview bundle.
//   node --experimental-strip-types test/task-row-forced-colors.smoke.mjs
//
// The user path: open the personal workspace, press a task in the rail (taskSelect goes to the host), the host
// answers with that task active, and the row's .tw-task button carries aria-current="page". Then the computed
// colours of that row are read in forced-colors dark and light, and with forced colours off.
// Without a headless Chromium this prints NOT RUN; FOCUS_REQUIRE_BROWSER=1 makes that a failure.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findChromium, launch } from './lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER) { console.error('task-row-forced-colors: no headless Chromium and FOCUS_REQUIRE_BROWSER=1'); process.exit(1); }
  console.log('task-row-forced-colors NOT RUN: no headless Chromium (set HEADLESS_CHROMIUM, or FOCUS_REQUIRE_BROWSER=1 to fail)');
  process.exit(0);
}
const { build } = await import('esbuild');
const extension = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const webview = path.join(extension, 'webview-ui');
const temp = mkdtempSync(path.join(tmpdir(), 'hps-task-row-forced-'));
await build({
  entryPoints: [path.join(webview, 'src/main.tsx')], bundle: true, platform: 'browser', jsx: 'automatic', outfile: path.join(temp, 'ui.js'), logLevel: 'error',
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
  dark: '--vscode-font-size:13px;--vscode-font-family:sans-serif;--vscode-sideBar-background:#181818;--vscode-foreground:#cccccc;--vscode-editor-foreground:#cccccc;--vscode-descriptionForeground:#9d9d9d;--vscode-editor-background:#1f1f1f;--vscode-focusBorder:#0078d4;--vscode-input-background:#313131;--vscode-input-foreground:#cccccc;--vscode-panel-border:#2b2b2b;--vscode-button-background:#0078d4;--vscode-button-foreground:#fff;',
  light: '--vscode-font-size:13px;--vscode-font-family:sans-serif;--vscode-sideBar-background:#f8f8f8;--vscode-foreground:#3b3b3b;--vscode-editor-foreground:#3b3b3b;--vscode-descriptionForeground:#616161;--vscode-editor-background:#ffffff;--vscode-focusBorder:#005fb8;--vscode-input-background:#ffffff;--vscode-input-foreground:#3b3b3b;--vscode-panel-border:#e5e5e5;--vscode-button-background:#005fb8;--vscode-button-foreground:#fff;',
};
const UX = { coach: { naming_mode: 'fixed', fallback_name: '코치', naming_prompt_md: '', personality_prompt_md: '' }, suggestions: { initial: [], follow_up: [] },
  hints: { short_input: { enabled: false, min_chars: 0, message_md: '' }, roll_input_button: { enabled: false, label: '', probe_md: '' } }, retry_button: { enabled: false, show_counter: false } };
const config = (activeTaskId) => ({
  proxyUrl: 'http://controlled.invalid/v1', model: 'sonnet', hasToken: true, coach: { name: '코치', personality: '', configured: true },
  profile: { profile_id: 'synthetic', display_name: '확인', activity_kind: 'personal', observation: null, lesson: null, rehearsal: null, welcome: { greeting_md: '안녕하세요' }, model_selection: null, ux: UX },
  activity: { id: 'a-personal', name: '내 작업', kind: 'personal', workspace: '/synthetic', verified: true },
  taskWorkspace: { scope: 's-personal', revision: 1, activeTaskId, sourceSelection: null, tasks: [
    { id: 't1', title: '반 소개 페이지', createdAt: 1, updatedAt: 2, messageCount: 2 },
    { id: 't2', title: '둘째 작업', createdAt: 1, updatedAt: 1, messageCount: 0 },
  ] },
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Open the rail, press the second task like a learner, let the host answer with it active, read the rows. */
async function selectedRow(b, theme, forced) {
  await b.send('Emulation.setDeviceMetricsOverride', { width: 1420, height: 900, deviceScaleFactor: 1, mobile: false });
  await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: forced ? 'active' : 'none' }, { name: 'prefers-color-scheme', value: theme }] });
  const { identifier } = await b.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.sent = [];
    window.acquireVsCodeApi = () => ({ postMessage: (m) => window.sent.push(m), getState: () => undefined, setState: () => {} });
    document.addEventListener('DOMContentLoaded', () => { const v = ${JSON.stringify(THEMES[theme])};
      document.documentElement.setAttribute('style', v); document.body.setAttribute('style', v + 'margin:0;background:var(--vscode-sideBar-background);color:var(--vscode-foreground)'); document.body.classList.add('vscode-${theme}'); });` });
  try {
    await b.send('Page.navigate', { url: base });
    for (let i = 0; i < 100 && !(await b.evaluate(`!!window.sent && window.sent.some((m) => m.type === 'ready')`).catch(() => false)); i++) await wait(100);
    const send = (cfg) => b.evaluate(`window.dispatchEvent(new MessageEvent('message', { data: { type: 'config', config: ${JSON.stringify(cfg)} } }))`);
    await send(config('t1'));
    for (let i = 0; i < 50 && !(await b.evaluate(`document.querySelectorAll('.tw-task').length >= 2`)); i++) await wait(100);
    await b.evaluate(`document.querySelectorAll('.tw-task')[1].click()`);
    await wait(100);
    const sent = await b.evaluate(`window.sent.filter((m) => m.type === 'taskSelect').length`);
    await send(config('t2'));
    await wait(600); // past the row's background transition
    return await b.evaluate(`(() => {
      const host = document.querySelector('.tw-task-list') || document.body;
      const probe = (decl) => { const e = document.createElement('span'); e.style.cssText = decl; host.append(e); const s = getComputedStyle(e); const r = { bg: s.backgroundColor, fg: s.color, bd: s.borderTopColor }; e.remove(); return r; };
      const rows = [...document.querySelectorAll('.tw-task')];
      const read = (el) => { const s = getComputedStyle(el); return { bg: s.backgroundColor, fg: s.color, bd: s.borderTopColor, current: el.getAttribute('aria-current') }; };
      const sel = rows.find((r) => r.getAttribute('aria-current') === 'page');
      return {
        sent: ${sent}, count: rows.length, selected: sel ? read(sel) : null, other: read(rows.find((r) => r !== sel)),
        inner: sel ? [...sel.querySelectorAll('*')].filter((n) => [...n.childNodes].some((c) => c.nodeType === 3 && c.data.trim())).map((n) => ({ cls: n.className, fg: getComputedStyle(n).color })) : [],
        sys: { highlight: probe('background:Highlight;color:HighlightText;border:1px solid Highlight'), canvas: probe('background:Canvas;color:CanvasText') },
        // The two pre-fix looks of the selected row: the default theme's list selection fill and the glass theme's lime fill.
        legacy: probe('background:var(--vscode-list-inactiveSelectionBackground, var(--ds-c-studio-taskworkspace-surface-1))'),
        glass: probe('background:var(--hp-glass-lime-soft);border:1px solid var(--hp-border-accent-default)'),
        line: probe('border:1px solid var(--tw-line)'),
      };
    })()`);
  } finally { await b.send('Page.removeScriptToEvaluateOnNewDocument', { identifier }); }
}

const b = await launch(bin);
let passed = 0;
const ok = (name) => { passed++; console.log(`PASS ${name}`); };
try {
  const state = {};
  for (const theme of ['dark', 'light']) { state[theme] = await selectedRow(b, theme, true); state[theme + '-plain'] = await selectedRow(b, theme, false); }

  for (const theme of ['dark', 'light']) {
    const r = state[theme], sel = r.selected;
    assert.equal(r.sent, 1, `${theme}: pressing a task sends taskSelect once`);
    assert.ok(sel && sel.current === 'page', `${theme}: the pressed task's row is aria-current=page`);
    assert.equal(r.count, 2);
  }

  // TC-0985
  const tc_0985 = () => {
    for (const theme of ['dark', 'light']) {
      const { selected: s, sys } = state[theme];
      const pair = (s.bg === sys.highlight.bg && s.fg === sys.highlight.fg) || (s.bg === sys.canvas.bg && s.fg === sys.canvas.fg && s.bd === sys.highlight.bg);
      assert.ok(pair, `forced ${theme}: selected row is Highlight/HighlightText or Canvas/CanvasText with a Highlight border (${JSON.stringify(s)})`);
      for (const n of state[theme].inner) assert.ok(n.fg === s.fg, `forced ${theme}: ${n.cls} text keeps the row's system text colour (${n.fg} vs ${s.fg})`);
    }
  };
  tc_0985(); ok('test_tc_0985_selected_row_uses_system_colours_in_forced_colors');

  // TC-0986
  const tc_0986 = () => {
    for (const theme of ['dark', 'light']) {
      const { selected: s, inner } = state[theme];
      assert.notEqual(s.fg, s.bg, `forced ${theme}: selected row text and background differ (${s.fg} on ${s.bg})`);
      assert.ok(inner.length >= 2, `forced ${theme}: the row's title and meta text were found`);
      for (const n of inner) assert.notEqual(n.fg, s.bg, `forced ${theme}: ${n.cls} text differs from the row background`);
    }
  };
  tc_0986(); ok('test_tc_0986_selected_row_text_differs_from_background_in_forced_colors');

  // TC-0987
  const tc_0987 = () => {
    for (const theme of ['dark', 'light']) {
      const { selected: s, other: o, sys } = state[theme];
      assert.ok(s.bg !== o.bg || s.bd !== o.bd, `forced ${theme}: selected and plain rows differ in background or border (${JSON.stringify([s, o])})`);
      assert.ok(s.bg === sys.highlight.bg || s.bd === sys.highlight.bd, `forced ${theme}: the difference is a Highlight background or border`);
    }
  };
  tc_0987(); ok('test_tc_0987_selected_row_differs_from_unselected_row_in_forced_colors');

  // TC-0988
  const tc_0988 = () => {
    for (const theme of ['dark', 'light']) {
      const { selected: s, other: o, legacy, glass, line } = state[theme + '-plain'];
      assert.ok(s.bg === legacy.bg || s.bg === glass.bg, `plain ${theme}: selected row background is still the list selection fill or the glass fill (${JSON.stringify(state[theme + '-plain'])})`);
      assert.ok(s.bd === line.bd || s.bd === glass.bd, `plain ${theme}: selected row border is still the line or accent colour`);
      assert.equal(s.fg, o.fg, `plain ${theme}: selected row text colour is still inherited like the other rows`);
      assert.equal(s.bd === 'rgb(255, 255, 255)' || s.bg === state[theme].sys.canvas.bg, false, `plain ${theme}: no system colour leaks into plain mode`);
    }
  };
  tc_0988(); ok('test_tc_0988_plain_mode_selected_row_colours_are_unchanged');
  console.log(`PASS task row forced colours: ${passed} cases`);
} finally { await b.close(); server.close(); }
