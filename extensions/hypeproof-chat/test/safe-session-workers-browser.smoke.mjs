// Studio #4209 — on a minor seat, a WebSocket from a worker of an AI-made (loopback) page follows the page's rule.
// Electron does not show `webRequest.onBeforeRequest` the sockets of shared and service workers, so the core patch adds
// the rule to this machine's own responses. Here a local server adds what the shipped function returns, as Electron
// would, and a real Chromium runs the workers. (The page's own sockets and the wiring: safe-session-patch.smoke.mjs.)
//   FOCUS_REQUIRE_BROWSER=1 node --experimental-strip-types test/safe-session-workers-browser.smoke.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createServer } from 'node:http';
import { stripTypeScriptTypes } from 'node:module';
import { findChromium, launch } from './lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) { if (process.env.FOCUS_REQUIRE_BROWSER === '1') throw Error('Chromium required'); console.log('NOT RUN safe-session workers: no Chromium'); process.exit(0); }

// The functions as the patch ships them: the added lines of browserSession.ts from the URL matcher on.
const patch = fs.readFileSync(new URL('../../../scripts/patches/core/hps-safe-session.patch', import.meta.url), 'utf8');
const added = patch.slice(patch.indexOf('+export function hpsSafeUrlAllowed(')).split(/^diff --git /m)[0].split('\n').filter((l) => l.startsWith('+')).map((l) => l.slice(1)).join('\n');
const headersFor = new Function(`${stripTypeScriptTypes(added).replace(/^export function/gm, 'function')}\nreturn typeof hpsOutboundHeaders === 'function' ? hpsOutboundHeaders : () => undefined;`)();
const POLICY = { allowlist: ['c.test'] };

const settle = (ms) => new Promise((r) => setTimeout(r, ms));
const hits = new Set();
let policy;
// One socket each to a site off the list, a site on it and this machine, and one fetch off the list.
const send = (tag, port) => `for(const [n,h] of [['off','b.test'],['list','c.test'],['local','localhost']]){try{new WebSocket('ws://'+h+':${port}/${tag}-'+n)}catch(e){}}fetch('http://b.test:${port}/${tag}-fetch',{mode:'no-cors'}).catch(function(){});`;
const server = createServer((req, res) => {
  const port = server.address().port, url = `http://${req.headers.host}${req.url}`, u = req.url.split('?')[0], run = req.url.split('run=')[1] ?? '';
  hits.add(u);
  for (const [k, v] of Object.entries(headersFor({ url, responseHeaders: {} }, policy) ?? {})) res.setHeader(k, v);
  if (/^\/(dedicated|shared|service)\.js$/.test(u)) { res.setHeader('content-type', 'text/javascript'); return res.end(send(`${run}-${u.slice(1, -3)}`, port)); }
  res.setHeader('content-type', 'text/html');
  if (u !== '/page') return res.end('ok');
  const code = (tag) => JSON.stringify(send(`${run}-${tag}`, port));
  res.end(`<!doctype html><script>
    const blob=(c)=>URL.createObjectURL(new Blob([c],{type:'text/javascript'})),data=(c)=>'data:text/javascript,'+encodeURIComponent(c);window.keep=[];
    for(const f of [()=>new Worker('/dedicated.js?run=${run}'),()=>new SharedWorker('/shared.js?run=${run}'),()=>new SharedWorker(blob(${code('shared-blob')})),()=>new SharedWorker(data(${code('shared-data')})),()=>navigator.serviceWorker.register('/service.js?run=${run}')]){try{keep.push(f())}catch(e){}}
  </script>`);
});
server.on('upgrade', (req, sock) => { hits.add(req.url); sock.destroy(); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));

const b = await launch(bin, 1, { args: ['--host-resolver-rules=MAP *.test 127.0.0.1'] });
// In the app a dedicated worker's socket is also held by onBeforeRequest, so it comes last here.
const KINDS = ['shared', 'shared-blob', 'shared-data', 'service', 'dedicated'];
let checks = 0;
try {
  await b.send('Page.enable');
  for (const [run, on] of [['adult', undefined], ['minor', POLICY]]) {
    policy = on; hits.clear();
    await b.send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/page?run=${run}` });
    const has = (kind, what) => hits.has(`/${run}-${kind}-${what}`);
    const end = Date.now() + 15_000;
    while (Date.now() < end && !KINDS.every((k) => has(k, 'local') && has(k, 'list') && has(k, 'fetch'))) await settle(50);
    await settle(500);
    for (const k of KINDS) {
      // `local`, `list` and `fetch` also prove that this kind of worker ran.
      for (const what of ['local', 'list', 'fetch']) { assert.ok(has(k, what), `${run} seat, ${k} worker: ${what} goes on (${JSON.stringify([...hits])})`); checks++; }
      assert.equal(has(k, 'off'), !on, `${run} seat, ${k} worker: a socket to a site off the list is ${on ? 'refused' : 'unchanged'}`); checks++;
    }
  }
} finally { server.close(); await b.close?.(); }
console.log(`PASS safe-session workers: ${checks} checks (minor seat: sockets off the list refused in dedicated, shared and service workers; adult seat unchanged)`);
process.exit(0);
