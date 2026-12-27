// REQ-STUDIO-MAS-PACKAGE — the stand-in Service of the packaged store check (scripts/release/mas-sandbox-smoke.mjs)
// must still answer what this app asks. If the app's requests change and the stand-in does not, this fails in the PR;
// without it the next store upload would stop instead.
//
// Run: node --experimental-strip-types test/mas-stand-in-service.smoke.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pageTitle, standInService } from '../../../scripts/release/mas-stand-in-service.mjs';
import { fetchAccessView } from '../src/accessClient.ts';
import { configureAiConsent, AI_CONSENT_VERSION } from '../src/aiConsent.ts';
import { configureDistribution } from '../src/distribution.ts';
import { claimFreeStart } from '../src/freeStart.ts';
import { fetchProfileResult, proxyChat, verifyActivity } from '../src/proxyClient.ts';
import { isFreeSeat } from '../src/seatVocabulary.ts';
import { classifyService, probeService } from '../src/studioDoctor.ts';
import { fetchTrialOffer, freeStartAdvertised } from '../src/trialOffer.ts';

test('the store app can start free, read its seat and get a page from the stand-in Service', async (t) => {
  const service = await standInService(), proxyUrl = service.url;
  configureDistribution('mas');
  configureAiConsent({ stored: () => AI_CONSENT_VERSION, save: async () => {}, ask: async () => true });
  t.after(() => { service.close(); configureDistribution('direct'); configureAiConsent(undefined); });

  assert.equal(classifyService(await probeService(proxyUrl)).code, 'service_ok', 'Studio shows no server trouble line over the first page');
  assert.equal(freeStartAdvertised(await fetchTrialOffer(proxyUrl)), true, 'the free start is offered');
  const claim = await claimFreeStart({ proxyUrl, installId: '00000000-0000-4000-8000-000000000000', appVersion: '2026.1213.0', ageOk: true });
  assert.equal(claim.ok, true);
  const token = claim.code, { profile } = await fetchProfileResult({ proxyUrl, token });
  assert.equal(isFreeSeat(profile), true);
  await verifyActivity({ proxyUrl, token }, profile.activity_id);
  assert.equal((await fetchAccessView(proxyUrl, token)).configured, false);
  for (const answer of [1, 2]) {
    let text = '';
    await proxyChat({ proxyUrl, model: profile.model_selection.default, token, history: [], userText: 'hi', onDelta(d) { text += d; } });
    assert.match(text, /```html\n<!doctype html>/); assert.ok(text.includes(pageTitle(answer)));
  }
  assert.equal(service.seen.claims.length, 1); assert.deepEqual(service.seen.chats.map((chat) => chat.edition), ['mas', 'mas'], 'each request names the store edition');
  for (const at of [...service.seen.claims, ...service.seen.chats.map((chat) => chat.at)]) assert.ok(Math.abs(Date.now() - at) < 60_000, 'with the time it came');
  assert.equal((await fetchProfileResult({ proxyUrl, token: 'another' })).ok, false, 'control: a request without the seat is refused');
});
