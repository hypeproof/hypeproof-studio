// REQ-STUDIO-MAS-PACKAGE — how the packaged store check (scripts/release/mas-sandbox-smoke.mjs) sees what must not
// be there. A Mac App Store upload depends on it, so it must fail closed: an error notification that was on screen
// only for a moment is kept, and a page that could not be read is never "nothing was there".
//
// It runs against a real headless Chromium, over the same DevTools protocol as the packaged app.
// Without one it prints NOT RUN; FOCUS_REQUIRE_BROWSER=1 (set by CI) makes that a failure.
// Run: node --experimental-strip-types test/mas-sandbox-watch.smoke.mjs
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, test } from 'node:test';
import { cdp, evaluate, sleep, targets, until, watchFor, watchNotifications } from '../../../scripts/release/mas-sandbox-watch.mjs';
import { verdict } from '../../../scripts/release/mas-sandbox-smoke.mjs';
import { findChromium, launch } from './lib/headless-chromium.mjs';

test('a check that was not made, or any error, is not a pass', () => {
  const clean = Object.fromEntries(['ad_hoc_signature', 'main_process_alive', 'container_created', 'workbench', 'chat_webview', 'folder_needs_pick', 'folder_picked', 'free_start',
    'consent_before_sending', 'names_store_edition', 'no_error_notification', 'no_crash_report', 'no_folder_question', 'folder_remembered', 'folder_after_relaunch',
    'page_after_relaunch', 'no_terminal'].map((name) => [name, true]));
  assert.equal(verdict({ checks: clean }, true), 'PASS');
  assert.equal(verdict({ checks: clean, error: 'the question about the folder: the page could not be read' }, true), 'FAIL');
  for (const name of Object.keys(clean)) for (const value of [false, undefined, null, 'true']) assert.equal(verdict({ checks: { ...clean, [name]: value } }, true), 'FAIL', `${name} ${value}`);
});

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER) { console.error('mas-sandbox-watch: no headless Chromium and FOCUS_REQUIRE_BROWSER=1'); process.exit(1); }
  console.log('mas-sandbox-watch NOT RUN: no headless Chromium (set HEADLESS_CHROMIUM, or FOCUS_REQUIRE_BROWSER=1 to fail)');
} else {
  // VS Code's own structure: a toast is drawn, and closed again after some seconds.
  const server = createServer((request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(`<!doctype html><meta charset="utf-8"><body><script>
      const toast = (kind, text, ms) => {
        const item = document.createElement('div'); item.className = 'notification-list-item';
        const icon = document.createElement('div'); icon.className = 'notification-list-item-icon codicon';
        const message = document.createElement('div'); message.className = 'notification-list-item-message';
        item.append(icon, message); document.body.append(item);
        icon.classList.add('codicon-' + kind); message.textContent = text; // filled after it is in the page, as VS Code does
        if (ms) setTimeout(() => item.remove(), ms);
      };
      const ask = () => { const b = document.createElement('button'); b.dataset.folderFull = ''; b.onclick = () => { window.answered = true; b.remove(); }; document.body.append(b); };
    </script>${request.url.startsWith('/chat') ? '<textarea></textarea>' : ''}`);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`, browser = await launch(bin), port = browser.port;
  after(async () => { await browser.close(); server.closeAllConnections(); server.close(); });

  // Each case gets its own window, closed at the end.
  async function open(t, path) {
    const before = new Set((await targets(port)).map((target) => target.id));
    await browser.send('Target.createTarget', { url: base + path });
    const target = await until(10, async () => (await targets(port)).find((x) => !before.has(x.id) && x.url === base + path), 50);
    t.after(() => browser.send('Target.closeTarget', { targetId: target.id }).catch(() => {}));
    await until(10, () => cdp(target, (send) => evaluate(send, 'typeof ask === "function"')), 50);
    return { target, run: (expression) => cdp(target, (send) => evaluate(send, expression, { ms: 3000 })) };
  }
  function watch(t, options) { const w = watchNotifications(port, options); t.after(() => w.close()); return w; }
  const shown = "[...document.querySelectorAll('.notification-list-item')].filter(n => n.querySelector('.codicon-error')).length";

  test('an error during the first answer is kept after it is closed and after the window reloads', async (t) => {
    const w = watch(t), { run } = await open(t, '/workbench.html');
    await until(10, () => w.documents === 1, 50);
    await run("toast('info', 'just so you know', 0); toast('error', 'could not save the page', 150)");
    await sleep(400);
    await run('location.reload()');
    await until(10, () => w.documents === 2, 50);
    assert.equal(await run(shown), 0, 'control: a look at the end finds nothing');
    await run("toast('error', 'after the folder opened', 150)");
    await sleep(400);
    assert.equal(await run(shown), 0);
    assert.deepEqual(await w.finish(), ['could not save the page', 'after the folder opened']);
  });

  test('an error that was on screen before the watch began is kept', async (t) => {
    const { run } = await open(t, '/workbench.html');
    await run("toast('error', 'early', 0)");
    assert.deepEqual(await watch(t).finish(), ['early']);
  });

  test('a clean start is clean', async (t) => {
    const w = watch(t), { run } = await open(t, '/workbench.html');
    await until(10, () => w.documents === 1, 50);
    await run("toast('info', 'hello', 0); toast('warning', 'careful', 0)");
    await sleep(200);
    assert.deepEqual(await w.finish(), []);
  });

  test('no window, a late watch and a window that stops answering give an error, not "no notification"', async (t) => {
    await assert.rejects(watch(t).finish(), /there is no window/);
    const late = await open(t, '/workbench.html');
    await sleep(600);
    const w = watch(t, { late: 500, ms: 1000 });
    await until(10, () => w.documents === 1, 50);
    await assert.rejects(w.finish(), /the watch began \d/);
    await browser.send('Target.closeTarget', { targetId: late.target.id });
    await until(10, async () => !(await targets(port)).some((x) => x.url.includes('workbench.html')), 50);

    const w2 = watch(t, { ms: 1000 }), { run } = await open(t, '/workbench.html');
    await until(10, () => w2.documents === 1, 50);
    await run('setTimeout(() => { for (const end = Date.now() + 4000; Date.now() < end;); }, 0)');
    await sleep(100);
    await assert.rejects(w2.finish(), /not watched to the end/);
    await sleep(4000);
  });

  test('a window that could not be watched gives an error, also after it is gone', async (t) => {
    const { target, run } = await open(t, '/workbench.html?hanging');
    await run("toast('error', 'nobody saw this', 0); setTimeout(() => { for (const end = Date.now() + 5000; Date.now() < end;); }, 0)");
    await sleep(100);
    const w = watch(t, { ms: 300 });
    await sleep(700);
    await browser.send('Target.closeTarget', { targetId: target.id });
    await until(10, async () => !(await targets(port)).some((x) => x.id === target.id), 50);
    await open(t, '/workbench.html');
    await until(10, () => w.documents === 1, 50);
    await assert.rejects(w.finish(), /a window was not watched$/);
  });

  // The same reading as in the packaged check, on this page instead of VS Code's webview.
  const reader = (target) => async () => {
    const now = (await targets(port)).find((x) => x.id === target.id);
    return now ? cdp(now, (send) => evaluate(send, "(() => { const b = document.querySelector('[data-folder-full]'); b?.click(); return { ready: !!document.querySelector('textarea'), found: !!b }; })()", { ms: 500 })) : null;
  };
  const question = { seconds: 2, what: 'the question', blind: 1000, every: 50 };

  test('the folder question is found and answered, and its absence is seen on a page that can be read', async (t) => {
    const { target, run } = await open(t, '/chat.html');
    assert.equal(await watchFor(reader(target), question), false);
    await run('setTimeout(ask, 700)');
    assert.equal(await watchFor(reader(target), question), true);
    assert.equal(await run('window.answered'), true);
  });

  test('a page that is gone, hangs, throws or is not the chat gives an error, not "no question"', async (t) => {
    const unknown = /the question: the page could not be read for \d+ ms, so it is not known/;
    await assert.rejects(watchFor(async () => null, question), unknown);
    await assert.rejects(watchFor(async () => { throw Error('no DevTools connection'); }, question), unknown);
    await assert.rejects(watchFor(reader((await open(t, '/other.html')).target), question), unknown, 'a page without the chat');

    const broken = await open(t, '/chat.html?broken');
    await broken.run("document.querySelector = () => { throw Error('broken'); }; 0");
    await assert.rejects(watchFor(reader(broken.target), question), unknown, 'the page answers with an error');
    await assert.rejects(broken.run('document.querySelector()'), /the page could not answer: Error: broken/);

    const hanging = await open(t, '/chat.html?hanging');
    await hanging.run('setTimeout(() => { for (const end = Date.now() + 3000; Date.now() < end;); }, 800)');
    await assert.rejects(watchFor(reader(hanging.target), question), unknown, 'it answers at first and then hangs past the end');

    const closing = await open(t, '/chat.html?closing');
    setTimeout(() => browser.send('Target.closeTarget', { targetId: closing.target.id }), 1500);
    await assert.rejects(watchFor(reader(closing.target), question), unknown, 'it goes away shortly before the end');
  });

  test('a short pause is not a failure', async (t) => {
    const { target, run } = await open(t, '/chat.html');
    await run('setTimeout(() => { for (const end = Date.now() + 300; Date.now() < end;); }, 500)');
    assert.equal(await watchFor(reader(target), question), false);
  });
}
