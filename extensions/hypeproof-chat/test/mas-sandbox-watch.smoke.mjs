// REQ-STUDIO-MAS-PACKAGE — how the packaged store check (scripts/release/mas-sandbox-smoke.mjs) sees what must not
// be there. A Mac App Store upload depends on it: each observation gives what it saw or an error, and never turns
// "could not look" into "nothing was there". What the check does with an error: mas-sandbox-gate.smoke.mjs.
//
// It runs against a real headless Chromium, over the same DevTools protocol as the packaged app, and against a real
// Node process with an inspector, as the app's extension host is one.
// Without a browser those cases print NOT RUN; FOCUS_REQUIRE_BROWSER=1 (set by CI) makes that a failure.
// Run: node --experimental-strip-types test/mas-sandbox-watch.smoke.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import {
  cdp, connect, crashesOf, crashReports, evaluate, exists, folderAccess, folderQuestion, folderRemembered, inNode, sleep, targets, terminalOpens, until, watchFor, watchNotifications,
} from '../../../scripts/release/mas-sandbox-watch.mjs';
import { AI_CONSENT_AGREE } from '../src/aiConsent.ts';
import { findChromium, launch } from './lib/headless-chromium.mjs';

const listen = async (handler) => { const server = createServer(handler); await new Promise((r) => server.listen(0, '127.0.0.1', r)); return { server, port: server.address().port, close: () => { server.closeAllConnections(); server.close(); } }; };
const scratch = (t) => { const dir = mkdtempSync(join(tmpdir(), 'hp-mas-watch-')); t.after(() => { spawn('chmod', ['-R', 'u+rwx', dir]).on('exit', () => rmSync(dir, { recursive: true, force: true })); }); return dir; };
const isRoot = process.getuid?.() === 0; // root may read everything

test('crash reports: a folder that cannot be looked at is not "no report"', { skip: isRoot && 'root' }, async (t) => {
  const home = scratch(t), logs = join(home, 'Logs'), dir = join(logs, 'DiagnosticReports');
  assert.deepEqual(crashReports(dir, 'HypeProof Studio'), [], 'macOS makes the folder with the first report');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'HypeProof Studio Helper-2026.ips'), ''); writeFileSync(join(dir, 'other.ips'), '');
  assert.deepEqual(crashReports(dir, 'HypeProof Studio'), ['HypeProof Studio Helper-2026.ips']);
  chmodSync(dir, 0o000);
  assert.throws(() => crashReports(dir, 'HypeProof Studio'), /EACCES/, 'the folder cannot be listed');
  chmodSync(dir, 0o700); chmodSync(logs, 0o000);
  assert.throws(() => crashReports(dir, 'HypeProof Studio'), /EACCES/, 'the way to it is closed: fs.existsSync says false here');
  assert.throws(() => exists(dir), /EACCES/);
  chmodSync(logs, 0o700); rmSync(dir, { recursive: true }); writeFileSync(dir, '');
  assert.throws(() => crashReports(dir, 'HypeProof Studio'), /ENOTDIR/);
});

test('crash reports: "none" needs a Mac that writes reports', async (t) => {
  const dir = scratch(t), options = { control: 'sleep', seconds: 0.3 };
  await assert.rejects(crashesOf(dir, 'HypeProof Studio', { ...options, crash() {} }), /macOS wrote no crash report for sleep, so it is not known/);
  await assert.rejects(crashesOf(dir, 'HypeProof Studio', { ...options, crash() { throw Error('cannot crash'); } }), /cannot crash/);
  const crash = () => writeFileSync(join(dir, 'sleep-2026.ips'), '');
  assert.deepEqual(await crashesOf(dir, 'HypeProof Studio', { ...options, crash }), []);
  writeFileSync(join(dir, 'HypeProof Studio-2026.ips'), '');
  assert.deepEqual(await crashesOf(dir, 'HypeProof Studio', { ...options, crash }), ['HypeProof Studio-2026.ips']);
});

test('the folder, asked in a Node process: an answer, the code of a refusal, or an error', { skip: isRoot && 'root' }, async (t) => {
  const node = spawn(process.execPath, ['--inspect=127.0.0.1:0', '-e', 'setInterval(() => {}, 1000)'], { stdio: ['ignore', 'ignore', 'pipe'] });
  t.after(() => node.kill());
  const port = Number(await new Promise((resolve) => { let text = ''; node.stderr.on('data', (chunk) => { text += chunk; const hit = /ws:\/\/127\.0\.0\.1:(\d+)\//.exec(text); if (hit) resolve(hit[1]); }); }));
  const dir = scratch(t), folder = join(dir, 'picked'), root = join(dir, 'data'), ports = [port];
  mkdirSync(folder);
  assert.deepEqual(await folderAccess(ports, folder, 'a.txt'), { list: 'ok', write: 'ok', child: 'ok' });
  chmodSync(folder, 0o000);
  await assert.rejects(folderAccess(ports, folder, 'a.txt'), /ls did not answer: .*Permission denied/s, 'this is not how the sandbox refuses');
  await assert.rejects(folderAccess(ports, join(dir, 'missing'), 'a.txt'), /ls did not answer/);

  await assert.rejects(folderRemembered(ports, root, folder), /ENOENT/, 'no data folder is not "not remembered"');
  mkdirSync(join(root, 'HypeProof Studio'), { recursive: true }); writeFileSync(join(root, 'a file'), '');
  assert.equal(await folderRemembered(ports, root, folder), false);
  const file = join(root, 'HypeProof Studio/hpsFolderAccess.json');
  writeFileSync(file, JSON.stringify([{ path: folder }])); assert.equal(await folderRemembered(ports, root, folder), false, 'without a bookmark');
  writeFileSync(file, JSON.stringify([{ path: folder, bookmark: 'Ym9vaw==' }])); assert.equal(await folderRemembered(ports, root, folder), true);
  writeFileSync(file, '{'); await assert.rejects(folderRemembered(ports, root, folder), /SyntaxError/);
  chmodSync(file, 0o000); await assert.rejects(folderRemembered(ports, root, folder), /EACCES/);

  await assert.rejects(inNode(ports, "(() => { throw Error('INJECTED'); })()"), /could not answer: Error: INJECTED/);
  await assert.rejects(inNode(ports, '(() => { for (const end = Date.now() + 1500; Date.now() < end;); })()', { ms: 300 }), /Runtime.evaluate: no answer in 300 ms/);
  node.kill();
  await assert.rejects(inNode(ports, '1', { seconds: 0.2 }), /no extension host to ask|DevTools|went away/);
});

test('the question about the folder still has the button that the check looks for', () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  assert.match(read('../../../scripts/release/mas-sandbox-watch.mjs'), /\[data-folder-full\]/);
  assert.match(read('../webview-ui/src/FolderConsentDialog.tsx'), /<button [^>]*data-folder-full/);
  assert.match(read('../../../scripts/release/mas-sandbox-smoke.mjs'), new RegExp(AI_CONSENT_AGREE));
});

test('a DevTools port that does not answer properly gives an error; a closed one has no pages', async (t) => {
  const broken = await listen((request, response) => { response.statusCode = 500; response.end(); });
  t.after(broken.close);
  await assert.rejects(targets(broken.port), /HTTP 500/);
  const odd = await listen((request, response) => response.end('not JSON'));
  t.after(odd.close);
  await assert.rejects(targets(odd.port), /JSON/);
  const hangsUp = await listen((request) => request.socket.destroy());
  t.after(hangsUp.close);
  await assert.rejects(targets(hangsUp.port), /fetch failed/, 'something listens there, so this is not "no pages"');
  const gone = await listen(() => {}); gone.close(); await sleep(50);
  assert.deepEqual(await targets(gone.port), []);
});

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER) { console.error('mas-sandbox-watch: no headless Chromium and FOCUS_REQUIRE_BROWSER=1'); process.exit(1); }
  console.log('mas-sandbox-watch NOT RUN: no headless Chromium (set HEADLESS_CHROMIUM, or FOCUS_REQUIRE_BROWSER=1 to fail)');
} else {
  // VS Code's own structure: a toast is drawn, and closed again after some seconds.
  const pages = await listen((request, response) => {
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
  const base = `http://127.0.0.1:${pages.port}`, browser = await launch(bin), port = browser.port;
  after(async () => { await browser.close(); pages.close(); });

  // Each case gets its own window, closed at the end.
  async function open(t, path) {
    const before = new Set((await targets(port)).map((target) => target.id));
    await browser.send('Target.createTarget', { url: base + path });
    const target = await until(10, async () => (await targets(port)).find((x) => !before.has(x.id) && x.url === base + path), 50);
    t.after(() => close(target));
    await until(10, () => cdp(target, (send) => evaluate(send, 'typeof ask === "function"')), 50);
    return { target, run: (expression) => cdp(target, (send) => evaluate(send, expression, { ms: 3000 })) };
  }
  async function close(target) {
    await browser.send('Target.closeTarget', { targetId: target.id }).catch(() => {});
    await until(10, async () => !(await targets(port)).some((x) => x.id === target.id), 50);
  }
  const busy = (ms) => `setTimeout(() => { for (const end = Date.now() + ${ms}; Date.now() < end;); }, 0)`;
  // How the packaged check uses it: at the quit, and when all starts are over.
  // At the quit the app shows one error on purpose, here in the last window that is open.
  async function showControl(text) {
    const open = (await targets(port)).filter((x) => x.url.includes('workbench.html'));
    if (open.length) await cdp(open[0], (send) => evaluate(send, `toast('error', ${JSON.stringify(text)}, 0)`, { ms: 500 }));
  }
  const seen = async (w, show = showControl) => { await w.finish(show); return w.result(); };
  function watch(t, options) { const w = watchNotifications(port, { proof: 1, ...options }); t.after(() => w.close()); return w; }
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
    assert.deepEqual(await seen(w), ['could not save the page', 'after the folder opened']);
  });

  test('an error that was on screen before the watch began is kept', async (t) => {
    const { run } = await open(t, '/workbench.html');
    await run("toast('error', 'early', 0)");
    assert.deepEqual(await seen(watch(t)), ['early']);
  });

  test('a clean start is clean', async (t) => {
    const w = watch(t), { run } = await open(t, '/workbench.html');
    await until(10, () => w.documents === 1, 50);
    await run("toast('info', 'hello', 0); toast('warning', 'careful', 0)");
    await sleep(200);
    assert.deepEqual(await seen(w), []);
  });

  // A watch that began too late, or not at all, must stay known whatever happens to the window afterwards.
  const tooLate = /error notifications: .*the watch began \d+ ms after the page/;
  async function late(t) {
    const page = await open(t, '/workbench.html?late');
    await page.run("toast('error', 'nobody saw this', 100)");
    await sleep(700);
    const w = watch(t, { late: 500, ms: 1000 });
    await until(10, () => w.documents === 1, 50);
    return { ...page, w };
  }

  test('a late watch is an error', async (t) => { const { w } = await late(t); await assert.rejects(seen(w), tooLate); });

  test('a late watch is an error also after the window reloaded', async (t) => {
    const { w, run } = await late(t);
    await run('location.reload()');
    await until(10, () => w.documents === 2, 50);
    assert.ok(await run('performance.now()') < 5000, 'control: the open page is young');
    await assert.rejects(seen(w), tooLate);
  });

  test('a late watch is an error also after another window took its place', async (t) => {
    const { w, target } = await late(t);
    await open(t, '/workbench.html?second');
    await close(target);
    await until(10, () => w.documents === 2, 50);
    await assert.rejects(seen(w), tooLate);
  });

  test('a page that reloaded or closed before it could be watched is an error', async (t) => {
    const { target, run } = await open(t, '/workbench.html?hanging');
    await run("toast('error', 'nobody saw this', 0); setTimeout(() => { for (const end = Date.now() + 1500; Date.now() < end;); location.reload(); }, 0)");
    await sleep(100);
    const w = watch(t);
    await until(10, () => w.documents > 0, 50);
    await assert.rejects(seen(w), /before (it|the page) was watched/);
    await close(target);

    const closing = await open(t, '/workbench.html?hanging-and-closed');
    await closing.run(`toast('error', 'nobody saw this', 0); ${busy(2500)}`);
    await sleep(100);
    const w2 = watch(t, { ms: 300 });
    await sleep(700);
    await close(closing.target);
    await open(t, '/workbench.html');
    await until(10, () => w2.documents === 1, 50);
    await assert.rejects(seen(w2), /a window was gone before it was watched/);
  });

  test('a page in the middle that was not watched is an error, although the first and the last one were', async (t) => {
    const { target, run } = await open(t, '/workbench.html');
    const other = await connect(target); // its script runs first and keeps the watch out of the next page
    await other.send('Page.enable');
    await other.send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__hpsSmokeWatch = true' });
    const w = watch(t);
    await until(10, () => w.documents === 1, 50);
    await run('location.reload()');
    await until(10, () => run("performance.now() < 5000 && typeof toast === 'function'").catch(() => false), 50);
    await run("toast('error', 'nobody saw this', 100)");
    await sleep(200);
    assert.equal(w.documents, 1, 'control: this page has not reported in');
    other.close();
    await sleep(100);
    await run('location.reload()');
    await until(10, () => w.documents === 2, 50);
    await assert.rejects(seen(w), /: a page was gone before it was watched$/);
  });

  test('two windows, one of them closed by the person, are watched as one start', async (t) => {
    const w = watch(t), first = await open(t, '/workbench.html?first'), second = await open(t, '/workbench.html?second');
    await until(10, () => w.documents === 2, 50);
    await first.run("toast('error', 'in the first', 0)"); await second.run("toast('error', 'in the second', 0)");
    await sleep(200);
    await close(first.target);
    assert.deepEqual((await seen(w)).sort(), ['in the first', 'in the second']);
  });

  test('no window, a window that stops answering, and a start that was not looked at to its end are errors', async (t) => {
    await assert.rejects(seen(watch(t)), /an error that was shown on purpose was not recorded/);
    const w = watch(t, { ms: 500 }), { run } = await open(t, '/workbench.html');
    await until(10, () => w.documents === 1, 50);
    const closed = watch(t);
    closed.close();
    for (const unfinished of [watch(t), closed]) assert.throws(() => unfinished.result(), /not watched to its end/);
    await run(busy(2000));
    await sleep(100);
    await assert.rejects(seen(w), /not watched to the end \(Runtime.evaluate: no answer in 500 ms\)/);
  });

  test('every start proves that an error of this app would be seen', async (t) => {
    const unseen = /an error that was shown on purpose was not recorded/;
    const w = watch(t), { run } = await open(t, '/workbench.html');
    await until(10, () => w.documents === 1, 50);
    await run("toast('error', 'a real one', 100)");
    assert.deepEqual(await seen(w), ['a real one'], 'the error that was shown on purpose does not count');
    w.close();
    await close((await targets(port)).find((x) => x.url.includes('workbench.html')));
    let page;
    for (const [show, outcome] of [
      [async () => {}, unseen], [async () => { throw Error('INJECTED'); }, /INJECTED/], [undefined, null],
      [async (text) => { await showControl(text); await sleep(200); await close(page.target); }, /there is no window to look at/],
    ]) {
      const w2 = watch(t); page = await open(t, '/workbench.html');
      await until(10, () => w2.documents === 1, 50);
      if (outcome) await assert.rejects(seen(w2, show), outcome); else assert.deepEqual(await seen(w2), []);
      w2.close();
      await close(page.target);
    }
    // Another version of VS Code that draws it in another way.
    const { run: run2 } = await open(t, '/workbench.html'), w3 = watch(t);
    await until(10, () => w3.documents === 1, 50);
    await assert.rejects(seen(w3, (text) => run2(`document.body.insertAdjacentHTML('beforeend', '<div class="notification-row"><div class="codicon-error"></div>${text}</div>')`)), unseen);
  });

  test('an app that does not answer, answers too late or goes away is an error', async (t) => {
    const nobody = await listen(() => {}); nobody.close(); await sleep(50);
    const refused = watchNotifications(nobody.port, { proof: 1 }); await sleep(300);
    await assert.rejects(seen(refused), /the app did not answer/);

    let opens;
    const slow = await listen(async (request, response) => {
      if (Date.now() < opens) { response.statusCode = 500; return response.end(); }
      response.end(await (await fetch(`http://127.0.0.1:${port}${request.url}`)).text());
    });
    t.after(slow.close);
    for (const [blind, outcome] of [[400, /the windows were not known for \d+ ms/], [5000, null]]) {
      const { target } = await open(t, '/workbench.html');
      opens = Date.now() + 800;
      const w = watchNotifications(slow.port, { blind, proof: 1 }); t.after(() => w.close());
      await until(10, () => w.documents === 1, 50);
      if (outcome) await assert.rejects(seen(w), outcome); else assert.deepEqual(await seen(w), []);
      w.close(); // one start has one watch, and the first one to see a page has it
      await close(target);
    }

    const other = await launch(bin), w = watchNotifications(other.port, { proof: 1 });
    await other.send('Target.createTarget', { url: `${base}/workbench.html` });
    await until(10, () => w.documents === 1, 50);
    await other.close();
    await assert.rejects(seen(w), /the connection to the app was lost/);
  });

  // The real reading, on these pages instead of VS Code's webviews.
  const ask = (path, times = {}) => folderQuestion(port, { seconds: 2, blind: 1000, every: 50, ms: 500, isPage: (x) => x.url.startsWith(base + path), ...times });

  test('the folder question is found and answered, and its absence is seen on a page that can be read', async (t) => {
    const { run } = await open(t, '/chat.html');
    assert.equal(await ask('/chat'), false);
    await run('setTimeout(ask, 700)');
    assert.equal(await ask('/chat'), true);
    assert.equal(await run('window.answered'), true);
  });

  test('a page that is gone, hangs, throws or is not the chat gives an error, not "no question"', async (t) => {
    const unknown = /the question about the folder: the page could not be read for \d+ ms, so it is not known/;
    await assert.rejects(ask('/chat'), unknown, 'no page');
    await assert.rejects(watchFor(async () => { throw Error('no DevTools connection'); }, { seconds: 2, what: 'the question about the folder', blind: 300, every: 50 }), unknown);
    await open(t, '/other.html');
    await assert.rejects(ask('/other'), unknown, 'a page without the chat');

    const broken = await open(t, '/chat.html?broken');
    await broken.run("document.querySelector = () => { throw Error('broken'); }; 0");
    await assert.rejects(ask('/chat.html?broken'), unknown, 'the page answers with an error');
    await assert.rejects(broken.run('document.querySelector()'), /the page could not answer: Error: broken/);
    await open(t, '/chat.html?good');
    await assert.rejects(ask('/chat'), unknown, 'one page can be read, but the question could be on the other');
    await close(broken.target);

    const hanging = await open(t, '/chat.html?hanging');
    await hanging.run('setTimeout(() => { for (const end = Date.now() + 2200; Date.now() < end;); }, 800)');
    await assert.rejects(ask('/chat.html?hanging'), unknown, 'it answers at first and then hangs past the end');

    const closing = await open(t, '/chat.html?closing');
    setTimeout(() => close(closing.target), 1500);
    await assert.rejects(ask('/chat.html?closing'), unknown, 'it goes away shortly before the end');
  });

  test('a terminal: seen, not there, or not known because the keys or the window did not answer', async (t) => {
    const { target, run } = await open(t, '/workbench.html');
    const inWorkbench = (calls) => cdp(target, calls);
    const keys = (more = '') => () => run(`dispatchEvent(new KeyboardEvent('keydown', { key: '~', ctrlKey: true, shiftKey: true })); ${more}`);
    const none = async () => 0;
    assert.equal(await terminalOpens(inWorkbench, keys(), none, 100), false);
    assert.equal(await terminalOpens(inWorkbench, keys(), async () => 1, 100), true, 'one that the window does not show');
    await assert.rejects(terminalOpens(inWorkbench, keys(), async () => undefined, 100), /the number of terminals is not known/);
    await assert.rejects(terminalOpens(inWorkbench, keys(), async () => { throw Error('no extension host to ask'); }, 100), /no extension host/);
    await assert.rejects(terminalOpens(inWorkbench, async () => {}, none, 100), /did not reach the app/);
    await assert.rejects(terminalOpens(inWorkbench, () => run("dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', ctrlKey: true, shiftKey: true }))"), none, 100), /did not reach the app/);
    await assert.rejects(terminalOpens(inWorkbench, async () => { throw Error('osascript failed'); }, none, 100), /osascript failed/);
    await assert.rejects(terminalOpens(inWorkbench, keys("document.querySelector = () => { throw Error('broken'); }; 0"), none, 100), /the page could not answer: Error: broken/);
    await run('delete document.querySelector; 0');
    assert.equal(await terminalOpens(inWorkbench, keys("{ const x = document.createElement('div'); x.className = 'terminal-wrapper'; document.body.append(x); }"), none, 100), true);
    await close(target);
    await assert.rejects(terminalOpens(inWorkbench, keys(), none, 100));
  });

  test('a short pause is not a failure', async (t) => {
    const { run } = await open(t, '/chat.html');
    await run('setTimeout(() => { for (const end = Date.now() + 300; Date.now() < end;); }, 500)');
    assert.equal(await ask('/chat'), false);
  });
}
