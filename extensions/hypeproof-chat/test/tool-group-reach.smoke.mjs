// REQ-0623: the grouped tool steps of one turn, measured on the CASCADE of the built webview in headless Chromium:
//   node --experimental-strip-types test/tool-group-reach.smoke.mjs
//
// A turn with several tool steps (a shell step among them) is drawn at 320 CSS px, 200% zoom (a 640 px pane at
// devicePixelRatio 2 and the 320 px pane itself at 200%) and xlarge text. The group and the shell command are
// OPENED before anything is measured, so the controls that only exist inside them are the ones read. Sizes are
// compared with FIXED expected sizes (not with another build or with grouping switched off):
//   - the composer ("코치에게 보낼 메시지") is at least 48px high;
//   - the group summary, the command copy button ("명령 복사") and the turn copy button are at least 44 x 44px;
//   - no horizontal page scroll, every one of those controls is inside the viewport.
// Without a headless Chromium this prints NOT RUN; FOCUS_REQUIRE_BROWSER=1 (set by CI) makes that a failure.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { THEMES, KIND_CLASS } from './lib/vscode-default-themes.mjs';
import { findChromium, launch } from './lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER) { console.error('tool-group-reach: no headless Chromium and FOCUS_REQUIRE_BROWSER=1'); process.exit(1); }
  console.log('tool-group-reach NOT RUN: no headless Chromium (set HEADLESS_CHROMIUM, or FOCUS_REQUIRE_BROWSER=1 to fail)');
  process.exit(0);
}
const dir = fileURLToPath(new URL('../webview-ui/', import.meta.url));
const out = await build({ entryPoints: [dir + 'src/main.tsx'], bundle: true, platform: 'browser', format: 'iife', outdir: 'group-reach-assets', write: false, jsx: 'automatic',
  loader: { '.svg': 'dataurl', '.woff2': 'dataurl', '.woff': 'dataurl', '.ttf': 'dataurl', '.png': 'dataurl' }, logLevel: 'silent' });
const css = out.outputFiles.find((f) => f.path.endsWith('.css')).text, js = out.outputFiles.find((f) => f.path.endsWith('.js')).text;

// Fixed expected sizes, in CSS px.
const COMPOSER_MIN = 48, CONTROL_MIN = 44;
const UX = { coach: { naming_mode: 'fixed', fallback_name: '코치', naming_prompt_md: '', personality_prompt_md: '' }, suggestions: { initial: [], follow_up: [] },
  hints: { short_input: { enabled: false, min_chars: 0, message_md: '' }, roll_input_button: { enabled: false, label: '', probe_md: '' } }, retry_button: { enabled: false, show_counter: false } };
const config = (textSize) => ({
  proxyUrl: 'http://controlled.invalid/v1', model: 'sonnet', hasToken: true, coach: { name: '코치', personality: '', configured: true },
  profile: { profile_id: 'synthetic', display_name: '확인', activity_kind: 'personal', observation: null, lesson: null, rehearsal: null, welcome: { greeting_md: '안녕하세요' }, model_selection: null, ux: UX },
  activity: { id: 'a-personal', name: '내 작업', kind: 'personal', workspace: '/synthetic', verified: true },
  taskWorkspace: { scope: 's', revision: 1, activeTaskId: 't1', tasks: [{ id: 't1', title: '반 소개 페이지', createdAt: 1, updatedAt: 1, messageCount: 0 }], sourceSelection: null },
  textSize,
});
const step = (id, icon, label, at, extra = {}) => ({ id, role: 'tool', content: '', createdAt: at, tool: { icon, label, state: 'done', ...extra } });
const history = [
  { id: 'u1', role: 'user', content: '소개 페이지를 고쳐 줘', createdAt: 1 },
  { id: 'a1', role: 'assistant', content: '먼저 파일을 살펴볼게요.', createdAt: 2 },
  step('t1', '📖', '파일 읽기 index.html', 3),
  step('t2', '✍️', '파일 고치기 index.html', 4),
  step('t3', '⌨️', '명령 실행', 5, { shell: { purpose: '페이지가 열리는지 확인해요', command: 'npm test ⏎ npm run build', raw: 'npm test\nnpm run build', collapsed: true } }),
  { id: 'a2', role: 'assistant', content: '소개 페이지를 고쳤어요. 마지막 줄이에요.', createdAt: 6 },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await launch(bin);
const ev = (expr) => b.evaluate(expr);
const waitFor = async (expr, what) => { for (let i = 0; i < 150; i++) { if (await ev(expr).catch(() => false)) return; await sleep(20); } throw new Error('timed out waiting for ' + what); };

// Opens the group and the command, then reads the controls.
const MEASURE = `(()=>{
  const box=e=>{if(!e)return null;const r=e.getBoundingClientRect();const s=getComputedStyle(e);return {w:r.width,h:r.height,left:r.left,right:r.right,top:r.top,bottom:r.bottom,opacity:+s.opacity,visibility:s.visibility,display:s.display};};
  const group=document.querySelector('details.hps-tool-group');
  const shell=document.querySelector('.hps-tool-group .hps-shell-row details');
  return {
    vw:document.documentElement.clientWidth, docScroll:document.documentElement.scrollWidth,
    groups:document.querySelectorAll('details.hps-tool-group').length,
    groupOpen:!!group&&group.open, shellOpen:!!shell&&shell.open,
    composer:box(document.querySelector('textarea[aria-label="코치에게 보낼 메시지"]')),
    summary:box(group&&group.querySelector(':scope > summary')),
    commandCopy:box(document.querySelector('.hps-tool-group button[aria-label="명령 복사"]')),
    turnCopy:box(document.querySelector('button.hps-copy-answer')),
    // For the failure message: what reaches past the right edge, and how the composer is sized.
    wide:[...document.querySelectorAll('.hps-shell *')].filter(e=>e.getBoundingClientRect().right>document.documentElement.clientWidth+1).slice(0,6).map(e=>e.localName+'.'+(e.getAttribute('class')||'')+' '+Math.round(e.getBoundingClientRect().right)),
    composerStyle:(e=>e&&(s=>s.minHeight+' / '+s.height+' / shrink '+s.flexShrink+' / parent '+getComputedStyle(e.parentElement).display+' '+Math.round(e.parentElement.getBoundingClientRect().height))(getComputedStyle(e)))(document.querySelector('textarea[aria-label="코치에게 보낼 메시지"]')),
  };
})()`;

async function loadHistory(pane, zoom, messages) {
  const t = THEMES['Dark+'];
  const vars = Object.entries(t).filter(([k, v]) => typeof v === 'string' && !['kind', 'file'].includes(k)).map(([k, v]) => `--vscode-${k.replaceAll('.', '-')}:${v}`).join(';')
    + ';--vscode-font-size:13px;--vscode-font-family:-apple-system, "Apple SD Gothic Neo", sans-serif';
  const html = `<!doctype html><html lang="ko" style='${vars}'><head><meta charset="utf-8"><style>${css}</style></head><body class="${KIND_CLASS[t.kind]}"><div id="root"></div><script>window.sent=[];window.acquireVsCodeApi=()=>({postMessage(m){window.sent.push(m)},getState(){},setState(){}});</script><script>${js}</script></body></html>`;
  await b.load(html, { width: 1000, height: 800, dark: true, appReady: true });
  await b.send('Emulation.setDeviceMetricsOverride', { width: Math.round(pane / zoom), height: Math.round(800 / zoom), deviceScaleFactor: zoom, mobile: false });
  await ev(`window.dispatchEvent(new MessageEvent('message',{data:{type:'config',config:${JSON.stringify(config('xlarge'))}}}))`);
  await sleep(80);
  await ev(`window.dispatchEvent(new MessageEvent('message',{data:{type:'history',messages:${JSON.stringify(messages)}}}))`);
}

async function measure(pane, zoom, messages) {
  await loadHistory(pane, zoom, messages);
  await waitFor(`!!document.querySelector('details.hps-tool-group')`, 'the tool group');
  // Open the group, then the shell command inside it, before measuring.
  await ev(`document.querySelector('details.hps-tool-group > summary').click()`);
  await ev(`document.querySelectorAll('.hps-tool-group .hps-shell-row details > summary').forEach(e => e.click())`);
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
  await ev(`document.activeElement?.blur?.()`);
  await sleep(80);
  return ev(MEASURE);
}

// The real build at 320px, 200% zoom and xlarge text, with the group and the shell command open: the composer stays
// at least 48px and the command copy (with the group summary and the turn copy) at least the fixed 44px.
// TC-0675
// TC-1089
// TC-1177
async function test_tc_0817_grouped_composer_and_command_copy_keep_fixed_sizes() {
const bad = [];
  for (const messages of [history, [history[0], history[4], history[5]]]) for (const [pane, zoom] of [[640, 2], [320, 2], [320, 1]]) {
    const at = `${pane}px@${zoom * 100}% xlarge`;
    const m = await measure(pane, zoom, messages);
    if (m.groups !== 1) bad.push(`${at}: ${m.groups} groups, expected 1`);
    if (!m.groupOpen || !m.shellOpen) bad.push(`${at}: group open ${m.groupOpen}, command open ${m.shellOpen}`);
    if (!m.composer) bad.push(`${at}: no composer "코치에게 보낼 메시지"`);
    else if (m.composer.h < COMPOSER_MIN) bad.push(`${at}: composer ${m.composer.h}px < ${COMPOSER_MIN}px (${m.composerStyle})`);
    for (const [name, c] of [['group summary', m.summary], ['command copy', m.commandCopy], ['turn copy', m.turnCopy]]) {
      if (!c) { bad.push(`${at}: no ${name}`); continue; }
      if (c.opacity !== 1 || c.visibility !== 'visible' || c.display === 'none') bad.push(`${at}: ${name} is not visible after focus and pointer leave`);
      if (c.h < CONTROL_MIN - 0.5 || c.w < CONTROL_MIN - 0.5) bad.push(`${at}: ${name} ${c.w}x${c.h} < ${CONTROL_MIN}px`);
      if (c.left < -0.5 || c.right > m.vw + 0.5) bad.push(`${at}: ${name} leaves the viewport (${c.left}..${c.right} of ${m.vw})`);
    }
    // The task-list toggle shares the heading's row, so it takes no height from the conversation here.
    // Scroll each actual control into view, then hit-test it at its centre. A rectangle alone
    // does not prove reachability when a fixed footer or a scroll container clips the control.
    for (const selector of ['textarea[aria-label="코치에게 보낼 메시지"]', '.hps-tool-group > summary', 'button.hps-copy-answer', '.hps-tool-group button.hps-shell-copy']) {
      await ev(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center',inline:'nearest',behavior:'instant'})`);
      await sleep(80);
      const hit = await ev(`(() => {
        const e = document.querySelector(${JSON.stringify(selector)}), r = e.getBoundingClientRect();
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        const top = document.elementFromPoint(x, y);
        e.focus({preventScroll:true});
        return {reachable: !!top && (top === e || e.contains(top)), focused: document.activeElement === e,
          x, y, height: r.height, width: r.width};
      })()`);
      if (!hit.reachable || !hit.focused) bad.push(`${at}: ${selector} is covered or cannot receive focus: ${JSON.stringify(hit)}`);
    }
    // Use real Tab events as well as direct focus: all four controls must be in the keyboard order.
    const selectors = ['textarea[aria-label="코치에게 보낼 메시지"]', '.hps-tool-group > summary', 'button.hps-copy-answer', '.hps-tool-group button.hps-shell-copy'];
    await ev(`document.querySelector('textarea').focus()`);
    const reached = new Set();
    for (let i = 0; i < 100 && reached.size < selectors.length; i++) {
      const active = await ev(`(${JSON.stringify(selectors)}).filter(s => document.querySelector(s) === document.activeElement)`);
      active.forEach(s => reached.add(s));
      await b.send('Input.dispatchKeyEvent', {type:'rawKeyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
      await b.send('Input.dispatchKeyEvent', {type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
    }
    for (const selector of selectors) if (!reached.has(selector)) bad.push(`${at}: Tab never reaches ${selector}`);
    // At 160 CSS px (the 320px pane at 200%) the shell scrolls sideways even before this change (text-size-reach allows it there).
    if (pane / zoom >= 320 && m.docScroll > m.vw + 1) bad.push(`${at}: page scrolls sideways (${m.docScroll} > ${m.vw}): ${m.wide.join(' | ')}`);
  }
assert.deepEqual(bad, [], bad.join('\n'));
}
// TC-0658
// TC-1175
async function test_tc_1087_open_shell_steps_keep_both_copy_actions_visible_without_hover_or_focus() {
  for (const count of [1, 2]) {
    const messages = [history[0],
      { id: 'interim-1', role: 'assistant', content: '먼저 파일을 확인해요.', createdAt: 2 },
      { id: 'interim-2', role: 'assistant', content: '명령으로 확인하고 있어요.', createdAt: 3 }, ...Array.from({length: count}, (_, i) => step(`shell-${i}`, '', '명령 실행', i + 2,
      {shell: {purpose: `파일 ${i + 1}을 확인해요`, command: `echo step${i + 1}`, collapsed: true}})), history[5]];
    const measured = await measure(800, 1, messages);
    assert.equal(measured.groups, 1);
    assert.deepEqual(await ev(`['interim-1','interim-2'].map(id => {
      const row = document.querySelector('[data-message-id="'+id+'"]');
      return {text:row.querySelector('.hps-msg-body').textContent.trim(),copies:row.querySelectorAll('button.hps-copy-answer').length};
    })`), [{text:'먼저 파일을 확인해요.',copies:0},{text:'명령으로 확인하고 있어요.',copies:0}]);
    assert.ok(measured.groupOpen && measured.shellOpen);
    assert.equal(await ev(`document.querySelectorAll('.hps-tool-group .hps-shell-row details[open]').length`), count);
    // Put pointer and focus on every command copy, then move both out of the rows.
    for (let i = 0; i < count; i++) {
      const at = await ev(`(() => {const e = document.querySelectorAll('.hps-shell-copy')[${i}]; e.scrollIntoView({block:'center',behavior:'instant'}); e.focus();
        const r = e.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
      await b.send('Input.dispatchMouseEvent', {type:'mouseMoved', ...at});
      await b.send('Input.dispatchMouseEvent', {type:'mouseMoved', x:1, y:1});
      await ev(`document.querySelector('textarea').focus()`);
      await sleep(80);
      assert.equal(await ev(`!!document.querySelector('.hps-shell-row:hover, .hps-shell-row:focus-within')`), false);
      const visible = await ev(`(() => {
        const box = e => {const s=getComputedStyle(e), r=e.getBoundingClientRect(); return {opacity:+s.opacity,visibility:s.visibility,display:s.display,w:r.width,h:r.height};};
        const rows = [...document.querySelectorAll('.hps-tool-group .hps-shell-row')];
        return {turn:[...document.querySelectorAll('button.hps-copy-answer')].map(box),
          commands:rows.map(row => ({copy:box(row.querySelector('button.hps-shell-copy')),
            order:[...row.querySelectorAll('.hps-shell-purpose, pre')].map(e=>e.textContent),
            purposeBottom:row.querySelector('.hps-shell-purpose').getBoundingClientRect().bottom,
            commandTop:row.querySelector('pre').getBoundingClientRect().top}))};
      })()`);
      assert.equal(visible.turn.length, 1);
      assert.equal(visible.commands.length, count);
      for (const c of [...visible.turn, ...visible.commands.map(c => c.copy)]) {
        assert.equal(c.opacity, 1, 'both copy actions stay fully opaque after focus and pointer leave');
        assert.equal(c.visibility, 'visible');
        assert.notEqual(c.display, 'none');
        assert.ok(c.w > 0 && c.h > 0, 'copy has a visible area');
      }
      visible.commands.forEach((c, index) => {
        assert.deepEqual(c.order, [`파일 ${index + 1}을 확인해요`, `$ echo step${index + 1}`]);
        assert.ok(c.purposeBottom <= c.commandTop, 'the purpose appears above the raw command');
      });
      for (const selector of ['button.hps-copy-answer', ...Array.from({length: count}, (_, index) => `.hps-shell-row:nth-child(${index + 1}) button.hps-shell-copy`)]) {
        await ev(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center',inline:'nearest',behavior:'instant'})`);
        await sleep(30);
        const onScreen = await ev(`(() => {
          const e = document.querySelector(${JSON.stringify(selector)}), r = e.getBoundingClientRect();
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return {visible:e.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}),
            hit:hit === e || e.contains(hit), opacity:+getComputedStyle(e).opacity,
            rowEngaged:!!document.querySelector('.hps-shell-row:hover, .hps-shell-row:focus-within')};
        })()`);
        assert.deepEqual(onScreen, {visible:true,hit:true,opacity:1,rowEngaged:false}, 'both copy actions have reachable visible screen area without row hover or focus');
      }
    }
  }
}

// TUX-CHAT-16: restored tool-only records have no user turn to collapse.
async function test_tux_chat_16_legacy_tool_history_keeps_work_and_failures_visible() {
  const legacy = [
    step('pending-synthetic', '🔧', '고쳤어요', 1),
    step('think-0', '💭', 'Synthetic processing detail in English', 2),
    step('real-write', '🔧', 'Write(index.html)', 3),
    step('failed-write', '🔧', 'Write(other.html) — 실패', 4, {state:'error'}),
  ];
  await loadHistory(800, 1, legacy);
  await waitFor(`!!document.querySelector('.hps-tool-error')`, 'the restored failed step');
  const probe = () => ev(`(() => {
    const work=[...document.querySelectorAll('.hps-tool-log-line')].find(e=>e.textContent.includes('Write(index.html)'));
    const failed=document.querySelector('.hps-tool-error');
    const thinking=document.querySelector('.hps-thinking-details');
    return {groups:document.querySelectorAll('.hps-tool-group').length,
      waitingClaim:[...document.querySelectorAll('.hps-tool-label')].some(e=>e.textContent==='고쳤어요'),
      work:work?.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}),
      failed:failed?.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}),
      failureText:failed?.textContent.includes('실패'),
      processing:thinking?.querySelector('pre').checkVisibility(),
      processingText:thinking?.querySelector('pre').textContent};
  })()`);
  const expected = {groups:0,waitingClaim:false,work:true,failed:true,failureText:true,
    processing:false,processingText:'Synthetic processing detail in English'};
  assert.deepEqual(await probe(), expected);
  await ev(`document.querySelector('[aria-label="AI 처리 내용 보기"]').focus()`);
  for (const processing of [true, false]) {
    assert.equal(await ev(`document.activeElement === document.querySelector('.hps-thinking-details > summary')`), true,
      'the native disclosure has keyboard focus before each activation');
    await b.send('Input.dispatchKeyEvent', {type:'rawKeyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
    // Native summary activation needs the character event as well as the raw key events.
    await b.send('Input.dispatchKeyEvent', {type:'char',key:'Enter',text:'\r'});
    await b.send('Input.dispatchKeyEvent', {type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
    await waitFor(`document.querySelector('.hps-thinking-details').open === ${processing}`, 'keyboard thinking disclosure');
    assert.deepEqual(await probe(), {...expected, processing});
    assert.equal(await ev(`document.activeElement === document.querySelector('.hps-thinking-details > summary')`), true,
      'opening and closing preserves focus for the next keyboard activation');
  }
  // Starting a normal turn must not absorb the unowned records into its group.
  await ev(`window.dispatchEvent(new MessageEvent('message',{data:{type:'history',messages:${JSON.stringify([...legacy, ...history])}}}))`);
  await waitFor(`!!document.querySelector('.hps-tool-group')`, 'the following normal turn');
  assert.deepEqual(await probe(), {...expected, groups:1});
  assert.equal(await ev(`document.querySelector('.hps-tool-group').open`), false);
  await ev(`window.dispatchEvent(new MessageEvent('message',{data:{type:'history',messages:${JSON.stringify([
    step('pending-synthetic', '…', '다음 단계를 준비하는 중…', 5, {state:'running'}),
  ])}}}))`);
  await waitFor(`!!document.querySelector('.hps-tool-running')`, 'the active waiting indicator');
  assert.equal(await ev(`document.querySelector('.hps-tool-running').checkVisibility()`), true);
  await ev(`window.dispatchEvent(new MessageEvent('message',{data:{type:'history',messages:${JSON.stringify([
    step('pending-synthetic', '🔧', '대기 종료', 6),
  ])}}}))`);
  await waitFor(`document.querySelectorAll('.hps-tool-log-line, .hps-tool-group').length === 0`, 'the completed wait to disappear');
}

try {
  for (const test of [test_tux_chat_16_legacy_tool_history_keeps_work_and_failures_visible,
    test_tc_1087_open_shell_steps_keep_both_copy_actions_visible_without_hover_or_focus,
    test_tc_0817_grouped_composer_and_command_copy_keep_fixed_sizes]) {
    await test();
    console.log(`${test.name}: PASS`);
  }
} finally { await b.close(); }
