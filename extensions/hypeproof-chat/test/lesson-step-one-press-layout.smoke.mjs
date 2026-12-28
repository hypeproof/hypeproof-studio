// SX-02 — in a class seat a press on a step name leaves the finger on that name. The name that becomes the current step is
// drawn wider than the others, so this is measured on the real App in headless Chromium: a real mouse press near the left
// edge, in the middle and near the right edge of each name, twice, and the point still hits the same step both times. The
// place and size of all three names are compared as well, so the result does not depend on where this machine's font wraps.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { findChromium, launch } from './lib/headless-chromium.mjs';
import { THEMES, KIND_CLASS } from './lib/vscode-default-themes.mjs';

const bin = findChromium();
if (!bin) { if (process.env.FOCUS_REQUIRE_BROWSER === '1') throw Error('Browser required'); console.log('NOT RUN lesson step one press layout'); process.exit(0); }
const built = await build({ entryPoints: ['webview-ui/src/main.tsx'], bundle: true, write: false, outdir: 'out', format: 'iife', platform: 'browser', loader: { '.svg': 'dataurl', '.png': 'dataurl' } });
const file = (ext) => built.outputFiles.find((f) => f.path.endsWith(ext)).text;
const css = file('.css'), js = file('.js');
const theme = THEMES['Dark+'];
const vars = Object.entries(theme).filter(([k, v]) => !['kind', 'file'].includes(k) && v !== null).map(([k, v]) => `--vscode-${k.replaceAll('.', '-')}:${v}`).join(';');
const page = `<!doctype html><html style="${vars};--vscode-editor-foreground:${theme.foreground}"><head><style>${css}</style></head><body class="${KIND_CLASS[theme.kind]}"><div id="root"></div><script>if(!crypto.randomUUID)crypto.randomUUID=()=>'u-'+Math.random().toString(16).slice(2);window.acquireVsCodeApi=()=>({postMessage(m){(window.__hpsPosted??=new Set()).add(m.type)},getState:()=>null,setState(){}});</script><script>${js.replaceAll('</script', '<\\/script')}</script></body></html>`;
const SHORT = ['게임 정하기', '첫 게임 만들기', '이기고 져 보기', '친구가 해 보기'];
const LONG = ['무엇을 만들지 친구와 함께 이야기해서 정하기', '첫 화면을 만들고 눌러 보기', '친구가 직접 해 보고 어디에서 멈췄는지 말해 주기', '마무리'];
const config = (names) => ({ hasToken: true, coach: { name: '코치', configured: true }, activity: { id: 'a1', name: '수업', kind: 'classroom', workspace: '/synthetic', verified: true },
  profile: { profile_id: 'p', activity_kind: 'classroom', observation: null, rehearsal: null, welcome: { greeting_md: '안녕하세요' }, model_selection: null,
    ux: { coach: { naming_mode: 'fixed', fallback_name: '코치', naming_prompt_md: '', personality_prompt_md: '' }, suggestions: { initial: [], follow_up: [] }, hints: { short_input: { enabled: false, min_chars: 0, message_md: '' }, roll_input_button: { enabled: false, label: '', probe_md: '' } }, retry_button: { enabled: false, show_counter: false } },
    lesson: { course_id: 'c', version: 'm1', sha256: 'a'.repeat(64), content: { schema: 'hps-session-design/1', title: '수업', audience: '초등', duration_minutes: 40, objective: '', prerequisites: '', starter: '',
      steps: names.map((title, i) => ({ id: `s${i + 1}`, title, instructions: `할 일 ${i + 1}`, hint: '', acceptance: `끝 ${i + 1}` })) } } } });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await launch(bin);
let presses = 0;
try {
  for (const [width, height] of [[1024, 600], [1280, 800], [700, 600], [390, 844]]) for (const names of [SHORT, LONG]) for (const place of [0, 1, 2]) for (const at of ['left', 'middle', 'right']) {
    const tag = `${width}x${height} ${names === LONG ? 'long' : 'short'} names, name ${place + 1}, ${at}`;
    await browser.send('Page.navigate', { url: 'about:blank' });
    await browser.load(page, { width, height, dark: true, appReady: true });
    await browser.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:${JSON.stringify({ type: 'config', config: config(names) })}}))`);
    await wait(120);
    const names3 = `[...document.querySelectorAll('.hp-mission-actions button')]`;
    const point = await browser.evaluate(`(()=>{const b=${names3}[${place}];b.scrollIntoView({block:'nearest'});const r=b.getBoundingClientRect();return {x:${at === 'left' ? 'r.left+4' : at === 'right' ? 'r.right-4' : '(r.left+r.right)/2'},y:(r.top+r.bottom)/2}})()`);
    const boxes = () => browser.evaluate(`${names3}.map(b=>{const r=b.getBoundingClientRect();return [r.left,r.top,r.width,r.height].map(Math.round).join(' ')})`);
    const before = await boxes();
    const under = () => browser.evaluate(`(()=>{const e=document.elementFromPoint(${point.x},${point.y})?.closest('.hp-mission-actions button');return {name:e?.textContent??null,current:document.querySelector('.hp-mission-actions .hp-cta-primary').textContent,box:document.querySelector('.hps-input textarea').value}})()`);
    assert.equal((await under()).name, names[place], `${tag}: premise, the point is on the name`);
    for (const n of [1, 2]) {
      for (const type of ['mousePressed', 'mouseReleased']) await browser.send('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button: 'left', clickCount: 1 });
      await wait(80);
      const now = await under();
      assert.equal(now.current, names[place], `${tag}, press ${n}: the current step`);
      assert.ok(now.box.includes(`할 일 ${place + 1}\n`) && now.box.split('과제: ').length === 2, `${tag}, press ${n}: the box holds this step's text once: ${JSON.stringify(now.box)}`);
      assert.equal(now.name, names[place], `${tag}, press ${n}: the finger is no longer on the name`);
      assert.deepEqual(await boxes(), before, `${tag}, press ${n}: a name moved or changed its size`);
      presses++;
    }
  }
} finally { await browser.close(); }
console.log(`PASS lesson step one press layout: ${presses} presses at four window sizes, the point stays on the pressed name`);
