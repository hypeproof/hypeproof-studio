// After issuing to the Lab seat board, the console shows the class code and the class link (Lab #1972).
// The actual served page and its handlers run; the Lab connection and the Service are invented.
import assert from 'node:assert/strict';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { findChromium, launch } from '../../extensions/hypeproof-chat/test/lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER) throw new Error('class-link: Chromium required');
  console.log('NOT RUN class-link: no Chromium');
  process.exit(0);
}
const { default: app } = await import('../src/index.ts');
const served = await (await app.fetch(new Request('https://chalk.test/console'), { ENVIRONMENT: 'test' })).text();
const shim = `<script>
const json = body => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
window.__errors = []; window.__issued = [];
addEventListener('error', event => window.__errors.push(event.message));
addEventListener('unhandledrejection', event => window.__errors.push(String(event.reason)));
const scope = { cohort: 'invented-class', profiles: ['invented-track'], can_start_session: true, max_session_hours: 4, max_hours: 12 };
window.fetch = async (url, opts = {}) => {
  const path = String(url);
  if (path.startsWith('/connect/status')) return json({ connected: true, configured: true,
    member: { name: '연습 강사' }, expires_at: new Date(Date.now() + 3600000).toISOString(), scopes: [scope] });
  if (path === '/workshop/boa-tokens' && opts.method === 'POST') {
    window.__issued.push(JSON.parse(opts.body));
    return json({ results: [{ handle: 'seat-01', token: 'invented-sign-in' }], board: window.__board });
  }
  if (path === '/workshop/boa-tokens') return json({ targets: [{ cohort: 'invented-class', profiles: ['invented-track'] }] });
  if (path === '/admin/cohorts/invented-class/state') return json({ session: null, paused: false,
    roster_size: 0, scope, profiles: [{ id: 'invented-track', display_name: '연습 수업' }] });
  window.__errors.push('Unexpected request: ' + (opts.method || 'GET') + ' ' + path);
  return new Response('{}', { status: 404 });
};
</script>`;
const html = served.replace('<head>', '<head>' + shim);
const id = name => `document.getElementById(${JSON.stringify(name + '-invented-class')})`;
async function until(b, expression) {
  for (let i = 0; i < 160; i++) {
    if (await b.evaluate(expression)) return;
    await new Promise(done => setTimeout(done, 25));
  }
  throw new Error('Timed out: ' + expression);
}

const b = await launch(bin);
try {
  await b.load(html, { width: 1280, height: 900 });
  await until(b, `window.chalkConnection?.current?.connected === true && !!${id('mb')}`);
  const issue = async board => {
    await b.evaluate(`window.__board = ${JSON.stringify(board)}; ${id('mr')}.innerHTML = ''; ${id('mu')}.value = 'seat-01'; ${id('mb')}.click(); 0`);
    await until(b, `!!${id('mr')}.querySelector('.banner.ok')`);
    return b.evaluate(`(() => { const banner = ${id('mr')}.querySelector('.banner.ok'), link = banner.querySelector('a');
      return { text: banner.innerText, code: banner.querySelector('b')?.innerText, href: link.href, marks: banner.querySelectorAll('img').length }; })()`);
  };
  const shown = await issue({ code: 'K7QM4X', total: 1, added: 1, replaced: 0 });
  assert.equal(shown.code, 'K7QM4X', 'the class code is on the screen');
  assert.match(shown.text, /수업 코드 K7QM4X/);
  assert.equal(shown.href, 'https://hypeproof-ai.xyz/live/boa#code=K7QM4X', 'the class link carries the code after the #');
  // What the Lab answers is shown as text, never as markup.
  const odd = await issue({ code: '<img src=x>', total: 1, added: 0, replaced: 1 });
  assert.equal(odd.marks, 0); assert.equal(odd.code, '<img src=x>');
  assert.equal((await b.evaluate('window.__issued')).length, 2);
  assert.deepEqual(await b.evaluate('window.__errors'), []);
  console.log('class-link: ok');
} finally { await b.close(); }
