// REQ-STUDIO-MAS-PACKAGE — how the packaged store check (scripts/release/mas-sandbox-smoke.mjs) sees what must not
// be there. A Mac App Store upload depends on it. What shows is written into the gate at once, from the start of the app
// until its process has ended, and so is each gap in the watch. The other observations give what they saw or an error.
// What the gate does with it: mas-sandbox-gate.smoke.mjs.
//
// It runs against a real headless Chromium, over the same DevTools protocol as the packaged app, and against a real
// Node process with an inspector, as the app's extension host is one.
// Without a browser those cases print NOT RUN; FOCUS_REQUIRE_BROWSER=1 (set by CI) makes that a failure.
// Run: node --experimental-strip-types test/mas-sandbox-watch.smoke.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { connect as dial, createServer as createWay } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import {
  askForTerminal, cdp, connect, crashesOf, crashReports, evaluate, exists, folderAccess, folderRemembered, inNode, sleep, targets, until, watchApp,
} from '../../../scripts/release/mas-sandbox-watch.mjs';
import { createGate, WATCHED } from '../../../scripts/release/mas-sandbox-gate.mjs';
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
  const dir = scratch(t), options = { control: 'sleep', seconds: 0.3, quiet: 0.5 };
  await assert.rejects(crashesOf(dir, 'HypeProof Studio', { ...options, crash() {} }), /macOS wrote no crash report for sleep, so it is not known/);
  await assert.rejects(crashesOf(dir, 'HypeProof Studio', { ...options, crash() { throw Error('cannot crash'); } }), /cannot crash/);
  const crash = () => writeFileSync(join(dir, 'sleep-2026.ips'), '');
  assert.deepEqual(await crashesOf(dir, 'HypeProof Studio', { ...options, crash }), []);
  // The report of the app may come after the one of the small program.
  setTimeout(() => writeFileSync(join(dir, 'HypeProof Studio-2026.ips'), ''), 250);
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
  // VS Code's own structure. A window draws a toast and closes it again after some seconds. A webview has a frame in
  // which the chat is written, as `active-frame`.
  const draw = `const unread = [], toast = (kind, text, ms, into = document.body) => {
      const item = document.createElement('div'); item.className = 'notification-list-item';
      const icon = document.createElement('div'); icon.className = 'notification-list-item-icon codicon';
      const message = document.createElement('div'); message.className = 'notification-list-item-message';
      item.append(icon, message); into.append(item);
      const entry = [kind, text]; if (into === document.body) unread.push(entry);
      icon.classList.add('codicon-' + kind); message.textContent = text; // filled after it is in the page, as VS Code does
      if (ms) setTimeout(() => { item.remove(); unread.splice(unread.indexOf(entry), 1); }, ms); // somebody closed it
    };
    const list = () => { const center = document.createElement('div'); center.className = 'notifications-center'; document.body.append(center); for (const [kind, text] of unread) toast(kind, text, 0, center); };
    const terminal = (ms) => { const x = document.createElement('div'); x.className = 'terminal-wrapper'; document.body.append(x); setTimeout(() => x.remove(), ms); };`;
  const chat = `<textarea></textarea><script>const ask = (ms) => { const b = document.createElement('button'); b.dataset.folderFull = '';
      b.onclick = () => { top.answered = true; b.remove(); }; document.body.append(b); if (ms) setTimeout(() => b.remove(), ms); };</` + 'script>';
  const pages = await listen(async (request, response) => {
    const { pathname: path, searchParams } = new URL(request.url, 'http://x');
    response.setHeader('content-type', 'text/html');
    if (path === '/fake.html') await sleep(200); // the frame is empty for a moment, and then keeps its window for this page
    if (path === '/webview.html') {
      return response.end(`<!doctype html><meta charset="utf-8"><body><script>
        const frame = document.createElement('iframe'); frame.id = 'pending-frame'; frame.src = '/fake.html';
        frame.onload = () => { frame.onload = null; const d = frame.contentDocument; d.open(); d.write(${JSON.stringify(searchParams.has('empty') ? '<p>' : chat).replace('</script>', '<\\/script>')}); d.close(); frame.id = 'active-frame'; window.ready = true; };
        document.body.append(frame); const ask = (ms) => frame.contentWindow.eval('ask')(ms);</script>`);
    }
    const inside = searchParams.get('webview'); // a webview is on another site than its window, so it has a process of its own
    response.end(`<!doctype html><meta charset="utf-8"><body><script>${draw} window.ready = true; if (${searchParams.has('flash')}) { toast('error', 'at once', 0); Promise.resolve().then(() => { document.querySelector('.notification-list-item').remove(); unread.length = 0; }); }</script>${inside ? `<iframe src="http://localhost:${request.socket.localPort}/webview.html?${inside}"></iframe>` : ''}`);
  });
  const base = `http://127.0.0.1:${pages.port}`, browser = await launch(bin, 1, { args: ['--site-per-process'] }), port = browser.port;
  after(async () => { await browser.close(); pages.close(); });
  const kinds = {
    window: (target) => target.type === 'page' && target.url.includes('workbench.html'),
    webview: (target) => target.url.includes('/webview.html'),
    other: (target) => target.type === 'page' && target.url.startsWith(base), // the browser has an empty page of its own
  };

  async function close({ target }) {
    await browser.send('Target.closeTarget', { targetId: target.id }).catch(() => {});
    await until(10, async () => !(await targets(port)).some((x) => x.id === target.id), 50);
  }
  // Each case gets its own windows, closed at the end.
  async function open(t, path = '/workbench.html') {
    const before = new Set((await targets(port)).map((target) => target.id));
    await browser.send('Target.createTarget', { url: base + path });
    const target = await until(10, async () => (await targets(port)).find((x) => !before.has(x.id) && x.url === base + path), 50);
    const page = { target, run: (expression) => cdp(target, (send) => evaluate(send, expression, { ms: 3000 })) };
    t.after(() => close(page));
    await until(10, () => page.run('window.ready === true').catch(() => false), 50);
    return page;
  }
  const busy = (ms, then = '') => `setTimeout(() => { for (const end = Date.now() + ${ms}; Date.now() < end;); ${then} }, 0)`;

  // The way to one start of the app: its DevTools port. The app has gone when the way is closed.
  async function wayTo(t) {
    const sockets = new Set();
    const server = createWay((near) => {
      const far = dial(port, '127.0.0.1');
      for (const [a, b] of [[near, far], [far, near]]) { sockets.add(a); a.pipe(b); a.on('error', () => {}); a.on('close', () => { sockets.delete(a); b.destroy(); }); }
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const cut = () => { server.close(); for (const socket of sockets) socket.destroy(); };
    t.after(cut);
    return { port: server.address().port, cut };
  }
  /** One start of the app, watched as the packaged check does it. `quit` is its end, with what happens in it. */
  async function start(t, { way, ...options } = {}) {
    way ??= await wayTo(t);
    const gate = createGate(), w = watchApp(way.port, gate.watch(), { proof: 1, brief: 2000, kinds, ...options });
    t.after(() => w.close());
    const inWindow = async (expression) => {
      const window = (await targets(port)).find(kinds.window);
      if (window) await cdp(window, (send) => evaluate(send, expression, { ms: 500 }));
    };
    // What the app can be asked for.
    const app = { show: (text) => inWindow(`toast('error', ${JSON.stringify(text)}, 0)`), list: () => inWindow('list()'), terminals: async () => 0 };
    const noted = (list) => { const { observed } = gate.report(true); return Object.fromEntries(WATCHED.filter((name) => observed[name][list]).map((name) => [name, observed[name][list].map((x) => x.replace('start 1: ', ''))])); };
    const ended = () => w.ended({ code: 0, signal: null, at: Date.now() });
    return {
      w, way, ...app, ended, against: () => noted('against'), unknown: () => noted('unknown'), prove: (odd = {}) => w.prove({ ...app, ...odd }),
      over: () => gate.report(true).starts.watched_until_the_exit === 1,
      watched: (n) => until(10, () => w.seen.pages >= n, 20).then((ok) => assert.ok(ok, `${w.seen.pages} of ${n} pages`)),
      async quit({ prove = {}, meanwhile } = {}) {
        if (prove) await w.prove({ ...app, ...prove });
        await meanwhile?.();
        for (const target of (await targets(port)).filter(kinds.window)) await close({ target });
        await sleep(50);
        way.cut();
        await sleep(50);
        return ended();
      },
    };
  }
  const clean = (app) => { assert.deepEqual(app.unknown(), {}); assert.deepEqual(app.against(), {}); };
  const gap = (app, why, names = WATCHED) => {
    assert.deepEqual(Object.keys(app.unknown()), names);
    for (const name of names) { const noted = app.unknown()[name].join('; '); assert.match(noted, why, `${name}: ${noted}`); }
  };
  const chatOnly = ['no_folder_question'];

  test('a clean start is clean, and it is watched until the app has ended', async (t) => {
    const app = await start(t), { run } = await open(t, '/workbench.html?webview=1');
    await app.watched(3);
    await run("toast('info', 'hello', 0); toast('warning', 'careful', 0)");
    await sleep(200);
    assert.equal(app.over(), false);
    const end = await app.quit();
    clean(app);
    assert.equal(app.over(), true, 'the watch in the gate is ended by who watched');
    assert.equal(app.w.seen.proven, true); assert.equal(app.w.seen.inputs, 1, 'the chat is in a frame of a webview, which has a process of its own');
    assert.equal(end.windows_closed.length, 1); assert.ok(end.windows_closed[0] >= end.connection_lost && end.connection_lost >= 0);
    for (const kind of ['window', 'webview']) assert.ok(app.w.seen.oldest[kind] > 0 && app.w.seen.oldest[kind] < 2000, `${kind}: ${app.w.seen.oldest[kind]}`);
  });

  test('an error is kept after it is closed and after the window reloads', async (t) => {
    const app = await start(t), { run } = await open(t, '/workbench.html?flash'), shown = "[...document.querySelectorAll('.notification-list-item')].filter(n => n.querySelector('.codicon-error')).length";
    await app.watched(1);
    await run("toast('info', 'just so you know', 0); toast('error', 'could not save the page', 150)");
    await sleep(400);
    await run('location.reload()');
    await app.watched(2);
    assert.equal(await run(shown), 0, 'control: a look at the end finds nothing');
    await run("toast('error', 'after the folder opened', 150)");
    await sleep(400);
    assert.equal(await run(shown), 0);
    await app.quit();
    // The page that was open first may have shown its error before anybody looked. The next one is watched from its first line.
    const errors = app.against().no_error_notification;
    assert.deepEqual(errors.slice(errors.indexOf('could not save the page')), ['could not save the page', 'at once', 'after the folder opened']);
    assert.deepEqual(Object.keys(app.against()), ['no_error_notification']);
    assert.deepEqual(app.unknown(), {});
  });

  test('an error from before the watch, errors in two windows, one that is only in the list, and a terminal that shows for a moment are kept', async (t) => {
    const first = await open(t, '/workbench.html?first');
    await first.run("toast('error', 'early', 0)");
    const app = await start(t), second = await open(t, '/workbench.html?second');
    await app.watched(2);
    await second.run("toast('error', 'in the second', 0); terminal(30)");
    await sleep(200);
    await close(first); // by the person
    await second.run("unread.push(['error', 'too many at once'])"); // VS Code shows only the list then
    await app.quit();
    assert.deepEqual(app.against(), { no_error_notification: ['early', 'in the second', 'too many at once'], no_terminal: ['a terminal is in the window'] });
    assert.deepEqual(app.unknown(), {});
  });

  // ---- A watch that began too late, or not at all, stays known whatever happens to the window afterwards ----

  async function late(t) {
    const page = await open(t, '/workbench.html?late');
    await page.run("toast('error', 'nobody saw this', 600); terminal(600)");
    await sleep(800);
    const app = await start(t, { brief: 500 });
    await app.watched(1);
    return { ...page, app };
  }
  const tooLate = /^the watch of a window began \d+ ms after its page/;
  test('a late watch is a gap', async (t) => { const { app } = await late(t); await app.quit(); assert.deepEqual(app.against(), {}, 'control: nobody saw it'); gap(app, tooLate); });
  test('a late watch is a gap also after the window reloaded', async (t) => {
    const { app, run } = await late(t);
    await run('location.reload()');
    await app.watched(2);
    await app.quit(); gap(app, tooLate);
  });
  test('a late watch is a gap also after another window took its place', async (t) => {
    const { app, target } = await late(t);
    await open(t, '/workbench.html?second');
    await close({ target });
    await app.watched(2);
    await app.quit(); gap(app, tooLate);
  });

  test('a page that reloaded or closed before it could be watched is a gap', async (t) => {
    const reloading = await open(t, '/workbench.html?reloading');
    await reloading.run(`toast('error', 'nobody saw this', 0); ${busy(1500, 'location.reload();')}`);
    await sleep(100);
    const app = await start(t, { brief: 1000 });
    await app.watched(1);
    await app.quit(); gap(app, /before it was watched/);

    const closing = await open(t, '/workbench.html?closing');
    await closing.run(`toast('error', 'nobody saw this', 0); ${busy(2500)}`);
    await sleep(100);
    const app2 = await start(t, { ms: 300 });
    await sleep(700);
    await close(closing);
    await open(t);
    await app2.watched(1);
    await app2.quit(); gap(app2, /a window was gone before it was watched/);
  });

  // Its script runs first and takes away what the watch reports with, in the next page.
  async function keepOut(target) {
    const other = await connect(target);
    await other.send('Page.enable');
    await other.send('Page.addScriptToEvaluateOnNewDocument', { source: "Object.defineProperty(window, 'hpsSmokeReport', { value: undefined })" });
    return other;
  }
  const reload = async (page) => { await page.run('window.ready = false; location.reload()'); await until(10, () => page.run('window.ready === true').catch(() => false), 20); };
  test('a page in the middle that was not watched is a gap, although the first and the last one were', async (t) => {
    const page = await open(t), other = await keepOut(page.target), app = await start(t);
    await app.watched(1);
    await reload(page);
    await page.run("toast('error', 'nobody saw this', 100)");
    await sleep(200);
    assert.equal(app.w.seen.pages, 1, 'control: this page has not reported in');
    other.close();
    await sleep(100);
    await page.run('location.reload()');
    await app.watched(2);
    await app.quit(); gap(app, /^a page of a window was gone before it was watched$/);
  });

  test('a window of another kind that stays open is a gap: nobody looks into it', async (t) => {
    for (const [stays, why] of [[0, null], [700, /^another window was open: .*\/sessions\.html$/]]) {
      const app = await start(t, { brief: stays ? 500 : 5000 });
      await open(t); await app.watched(1);
      const other = await open(t, '/sessions.html');
      await other.run("toast('error', 'in another window', 0)");
      await sleep(stays);
      await close(other);
      await app.quit();
      if (why) assert.match(app.unknown().no_error_notification?.join('; '), why); else clean(app);
    }
    const app = await start(t, { brief: 500 });
    await open(t); await app.watched(1); await open(t, '/sessions.html'); await sleep(700);
    await app.quit(); assert.match(app.unknown().no_error_notification?.join('; '), /another window was open/, 'also when it is open to the end');
  });

  // ---- The proof before the quit ----

  test('every start proves that an error of this app would be seen, and that each page is watched', async (t) => {
    const unseen = /^an error that was shown on purpose was not seen/;
    for (const [prove, why] of [
      [{ show: async () => {} }, unseen], [{ show: async () => { throw Error('INJECTED'); } }, /^INJECTED/], [null, /^the app quit without the proof that an error is seen$/],
      // Another version of VS Code that draws it in another way.
      [{ show: (text) => page.run(`document.body.insertAdjacentHTML('beforeend', '<div class="notification-row"><div class="codicon-error"></div>${text}</div>')`) }, unseen],
      [{ show: async (text) => { await app.show(text); await sleep(200); await close(page); } }, /^there is no window to look at/],
      [{ show: async (text) => { await app.show(text); await sleep(200); await page.run(busy(4000)); await sleep(100); } }, /^a page has lost its watch \(window: Runtime.evaluate: no answer in 500 ms\)/],
      [{ show: async (text) => { await app.show(text); await page.run('window.__hpsSmokeWatch = false; 0'); } }, /^a page has lost its watch/],
      [{ list: async () => {} }, /^the list of notifications did not open/], [{ list: async () => { throw Error('INJECTED'); } }, /^INJECTED/],
    ]) {
      var app = await start(t, { ms: 500 }), page = await open(t);
      await app.watched(1);
      await app.quit({ prove }); gap(app, why);
      await close(page);
    }
    const nothing = await start(t);
    await sleep(200);
    await nothing.quit(); gap(nothing, unseen);
  });

  test('the terminals are counted before the quit, also those that are not on screen', async (t) => {
    for (const [terminals, against, unknown] of [
      [async () => 2, { no_terminal: ['2 at the quit'] }, {}], [async () => undefined, {}, { no_terminal: ['the number of terminals at the quit: undefined'] }],
      [async () => { throw Error('no extension host to ask'); }, {}, { no_terminal: ['the number of terminals at the quit: no extension host to ask'] }], [undefined, {}, { no_terminal: ['the number of terminals at the quit: undefined'] }],
    ]) {
      const app = await start(t), page = await open(t);
      await app.watched(1);
      await app.quit({ prove: { terminals } });
      assert.deepEqual(app.against(), against); assert.deepEqual(app.unknown(), unknown);
      await close(page);
    }
  });

  test('an app that does not answer, or that answers too late, is a gap', async (t) => {
    const nobody = await wayTo(t); nobody.cut(); await sleep(50);
    const app = await start(t, { way: nobody });
    await sleep(300);
    await app.quit({ prove: null }); gap(app, /; the app did not answer$/);
    await app.prove(); gap(app, /the app did not answer; the app did not answer$/);

    let opens;
    const slow = await listen(async (request, response) => {
      if (Date.now() < opens) { response.statusCode = 500; return response.end(); }
      response.end((await (await fetch(`http://127.0.0.1:${way.port}${request.url}`)).text()));
    });
    t.after(slow.close);
    for (const [brief, why] of [[1000, /a window changed its page before it was watched/], [8000, null]]) {
      var way = await wayTo(t);
      opens = Date.now() + 2200;
      const app2 = await start(t, { way: { port: slow.port, cut: way.cut }, brief }), page = await open(t);
      await sleep(1600);
      await reload(page); // the page that is watched is young, and what the one before it showed is not known
      await app2.watched(1);
      await app2.quit(); if (why) gap(app2, why); else clean(app2);
      assert.ok(app2.w.seen.unknown_for >= 2000, 'and it is in the evidence');
    }
  });

  // ---- After the proof, until the process has ended ----

  test('what shows while the app quits counts', async (t) => {
    const app = await start(t), page = await open(t, '/workbench.html?webview=1');
    await app.watched(3);
    const webview = await until(10, async () => (await targets(port)).find(kinds.webview), 50);
    await until(10, () => cdp(webview, (send) => evaluate(send, 'window.ready === true')).catch(() => false), 50);
    await app.quit({ async meanwhile() {
      await page.run("toast('error', 'could not save at the quit', 50); { const x = document.createElement('div'); x.className = 'integrated-terminal'; document.body.append(x); }");
      await cdp(webview, (send) => evaluate(send, 'ask(50)'));
      await sleep(150);
    } });
    assert.deepEqual(app.against(), { no_error_notification: ['could not save at the quit'], no_folder_question: ['Studio asks what its AI may do in the folder'], no_terminal: ['a terminal is in the window'] });
    assert.deepEqual(app.unknown(), {});
  });

  test('a connection that is lost after the proof, while the app still runs, is a gap', async (t) => {
    const app = await start(t, { brief: 500 }), { run } = await open(t);
    await app.watched(1);
    await app.prove();
    clean(app);
    app.way.cut();
    await sleep(100);
    await run("toast('error', 'nobody saw this', 100)"); // the app is alive
    await sleep(500);
    await app.quit({ prove: null });
    gap(app, /^the connection to the app was lost \d+ ms before its exit$/);
    assert.deepEqual(app.against(), {});
  });

  test('a page that comes after the proof and is not watched is a gap', async (t) => {
    const { target, run } = await open(t), other = await keepOut(target), app = await start(t);
    await app.watched(1);
    await app.prove();
    clean(app);
    await app.quit({ prove: null, async meanwhile() { await run('location.reload()'); await sleep(300); } });
    gap(app, /^a page of a window was gone before it was watched$/);
    other.close();
  });

  test('the connection ends with the process, and an exit without its time does not end the watch', async (t) => {
    const app = await start(t, { brief: 1000 });
    await open(t); await app.watched(1);
    await app.prove();
    await assert.rejects(app.w.ended({ code: 0, signal: null }), /the time of the exit is not known/);
    await assert.rejects(app.w.ended({ at: Date.now() }), /only the exit of the app ends a watch/);
    await assert.rejects(app.w.ended());
    assert.equal(app.over(), false);
    await app.ended(); gap(app, /the connection is still open after the app/);
  });

  test('a real process that quits, and one that crashes: the connection ends with it', async (t) => {
    for (const end of ['Browser.close', 'Browser.crash']) {
      const own = await launch(bin), app = await start(t, { way: { port: own.port, cut() {} } });
      t.after(() => own.close());
      await own.send('Target.createTarget', { url: `${base}/workbench.html` });
      await app.watched(1);
      const window = (await targets(own.port)).find(kinds.window), inWindow = (expression) => cdp(window, (send) => evaluate(send, expression));
      await app.prove({ show: (text) => inWindow(`toast('error', ${JSON.stringify(text)}, 0)`), list: () => inWindow('list()') });
      clean(app);
      const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${own.port}/json/version`)).json();
      await cdp({ webSocketDebuggerUrl }, (send) => send(end, {}, 500)).catch(() => {}); // it may be gone before it answers
      await until(10, async () => !(await targets(own.port).catch(() => [1])).length, 50);
      await app.ended(); clean(app);
    }
  });

  // ---- The question about the folder ----

  const question = { no_folder_question: ['Studio asks what its AI may do in the folder'] };
  test('the question is written down before it is answered, and no later trouble takes it back', async (t) => {
    const app = await start(t), a = await open(t, '/webview.html?a'), b = await open(t, '/webview.html?b');
    await open(t); await app.watched(5);
    await b.run(busy(1200)); // the other chat page cannot be read just now
    await a.run('ask()');
    assert.equal(await until(5, () => a.run('window.answered === true'), 50), true, 'and it is answered, to see the rest');
    assert.deepEqual(app.against(), question);
    await sleep(1300);
    assert.equal(await b.run('1 + 1'), 2, 'control: it can be read again');
    await reload(a);
    assert.equal(await a.run("document.querySelector('iframe').contentDocument.querySelector('[data-folder-full]') === null"), true, 'control: a look at the end finds nothing');
    await app.quit();
    assert.deepEqual(app.against(), question); assert.deepEqual(app.unknown(), {});
  });

  test('a question that shows for a moment, or just before the connection is lost, is kept', async (t) => {
    const app = await start(t, { brief: 500 }), page = await open(t, '/webview.html?a');
    await open(t); await app.watched(3);
    await page.run('ask(20)');
    await sleep(200);
    app.way.cut();
    await sleep(600);
    assert.deepEqual(app.against(), question);
    await app.quit({ prove: null });
    assert.deepEqual(app.against(), question); gap(app, /the connection to the app was lost/);
  });

  test('a chat page that was watched late, or that took the place of another one, is a gap for the question', async (t) => {
    const page = await open(t, '/webview.html?a'); await open(t);
    await page.run('ask(600)'); // the app can take it away by itself
    await sleep(800);
    const app = await start(t, { brief: 500 });
    await app.watched(3);
    await app.quit();
    assert.deepEqual(app.against(), {}, 'control: nobody saw the question');
    assert.match(app.unknown().no_folder_question.join('; '), /the watch of a webview began \d+ ms after its page/);

    await open(t);
    await page.run(`ask(0); ${busy(3500, 'location.reload();')}`);
    await sleep(100);
    const app2 = await start(t, { brief: 1000 });
    await app2.watched(3);
    await app2.quit();
    assert.deepEqual(app2.against(), {}, 'control: nobody saw the question');
    assert.match(app2.unknown().no_folder_question?.join('; '), /a (page of a )?webview (was gone|changed its page) before it was watched/);
  });

  test('a chat page that was not watched is a gap for the question only; one that was there for a moment is not', async (t) => {
    for (const [brief, stays, expected] of [[5000, 0, {}], [2000, 2500, { no_folder_question: ['a page of a webview was gone before it was watched'] }]]) {
      const page = await open(t, '/webview.html?a'), other = await keepOut(page.target), app = await start(t, { brief });
      await open(t); await app.watched(3);
      await reload(page);
      await page.run('ask(20)');
      await sleep(stays);
      await close(page); other.close();
      await app.quit();
      assert.deepEqual(app.against(), {}, 'control: nobody saw the question');
      assert.deepEqual(Object.fromEntries(Object.entries(app.unknown()).map(([name, why]) => [name, [...new Set(why)]])), expected);
    }
  });

  test('a webview that could not be watched and was closed again is a gap for the question only', async (t) => {
    const page = await open(t, '/webview.html?a');
    await page.run(busy(4000));
    await sleep(100);
    const app = await start(t, { ms: 300, brief: 2000 });
    await open(t); await app.watched(1);
    await sleep(2500);
    await close(page);
    await app.quit();
    gap(app, /^a webview was gone before it was watched$/, chatOnly);
  });

  test('a webview that comes back under the same id is watched again', async (t) => {
    const app = await start(t), page = await open(t, '/workbench.html?webview=1'), webview = async () => (await targets(port)).find(kinds.webview);
    await app.watched(3);
    const { id } = await webview();
    await page.run("document.querySelector('iframe').src = '/plain.html'; 0"); // the site of the window
    await until(10, async () => !await webview(), 50);
    await page.run(`document.querySelector('iframe').src = 'http://localhost:${pages.port}/webview.html?again'; 0`);
    const back = await until(10, webview, 50);
    assert.equal(back.id, id, 'control: it has the same id');
    await app.watched(5);
    await until(10, () => cdp(back, (send) => evaluate(send, 'window.ready === true')).catch(() => false), 50);
    await cdp(back, (send) => evaluate(send, 'ask(50)'));
    await sleep(150);
    await app.quit();
    assert.deepEqual(app.against(), question); assert.deepEqual(app.unknown(), {});
  });

  test('a chat page that has not reported in at the proof is a gap, and one without a message box is not counted as the chat', async (t) => {
    const page = await open(t, '/webview.html?empty'), other = await keepOut(page.target), app = await start(t, { brief: 5000 });
    await open(t); await app.watched(3);
    assert.equal(app.w.seen.inputs, 0);
    await page.run('location.reload()');
    await sleep(300);
    await app.quit(); gap(app, /^a page has not reported in \(webview/);
    other.close();
  });

  // ---- What a browser does not do by itself ----

  // A DevTools endpoint with one window, whose page is watched. The test says what it reports. `hidden` is open too, but
  // only in the list. `trouble.silent`: it does not answer what is open. `trouble.slow`: each answer takes so many ms.
  async function scripted(t, { refuse = {}, hidden = [], trouble = {} } = {}) {
    const sockets = new Set(), window = { targetId: 'W', type: 'page', url: `${base}/workbench.html` };
    let socket;
    const frame = (body) => Buffer.concat([body.length < 126 ? Buffer.from([0x81, body.length]) : Buffer.from([0x81, 126, body.length >> 8, body.length & 255]), body]);
    const send = (message) => socket.write(frame(Buffer.from(JSON.stringify(message))));
    const event = (method, params, sessionId) => send({ method, params, sessionId });
    const report = (kind, value, session = 'S-W') => event('Runtime.bindingCalled', { name: 'hpsSmokeReport', executionContextId: 1, payload: JSON.stringify({ kind, value }) }, session);
    const on = async ({ id, method, params, sessionId }) => {
      if (method === 'Target.getTargets' && trouble.slow) await sleep(trouble.slow);
      while (method === 'Target.getTargets' && trouble.silent && !socket.destroyed) await sleep(10); // it answers later
      if (refuse[method]) return send({ id, sessionId, error: { message: refuse[method] } });
      if (method === 'Target.setDiscoverTargets') event('Target.targetCreated', { targetInfo: window });
      if (method === 'Runtime.enable') event('Runtime.executionContextCreated', { context: { id: 1, origin: base, auxData: { isDefault: true, frameId: sessionId.slice(2) } } }, sessionId);
      if (method === 'Runtime.evaluate' && params.expression.includes('MutationObserver')) report('page', 10, sessionId);
      send({ id, sessionId, result: { 'Target.attachToTarget': { sessionId: `S-${params.targetId}` }, 'Target.getTargets': { targetInfos: [window, ...hidden] }, 'Runtime.evaluate': { result: { value: true } } }[method] ?? {} });
    };
    const server = createServer((request, response) => response.end(JSON.stringify({ webSocketDebuggerUrl: `ws://127.0.0.1:${server.address().port}/browser` })));
    server.on('connection', (s) => { sockets.add(s); s.on('error', () => {}); });
    server.on('upgrade', (request, s) => {
      socket = s;
      s.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash('sha1').update(`${request.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')}\r\n\r\n`);
      let rest = Buffer.alloc(0);
      s.on('data', (data) => {
        for (rest = Buffer.concat([rest, data]); rest.length > 5;) {
          const long = (rest[1] & 127) === 126, at = long ? 4 : 2, length = long ? rest.readUInt16BE(2) : rest[1] & 127;
          if (rest.length < at + 4 + length) return;
          const mask = rest.subarray(at, at + 4), body = Buffer.from(rest.subarray(at + 4, at + 4 + length)).map((byte, i) => byte ^ mask[i % 4]), text = (rest[0] & 15) === 1;
          rest = rest.subarray(at + 4 + length);
          if (text) on(JSON.parse(body));
        }
      });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const cut = () => { for (const s of sockets) s.destroy(); server.close(); };
    t.after(cut);
    const app = await start(t, { way: { port: server.address().port, cut }, brief: 500 });
    return { ...app, event, report, prove: (odd = {}) => app.prove({ show: (text) => report('error', text), list() {}, ...odd }), async end() { await sleep(50); cut(); await app.ended(); } };
  }

  test('a window that the app stops reporting is a gap, and one that it never reported is found and watched', async (t) => {
    const good = await scripted(t);
    await good.watched(1); await good.prove();
    good.event('Target.targetDestroyed', { targetId: 'W' });
    await good.end(); clean(good);

    for (const closes of [true, false]) {
      const app = await scripted(t);
      await app.watched(1); await app.prove();
      app.event('Target.detachedFromTarget', { sessionId: 'S-W', targetId: 'W' });
      await sleep(700);
      if (closes) app.event('Target.targetDestroyed', { targetId: 'W' });
      await app.end(); gap(app, /^the app stopped reporting a window that was open$/);
    }
    // A browser that is busy does this: about one time in ten, Chromium reports the webview only when it is asked for the list.
    const hidden = await scripted(t, { hidden: [{ targetId: 'X', type: 'iframe', url: `${base}/webview.html?hidden` }] });
    await hidden.watched(2);
    hidden.report('question', question.no_folder_question[0], 'S-X');
    await hidden.prove();
    await hidden.end(); assert.deepEqual(hidden.against(), question); assert.deepEqual(hidden.unknown(), {});

    const refused = await scripted(t, { refuse: { 'Target.setDiscoverTargets': 'not allowed' } });
    await sleep(200);
    refused.event('Target.targetCreated', { targetInfo: { targetId: 'W', type: 'page', url: `${base}/workbench.html` } });
    await refused.watched(1); await refused.prove();
    await refused.end(); gap(refused, /^the windows are not known \(not allowed\)$/);
  });

  test('an app that does not say for a while what is open is a gap, also just before its end', async (t) => {
    for (const [silent, why] of [[200, null], [800, /^what was open is not known for \d{3,4} ms(; what was open is not known for \d{3,4} ms)*$/]]) for (const atTheEnd of [false, true]) {
      const trouble = {}, app = await scripted(t, { trouble });
      await app.watched(1); await app.prove(); await sleep(150);
      trouble.silent = true;
      await sleep(silent);
      trouble.silent = atTheEnd;
      if (!atTheEnd) await sleep(150);
      await app.end(); if (why) gap(app, why); else clean(app);
      if (why) assert.ok(app.w.seen.unknown_for >= 800, 'and it is in the evidence');
    }
    // An answer may be as old as its question: what opens just after one, and closes just before the next, is in neither.
    const trouble = {}, slow = await scripted(t, { trouble });
    await slow.watched(1); await slow.prove(); clean(slow);
    trouble.slow = 350;
    await sleep(1000);
    trouble.slow = 0;
    await slow.end(); gap(slow, /^what was open is not known for \d{3} ms/);
  });

  test('a page that was not watched when the connection ended is a gap', async (t) => {
    const app = await scripted(t);
    await app.watched(1); await app.prove();
    app.event('Runtime.executionContextsCleared', {}, 'S-W');
    app.event('Runtime.executionContextCreated', { context: { id: 2, origin: base, auxData: { isDefault: true, frameId: 'W' } } }, 'S-W'); // it never reports in
    await sleep(50);
    clean(app);
    await app.end(); gap(app, /^a page of a window was gone before it was watched$/);
  });

  // ---- The terminal ----

  test('asking for a terminal: the presses and the terminals, or not known because the keys or the window did not answer', async (t) => {
    const page = await open(t), inWorkbench = (calls) => cdp(page.target, calls), none = async () => 0;
    const press = (init = "key: '~'", more = '') => () => page.run(`dispatchEvent(new KeyboardEvent('keydown', { ${init}, ctrlKey: true, shiftKey: true })); ${more}`);
    assert.deepEqual(await askForTerminal(inWorkbench, press(), none, 100), { keys: 1, terminals: 0 });
    assert.equal((await askForTerminal(inWorkbench, press(), async () => 1, 100)).terminals, 1);
    await assert.rejects(askForTerminal(inWorkbench, async () => {}, none, 100), /did not reach the app/);
    await assert.rejects(askForTerminal(inWorkbench, press("key: 'Shift'"), none, 100), /did not reach the app/);
    await assert.rejects(askForTerminal(inWorkbench, async () => { throw Error('osascript failed'); }, none, 100), /osascript failed/);
    await assert.rejects(askForTerminal(inWorkbench, press(), async () => undefined, 100), /the number of terminals is not known/);
    await assert.rejects(askForTerminal(inWorkbench, press(), async () => { throw Error('no extension host to ask'); }, 100), /no extension host/);
    await assert.rejects(askForTerminal(inWorkbench, press(undefined, "Object.defineProperty(window, '__hpsKeys', { get() { throw Error('broken'); } }); 0"), none, 100), /the page could not answer: Error: broken/);
    await close(page);
    await assert.rejects(askForTerminal(inWorkbench, press(), none, 100));
  });
}
