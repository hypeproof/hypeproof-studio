// Glass surfaces on the task workspace (tokens.css --hp-glass switch): measured on the computed cascade in headless
// Chromium against the whole bundled webview stylesheet (esbuild from main.tsx).
//
// - Dark+ and Light+: glass is on. The workspace has the soft backdrop, assistant cards are blurred translucent fills,
//   the user's message, Send and the selected tab take the lime gradient (brand lime #D5F279 as the base colour, ink on
//   it >= 4.5:1), and messages stay flat inline content (no shadow).
// - HC Dark, HC Light, forced colors and prefers-reduced-transparency: glass is off. Every one of those surfaces
//   computes to its flat rule (no blur, no gradient fill, no backdrop).
// - In every run the composer keeps its --hp-border-control-default boundary and the focus ring token is unchanged.
// Without a browser it prints NOT RUN; with FOCUS_REQUIRE_BROWSER=1 (CI) a missing browser fails.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { THEMES } from './lib/vscode-default-themes.mjs';
import { findChromium, launch } from './lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER === '1') throw Error('glass-surfaces: Chromium required (FOCUS_REQUIRE_BROWSER=1)');
  console.log('NOT RUN glass-surfaces: no headless Chromium');
  process.exit(0);
}
const dir = fileURLToPath(new URL('../webview-ui/', import.meta.url));
const css = (await build({ entryPoints: [dir + 'src/main.tsx'], bundle: true, platform: 'browser', format: 'esm', outdir: 'glass-assets', write: false, loader: { '.svg': 'dataurl' }, logLevel: 'silent' })).outputFiles.find((f) => f.path.endsWith('.css')).text;

const RUNS = [
  { name: 'Dark+', body: 'vscode-dark', dark: true, glass: true },
  { name: 'Light+', body: 'vscode-light', dark: false, glass: true },
  { name: 'HC Dark', body: 'vscode-dark vscode-high-contrast', dark: true, glass: false },
  { name: 'HC Light', body: 'vscode-light vscode-high-contrast vscode-high-contrast-light', dark: false, glass: false },
  { name: 'Dark+', label: 'forced colors', body: 'vscode-dark', dark: true, glass: false, media: [{ name: 'forced-colors', value: 'active' }] },
  { name: 'Dark+', label: 'reduced transparency', body: 'vscode-dark', dark: true, glass: false, media: [{ name: 'prefers-reduced-transparency', value: 'reduce' }], optional: true },
];
const html = (vars, body) => `<!doctype html><html style="${vars}"><head><style>${css}</style></head><body class="${body}" style="margin:0">
<div class="tw-workspace" style="height:600px">
  <nav class="tw-rail"><div class="tw-home-tabs" role="tablist"><button class="tw-home-tab" role="tab" aria-selected="true" id="tab">작업</button><button class="tw-home-tab" role="tab" aria-selected="false">자료</button></div></nav>
  <main class="tw-main"><header class="tw-heading" id="heading"><h1>작업</h1></header>
    <div class="tw-conversation"><div class="hps-shell" data-chat-detail="personal">
      <div class="hps-messages"><div class="hps-msg hps-msg-user"><div class="hps-msg-body" id="user">질문입니다</div></div><div class="hps-msg hps-msg-assistant"><div class="hps-msg-body" id="answer"><p>답입니다</p></div></div></div>
      <div class="hps-input-area"><div class="hps-input" id="composer"><textarea aria-label="메시지"></textarea><div class="hps-input-buttons"><button class="hps-btn-send" id="send" type="button">보내기</button></div></div></div>
    </div></div></main>
</div></body></html>`;
const probe = `(() => {
  const s = (id) => getComputedStyle(document.getElementById(id));
  const ws = getComputedStyle(document.querySelector('.tw-workspace'));
  const b = getComputedStyle(document.body);
  return { glassSwitch: b.getPropertyValue('--hp-glass').trim(), ring: b.getPropertyValue('--hp-ring-focus-default').trim(), control: b.getPropertyValue('--hp-border-control-default').trim(),
    workspaceImage: ws.backgroundImage, answerBlur: s('answer').backdropFilter, answerImage: s('answer').backgroundImage, answerShadow: s('answer').boxShadow,
    userImage: s('user').backgroundImage, userColor: s('user').backgroundColor, userInk: s('user').color, userShadow: s('user').boxShadow,
    sendImage: s('send').backgroundImage, tabImage: s('tab').backgroundImage, tabColor: s('tab').backgroundColor, headingBlur: s('heading').backdropFilter,
    composerBorder: s('composer').borderTopColor, composerWidth: s('composer').borderTopWidth, composerShadow: s('composer').boxShadow };
})()`;
const LIME = 'rgb(213, 242, 121)', INK = 'rgb(24, 35, 28)';
const browser = await launch(bin);
const seen = [];
try {
  for (const run of RUNS) {
    const vars = Object.entries(THEMES[run.name]).filter(([k, v]) => typeof v === 'string' && !['kind', 'file'].includes(k)).map(([k, v]) => `--vscode-${k.replaceAll('.', '-')}:${v}`).join(';');
    await browser.load(html(vars, run.body), { width: 900, height: 700, dark: run.dark });
    await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: run.dark ? 'dark' : 'light' }, ...(run.media ?? [])] });
    const label = run.label ?? run.name;
    if (run.optional && !(await browser.evaluate("matchMedia('(prefers-reduced-transparency: reduce)').matches"))) { console.log(`NOT RUN glass-surfaces ${label}: this Chromium cannot emulate prefers-reduced-transparency`); continue; }
    const m = await browser.evaluate(probe);
    seen.push([label, m]);
    assert.equal(m.glassSwitch, run.glass ? 'on' : 'off', `${label}: --hp-glass`);
    // Never glass: the control boundary is a real border and the focus ring token is not repainted.
    assert.ok(parseFloat(m.composerWidth) >= 1 && m.composerBorder !== 'rgba(0, 0, 0, 0)', `${label}: composer keeps its control boundary (${m.composerWidth} ${m.composerBorder})`);
    assert.equal(m.answerShadow, 'none', `${label}: assistant answer is flat inline content`);
    assert.equal(m.userShadow, 'none', `${label}: user message is flat inline content`);
    if (run.glass) {
      assert.match(m.workspaceImage, /radial-gradient/, `${label}: soft glow backdrop`);
      assert.match(m.answerBlur, /blur\(/, `${label}: assistant card blurs what is behind it`);
      assert.match(m.answerImage, /linear-gradient/, `${label}: assistant card has a translucent fill`);
      assert.match(m.headingBlur, /blur\(/, `${label}: heading is glass`);
      for (const k of ['userImage', 'sendImage', 'tabImage']) assert.match(m[k], /linear-gradient/, `${label}: ${k} is the lime gradient`);
      for (const k of ['userColor', 'tabColor']) assert.equal(m[k], LIME, `${label}: ${k} is brand lime`);
      assert.equal(m.userInk, INK, `${label}: ink on lime`);
    } else {
      assert.equal(m.workspaceImage, 'none', `${label}: no glow backdrop`);
      for (const k of ['answerBlur', 'headingBlur']) assert.equal(m[k], 'none', `${label}: ${k} is flat`);
      for (const k of ['answerImage', 'userImage', 'sendImage', 'tabImage']) assert.equal(m[k], 'none', `${label}: ${k} is flat`);
    }
  }
  const [first] = seen.filter(([l]) => l === 'Dark+');
  assert.ok(first, 'the Dark+ run happened');
  // The ring and the control boundary are the same with glass on and off (Dark+ vs forced colors differ only by the forced-colors rebinding of the ring).
  const off = seen.find(([l]) => l === 'reduced transparency');
  if (off) { assert.equal(off[1].ring, first[1].ring, 'focus ring token unchanged by glass'); assert.equal(off[1].control, first[1].control, 'control boundary token unchanged by glass'); }
  console.log(`glass-surfaces: ${seen.length} runs PASS`);
} finally { await browser.close(); }
