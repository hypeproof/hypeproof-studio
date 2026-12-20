// #2149: real classroom ChatPanel, shipped CSS, pointer states and host message boundary.
// Run: node test/lesson-panel-buttons-contrast-computed.smoke.mjs
// FOCUS_REQUIRE_BROWSER=1 makes a missing browser a failure on the verification host.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chatConfig, chatPanelProps } from './sx-screen-fixtures.mjs';
import { THEMES, KIND_CLASS } from './lib/vscode-default-themes.mjs';
import { findChromium, launch } from './lib/headless-chromium.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const props = chatPanelProps();
const callbacks = Object.entries(props).filter(([, v]) => typeof v === 'function').map(([k]) => `${k}:()=>{}`).join(',');
const data = Object.fromEntries(Object.entries(props).filter(([, v]) => typeof v !== 'function'));
delete data.messages; delete data.config;
const config = chatConfig();
config.activity = { ...config.activity, id: 'contrast-class', name: '예시 수업' };
config.profile = { ...config.profile, display_name: '예시 수업', lesson: {
  course_id: 'contrast-example', version: 'example-1', sha256: 'f'.repeat(64), content: {
    schema: 'hps-session-design/1', title: '예시 수업', audience: '테스트 학습자', duration_minutes: 30,
    objective: '예시 화면을 확인한다',
    steps: [
      { id: 'prepare', title: '준비', instructions: '예시 화면을 연다', acceptance: '화면이 열린다', ui: 'canvas_editor' },
      { id: 'criterion', title: '확인 기준', instructions: '확인할 조건을 적는다', acceptance: '조건을 한 줄 적는다', ui: 'criterion_form', evidence: 'criterion' },
      { id: 'review', title: '다시 확인', instructions: '조건을 확인한다', acceptance: '조건과 일치한다', ui: 'canvas_preview' },
    ],
  },
} };
const assets = await build({ entryPoints: [`${root}/webview-ui/src/main.tsx`], bundle: true, write: false, outdir: 'out', loader: { '.svg': 'dataurl' }, logLevel: 'silent' });
const css = assets.outputFiles.find((f) => f.path.endsWith('.css')).text;
const js = (await build({ stdin: { contents: `import React from 'react';import{createRoot}from'react-dom/client';import{ChatPanel}from'./src/ChatPanel';
const root=createRoot(document.getElementById('root'));window.unmount=()=>root.unmount();
window.mount=()=>root.render(<ChatPanel {...${JSON.stringify(data)}} {...{${callbacks}}} config={${JSON.stringify(config)}} messages={[]}/>);`, resolveDir: root + '/webview-ui', loader: 'tsx' }, bundle: true, write: false, outdir: 'fixture-assets', format: 'iife', platform: 'browser', loader: { '.svg': 'dataurl' }, logLevel: 'silent' })).outputFiles.find((f) => f.path.endsWith('.js')).text;

const DONE = 'button.hps-lesson-done';
const SAVE = '[data-surface="criterion_form"] button[type="submit"]';
const FIELD = '[data-surface="criterion_form"] textarea';
const WRITTEN = '예시 버튼이 첫 화면에 보인다';
const SAVED = '저장했던 예시 기준이 보인다';
const HP_LIGHT = { kind: 'light', ...JSON.parse(readFileSync(`${root}/media/hypeproof-light-theme.json`, 'utf8')).colors };
const { foreground: _foreground, descriptionForeground: _description, ...NO_FOREGROUND } = THEMES['Light+'];
const lightScenarios = [
  ...['Light+', 'Light Modern', '2026 Light', 'HC Light'].map((name) => ({ name, theme: THEMES[name] })),
  { name: 'Studio Light', theme: HP_LIGHT },
  { name: 'Light+ without foreground', theme: NO_FOREGROUND },
  { name: 'bare light', theme: { kind: 'light' } },
];
const retainedScenarios = [
  ...['Dark+', 'Dark Modern', '2026 Dark', 'HC Dark'].map((name) => ({ name, theme: THEMES[name] })),
  { name: 'bare dark', theme: { kind: 'dark' } },
  { name: 'forced light', theme: THEMES['Light+'], forced: true },
  { name: 'forced dark', theme: THEMES['Dark+'], forced: true },
];

// Frozen pre-fix button paint rules from 43489be61951 styles.css:1800–1838.
// Render these on the SAME real screen to obtain a before-fix computed baseline per theme/state,
// instead of accepting an arbitrary 7:1 floor that could hide a regression from a higher ratio.
// !important isolates the reference paint from later component overrides; system forced-colors
// still applies normally. No reference rule disables forced-color adjustment.
const baselineCSS = `
${DONE}, ${SAVE} { color: var(--hp-text-primary-default) !important; background: transparent !important; opacity: 1 !important; }
${DONE}:hover:not(:disabled), ${SAVE}:hover:not(:disabled) { background: var(--hp-bg-control-hover) !important; }
${DONE}:active:not(:disabled), ${SAVE}:active:not(:disabled) { background: var(--hp-bg-control-pressed) !important; }
`;

// Run in Chromium. Compose the actual computed backgrounds, including uniform state-layer
// gradients and opacity. Canvas resolves rgb(), color(srgb …), and system colours; no guessed
// 8%/14% layer is substituted for the gradient that the cascade actually paints.
function measureButton(selector) {
  const button = document.querySelector(selector);
  if (!button) throw Error(`missing ${selector}`);
  const rect = button.getBoundingClientRect();
  if (!rect.width || !rect.height) throw Error(`not visible: ${selector}`);
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgba = (color) => {
    if (!CSS.supports('color', color)) throw Error(`unsupported colour ${color}`);
    ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const over = (top, below) => {
    const alpha = top[3] + below[3] * (1 - top[3]);
    return alpha ? [...top.slice(0, 3).map((v, i) => (v * top[3] + below[i] * below[3] * (1 - top[3])) / alpha), alpha] : [0, 0, 0, 0];
  };
  const nodes = []; for (let el = button; el; el = el.parentElement) nodes.push(el);
  let bg = [0, 0, 0, 0], ink = rgba(getComputedStyle(button).color);
  const paints = [];
  for (const el of nodes) {
    const style = getComputedStyle(el);
    let fill = rgba(style.backgroundColor);
    if (style.backgroundImage !== 'none') {
      const stops = style.backgroundImage.match(/(?:rgba?|color)\([^)]*\)/g) ?? [];
      if (!style.backgroundImage.startsWith('linear-gradient(') || stops.length !== 2 || stops[0] !== stops[1]) {
        throw Error(`unsupported nonuniform background: ${style.backgroundImage}`);
      }
      fill = over(rgba(stops[0]), fill);
    }
    bg = over(bg, fill); ink = over(ink, fill);
    const opacity = Number(style.opacity); bg[3] *= opacity; ink[3] *= opacity;
    paints.push({ fill, image: style.backgroundImage, opacity });
  }
  // Explicitly resolve the browser canvas in forced colours too (black for the dark palette).
  const canvas = rgba('Canvas'); bg = over(bg, canvas); ink = over(ink, canvas);
  const luminance = (c) => c.slice(0, 3).map((v) => v / 255).map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0);
  const [hi, lo] = [luminance(ink), luminance(bg)].sort((a, b) => b - a);
  const cs = getComputedStyle(button);
  const probe = (name, property) => {
    const el = document.createElement('span');
    el.style.setProperty(property, `var(${name})`);
    button.appendChild(el);
    const value = getComputedStyle(el).getPropertyValue(property);
    el.remove(); return value;
  };
  return {
    text: button.textContent, disabled: button.disabled, pressed: button.getAttribute('aria-pressed'),
    color: cs.color, background: cs.backgroundColor, image: cs.backgroundImage,
    bg, ink, paints, contrast: (hi + 0.05) / (lo + 0.05),
    texts: ['--hp-text-primary-default', '--hp-text-paper-default'].map((name) => probe(name, 'color')),
    fills: ['--hp-bg-app-default', '--hp-bg-paper-default'].map((name) => probe(name, 'background-color')),
  };
}

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER === '1') throw Error('Chromium required');
  console.log('NOT RUN: lesson-panel-buttons-contrast-computed (Chromium unavailable)'); process.exit(0);
}
const browser = await launch(bin);
const waitFor = async (expression, label) => {
  for (const deadline = Date.now() + 10000; ;) {
    if (await browser.evaluate(`!!(${expression})`)) return;
    if (Date.now() > deadline) throw Error(`timed out: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};
const settle = () => browser.send('Runtime.evaluate', { expression: 'new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))', awaitPromise: true });
const read = (selector) => browser.evaluate(`(${measureButton.toString()})(${JSON.stringify(selector)})`);
const moveAway = async () => { await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 }); await settle(); };
async function pointAt(selector) {
  const point = await browser.evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});el.scrollIntoView({block:'center'});const r=el.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);
  await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
  await settle(); return point;
}
async function click(selector) {
  const point = await pointAt(selector);
  await browser.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
  await browser.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
  await settle();
}
async function snapshot(selector, baseline) {
  const current = await read(selector);
  if (baseline) {
    await browser.evaluate("document.getElementById('before-fix').disabled=false");
    await settle(); current.before = await read(selector);
    await browser.evaluate("document.getElementById('before-fix').disabled=true");
    await settle();
  }
  return current;
}
async function pressAndMeasure(selector, baseline = false) {
  await moveAway();
  const rest = await snapshot(selector, baseline);
  const point = await pointAt(selector);
  const hover = await snapshot(selector, baseline);
  await browser.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
  await settle();
  const pressed = await snapshot(selector, baseline);
  await browser.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
  await settle();
  return { rest, hover, pressed };
}
async function typeCriterion(value) {
  await click(FIELD);
  await browser.evaluate(`document.querySelector(${JSON.stringify(FIELD)}).select()`);
  if (value) await browser.send('Input.insertText', { text: value });
  else {
    await browser.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
    await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
  }
  await waitFor(`document.querySelector(${JSON.stringify(FIELD)}).value===${JSON.stringify(value)} && document.querySelector(${JSON.stringify(SAVE)}).disabled===${!value.trim()}`, 'criterion input state');
  await moveAway();
}
async function hostWork(text, savedAt = 1) {
  const message = { type: 'lessonWorkState', sha256: config.profile.lesson.sha256, work: { criterion: { kind: 'criterion', text, savedAt } } };
  await browser.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:${JSON.stringify(message)}}))`);
  await waitFor(`document.querySelector(${JSON.stringify(FIELD)}).value===${JSON.stringify(text)} && document.querySelector('[data-saved-work="criterion"]')?.textContent.includes(${JSON.stringify(text)})`, 'host saved criterion display');
  await moveAway();
}
async function open(sc, width) {
  const vars = Object.entries(sc.theme).filter(([k, v]) => typeof v === 'string' && !['kind', 'file'].includes(k)).map(([k, v]) => `--vscode-${k.replaceAll('.', '-')}:${v}`).join(';');
  const dark = ['dark', 'hcDark'].includes(sc.theme.kind);
  await browser.evaluate('window.unmount?.()');
  await browser.load(`<html lang="ko" style="${vars}"><head><style>${css}</style><style>html,body,#root{height:100%}</style><style id="before-fix">${baselineCSS}</style></head><body class="${KIND_CLASS[sc.theme.kind]}"><div id="root"></div><script>document.getElementById('before-fix').disabled=true;window.posted=[];window.acquireVsCodeApi=()=>({postMessage:m=>posted.push(m),getState:()=>({}),setState:()=>{}});</script><script>${js}</script></body></html>`, { width, height: 800, dark, forcedColors: !!sc.forced });
  await browser.evaluate('mount()');
  await waitFor(`document.querySelector('[data-step-id="criterion"]') && posted.some(m=>m.type==='lessonFocus')`, 'classroom lesson');
  await click('[data-step-id="criterion"]');
  await waitFor(`posted.some(m=>m.type==='lessonFocus' && m.stepId==='criterion') && document.querySelector(${JSON.stringify(FIELD)})`, 'selected criterion step');
  const toggle = '[data-block-card] [data-block-toggle][aria-expanded="false"]';
  await waitFor(`document.querySelector(${JSON.stringify(toggle)})`, 'closed material card');
  await click(toggle);
  await waitFor("document.querySelector('[data-block-toggle][aria-expanded=\"true\"]')", 'expanded material card');
  await waitFor(`document.querySelector(${JSON.stringify(SAVE)}).getBoundingClientRect().height>0`, 'open material card');
  await moveAway();
  assert.equal(await browser.evaluate("matchMedia('(forced-colors:active)').matches"), !!sc.forced);
}
const label = (sc, width) => `${sc.name} ${width}x800`;
function readable(m, where) {
  assert.ok(m.contrast >= 4.5, `${where}: ${m.color} on ${JSON.stringify(m.bg)} = ${m.contrast.toFixed(3)}:1`);
}
function readableStates(states, where) {
  for (const [state, m] of Object.entries(states)) readable(m, `${where} ${state}`);
  assert.equal(states.hover.background, states.rest.background, `${where}: hover retains the base fill`);
  assert.equal(states.pressed.background, states.rest.background, `${where}: pressed retains the base fill`);
  assert.notDeepEqual(states.hover.bg, states.rest.bg, `${where}: hover layer must paint`);
  assert.notDeepEqual(states.pressed.bg, states.hover.bg, `${where}: pressed layer must differ from hover`);
}
async function lastPost(type) { return browser.evaluate(`posted.filter(p=>p.type===${JSON.stringify(type)}).at(-1)`); }
async function submitted() {
  await waitFor(`document.querySelector(${JSON.stringify(DONE)}).disabled`, 'submitted lesson button');
  const m = await read(DONE);
  assert.equal(m.text, '마쳤다고 표시함 · 강사 확인 전');
  assert.equal(m.disabled, true); assert.equal(m.pressed, 'true');
  assert.deepEqual(await lastPost('lessonStep'), { type: 'lessonStep', stepId: 'criterion', status: 'submitted' });
  return m;
}

async function test_tc_0993_light_lesson_done_contrast_in_pointer_states() {
  for (const sc of lightScenarios) for (const width of [800, 1420]) {
    await open(sc, width);
    const states = await pressAndMeasure(DONE);
    assert.equal(states.rest.text, '이 단계를 마쳤어요'); assert.equal(states.rest.disabled, false);
    readableStates(states, label(sc, width));
    await submitted();
  }
}
async function test_tc_0994_criterion_save_input_retry_and_existing_data_contrast() {
  for (const sc of lightScenarios) for (const width of [800, 1420]) {
    await open(sc, width);
    assert.equal((await read(SAVE)).disabled, true);
    await click(SAVE);
    assert.equal(await lastPost('lessonWork'), undefined, 'empty input cannot save');
    await typeCriterion(WRITTEN);
    const states = await pressAndMeasure(SAVE);
    assert.equal(states.rest.text, '기준 저장'); assert.equal(states.rest.disabled, false);
    readableStates(states, label(sc, width));
    assert.deepEqual(await lastPost('lessonWork'), { type: 'lessonWork', stepId: 'criterion', kind: 'criterion', text: WRITTEN });
    await hostWork(WRITTEN);
    readable(await read(SAVE), `${label(sc, width)} saved response`);
    await typeCriterion('');
    assert.equal((await read(SAVE)).disabled, true);
    const count = await browser.evaluate("posted.filter(p=>p.type==='lessonWork').length");
    await click(SAVE);
    assert.equal(await browser.evaluate("posted.filter(p=>p.type==='lessonWork').length"), count);
    await typeCriterion(SAVED);
    readableStates(await pressAndMeasure(SAVE), `${label(sc, width)} re-entered input`);
    assert.equal((await lastPost('lessonWork')).text, SAVED);
    await hostWork(SAVED, 2);
    // Leave the step, reopen the classroom, select its material again, and receive existing data.
    await click('[data-step-id="review"]');
    await waitFor("posted.some(m=>m.type==='lessonFocus' && m.stepId==='review')", 'leave criterion step');
    await open(sc, width);
    await hostWork(SAVED, 2);
    assert.equal((await read(SAVE)).disabled, false);
    readableStates(await pressAndMeasure(SAVE), `${label(sc, width)} existing saved criterion`);
    assert.equal((await lastPost('lessonWork')).text, SAVED);
  }
}
async function test_tc_0995_rendered_colors_follow_existing_theme_tokens() {
  for (const sc of lightScenarios) {
    await open(sc, 1420); await typeCriterion(WRITTEN);
    for (const selector of [DONE, SAVE]) {
      const m = await read(selector);
      assert.ok(m.texts.includes(m.color), `${sc.name}: text resolves to an existing text role`);
      assert.ok(m.fills.includes(m.background), `${sc.name}: fill resolves to an existing surface role`);
    }
    // Changing token inputs must change the rendered buttons: equality with a literal of the
    // same default colour is insufficient. Both host variables and absent-host fallback roles.
    const changes = sc.theme.foreground
      ? { '--vscode-foreground': '#253141', '--vscode-editor-background': '#f6f5f1' }
      : { '--hp-text-paper-default': '#253141', ...(sc.theme['editor.background'] ? { '--vscode-editor-background': '#f6f5f1' } : { '--hp-bg-paper-default': '#f6f5f1' }) };
    await browser.evaluate(`Object.entries(${JSON.stringify(changes)}).forEach(([k,v])=>document.documentElement.style.setProperty(k,v))`);
    for (const selector of [DONE, SAVE]) {
      const m = await read(selector);
      assert.equal(m.color, 'rgb(37, 49, 65)'); assert.equal(m.background, 'rgb(246, 245, 241)');
      assert.ok(m.texts.includes(m.color)); assert.ok(m.fills.includes(m.background)); readable(m, sc.name);
    }
    await pressAndMeasure(DONE);
    const m = await submitted();
    assert.equal(m.color, 'rgb(37, 49, 65)'); assert.equal(m.background, 'rgb(246, 245, 241)');
  }
}
async function test_tc_0996_dark_and_forced_colors_do_not_lose_pre_fix_contrast() {
  for (const sc of retainedScenarios) for (const width of [800, 1420]) {
    await open(sc, width); await typeCriterion(WRITTEN);
    for (const selector of [SAVE, DONE]) {
      const states = await pressAndMeasure(selector, true);
      for (const [state, m] of Object.entries(states)) {
        assert.ok(m.before.contrast >= 4.5, `${label(sc, width)} ${selector} ${state}: valid reference contrast`);
        assert.ok(m.contrast + 1e-6 >= m.before.contrast, `${label(sc, width)} ${selector} ${state}: ${m.contrast} below pre-fix ${m.before.contrast}`);
      }
    }
    await submitted();
    const m = await snapshot(DONE, true);
    assert.ok(m.contrast + 1e-6 >= m.before.contrast, `${label(sc, width)}: submitted contrast regression`);
  }
}
async function test_tc_0997_submitted_disabled_label_keeps_light_contrast() {
  for (const sc of lightScenarios) for (const width of [800, 1420]) {
    await open(sc, width); await typeCriterion(WRITTEN);
    await click(SAVE); await hostWork(WRITTEN);
    await click(DONE);
    readable(await submitted(), label(sc, width));
    const count = await browser.evaluate("posted.filter(p=>p.type==='lessonStep' && p.status==='submitted').length");
    await click(DONE);
    assert.equal(await browser.evaluate("posted.filter(p=>p.type==='lessonStep' && p.status==='submitted').length"), count, 'disabled submission cannot send twice');
  }
}

try {
  const tests = [test_tc_0993_light_lesson_done_contrast_in_pointer_states, test_tc_0994_criterion_save_input_retry_and_existing_data_contrast, test_tc_0995_rendered_colors_follow_existing_theme_tokens, test_tc_0996_dark_and_forced_colors_do_not_lose_pre_fix_contrast, test_tc_0997_submitted_disabled_label_keeps_light_contrast];
  const failures = [];
  for (const test of tests) {
    try { await test(); console.log(`PASS ${test.name}`); }
    catch (error) { failures.push(error); console.error(`FAIL ${test.name}: ${error.stack}`); }
  }
  if (failures.length) throw new AggregateError(failures, 'lesson-panel button contrast failures');
} finally { await browser.close(); }
