// Chalk forwards the read of what a class has cost (GET /admin/cohorts/:id/class-cost) with the Lab-connected issuer. The
// pinned service-contracts does not admit the path yet, so the forwarder names it; no write and nothing under it is admitted.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { withBearerAsConnection } from './harness/connect.mjs';

const bare = (await import('../src/index.ts')).default;
const chalk = withBearerAsConnection(bare);
const env = { ENVIRONMENT: 'dev', HPS_SERVICE_ORIGIN: 'https://service.test' };
const path = '/admin/cohorts/class-20270124-1a2b3c4d/class-cost';
const headers = { authorization: 'Bearer fixture-issuer' };

test('only the read reaches the Service, with the connected issuer, and its answer is kept', async () => {
  const previous = globalThis.fetch;
  const calls = [];
  let answer = () => Response.json({ spent_usd: 1.5 });
  globalThis.fetch = async (url, init) => { calls.push({ url, init }); return answer(); };
  try {
    const ok = await chalk.fetch(new Request('https://chalk.test' + path, { headers }), env, {});
    assert.deepEqual([ok.status, await ok.json(), ok.headers.get('cache-control')], [200, { spent_usd: 1.5 }, 'no-store']);
    assert.equal(calls[0].url, 'https://service.test' + path);
    assert.equal(calls[0].init.headers.get('authorization'), 'Bearer fixture-issuer');
    for (const [method, p] of [['POST', path], ['PUT', path], ['DELETE', path], ['GET', path + '/x'], ['GET', '/admin/class-cost']]) {
      const r = await chalk.fetch(new Request('https://chalk.test' + p, { method, headers }), env, {});
      assert.equal(r.status, 404, method + ' ' + p);
    }
    const anon = await bare.fetch(new Request('https://chalk.test' + path), env, {});
    assert.ok(anon.status === 401 || anon.status === 503, 'no connection: ' + anon.status);
    assert.equal(calls.length, 1, 'refused requests never reach the Service');
    answer = () => Response.json({ error: 'issuer not scoped' }, { status: 403 });
    assert.equal((await chalk.fetch(new Request('https://chalk.test' + path, { headers }), env, {})).status, 403);
  } finally { globalThis.fetch = previous; }
});
