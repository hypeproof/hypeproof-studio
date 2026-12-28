// #2149 — the classroom lesson panel's two quiet buttons, 이 단계를 마쳤어요 (.hp-cta-quiet.hps-lesson-done) and 기준 저장
// (.hp-cta-quiet in the criterion form), measured on the CASCADE: the real ChatPanel with the shipped stylesheet in headless
// Chromium, classroom seat, 800 and 1420 px. The student opens the 자료 card, writes one line in the criterion box (기준 저장 turns
// on), presses it (the host is asked), then presses 이 단계를 마쳤어요 (lessonStep submitted is posted and the button turns into the
// disabled 마쳤다고 표시함 · 강사 확인 전). Light themes (the host's variables, the shipped HypeProof Studio Light, a light host that
// injects no --vscode-foreground, and a bare light body) need 4.5:1 text at rest, on hover and pressed, from existing tokens only;
// the hover and pressed fills are the currentColor layer, never a host colour; dark and forced colors keep their contrast.
// Fails under FOCUS_REQUIRE_BROWSER=1 without a browser; prints NOT RUN otherwise.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { chatConfig, chatPanelProps, weekFixture } from './sx-screen-fixtures.mjs';
import { THEMES } from './lib/vscode-default-themes.mjs';
import { findChromium, launch } from './lib/headless-chromium.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const props = chatPanelProps({});
const callbacks = Object.entries(props).filter(([, v]) => typeof v === 'function').map(([k]) => `${k}:()=>{}`).join(',');
const data = Object.fromEntries(Object.entries(props).filter(([, v]) => typeof v !== 'function'));
delete data.messages; delete data.config;
const asset = await build({ entryPoints: [`${root}/webview-ui/src/main.tsx`], bundle: true, write: false, outdir: 'out', loader: { '.svg': 'dataurl' }, logLevel: 'silent' });
const css = asset.outputFiles.find((f) => f.path.endsWith('.css')).text;
const js = (await build({ stdin: { contents: `import React from 'react';import{createRoot}from'react-dom/client';import{ChatPanel}from'./src/ChatPanel';
const root=createRoot(document.getElementById('root'));
window.mount=(config)=>root.render(<ChatPanel {...${JSON.stringify(data)}} {...{${callbacks}}} config={config} messages={[]}/>);`, resolveDir: root + '/webview-ui', loader: 'tsx' }, bundle: true, write: false, outdir: 'fixture-assets', format: 'iife', platform: 'browser', loader: { '.svg': 'dataurl' }, logLevel: 'silent' })).outputFiles.find((f) => f.path.endsWith('.js')).text;

const content = weekFixture(3); // the first step's block is criterion_form
const base = chatConfig(3);
const config = { ...base, profile: { ...base.profile, lesson: { ...base.profile.lesson, content } } };

const bin = findChromium();
if (!bin) { if (process.env.FOCUS_REQUIRE_BROWSER === '1') throw Error('Chromium required'); console.log('NOT RUN: lesson-panel-buttons-contrast browser unavailable'); process.exit(0); }
const browser = await launch(bin);
const waitFor = async (expr, what, ms = 5000) => {
  const end = Date.now() + ms;
  for (;;) { if (await browser.evaluate(`!!(${expr})`)) return; if (Date.now() > end) throw Error(`timed out waiting for ${what}`); await new Promise((r) => setTimeout(r, 16)); }
};

// Computed colours of one button and of what is painted behind it.
const MEASURE = (sel) => `(()=>{const p=s=>{const m=s&&s.match(/rgba?\\(([^)]+)\\)/);if(!m)return null;const v=m[1].split(/[ ,/]+/).filter(Boolean).map(Number);return {r:v[0],g:v[1],b:v[2],a:v.length>3?v[3]:1}};
  const over=(top,under)=>({r:top.r*top.a+under.r*(1-top.a),g:top.g*top.a+under.g*(1-top.a),b:top.b*top.a+under.b*(1-top.a),a:1});
  const btn=document.querySelector(${JSON.stringify(sel)});if(!btn)return null;
  let bg={r:255,g:255,b:255,a:1};const chain=[];for(let n=btn;n;n=n.parentElement)chain.push(n);
  for(const n of chain.reverse()){const c=p(getComputedStyle(n).backgroundColor);if(c&&c.a>0)bg=over(c,bg);}
  const cs=getComputedStyle(btn),fg=p(cs.color);
  let opacity=1;for(const n of chain)opacity*=parseFloat(getComputedStyle(n).opacity);
  fg.a*=opacity;
  const probe=document.createElement('i');probe.style.cssText='background-color:var(--vscode-editor-background,transparent)';document.body.appendChild(probe);const editor=getComputedStyle(probe).backgroundColor;probe.remove();
  const r=btn.getBoundingClientRect();
  return {text:btn.textContent,disabled:btn.disabled,pressed:btn.getAttribute('aria-pressed'),color:cs.color,background:cs.backgroundColor,bgImage:cs.backgroundImage,editor,fg,bg,w:r.width,h:r.height};})()`;

const lum = ({ r, g, b }) => { const f = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
const ratio = (m) => {
  // Hover and pressed lay the currentColor layer (m.layer) as an image over the button's own fill.
  const under = m.layer && m.bgImage.includes('gradient') ? { r: m.fg.r * m.layer + m.bg.r * (1 - m.layer), g: m.fg.g * m.layer + m.bg.g * (1 - m.layer), b: m.fg.b * m.layer + m.bg.b * (1 - m.layer), a: 1 } : m.bg;
  const top = { ...m.fg, r: m.fg.r * m.fg.a + under.r * (1 - m.fg.a), g: m.fg.g * m.fg.a + under.g * (1 - m.fg.a), b: m.fg.b * m.fg.a + under.b * (1 - m.fg.a) };
  const [a, b] = [lum(top), lum(under)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
};

const DONE = 'button.hps-lesson-done';
const SAVE = '[data-surface="criterion_form"] button[type=submit]';
const typeInto = (sel, value) => `(()=>{const el=document.querySelector(${JSON.stringify(sel)});Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}))})()`;

const scenarios = [
  { name: 'Light+', theme: 'Light+', light: true },
  { name: 'Light Modern', theme: 'Light Modern', light: true },
  { name: '2026 Light', theme: '2026 Light', light: true },
  { name: 'HypeProof Studio Light', theme: 'HP Light', light: true },
  { name: 'Light+ without --vscode-foreground', theme: 'Light+ without foreground', light: true },
  { name: 'bare light (no host variables)', theme: null, light: true },
  { name: 'Dark+', theme: 'Dark+', light: false },
  { name: 'bare dark (no host variables)', theme: null, light: false },
  { name: 'Light+ forced colors', theme: 'Light+', light: true, forced: true },
  { name: 'Dark+ forced colors', theme: 'Dark+', light: false, forced: true },
];
const HP_LIGHT = { kind: 'light', ...JSON.parse(readFileSync(`${root}/media/hypeproof-light-theme.json`, 'utf8')).colors };
const { foreground: _f, descriptionForeground: _d, ...LIGHT_NO_FOREGROUND } = THEMES['Light+'];
const themeOf = (name) => (name === 'HP Light' ? HP_LIGHT : name === 'Light+ without foreground' ? LIGHT_NO_FOREGROUND : THEMES[name]);
const measured = [];
// The student's pointer: move onto the button (hover), press it (pressed), release it (the click).
const press = async (sel) => {
  const { x, y } = await browser.evaluate(`(()=>{const b=document.querySelector(${JSON.stringify(sel)});b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);
  await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  const hover = { ...(await browser.evaluate(MEASURE(sel))), layer: 0.08 };
  await browser.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  const pressed = { ...(await browser.evaluate(MEASURE(sel))), layer: 0.14 };
  await browser.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  return [hover, pressed];
};
const run = async (sc, width) => {
  const vars = sc.theme ? Object.entries(themeOf(sc.theme)).filter(([k, v]) => typeof v === 'string' && !['kind', 'file'].includes(k)).map(([k, v]) => `--vscode-${k.replaceAll('.', '-')}:${v}`).join(';') : '';
  await browser.load(`<html lang="ko" style="${vars}"><style>${css}</style><style>html,body,#root{height:100%}</style><body class="${sc.light ? 'vscode-light' : 'vscode-dark'}" style="margin:0"><div id="root"></div><script>window.posted=[];window.acquireVsCodeApi=()=>({postMessage:m=>posted.push(m),getState:()=>({}),setState:()=>{}});</script><script>${js}</script></body></html>`, { width, height: 1100, dark: !sc.light });
  await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: sc.light ? 'light' : 'dark' }, ...(sc.forced ? [{ name: 'forced-colors', value: 'active' }] : [])] });
  await browser.evaluate(`mount(${JSON.stringify(config)})`);
  await waitFor(`document.querySelector(${JSON.stringify(SAVE)}) || document.querySelector('[data-block-card] [data-block-toggle]')`, `${sc.name} lesson panel`);
  await browser.evaluate(`(()=>{const b=document.querySelector('[data-block-card] [data-block-toggle][aria-expanded="false"]');if(b)b.click()})()`);
  await waitFor(`document.querySelector(${JSON.stringify(SAVE)})`, `${sc.name} criterion form`);
  const out = { sc, width };
  await browser.evaluate(typeInto('[data-surface="criterion_form"] textarea', '예약 버튼이 첫 화면에 보인다'));
  await waitFor(`!document.querySelector(${JSON.stringify(SAVE)}).disabled`, `${sc.name} 기준 저장 enabled`);
  await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
  out.save = await browser.evaluate(MEASURE(SAVE));
  [out.saveHover, out.savePressed] = await press(SAVE);
  out.savePost = await browser.evaluate(`posted.filter(p=>p.type==='lessonWork').at(-1)`);
  await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
  out.done = await browser.evaluate(MEASURE(DONE));
  [out.doneHover, out.donePressed] = await press(DONE);
  await waitFor(`document.querySelector(${JSON.stringify(DONE)}).disabled`, `${sc.name} submitted state`);
  out.donePost = await browser.evaluate(`posted.filter(p=>p.type==='lessonStep').at(-1)`);
  out.submitted = await browser.evaluate(MEASURE(DONE));
  measured.push(out);
};

const label = (o) => `${o.sc.name} ${o.width}`;
const lightOnly = () => measured.filter((o) => o.sc.light && !o.sc.forced);

// TC-1327
function test_tc_1327_light_theme_lesson_buttons_have_4_5_contrast_at_rest_hover_and_pressed() {
  assert.ok(lightOnly().length === 12, 'every light cell was measured');
  for (const o of lightOnly()) {
    assert.deepEqual({ text: o.done.text, disabled: o.done.disabled }, { text: '이 단계를 마쳤어요', disabled: false }, `${label(o)}: the enabled button`);
    assert.deepEqual({ text: o.save.text, disabled: o.save.disabled }, { text: '기준 저장', disabled: false }, `${label(o)}: written box enables 기준 저장`);
    for (const [what, m] of [['이 단계를 마쳤어요', o.done], ['이 단계를 마쳤어요 hover', o.doneHover], ['이 단계를 마쳤어요 pressed', o.donePressed], ['기준 저장', o.save], ['기준 저장 hover', o.saveHover], ['기준 저장 pressed', o.savePressed]]) {
      assert.ok(ratio(m) >= 4.5, `${label(o)} ${what}: ${m.color} on ${m.bg.r | 0},${m.bg.g | 0},${m.bg.b | 0} = ${ratio(m).toFixed(2)} (need 4.5)`);
    }
    assert.deepEqual({ kind: o.savePost.kind, text: o.savePost.text }, { kind: 'criterion', text: '예약 버튼이 첫 화면에 보인다' }, `${label(o)}: pressing 기준 저장 asks the host`);
    assert.deepEqual({ type: o.donePost.type, status: o.donePost.status }, { type: 'lessonStep', status: 'submitted' }, `${label(o)}: pressing it posts the step as submitted`);
  }
}
// TC-1328
function test_tc_1328_light_theme_lesson_done_hover_and_pressed_fill_is_the_text_layer() {
  for (const o of lightOnly()) for (const [what, m] of [['hover', o.doneHover], ['pressed', o.donePressed]]) {
    assert.match(m.bgImage, /gradient/, `${label(o)} ${what}: the fill is the currentColor layer`);
    assert.notEqual(m.bgImage, o.done.bgImage, `${label(o)} ${what}: the fill differs from rest`);
    assert.ok(!m.bgImage.includes(m.editor), `${label(o)} ${what}: the layer is not the host's editor colour (${m.editor})`);
    assert.equal(m.color, o.done.color, `${label(o)} ${what}: the layer takes the text colour, so the text colour does not move`);
  }
}
// TC-1329
function test_tc_1329_light_theme_criterion_submit_hover_shows_the_hover_fill() {
  for (const o of lightOnly()) {
    assert.equal(o.save.bgImage, 'none', `${label(o)}: 기준 저장 at rest has no layer`);
    assert.match(o.saveHover.bgImage, /gradient/, `${label(o)}: hovering 기준 저장 shows the hover fill`);
    assert.match(o.savePressed.bgImage, /gradient/, `${label(o)}: pressing 기준 저장 shows the pressed fill`);
    assert.notEqual(o.saveHover.bgImage, o.savePressed.bgImage, `${label(o)}: pressed is a stronger layer than hover`);
  }
}
// TC-1330
function test_tc_1330_submitted_button_dark_and_forced_colors_keep_their_contrast() {
  assert.ok(measured.length === 20, 'every cell was measured');
  for (const o of measured.filter((c) => c.sc.light && c.sc.forced)) {
    assert.deepEqual({ text: o.submitted.text, disabled: o.submitted.disabled }, { text: '마쳤다고 표시함 · 강사 확인 전', disabled: true }, `${label(o)}: submitted state`);
    assert.ok(ratio(o.submitted) >= 4.5, `${label(o)} forced light submitted: ${o.submitted.color} on ${o.submitted.bg.r | 0},${o.submitted.bg.g | 0},${o.submitted.bg.b | 0} = ${ratio(o.submitted).toFixed(2)}`);
  }
  for (const o of lightOnly()) assert.ok(ratio(o.submitted) >= 4.5, `${label(o)} light submitted = ${ratio(o.submitted).toFixed(2)}`);
  for (const o of measured.filter((c) => !c.sc.light)) for (const [what, m] of [['이 단계를 마쳤어요', o.done], ['기준 저장', o.save], ['마쳤다고 표시함', o.submitted]]) {
    const floor = o.sc.forced ? 4.5 : 7;
    assert.ok(ratio(m) >= floor, `${label(o)} ${what} = ${ratio(m).toFixed(2)} (keep ${floor})`);
  }
}

try {
  for (const sc of scenarios) for (const width of [800, 1420]) await run(sc, width);
  for (const t of [test_tc_1327_light_theme_lesson_buttons_have_4_5_contrast_at_rest_hover_and_pressed, test_tc_1328_light_theme_lesson_done_hover_and_pressed_fill_is_the_text_layer, test_tc_1329_light_theme_criterion_submit_hover_shows_the_hover_fill, test_tc_1330_submitted_button_dark_and_forced_colors_keep_their_contrast]) { t(); console.log(`PASS ${t.name}`); }
} finally { await browser.close(); }
