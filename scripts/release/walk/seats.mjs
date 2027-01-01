// The release walk's hands and eyes (walk.sh): presses what a person presses in the packaged app and says
// "ok" or "NOT OK" for each expectation. It talks to the app in the virtual Mac through its debug port.
//
//   node seats.mjs <start|child|child-end|adult|adult-again|leader|leader-again|quit> <debug port> <picture folder>
//
// Playwright comes from WALK_PLAYWRIGHT (a folder with node_modules), else from the working directory.
// Exit code: 0 all ok, 1 at least one NOT OK, 2 the walk itself could not go on.
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { WORDS } from './stand-in.mjs';

const [part, port, pictures] = process.argv.slice(2);
const { chromium } = createRequire(join(resolve(process.env.WALK_PLAYWRIGHT ?? '.'), 'x.js'))('playwright');
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const oneLine = (text) => String(text).replace(/\s+/g, ' ').trim();
const BOX = 'textarea, [contenteditable=true][role=textbox]';

/** Repeats `look` once a second until it gives something. */
async function until(look, seconds = 30) {
  for (let i = 0; i < seconds; i++) { const found = await look().catch(() => null); if (found) return found; await sleep(1000); }
  return null;
}
const browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${port}`), 60);
if (!browser) { console.log('NOT OK the app never answered'); process.exit(2); }
if (part === 'quit') { // the app's own way out, so that nothing is cut off
  await (await browser.newBrowserCDPSession()).send('Browser.close').catch(() => {});
  process.exit(0);
}
const window = await until(async () => browser.contexts().flatMap((c) => c.pages()).find((p) => /workbench/.test(p.url())), 60);
if (!window) { console.log('NOT OK no window'); process.exit(2); }

let bad = 0, shots = 0;
const check = (what, good, seen = '') => { if (!good) bad++; console.log(`${good ? 'ok    ' : 'NOT OK'} ${what}${!good && seen ? ` | ${oneLine(seen).slice(0, 300)}` : ''}`); return good; };
const picture = (name) => window.screenshot({ path: `${pictures}/${part}-${++shots}-${name}.png`, timeout: 20000 }).catch(() => console.log(`note   no picture ${name}`));
const stop = async (why) => { await picture('stopped'); console.log(`NOT OK ${why}`); process.exit(2); };

const frameWith = (selector, seconds) => until(async () => { for (const f of window.frames()) if (await f.locator(selector).filter({ visible: true }).count().catch(() => 0)) return f; }, seconds);
const words = async () => { const all = []; for (const f of window.frames()) if (f !== window.mainFrame()) all.push(await f.evaluate(() => document.body?.innerText ?? '').catch(() => '')); return oneLine(all.join(' || ')); };
const press = (name, seconds = 20) => until(async () => { for (const f of window.frames()) { const button = f.getByRole('button', { name }).filter({ visible: true }).first(); if (await button.count()) { await button.click({ timeout: 5000 }); return true; } } }, seconds);

async function palette(text) {
  const input = window.locator('.quick-input-widget input').first();
  // Right after the start the app does not hear the key yet.
  const open = await until(async () => { await window.keyboard.press('Escape'); await window.keyboard.press('F1'); await input.waitFor({ state: 'visible', timeout: 3000 }); return true; }, 10);
  if (!open) await stop('the command list does not open'); await input.fill(`>${text}`); await sleep(1800);
  return (await window.locator('.quick-input-widget .monaco-list-row').allInnerTexts()).map(oneLine);
}
const instructorCommands = async () => { const rows = [...await palette('Chalk'), ...await palette('강사용')]; await picture('commands'); await window.keyboard.press('Escape'); return [...new Set(rows)].filter((row) => /HypeProof Chalk/.test(row)); };

async function enterCode(code) {
  const start = await frameWith('.studio-connect', 60); if (!start) await stop('no start screen');
  // Soon after the start the page draws itself anew and closes the field again; whoever is that fast has to press once more.
  const began = Date.now(), field = start.locator('#course-code'); let opened = 0;
  const sent = await until(async () => {
    if (!(await field.isVisible())) { await start.getByRole('button', { name: /수업에 참여하기|참여 코드가 있어요/ }).first().click({ timeout: 2000 }); opened++; await sleep(1500); }
    await field.fill(code, { timeout: 2000 }); await start.locator('form button[type=submit]').click({ timeout: 2000 }); return true;
  }, 20);
  if (!sent) await stop('no field for the class code');
  if (opened > 1) console.log(`note   the field for the code closed by itself, opened ${opened} times in ${Math.round((Date.now() - began) / 1000)} s`);
  const taken = await until(async () => !(await start.locator('#course-code').count().catch(() => 0)), 40);
  if (!check('the code is taken', taken, await words())) process.exit(2);
  check('the activity starts', await press(/이 활동 시작하기|계속 작업하기/)); await sleep(5000);
  if (/신뢰합니까/.test(await window.evaluate(() => document.body.innerText))) console.log(`note   the app asks whether the class folder is trusted, answered yes: ${await press(/예, 작성자를 신뢰/, 5)}`);
  await sleep(8000); await picture('started');
}

/** Sends one message and waits until the screen is quiet. */
async function ask(text, expected, name) {
  const frame = await frameWith(BOX, 30); if (!frame) await stop('no place to write');
  const before = (await words()).split(expected).length;
  const box = frame.locator(BOX).filter({ visible: true }).last(); await box.click(); await box.fill(text);
  const own = () => frame.locator('.hps-msg-user').count(), sent = await own(); await box.press('Enter');
  if (!check(`"${text}" stands in the conversation after Enter`, await until(async () => (await own()) > sent, 10), `the place to write holds "${await box.inputValue().catch(() => '?')}"`)) {
    await picture(`${name}-lost`); const again = frame.locator(BOX).filter({ visible: true }).last(); await again.fill(text); await again.press('Enter'); console.log('note   sent a second time');
  }
  const came = await until(async () => (await words()).split(expected).length > before, 90); await sleep(4000); await picture(name);
  check(`"${text}" is answered`, came, await words());
  // The end of a short answer must stand above the place to write, not under it.
  const place = await frame.evaluate((answer) => {
    const list = document.querySelector('.hps-messages'); if (!list) return null;
    const walker = document.createTreeWalker(list, NodeFilter.SHOW_TEXT); let last = null; while (walker.nextNode()) if (walker.currentNode.data.includes(answer)) last = walker.currentNode;
    if (!last) return null; const range = document.createRange(); range.selectNodeContents(last); const text = range.getBoundingClientRect(), view = list.getBoundingClientRect();
    return { inside: text.top >= view.top - 1 && text.bottom <= view.bottom + 1, text: [text.top, text.bottom], view: [view.top, view.bottom] };
  }, expected).catch(() => null);
  check(`the answer to "${text}" is in view`, place?.inside, JSON.stringify(place));
}

const seats = {
  /** The start screen as a newcomer sees it, against the real Service: only looked at, no code, no claim, no sign-in. */
  async start() {
    const start = await frameWith('.studio-connect', 60); if (!start) await stop('no start screen'); await sleep(6000); await picture('screen');
    const buttons = await start.evaluate(() => [...document.querySelectorAll('button')].filter((b) => b.offsetParent).map((b) => ({ text: b.innerText.replace(/\s+/g, ' ').trim(), off: b.disabled, bright: b.classList.contains('studio-primary') && !b.classList.contains('studio-google'), top: Math.round(b.getBoundingClientRect().top + scrollY) })));
    for (const b of buttons) console.log(`note   button "${b.text}"${b.off ? ' (off)' : ''}${b.bright ? ' (bright)' : ''} at ${b.top}`);
    check('no button is brighter than the way in', !buttons.some((b) => b.bright), JSON.stringify(buttons.filter((b) => b.bright)));
    // A test build calls itself 0.1.5, and the Service answers an old version with a button that is off.
    const off = buttons.filter((b) => b.off).map((b) => b.text).join(', ');
    if (process.env.WALK_TEST_BUILD) console.log(`note   off in this test build: ${off || 'nothing'}`); else check('no button is off', !off, off);
    const entry = start.getByRole('button', { name: /수업에 참여하기|참여 코드가 있어요/ }).first();
    if (await entry.count()) { await entry.scrollIntoViewIfNeeded(); await picture('code-entry'); await entry.click(); }
    check('one press leads to the class code', await until(async () => start.locator('#course-code').isVisible(), 5)); await picture('code-field');
  },
  async child() {
    await enterCode('walk-child-seat-0001');
    check('the notice "이 수업에서 AI가 할 수 있는 일" is shown and closes', await press(/^알겠어요$/, 15));
    await ask('SAY-HELLO', WORDS.answer, 'answer');
    await ask('MAKE-PAGE', WORDS.page, 'page-made');
    check('no help button while its switch is off', !(await frameWith('.hps-help-light', 1)));
    check('"내가 만든 화면 열기" is there', await press(/내가 만든 화면 열기/));
    check('the page opens beside the conversation', await until(async () => (await words()).includes(WORDS.title), 20), await words()); await picture('page-open');
    const commands = await instructorCommands(); check('no instructor command in the list', !commands.length, commands.join(', '));
  },
  /** After the class was ended. */
  async 'child-end'() {
    const frame = await frameWith(BOX, 20); if (!frame) await stop('no place to write');
    const box = frame.locator(BOX).filter({ visible: true }).last(); await box.click(); await box.fill('hello again'); await box.press('Enter');
    check('an ended class says so', await until(async () => /수업이 열리지 않았|수업이 열려 있지 않/.test(await words()), 40), await words()); await picture('ended');
  },
  async adult() {
    await enterCode('walk-adult-seat-0001'); await press(/^알겠어요$/, 5);
    await ask('SAY-HELLO', WORDS.answer, 'answer');
    await ask('MAKE-PAGE', WORDS.page, 'page-made');
    await ask('RUN-CMD python3 --version', WORDS.page, 'command');
  },
  async 'adult-again'() {
    await press(/계속 작업하기|Walk class/, 20); await sleep(5000); await picture('reopened');
    check('the conversation is still there', await until(async () => (await words()).includes(WORDS.answer), 20), await words());
    await ask('SAY-HELLO', WORDS.answer, 'answer');
  },
  async leader() {
    const part64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
    await frameWith('.studio-connect', 60); await palette('강사 토큰 입력'); await window.keyboard.press('Enter'); await sleep(1500);
    const input = window.locator('.quick-input-widget input').filter({ visible: true }).first();
    await input.fill(`${part64({ role: 'issuer', c: '__issuer__', p: '__issuer__', u: 'invented-leader', exp: Math.floor(Date.now() / 1000) + 86400 })}.invented`); await input.press('Enter'); await sleep(8000);
    await picture('panel'); check('the instructor panel opens by itself', (await words()).includes('강사 모드'), await words());

    const dialog = async (label) => { const box = window.locator('.monaco-dialog-box').filter({ visible: true }).first(); await box.waitFor({ timeout: 10000 }); await box.getByRole('button', { name: label, exact: true }).click(); await sleep(2500); };
    const open = async (title, selector) => {
      const rows = await palette(title); if (!check(`command "${title}"`, rows.some((row) => row.includes(title)), rows.join(', '))) return null;
      await window.keyboard.press('Enter'); await sleep(2000);
      const choice = window.locator('.quick-input-widget').filter({ visible: true }); if (await choice.count() && (await choice.innerText()).includes('invented-class-1')) await window.keyboard.press('Enter');
      // The newest page of this kind: an older one may still be open behind it.
      const frame = await until(async () => { for (const f of window.frames().reverse()) if (await f.locator(selector).filter({ visible: true }).count().catch(() => 0)) return f; }, 25); check(`page "${title}"`, frame); return frame;
    };
    const inside = async (frame, label) => { await frame.getByRole('button', { name: label, exact: true }).first().click({ timeout: 5000 }); await sleep(2200); };
    const reads = async (frame, what, pattern) => check(what, await until(async () => pattern.test(oneLine(await frame.locator('body').innerText())), 6), await frame.locator('body').innerText());

    let page = await open('수업 세션 열기', '#hps-session-body section');
    if (page) { await inside(page, '이 트랙으로 세션 열기'); if (await window.locator('.monaco-dialog-box').filter({ visible: true }).count()) await dialog('열기'); await reads(page, 'a session opens', /지금 열려 있는 세션:/); await picture('session'); }
    page = await open('Studio 업데이트 고정', 'input[type=date], #hps-freeze-body');
    if (page) { await inside(page, '고정하기'); await reads(page, 'updates are frozen', /지금 고정:/); await picture('freeze'); await inside(page, '고정 풀기'); await dialog('풀기'); await reads(page, 'the freeze is lifted', /지금 걸린 업데이트 고정이 없습니다/); }
    page = await open('자료 배포', '#hps-m-save');
    if (page) {
      await page.locator('#hps-m-title').fill('Invented notice'); await page.locator('#hps-m-body').fill('Invented text'); await page.locator('#hps-m-save').click(); await reads(page, 'material is saved, not sent', /학생에게는 아직/);
      const send = async (answer) => { 
        await page.locator('#hps-m-seats input').first().check(); await page.locator('#hps-m-send-go').click();
        await dialog(answer);
      };
      await send('취소'); await reads(page, 'cancelled: nothing is sent', /아직 보낸 기록이 없습니다/);
      await send('보내기'); await reads(page, 'material is sent', /배포 · 1번째 판/); await picture('materials');
      await inside(page, '철회'); await dialog('철회'); await reads(page, 'and taken back', /철회됨/);
    }
    page = await open('수업 마무리', '#hps-wrap-body section');
    if (page) {
      await page.locator('#hps-wrap-dry').uncheck(); await page.locator('#hps-wrap-template').fill('invented-template');
      for (const label of ['기록 회수 시작', '초안 목록 불러오기', '학생 1 보고서 열기', '근거 확인하고 내용 승인']) await inside(page, label);
      await reads(page, '"approve" changes the report', /학생 1 · 검수 완료/); await picture('wrap-up');
    }
    page = await open('수업 세션 열기', '#hps-session-body button');
    if (page) { await inside(page, '세션 닫기'); await dialog('닫기'); await reads(page, 'the session closes', /지금 열려 있는 세션이 없습니다/); }
  },
  async 'leader-again'() {
    check('the instructor panel is there after a restart', await until(async () => (await words()).includes('강사 모드'), 40), await words()); await picture('panel');
  },
};
if (!seats[part]) { console.log(`NOT OK unknown part ${part}`); process.exit(2); }
try { await seats[part](); } catch (error) { await stop(`${part}: ${error.message.split('\n')[0]}`); }
process.exit(bad ? 1 : 0);
