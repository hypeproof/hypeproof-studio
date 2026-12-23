// #2149 — the classroom lesson panel's two quiet buttons, 이 단계를 마쳤어요 (.hp-cta-quiet.hps-lesson-done) and 기준 저장
// (.hp-cta-quiet in the criterion form), measured on the CASCADE: the real ChatPanel with the shipped stylesheet in headless
// Chromium, classroom seat, 800 and 1420 px. The student opens the 자료 card, writes one line in the criterion box (기준 저장 turns
// on), presses it (the host is asked), then presses 이 단계를 마쳤어요 (lessonStep submitted is posted and the button turns into the
// disabled 마쳤다고 표시함 · 강사 확인 전). Light themes (with the host's variables, the shipped HypeProof Studio Light, a light
// host that injects no --vscode-foreground, and a light body with no host variable at all) need 4.5:1 text against what is painted
// behind it, from existing tokens only; hover and pressed paint no host colour; dark and forced colors keep their contrast.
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

// Computed colours of one button, the host's editor background resolved in the same page, and every text/background token.
const MEASURE = (sel) => `(()=>{const p=s=>{const m=s&&s.match(/rgba?\\(([^)]+)\\)/);if(!m)return null;const v=m[1].split(/[ ,/]+/).filter(Boolean).map(Number);return {r:v[0],g:v[1],b:v[2],a:v.length>3?v[3]:1}};
  const over=(top,under)=>({r:top.r*top.a+under.r*(1-top.a),g:top.g*top.a+under.g*(1-top.a),b:top.b*top.a+under.b*(1-top.a),a:1});
  const btn=document.querySelector(${JSON.stringify(sel)});if(!btn)return null;
  let bg={r:255,g:255,b:255,a:1};const chain=[];for(let n=btn;n;n=n.parentElement)chain.push(n);
  for(const n of chain.reverse()){const c=p(getComputedStyle(n).backgroundColor);if(c&&c.a>0)bg=over(c,bg);}
  const cs=getComputedStyle(btn),fg=p(cs.color);
  let opacity=1;const images=[];for(const n of chain){const s=getComputedStyle(n);opacity*=parseFloat(s.opacity);if(s.backgroundImage!=='none')images.push(n.className+': '+s.backgroundImage.slice(0,80))}
  fg.a*=opacity;
  const paints=chain.map(n=>({n:(n.localName+'.'+n.className).slice(0,50),c:getComputedStyle(n).backgroundColor})).filter(x=>x.c!=='rgba(0, 0, 0, 0)');
  const probe=(prop,name)=>{const d=document.createElement('i');d.style.cssText=prop+':var('+name+')';document.body.appendChild(d);const v=getComputedStyle(d)[prop==='color'?'color':'backgroundColor'];d.remove();return v};
  const names=[...new Set([...document.styleSheets].flatMap(s=>[...s.cssRules]).flatMap(r=>r.style?[...r.style].filter(k=>/^--hp-(text|bg)-/.test(k)):[]))];
  const tokens={};for(const n of names)tokens[n]=probe(n.startsWith('--hp-text')?'color':'background-color',n);
  return {text:btn.textContent,disabled:btn.disabled,pressed:btn.getAttribute('aria-pressed'),color:cs.color,background:cs.backgroundColor,backgroundImage:cs.backgroundImage,host:probe('background-color','--vscode-editor-background'),opacity,images,paints,fg,bg,tokens};})()`;

const lum = ({ r, g, b }) => { const f = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
const ratio = (m) => {
  // Hover and pressed paint the state layer (currentColor at m.layer) as an image over the button's own fill.
  const under = m.layer && m.images.some((i) => i.includes('gradient')) ? { r: m.fg.r * m.layer + m.bg.r * (1 - m.layer), g: m.fg.g * m.layer + m.bg.g * (1 - m.layer), b: m.fg.b * m.layer + m.bg.b * (1 - m.layer), a: 1 } : m.bg;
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
  { name: 'HypeProof Studio Light (media/hypeproof-light-theme.json)', theme: 'HP Light', light: true },
  { name: 'Light+ without --vscode-foreground', theme: 'Light+ without foreground', light: true },
  { name: 'bare light (no host variables)', theme: null, light: true },
  { name: 'Dark+', theme: 'Dark+', light: false },
  { name: 'bare dark (no host variables)', theme: null, light: false },
  { name: 'Light+ forced colors', theme: 'Light+', light: true, forced: true },
  { name: 'Dark+ forced colors', theme: 'Dark+', light: false, forced: true },
  // The pre-fix cascade for the forced-light comparison: the same page, the body without the light class the fix keys on.
  { name: 'Light+ forced colors, pre-fix cascade', theme: 'Light+', light: true, forced: true, baseline: true },
];
const HP_LIGHT = { kind: 'light', ...JSON.parse(readFileSync(`${root}/media/hypeproof-light-theme.json`, 'utf8')).colors };
const { foreground: _f, descriptionForeground: _d, ...LIGHT_NO_FOREGROUND } = THEMES['Light+'];
const themeOf = (name) => (name === 'HP Light' ? HP_LIGHT : name === 'Light+ without foreground' ? LIGHT_NO_FOREGROUND : THEMES[name]);
const measured = [];
// The student's pointer: move onto the button (hover), press it (pressed), release it (the click). Measured at each step.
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
  const bodyClass = sc.baseline ? '' : sc.light ? 'vscode-light' : 'vscode-dark';
  await browser.load(`<html lang="ko" style="${vars}"><style>${css}</style><style>html,body,#root{height:100%}</style><body class="${bodyClass}" style="margin:0"><div id="root"></div><script>window.posted=[];window.acquireVsCodeApi=()=>({postMessage:m=>posted.push(m),getState:()=>({}),setState:()=>{}});</script><script>${js}</script></body></html>`, { width, height: 1100, dark: !sc.light });
  await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: sc.light ? 'light' : 'dark' }, ...(sc.forced ? [{ name: 'forced-colors', value: 'active' }] : [])] });
  await browser.evaluate(`mount(${JSON.stringify(config)})`);
  await waitFor(`document.querySelector(${JSON.stringify(SAVE)}) || document.querySelector('[data-block-card] [data-block-toggle]')`, `${sc.name} lesson panel`);
  await browser.evaluate(`(()=>{const b=document.querySelector('[data-block-card] [data-block-toggle][aria-expanded="false"]');if(b)b.click()})()`);
  await waitFor(`document.querySelector(${JSON.stringify(SAVE)})`, `${sc.name} criterion form`);
  const out = { sc, width, saveEmpty: await browser.evaluate(MEASURE(SAVE)) };
  // The form's 처음으로, a quiet button disabled while the box still holds its preset.
  out.reset = await browser.evaluate(`(()=>{const r=document.querySelector('[data-surface="criterion_form"] [data-block-reset]');return r&&{disabled:r.disabled,color:getComputedStyle(r).color,border:getComputedStyle(r).borderTopStyle}})()`);
  await browser.evaluate(typeInto('[data-surface="criterion_form"] textarea', '예약 버튼이 첫 화면에 보인다'));
  await waitFor(`!document.querySelector(${JSON.stringify(SAVE)}).disabled`, `${sc.name} 기준 저장 enabled`);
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
const where = (o, what, m) => `${label(o)} ${what}: ${m.color} (opacity ${m.opacity}) on ${m.bg.r | 0},${m.bg.g | 0},${m.bg.b | 0}${m.images.length ? ' over ' + m.images.join(' ; ') : ''} [paints top-down: ${m.paints.map((x) => x.n + '=' + x.c).join(' | ')}]`;
const lightOnly = () => measured.filter((o) => o.sc.light && !o.sc.forced);
const at = (name, width) => measured.find((o) => o.sc.name === name && o.width === width);
const need45 = (o, what, m) => assert.ok(ratio(m) >= 4.5, `${where(o, what, m)} = ${ratio(m).toFixed(2)} (need 4.5)`);

// TC-1253
function test_tc_1253_light_theme_lesson_buttons_have_4_5_contrast_from_existing_tokens() {
  assert.ok(lightOnly().some((o) => o.width === 1420), 'the 1420 px cells were measured');
  for (const o of lightOnly()) {
    assert.equal(o.saveEmpty.disabled, true, `${label(o)}: 기준 저장 starts disabled with an empty box`);
    assert.deepEqual({ text: o.done.text, disabled: o.done.disabled }, { text: '이 단계를 마쳤어요', disabled: false }, `${label(o)}: the enabled button`);
    assert.deepEqual({ text: o.save.text, disabled: o.save.disabled }, { text: '기준 저장', disabled: false }, `${label(o)}: a written box enables it`);
    need45(o, '이 단계를 마쳤어요', o.done);
    need45(o, '기준 저장', o.save);
    for (const [what, m] of [['이 단계를 마쳤어요', o.done], ['기준 저장', o.save], ['마쳤다고 표시함', o.submitted]]) {
      const texts = Object.entries(m.tokens).filter(([k]) => k.startsWith('--hp-text-')).map(([, v]) => v);
      const fills = Object.entries(m.tokens).filter(([k]) => k.startsWith('--hp-bg-')).map(([, v]) => v);
      assert.ok(texts.length > 3 && fills.length > 3, `${label(o)}: the token probe resolved colours`);
      assert.ok(texts.includes(m.color), `${label(o)} ${what}: colour ${m.color} is a --hp-text-* token value`);
      assert.ok(fills.includes(m.background), `${label(o)} ${what}: background ${m.background} is a --hp-bg-* token value`);
    }
    // The submitted, disabled state reads too.
    assert.deepEqual({ text: o.submitted.text, disabled: o.submitted.disabled, pressed: o.submitted.pressed }, { text: '마쳤다고 표시함 · 강사 확인 전', disabled: true, pressed: 'true' }, `${label(o)}: submitted state`);
    need45(o, '마쳤다고 표시함', o.submitted);
    // Only the enabled 기준 저장 takes the readable ink: the form's disabled 처음으로 stays muted and dashed.
    assert.equal(o.reset.disabled, true, `${label(o)}: 처음으로 is disabled with nothing to reset`);
    assert.notEqual(o.reset.color, o.save.color, `${label(o)}: the disabled 처음으로 does not take 기준 저장's colour`);
    assert.equal(o.reset.border, 'dashed', `${label(o)}: the disabled 처음으로 keeps its dashed edge`);
    assert.deepEqual({ kind: o.savePost.kind, text: o.savePost.text }, { kind: 'criterion', text: '예약 버튼이 첫 화면에 보인다' }, `${label(o)}: pressing 기준 저장 asks the host`);
  }
}
// TC-1254
function test_tc_1254_light_theme_lesson_done_hover_and_pressed_paint_no_host_colour_and_keep_4_5() {
  for (const o of lightOnly()) {
    for (const [what, m] of [['이 단계를 마쳤어요 hover', o.doneHover], ['이 단계를 마쳤어요 pressed', o.donePressed]]) {
      assert.ok(m.images.some((i) => i.includes('gradient')), `${where(o, what, m)}: the state layer is painted`);
      // The colour under the layer is a --hp-bg-* token value (a host theme may share a value with one, so the value is what is checked).
      assert.ok(Object.entries(m.tokens).some(([k, v]) => k.startsWith('--hp-bg-') && v === m.background), `${label(o)} ${what}: the fill ${m.background} is a --hp-bg-* token value (host editor background is ${m.host})`);
      need45(o, what, m);
    }
    assert.deepEqual({ type: o.donePost.type, status: o.donePost.status }, { type: 'lessonStep', status: 'submitted' }, `${label(o)}: pressing it posts the step as submitted`);
  }
}
// TC-1255
function test_tc_1255_light_theme_criterion_save_hover_is_not_hidden_by_the_resting_rule() {
  for (const o of lightOnly()) {
    const rest = `${o.save.background} | ${o.save.backgroundImage}`, hover = `${o.saveHover.background} | ${o.saveHover.backgroundImage}`;
    assert.notEqual(hover, rest, `${label(o)}: hovering 기준 저장 changes its computed background`);
    assert.ok(o.saveHover.images.some((i) => i.includes('gradient')), `${label(o)}: the hover layer is painted`);
    assert.notEqual(`${o.savePressed.background} | ${o.savePressed.backgroundImage}`, hover, `${label(o)}: pressing changes it again`);
    need45(o, '기준 저장 hover', o.saveHover);
    need45(o, '기준 저장 pressed', o.savePressed);
  }
}
// TC-1256
function test_tc_1256_dark_and_forced_colors_do_not_lose_pre_fix_contrast() {
  for (const width of [800, 1420]) {
    const fixed = at('Light+ forced colors', width), before = at('Light+ forced colors, pre-fix cascade', width);
    assert.equal(fixed.submitted.disabled, true, `forced light ${width}: submitted state`);
    for (const key of ['done', 'save', 'submitted']) {
      assert.ok(ratio(fixed[key]) >= ratio(before[key]) - 0.01, `forced light ${width}: ${key} contrast ${ratio(fixed[key]).toFixed(2)} fell below the pre-fix ${ratio(before[key]).toFixed(2)}`);
    }
  }
  const rest = measured.filter((o) => !o.sc.baseline && (!o.sc.light || o.sc.forced));
  assert.ok(rest.length === 8, 'dark and forced-colors cells were measured');
  for (const o of rest) for (const [what, m, floor] of [['이 단계를 마쳤어요', o.done, o.sc.forced ? 4.5 : 7], ['기준 저장', o.save, o.sc.forced ? 4.5 : 7]]) {
    assert.ok(ratio(m) >= floor, `${where(o, what, m)} = ${ratio(m).toFixed(2)} (keep ${floor})`);
  }
}

try {
  for (const sc of scenarios) for (const width of [800, 1420]) await run(sc, width);
  for (const t of [test_tc_1253_light_theme_lesson_buttons_have_4_5_contrast_from_existing_tokens, test_tc_1254_light_theme_lesson_done_hover_and_pressed_paint_no_host_colour_and_keep_4_5, test_tc_1255_light_theme_criterion_save_hover_is_not_hidden_by_the_resting_rule, test_tc_1256_dark_and_forced_colors_do_not_lose_pre_fix_contrast]) { t(); console.log(`PASS ${t.name}`); }
} finally { await browser.close(); }
