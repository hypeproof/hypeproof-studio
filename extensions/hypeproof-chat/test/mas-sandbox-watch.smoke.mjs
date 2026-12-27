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
  askForTerminal, cdp, connect, crashesOf, crashReports, crashReportsIn, evaluate, exists, folderAccess, folderRemembered, inNode, KINDS, previewOf, processEnded, servesPage, sleep, targets, until, watchApp,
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
  // After the report on purpose the folder is there. A folder that is gone again is not "no report".
  const gone = join(scratch(t), 'DiagnosticReports');
  setTimeout(() => rmSync(gone, { recursive: true }), 250);
  await assert.rejects(crashesOf(gone, 'HypeProof Studio', { ...options, crash: () => { mkdirSync(gone); writeFileSync(join(gone, 'sleep-2026.ips'), ''); } }), /ENOENT/);
});

test('which pages are Studio\'s, by the addresses of the packaged app', () => {
  const kindOf = (url) => Object.keys(KINDS).filter((kind) => KINDS[kind](url));
  const files = 'vscode-file://vscode-app/Applications/HypeProof%20Studio.app/Contents/Resources/app/out/vs';
  assert.deepEqual(kindOf(`${files}/code/electron-browser/workbench/workbench.html`), ['window']);
  assert.deepEqual(kindOf('vscode-webview://0k34/index.html?id=1&parentId=1'), ['webview']);
  for (const url of ['http://127.0.0.1:49254/index.html', 'https://example.test/', `${files}/sessions/electron-browser/sessions.html`, `${files}/workbench/contrib/processes/electron-browser/processExplorer.html`, 'file:///tmp/a.html', 'data:text/html,a', 'about:blank', '']) assert.deepEqual(kindOf(url), [], url);
});

test('a window of the web is the picture of the saved page only at its one address, with only the live-reload script put in', async (t) => {
  const folder = scratch(t), page = '<!-- made by Studio -->\n<!doctype html><title>Me</title><p>hello, and welcome to the first page that I made';
  writeFileSync(join(folder, 'index.html'), page); writeFileSync(join(folder, 'other.html'), page); writeFileSync(join(folder, 'picked.txt'), 'written');
  // Studio's server, in another process as in the app: the check waits for it. `?put=` says what it puts into the page, and where.
  const script = '<script>(function f(endpoint, i) { if (i < 1) new EventSource(endpoint); })("/__hp_livereload","",{"on":true},{"max":3});</script>';
  const server = spawn(process.execPath, ['-e', `const scripts = ${JSON.stringify({ reload: script, other: '<script>alert(1)</script>', twice: script + script, none: '' })};
    let put = 'reload', at = 'lead', odd = '';
    require('http').createServer((request, response) => {
      const url = new URL(request.url, 'http://x');
      if (url.pathname === '/set') { put = url.searchParams.get('put'); at = url.searchParams.get('at'); odd = url.searchParams.get('odd'); return response.end(); }
      let body; try { body = require('fs').readFileSync(require('path').join(${JSON.stringify(folder)}, decodeURIComponent(url.pathname)), 'utf8'); } catch { response.statusCode = 404; return response.end(); }
      if (url.pathname.endsWith('.html')) { const lead = new RegExp(${JSON.stringify(String.raw`^\s*(?:<!--[\s\S]*?-->\s*)*<!doctype[^>]*>`)}, 'i').exec(body)?.[0] ?? '', where = at === 'lead' ? lead.length : at === 'end' ? body.length : 0; body = body.slice(0, where) + scripts[put] + body.slice(where); }
      if (odd === 'changed') body = body.replace('Me', 'Us'); // as long as before
      if (odd === 'cut') { response.writeHead(200, { 'content-length': Buffer.byteLength(body) + 10 }); response.write(body); return setTimeout(() => response.destroy(), 50); }
      response.end(body);
    }).listen(0, '127.0.0.1', function () { console.log(this.address().port); });`], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => server.kill());
  const port = Number(await new Promise((r) => server.stdout.once('data', r))), at = `http://127.0.0.1:${port}`, index = `${at}/index.html`;
  const serving = async (put, where = 'lead', odd = '') => { await fetch(`${at}/set?put=${put}&at=${where}&odd=${odd}`); };
  assert.equal(servesPage(folder, 'index.html', index), true);
  for (const [put, where] of [['other', 'lead'], ['twice', 'lead'], ['none', 'lead'], ['reload', 'end'], ['reload', 'start']]) {
    await serving(put, where); assert.equal(servesPage(folder, 'index.html', index), false, `${put} at ${where}`);
  }
  for (const odd of ['changed', 'cut']) { await serving('reload', 'lead', odd); assert.equal(servesPage(folder, 'index.html', index), false, odd); }
  await serving('reload');
  // The same page in another folder, which the server would give too.
  const elsewhere = scratch(t), outside = `${at}/%2E%2E%2F${elsewhere.split('/').at(-1)}%2Findex.html`;
  writeFileSync(join(elsewhere, 'index.html'), page);
  for (const url of [`${at}/other.html`, `${at}/picked.txt`, `${at}/missing.html`, `${at}/`, outside, `${at}/./index.html`, `${index}?x=1`, `${index}?`, `${index}#x`, `${index}#`, `http://:secret@127.0.0.1:${port}/index.html`, `http://127.0.0.1:${port}/INDEX.html`,
    `http://localhost:${port}/index.html`, `https://127.0.0.1:${port}/index.html`, 'http://127.0.0.1/index.html', `http://u@127.0.0.1:${port}/index.html`, 'not a url', '']) {
    assert.equal(servesPage(folder, 'index.html', url), false, url);
  }
  // In a start, the first address that is the saved page is the only one.
  const isPreview = previewOf(folder);
  assert.equal(isPreview(`${at}/picked.txt`), false); assert.equal(isPreview(index), true); assert.equal(isPreview(index), true);
  const second = spawn(process.execPath, ['-e', `require('http').createServer((q, r) => r.end(require('fs').readFileSync(${JSON.stringify(join(folder, 'index.html'))}, 'utf8').replace('<!doctype html>', '<!doctype html>' + ${JSON.stringify(script)}))).listen(0, '127.0.0.1', function () { console.log(this.address().port); });`], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => second.kill());
  const other = `http://127.0.0.1:${Number(await new Promise((r) => second.stdout.once('data', r)))}/index.html`;
  assert.equal(servesPage(folder, 'index.html', other), true, 'control: it is the saved page too');
  assert.equal(isPreview(other), false);
  server.kill(); await new Promise((r) => server.once('exit', r));
  assert.equal(servesPage(folder, 'index.html', index), false, 'nobody answers');
});

test('the last list of crash reports needs the folder: macOS has made it', (t) => {
  const dir = join(scratch(t), 'DiagnosticReports');
  assert.deepEqual(crashReports(dir, 'HypeProof Studio'), [], 'while macOS has not made it');
  assert.throws(() => crashReportsIn(dir, 'HypeProof Studio'), /ENOENT/);
  mkdirSync(dir); writeFileSync(join(dir, 'HypeProof Studio-1.ips'), ''); writeFileSync(join(dir, 'sleep-1.ips'), '');
  assert.deepEqual(crashReportsIn(dir, 'HypeProof Studio'), ['HypeProof Studio-1.ips']);
});

test('a process has ended when it is gone, or when only its entry is left; a question without an answer is not an end', async (t) => {
  // The shell becomes `sleep`, which never asks how its child has ended.
  const parent = spawn('/bin/sh', ['-c', 'sleep 0.2 & echo $!; exec sleep 30'], { stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(() => parent.kill());
  const child = Number(await new Promise((r) => parent.stdout.once('data', r)));
  assert.equal(processEnded(child), false); assert.equal(processEnded(parent.pid), false);
  await sleep(500);
  process.kill(child, 0); // control: the system still has an entry for it
  assert.equal(processEnded(child), true);
  parent.kill(); await new Promise((r) => parent.once('exit', r));
  assert.equal(processEnded(parent.pid), true);
  assert.throws(() => processEnded('nobody'), /ps did not answer/);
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
  let made = 0; // the app numbers its windows
  // Chrome has pages of its own, the app has not. In the tests the saved page of the app is plain.html.
  const isPreview = (url) => url.includes('/plain.html') || url.startsWith('chrome');
  const pages = await listen(async (request, response) => {
    const { pathname: path, searchParams } = new URL(request.url, 'http://x');
    response.setHeader('content-type', 'text/html');
    // The frame is empty for a moment, and then keeps its window for this page. Electron serves it with other bytes before it.
    if (path === '/fake.html') { await sleep(200); return response.end('{"of": "another page"}<!doctype html><body></body>'); }
    if (path === '/webview.html') {
      return response.end(`<!doctype html><meta charset="utf-8"><body><script>
        const frame = document.createElement('iframe'); frame.id = 'pending-frame'; frame.src = '/fake.html';
        document.body.append(frame);
        frame.contentWindow.addEventListener('DOMContentLoaded', (e) => setTimeout(() => {
          const d = e.target; d.open(); d.write(${JSON.stringify(searchParams.has('empty') ? '<p>' : chat).replace('</script>', '<\\/script>')}); d.close(); frame.id = 'active-frame'; window.ready = true;
        }, 0));
        const ask = (ms) => frame.contentWindow.eval('ask')(ms);</script>`);
    }
    const inside = searchParams.get('webview'); // a webview is on another site than its window, so it has a process of its own
    response.end(`<!doctype html><meta charset="utf-8"><body><script>${draw} window.vscodeWindowId = Number(sessionStorage.number ??= ${made}); window.ready = true; if (${searchParams.has('flash')}) { toast('error', 'at once', 0); Promise.resolve().then(() => { document.querySelector('.notification-list-item').remove(); unread.length = 0; }); }</script>${inside ? `<iframe src="http://localhost:${request.socket.localPort}/webview.html?${inside}"></iframe>` : ''}`);
  });
  const args = ['--site-per-process', '--disable-popup-blocking'];
  const base = `http://127.0.0.1:${pages.port}`, browser = await launch(bin, 1, { args }), port = browser.port;
  after(async () => { await browser.close(); pages.close(); });
  /** A connection to a browser without a window, as the app is before it starts. The browser stays. */
  async function emptyOne(port) {
    const link = await connect(await (await fetch(`http://127.0.0.1:${port}/json/version`)).json());
    const pages = async () => (await link.send('Target.getTargets')).targetInfos.filter(({ type, url }) => type === 'page' && !url.startsWith('chrome'));
    for (const { targetId } of await pages()) await link.send('Target.closeTarget', { targetId });
    await sleep(500); // Chrome has pages of its own, which are empty at first
    assert.ok(await until(10, async () => !(await pages()).length, 50));
    return link;
  }
  const root = await emptyOne(port);
  const kinds = {
    window: (url) => url.includes('/workbench.html'),
    webview: (url) => url.includes('/webview.html') || url.includes('/fake.html'),
  };

  async function close({ target }) {
    await root.send('Target.closeTarget', { targetId: target.id }).catch(() => {});
    await until(10, async () => !(await targets(port)).some((x) => x.id === target.id), 50);
  }
  /** Opens a window as the app does it: an empty one, which then goes to its page. `early`: nobody watches yet. */
  async function windowOf(link, port, path, early = false) {
    if (kinds.window(path)) made++;
    const { targetId } = await link.send('Target.createTarget', { url: 'about:blank' });
    const target = await until(10, async () => (await targets(port)).find((x) => x.id === targetId), 10);
    await cdp(target, async (send) => {
      // The app stops here until the watch is in the window. The binding is the sign of it.
      if (!early) assert.ok(await until(10, () => evaluate(send, 'typeof hpsSmokeReport').then((type) => type === 'function', () => false), 10), 'a new window is watched');
      await send('Page.navigate', { url: base + path });
    });
    return { ...target, url: base + path };
  }
  // Each case gets its own windows, closed at the end.
  async function open(t, path = '/workbench.html', early) {
    const target = await windowOf(root, port, path, early), page = { target, run: (expression) => cdp(target, (send) => evaluate(send, expression, { ms: 3000 })) };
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
    made = (await targets(port)).filter((target) => kinds.window(target.url)).length;
    let ended = false;
    const gate = createGate(), w = watchApp(way.port, gate.watch(), { proof: 1, kinds, isPreview, hasEnded: () => ended, ...options });
    t.after(() => w.close());
    await sleep(200); // the app takes longer than this until its first window
    const inWindow = async (expression) => {
      const window = (await targets(port)).find((target) => kinds.window(target.url));
      if (window) await cdp(window, (send) => evaluate(send, expression, { ms: 500 }));
    };
    // What the app can be asked for.
    const app = { show: (text) => inWindow(`toast('error', ${JSON.stringify(text)}, 0)`), list: () => inWindow('list()'), terminals: async () => 0 };
    const noted = (list) => { const { observed } = gate.report(true); return Object.fromEntries(WATCHED.filter((name) => observed[name][list]).map((name) => [name, observed[name][list].map((x) => x.replace('start 1: ', ''))])); };
    return {
      w, way, ...app, against: () => noted('against'), unknown: () => noted('unknown'), prove: (odd = {}) => w.prove({ ...app, ...odd }),
      over: () => gate.report(true).starts.watched_until_the_exit === 1,
      watched: (n) => until(10, () => w.seen.pages >= n, 20).then((ok) => assert.ok(ok, `${w.seen.pages} of ${n} pages`)),
      // The process ends, and the connection with it.
      exits: async () => { ended = true; await sleep(50); way.cut(); await sleep(50); return w.ended({ code: 0, signal: null, at: Date.now() }); },
      async closes() { for (const target of (await targets(port)).filter((x) => x.type === 'page' && x.url.startsWith(base))) await close({ target }); await sleep(50); },
      async quit({ prove = {}, meanwhile } = {}) {
        if (prove) await w.prove({ ...app, ...prove });
        await meanwhile?.();
        await this.closes();
        return this.exits();
      },
    };
  }
  const clean = (app) => { assert.deepEqual(app.unknown(), {}); assert.deepEqual(app.against(), {}); };
  const gap = (app, why, names = WATCHED) => {
    assert.deepEqual(Object.keys(app.unknown()), names, JSON.stringify(app.unknown()));
    for (const name of names) { const noted = app.unknown()[name].join('; '); assert.match(noted, why, `${name}: ${noted}`); }
  };
  const chatOnly = ['no_folder_question'];
  const reload = async (page) => { await page.run('window.ready = false; location.reload()'); await until(10, () => page.run('window.ready === true').catch(() => false), 20); };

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
    const closed = end.windows_closed.filter((ms) => ms !== null);
    assert.equal(closed.length, 1); assert.ok(closed[0] >= end.connection_lost && end.connection_lost >= 0);
  });

  test('every page is watched from its first line, and an error is kept after it is closed and after the window reloads', async (t) => {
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
    // 'at once' is gone again before the page has loaded.
    assert.deepEqual(app.against(), { no_error_notification: ['at once', 'could not save the page', 'at once', 'after the folder opened'] });
    assert.deepEqual(app.unknown(), {});
  });

  test('errors in two windows, one that is only in the list, and a terminal that shows for a moment are kept', async (t) => {
    const app = await start(t), first = await open(t, '/workbench.html?first'), second = await open(t, '/workbench.html?second');
    await app.watched(2);
    await first.run("toast('error', 'in the first', 0)");
    await second.run("toast('error', 'in the second', 0); terminal(30)");
    await sleep(200);
    await close(first); // by the person
    await second.run("unread.push(['error', 'too many at once'])"); // VS Code shows only the list then
    await app.quit();
    assert.deepEqual(app.against(), { no_error_notification: ['in the first', 'in the second', 'too many at once'], no_terminal: ['a terminal is in the window'] });
    assert.deepEqual(app.unknown(), {});
  });

  // ---- A window that was there before the watch: that stays known whatever happens to it afterwards ----

  test('a window that was open before the watch is a gap, also after it reloaded or another one took its place', async (t) => {
    for (const then of [async () => {}, reload, async (page) => { await open(t, '/workbench.html?second'); await close(page); }]) {
      const page = await open(t, '/workbench.html?early', true);
      await page.run("toast('error', 'nobody saw this', 100); terminal(100)");
      await sleep(200);
      const app = await start(t);
      await then(page);
      await app.quit();
      gap(app, /a window was open before it was watched/); assert.deepEqual(app.against(), {}, 'control: nobody saw it');
    }
    const chat = await open(t, '/webview.html?early', true);
    await chat.run('ask(100)');
    await sleep(200);
    const app = await start(t);
    await reload(chat); await open(t); await app.watched(3);
    await app.quit(); gap(app, /^a webview was open before it was watched$/, chatOnly); assert.deepEqual(app.against(), {}, 'control: nobody saw the question');
  });

  test('a window of another kind is a gap, however short: nobody knows what an error looks like in it', async (t) => {
    const app = await start(t);
    await open(t); await app.watched(1);
    await close(await open(t, '/sessions.html'));
    await app.quit(); gap(app, /^another window was open: .*\/sessions\.html$/);
    const app2 = await start(t), page = await open(t);
    await app2.watched(1);
    // An empty one shows what the page that opened it draws in it.
    await page.run("{ const empty = window.open('about:blank'); empty.document.body.append('could not save'); setTimeout(() => empty.close(), 100); }");
    assert.ok(await until(10, async () => !(await targets(port)).some((target) => target.url === 'about:blank'), 50));
    await app2.quit(); gap(app2, /^a window without a page$/);
    // Only a plain yes makes a window of the web a picture of a saved page.
    const app3 = await start(t, { isPreview: (url) => isPreview(url) && (url.startsWith('chrome') || 'yes') });
    await open(t); await app3.watched(1);
    await close(await open(t, '/plain.html'));
    await app3.quit(); gap(app3, /^another window was open: .*\/plain\.html$/);
  });

  test('a page from elsewhere in a window is not looked at', async (t) => {
    const app = await start(t), page = await open(t);
    await app.watched(1);
    await page.run(`document.body.insertAdjacentHTML('beforeend', '<iframe src="http://localhost:${pages.port}/plain.html?flash"></iframe>')`);
    await until(10, async () => (await targets(port)).some((target) => target.url.includes('/plain.html')), 50); await sleep(300);
    // The app's browser opens each saved page for a moment. Nothing that a page draws is a message of the app.
    await close(await open(t, '/plain.html?flash'));
    await app.quit(); clean(app);
  });

  test('a chat that is not written into the empty page is a gap: it began before the page around it could look after it', async (t) => {
    const app = await start(t), page = await open(t);
    await page.run("{ const frame = document.createElement('iframe'); frame.src = '/webview.html?itself'; document.body.append(frame); }");
    await app.watched(3);
    await app.quit(); gap(app, /^a page of a webview showed something before it was watched: <html>/, chatOnly);
  });

  // ---- The proof before the quit ----

  test('every start proves that an error of this app would be seen, and that each page is watched', async (t) => {
    const unseen = /^an error that was shown on purpose was not seen/;
    for (const [prove, why] of [
      [{ show: async () => {} }, unseen], [{ show: async () => { throw Error('INJECTED'); } }, /^INJECTED/], [null, /^the app quit without the proof that an error is seen$/],
      // Another version of VS Code that draws it in another way.
      [{ show: (text) => page.run(`document.body.insertAdjacentHTML('beforeend', '<div class="notification-row"><div class="codicon-error"></div>${text}</div>')`) }, unseen],
      [{ show: async (text) => { await app.show(text); await sleep(200); await close(page); } }, /^there is no window to look at/],
      [{ show: async (text) => { await app.show(text); await sleep(200); await page.run(busy(4000)); await sleep(100); } }, /^a page of a window has no watch \(Runtime.evaluate: no answer in 500 ms\)/],
      [{ show: async (text) => { await app.show(text); await page.run('window.__hpsSmokeWatch = false; 0'); } }, /^a page of a window has no watch/],
      [{ list: async () => {} }, /^the list of notifications did not open/], [{ list: async () => { throw Error('INJECTED'); } }, /^INJECTED/],
    ]) {
      var app = await start(t, { ms: 500 }), page = await open(t);
      await app.watched(1);
      await app.quit({ prove }); gap(app, why);
      await close(page);
    }
    const nothing = await start(t);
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

  test('an app that does not answer, or only after a window has opened, is a gap', async (t) => {
    const answersLate = async (ms) => {
      const way = await wayTo(t), opens = Date.now() + ms;
      const slow = await listen(async (request, response) => {
        if (Date.now() < opens) { response.statusCode = 500; return response.end(); }
        response.end((await (await fetch(`http://127.0.0.1:${way.port}${request.url}`)).text()));
      });
      t.after(slow.close);
      return { port: slow.port, cut: way.cut };
    };
    const nobody = await wayTo(t); nobody.cut(); await sleep(50);
    const app = await start(t, { way: nobody });
    await app.quit({ prove: null }); gap(app, /; the app did not answer$/);
    await app.prove(); gap(app, /the app did not answer; the app did not answer$/);

    const app2 = await start(t, { way: await answersLate(1500) });
    await open(t, '/workbench.html', true); await sleep(1500);
    await app2.quit(); gap(app2, /^a window was open before it was watched/);

    const app3 = await start(t, { way: await answersLate(2500) });
    const { run, target } = await open(t, '/workbench.html', true);
    await run("toast('error', 'nobody saw this', 0)"); await close({ target });
    await sleep(2500);
    await open(t); await app3.watched(1);
    await app3.quit(); gap(app3, /^the app has made 2 windows, and 1 were watched$/); assert.deepEqual(app3.against(), {}, 'control: nobody saw it');
  });

  // ---- After the proof, until the process has ended ----

  test('what shows while the app quits counts', async (t) => {
    const app = await start(t), page = await open(t, '/workbench.html?webview=1');
    await app.watched(3);
    const webview = await until(10, async () => (await targets(port)).find((x) => kinds.webview(x.url)), 50);
    await until(10, () => cdp(webview, (send) => evaluate(send, 'window.ready === true')).catch(() => false), 50);
    await app.quit({ async meanwhile() {
      await page.run("toast('error', 'could not save at the quit', 50); { const x = document.createElement('div'); x.className = 'integrated-terminal'; document.body.append(x); }");
      await cdp(webview, (send) => evaluate(send, 'ask(50)'));
      await sleep(150);
    } });
    assert.deepEqual(app.against(), { no_error_notification: ['could not save at the quit'], ...question, no_terminal: ['a terminal is in the window'] });
    assert.deepEqual(app.unknown(), {});
  });

  // Review g64: the connection ends while the window is still there, an error shows, and the app ends right after it.
  test('a connection that is lost after the proof is a gap, however soon the app ends after it', async (t) => {
    const still = /the connection to the app was lost while its process still ran/;
    for (const after of [0, 100, 2000]) {
      const app = await start(t), { run } = await open(t);
      await app.watched(1); await app.prove(); clean(app);
      app.way.cut();
      await run("toast('error', 'nobody saw this', 0)"); // the app is alive
      await sleep(after);
      await app.closes(); await app.exits();
      gap(app, /^the connection to the app was lost while a window was open; the connection to the app was lost while its process still ran$/);
      assert.deepEqual(app.against(), {}, 'control: nobody saw it');
    }
    // All windows have closed, but the process can still open another one.
    const app = await start(t);
    await open(t); await app.watched(1); await app.prove(); await app.closes();
    app.way.cut(); await sleep(50);
    await app.exits(); gap(app, /^the connection to the app was lost while its process still ran$/);
    // The system ended the process while a window was open.
    const app2 = await start(t), page = await open(t);
    await app2.watched(1); await app2.prove();
    await app2.exits(); gap(app2, /^the connection to the app was lost while a window was open$/);
    await close(page);
    // Nobody knows whether the process has ended.
    const app3 = await start(t, { hasEnded() { throw Error('ps did not answer'); } });
    await open(t); await app3.watched(1);
    await app3.quit(); gap(app3, still); gap(app3, /\(ps did not answer\)/);
    const app4 = await start(t, { hasEnded: () => undefined });
    await open(t); await app4.watched(1);
    await app4.quit(); gap(app4, still);
  });

  test('the connection ends with the process, and an exit without its time does not end the watch', async (t) => {
    const app = await start(t);
    await open(t); await app.watched(1); await app.prove(); await app.closes();
    await assert.rejects(app.w.ended({ code: 0, signal: null }), /the time of the exit is not known/);
    await assert.rejects(app.w.ended());
    assert.equal(app.over(), false);
    clean(app);
    const open2 = await start(t);
    await open(t); await open2.watched(1); await open2.prove(); await open2.closes();
    await assert.rejects(open2.w.ended({ at: Date.now() }), /only the exit of the app ends a watch/);
    gap(open2, /^the connection is still open after the app$/);
  });

  test('a real process that quits, and one that crashes: the connection ends with it', async (t) => {
    for (const end of ['Browser.close', 'Browser.crash']) {
      const own = await launch(bin, 1, { args });
      t.after(() => own.close());
      const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${own.port}/json/version`)).json();
      const { processInfo } = await cdp({ webSocketDebuggerUrl }, (send) => send('SystemInfo.getProcessInfo')), pid = processInfo.find((process) => process.type === 'browser').id;
      const link = await emptyOne(own.port);
      const app = await start(t, { way: { port: own.port, cut() {} }, hasEnded: () => processEnded(pid) });
      assert.equal(processEnded(pid), false);
      made = 0;
      const { id: targetId } = await windowOf(link, own.port, '/workbench.html');
      await app.watched(1);
      const window = (await targets(own.port)).find((x) => kinds.window(x.url)), inWindow = (expression) => cdp(window, (send) => evaluate(send, expression));
      await until(10, () => inWindow('window.ready === true').catch(() => false), 50);
      await app.prove({ show: (text) => inWindow(`toast('error', ${JSON.stringify(text)}, 0)`), list: () => inWindow('list()') });
      clean(app);
      if (end === 'Browser.close') { await link.send('Target.closeTarget', { targetId }); await sleep(100); }
      await cdp({ webSocketDebuggerUrl }, (send) => send(end, {}, 500)).catch(() => {}); // it may be gone before it answers
      await until(10, () => processEnded(pid), 20);
      await app.exits();
      assert.equal(processEnded(pid), true);
      if (end === 'Browser.crash') gap(app, /the connection to the app was lost while a window was open/); else assert.deepEqual(app.against(), {});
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
    const app = await start(t), page = await open(t, '/webview.html?a');
    await open(t); await app.watched(3);
    await page.run('ask(20)');
    await sleep(200);
    app.way.cut();
    await sleep(100);
    assert.deepEqual(app.against(), question);
    await app.closes(); await app.exits();
    assert.deepEqual(app.against(), question); gap(app, /the connection to the app was lost/);
  });

  test('a webview that comes back under the same id is watched again', async (t) => {
    const app = await start(t), page = await open(t, '/workbench.html?webview=1'), webview = async () => (await targets(port)).find((x) => kinds.webview(x.url));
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

  test('a chat without a message box is not counted as the chat, and one in a window is not either', async (t) => {
    const app = await start(t), window = await open(t);
    await open(t, '/webview.html?empty'); await app.watched(3);
    await window.run("document.body.append(document.createElement('textarea'))"); await sleep(100);
    assert.equal(app.w.seen.inputs, 0);
    await app.quit(); clean(app);
  });

  // ---- What a browser does not do by itself ----

  // A DevTools endpoint with one window W, whose page is watched. The test says what it reports. `listed` is open.
  async function scripted(t, { refuse = {}, silent = [], waiting = true, drawn = '', number = 1, same = true } = {}) {
    const sockets = new Set(), window = { targetId: 'W', type: 'page', url: `${base}/workbench.html` }, listed = [window], resumed = [];
    let socket, contexts = 0;
    const frame = (body) => Buffer.concat([body.length < 126 ? Buffer.from([0x81, body.length]) : Buffer.from([0x81, 126, body.length >> 8, body.length & 255]), body]);
    const send = (message) => socket.write(frame(Buffer.from(JSON.stringify(message))));
    const event = (method, params, sessionId) => send({ method, params, sessionId });
    const report = (kind, value, session = 'S-W', context = contexts) => event('Runtime.bindingCalled', { name: 'hpsSmokeReport', executionContextId: context, payload: JSON.stringify({ kind, value }) }, session);
    const attach = (target, waitingForDebugger = true) => event('Target.attachedToTarget', { sessionId: `S-${target.targetId}`, targetInfo: target, waitingForDebugger });
    // The next page of a frame. `before`: whether something showed before it was watched, or null: it is not watched.
    const navigate = (id, url, { session = 'S-W', parentId, before = '' } = {}) => {
      event('Page.frameNavigated', { frame: { id, parentId, url } }, session);
      event('Runtime.executionContextCreated', { context: { id: ++contexts, auxData: { isDefault: true, frameId: id } } }, session);
      if (before !== null) report('page', before, session);
    };
    const on = ({ id, method, params, sessionId }) => {
      if (silent.includes(method)) return;
      if (refuse[method]) return send({ id, sessionId, error: { message: refuse[method] } });
      if (method === 'Target.attachToTarget') {
        const targetInfo = listed.find((target) => target.targetId === params.targetId);
        if (!targetInfo) return send({ id, error: { message: 'No target with given id found' } });
        event('Target.attachedToTarget', { sessionId: 'S-again', targetInfo, waitingForDebugger: false });
        return send({ id, result: { sessionId: 'S-again' } });
      }
      if (method === 'Target.setAutoAttach' && !sessionId) attach(waiting ? { ...window, url: '' } : window, waiting);
      send({ id, sessionId, result: { 'Target.getTargets': { targetInfos: listed }, 'Runtime.evaluate': { result: { value: params.expression === 'window.vscodeWindowId' ? number : sessionId !== 'S-again' || same } } }[method] ?? {} });
      if (method === 'Runtime.runIfWaitingForDebugger') { resumed.push(sessionId); if (sessionId === 'S-W') navigate('W', window.url, { before: drawn }); }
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
    const app = await start(t, { way: { port: server.address().port, cut }, ms: 500 });
    const goes = (id = 'W') => { // the window closes
      event('Target.detachedFromTarget', { sessionId: `S-${id}`, targetId: id });
      listed.splice(listed.findIndex((target) => target.targetId === id), 1);
      event('Target.targetDestroyed', { targetId: id });
    };
    return { ...app, event, report, attach, navigate, listed, resumed, goes, prove: (odd = {}) => app.prove({ show: (text) => report('error', text, 'S-W', 1), list() {}, ...odd }),
      async end() { await sleep(50); goes(); await sleep(50); await app.exits(); } };
  }
  const inside = { targetId: 'C', type: 'iframe', url: '' };

  test('a page that was not watched from its first line is a gap: gone, changed, closed, or still there at the end', async (t) => {
    const good = await scripted(t);
    await good.watched(1); await good.prove(); await good.end(); clean(good);

    const gone = /^a page of a window was gone before it was watched$/, closes = () => {};
    for (const then of [(app) => app.navigate('W', `${base}/workbench.html?next`), (app) => app.event('Page.frameDetached', { frameId: 'W' }, 'S-W'), closes]) {
      const app = await scripted(t);
      await app.watched(1); await app.prove();
      app.navigate('W', `${base}/workbench.html?unwatched`, { before: null });
      then(app);
      if (then !== closes) { await sleep(50); gap(app, gone); } // at once
      await app.end(); gap(app, gone);
    }
    const stays = await scripted(t);
    await stays.watched(1);
    stays.navigate('W', `${base}/workbench.html?unwatched`, { before: null });
    await stays.prove(); gap(stays, /^a page of a window has no watch/);

    const drawn = await scripted(t, { drawn: 'an error' });
    await drawn.watched(1); await drawn.prove(); await drawn.end(); gap(drawn, /^a page of a window showed something before it was watched: an error$/);
    const unnumbered = await scripted(t, { number: null });
    await unnumbered.watched(1); await unnumbered.prove(); await unnumbered.end(); gap(unnumbered, /^the number of a window is not known \(null\)$/);
    const early = await scripted(t, { waiting: false });
    await early.watched(1); await early.prove(); await early.end(); gap(early, /^a window was open before it was watched$/);
  });

  test('a chat page that was not watched from its first line is a gap for the question only', async (t) => {
    const url = 'http://localhost/webview.html', session = 'S-C';
    for (const [page, why] of [[{ before: null }, /^a page of a webview was gone before it was watched$/], [{ before: 'a question' }, /^a page of a webview showed something before it was watched: a question$/], [{}, null]]) {
      const app = await scripted(t);
      await app.watched(1);
      app.listed.push({ ...inside, url }); app.attach(inside); app.navigate('C', url, { session, ...page });
      await sleep(50); app.goes('C');
      await app.prove(); await app.end();
      if (why) gap(app, why, chatOnly); else clean(app);
    }
  });

  test('a window that the app stops reporting, one that it never reported, and one that cannot be watched are gaps', async (t) => {
    const detached = await scripted(t);
    await detached.watched(1); await detached.prove();
    detached.event('Target.detachedFromTarget', { sessionId: 'S-W', targetId: 'W' });
    await detached.end(); gap(detached, /^the app stopped reporting a window that was open$/);

    // The frame of a webview has another page. For a moment that page answers under the id of the webview.
    for (const [same, names] of [[false, null], [true, /^the app stopped reporting a webview that was open$/]]) {
      const app = await scripted(t, { same });
      await app.watched(1); app.listed.push({ ...inside, url: 'http://localhost/webview.html' }); app.attach(inside); app.navigate('C', 'http://localhost/webview.html', { session: 'S-C' });
      await app.watched(2); app.event('Target.detachedFromTarget', { sessionId: 'S-C', targetId: 'C' });
      await sleep(200); app.listed.pop(); app.event('Target.targetDestroyed', { targetId: 'C' });
      await app.prove(); await app.end();
      if (names) gap(app, names, chatOnly); else clean(app);
    }

    const lost = await scripted(t); // it says that it stops, and not that the window has closed
    await lost.watched(1); await lost.prove();
    lost.listed.length = 0; lost.event('Target.detachedFromTarget', { sessionId: 'S-W', targetId: 'W' });
    await sleep(50); await lost.exits(); gap(lost, /^the app stopped reporting a window that was open; the connection to the app was lost while a window was open$/);

    for (const [target, names] of [[{ targetId: 'X', type: 'page', url: `${base}/sessions.html` }, /^a window that nobody looks into$/], [{ ...inside, url: 'http://localhost/webview.html' }, /^a webview that nobody looks into$/]]) {
      const hidden = await scripted(t);
      await hidden.watched(1); hidden.listed.push(target);
      await hidden.prove(); gap(hidden, names);
    }
    for (const method of ['Target.setDiscoverTargets', 'Target.setAutoAttach']) {
      const refused = await scripted(t, { refuse: { [method]: 'not allowed' } });
      await refused.prove(); gap(refused, /^the windows are not known \(not allowed\)/);
    }
    for (const method of ['Page.enable', 'Runtime.enable', 'Runtime.addBinding', 'Page.addScriptToEvaluateOnNewDocument', 'Target.setAutoAttach', 'Runtime.runIfWaitingForDebugger']) {
      const quiet = await scripted(t, { silent: [method] });
      await sleep(600); gap(quiet, method === 'Target.setAutoAttach' ? /^the windows are not known \(Target.setAutoAttach: no answer in 500 ms\)/ : new RegExp(`^a window could not be watched \\(${method}: no answer in 500 ms\\)$`));
    }
  });

  test('a page is not left standing: a worker goes on too, and a page from elsewhere is not looked at', async (t) => {
    const app = await scripted(t), elsewhere = { targetId: 'E', type: 'iframe', url: '' };
    await app.watched(1);
    app.attach({ targetId: 'K', type: 'worker', url: 'blob:' }); app.listed.push(elsewhere); app.attach(elsewhere);
    app.navigate('E', 'http://example.test/', { session: 'S-E' });
    app.report('error', 'of a page that a learner made', 'S-E'); app.report('question', 'x', 'S-E'); app.report('terminal', 'x', 'S-E');
    await sleep(100);
    assert.deepEqual(app.resumed, ['S-W', 'S-K', 'S-E']);
    app.goes('E');
    // The app's browser, as the real app reports it: a page that never says that it has come. And then one under the same
    // id that closes at once.
    for (const url of ['http://example.test/plain.html', '']) {
      const browser = { targetId: 'B', type: 'page', url: '', canAccessOpener: false };
      app.listed.push(browser); app.attach(browser);
      app.event('Target.targetInfoChanged', { targetInfo: { ...browser, url } });
      if (url) app.report('error', 'of a page that a learner made', 'S-B');
      await sleep(50); app.goes('B');
    }
    await app.prove(); await app.end(); clean(app);
    for (const opener of [{ canAccessOpener: true }, {}]) { // or the app does not say
      const drawn = await scripted(t);
      await drawn.watched(1);
      const empty = { targetId: 'N', type: 'page', url: '', ...opener };
      drawn.listed.push(empty); drawn.attach(empty); await sleep(50); drawn.goes('N');
      await drawn.prove(); await drawn.end(); gap(drawn, /^a window without a page$/);
    }
  });

  // ---- The terminal ----

  test('asking for a terminal: the presses and the terminals, or not known because the keys or the window did not answer', async (t) => {
    const page = await open(t, '/workbench.html', true), inWorkbench = (calls) => cdp(page.target, calls), none = async () => 0;
    const press = (init = "key: '~', code: 'Backquote'", more = '') => () => page.run(`dispatchEvent(new KeyboardEvent('keydown', { ${init}, ctrlKey: true, shiftKey: true })); ${more}`);
    assert.deepEqual(await askForTerminal(inWorkbench, press(), none, 100), { keys: 1, terminals: 0 });
    assert.equal((await askForTerminal(inWorkbench, press(), async () => 1, 100)).terminals, 1);
    await assert.rejects(askForTerminal(inWorkbench, async () => {}, none, 100), /did not reach the app/);
    await assert.rejects(askForTerminal(inWorkbench, press("key: 'Shift'"), none, 100), /did not reach the app/);
    await assert.rejects(askForTerminal(inWorkbench, press("key: 'P', code: 'KeyP'"), none, 100), /did not reach the app/, 'another shortcut');
    for (const more of ['altKey', 'metaKey']) await assert.rejects(askForTerminal(inWorkbench, press(`key: '~', code: 'Backquote', ${more}: true`), none, 100), /did not reach the app/, `with ${more}`);
    await assert.rejects(askForTerminal(inWorkbench, async () => { throw Error('osascript failed'); }, none, 100), /osascript failed/);
    await assert.rejects(askForTerminal(inWorkbench, press(), async () => undefined, 100), /the number of terminals is not known/);
    await assert.rejects(askForTerminal(inWorkbench, press(), async () => { throw Error('no extension host to ask'); }, 100), /no extension host/);
    await assert.rejects(askForTerminal(inWorkbench, press(undefined, "Object.defineProperty(window, '__hpsKeys', { get() { throw Error('broken'); } }); 0"), none, 100), /the page could not answer: Error: broken/);
    await close(page);
    await assert.rejects(askForTerminal(inWorkbench, press(), none, 100));
  });
}
