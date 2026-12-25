// #117 — 강사 모드 열기: the signed-in account asks the Lab for a one-day issuer; the issuer goes to the existing issuer
// slot (SecretStorage) only. Covers the acceptance lines with a fake Lab fetch and a fake SecretStorage. Positive and
// negative controls sit beside the storage rule, the renewal rules and the token-shaped leak detector.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  ACCOUNT_ISSUER_BACKGROUND_KEY,
  ACCOUNT_ISSUER_EXP_KEY,
  ACCOUNT_ISSUER_HASH_KEY,
  ACCOUNT_ISSUER_MANUAL_KEY,
  INSTRUCTOR_ISSUER_PATH,
  OPEN_DONE_SENTENCE,
  OPEN_DUPLICATE_SENTENCE,
  OPEN_LIMITED_SENTENCE,
  OPEN_RATE_SENTENCE,
  OPEN_REFUSED_SENTENCE,
  OPEN_SESSION_ENDED_SENTENCE,
  OPEN_SIGNED_OUT_SENTENCE,
  OPEN_TOO_MANY_SENTENCE,
  OPEN_UNAVAILABLE_SENTENCE,
  REQUEST_GAP_MS,
  RENEW_MIN_LEFT_MS,
  clearAccountIssuerRecord,
  expiryMs,
  renewInstructorIssuerIfDue,
  requestInstructorIssuer,
} from "../src/instructorAccountIssuer.ts";
import { ISSUER_TOKEN_KEY } from "../src/mintStudentTokenHelpers.ts";
import { REHEARSAL_RETURN_KEY, ISSUER_REPLACE_BLOCKED } from "../src/rehearsalSeat.ts";

const LAB = "https://hypeproof-ai.xyz";
const ACCOUNT = "synthetic-account-token";
const NOW = 1_800_000_000_000;
const ISSUER = "synthetic-issuer-PLANTED.payload";
const OLD = "synthetic-old-issuer-PLANTED.payload";
const PASTED = "synthetic-pasted-PLANTED.payload";
const sha = (v) => createHash("sha256").update(v, "utf8").digest("hex");

let passed = 0;
let failed = 0;
async function t(name, fn) {
  try { await fn(); passed++; console.log(`  ok   ${name}`); }
  catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); }
}

function store(initial = {}) {
  const m = new Map(Object.entries(initial));
  return {
    m,
    secrets: { get: async (k) => m.get(k), store: async (k, v) => { m.set(k, v); }, delete: async (k) => { m.delete(k); } },
  };
}
/** A slot holding `slot` with the records this flow writes when it stored it. */
function seeded(slot, expiresAt) {
  return store({ [ISSUER_TOKEN_KEY]: slot, [ACCOUNT_ISSUER_EXP_KEY]: String(expiresAt), [ACCOUNT_ISSUER_HASH_KEY]: sha(slot) });
}
function lab(responder) {
  const calls = [];
  const fetch = async (url, init) => { calls.push({ url, init }); return responder(calls.length); };
  return { calls, fetch };
}
const json = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
function deps(s, fetch, extra = {}) {
  const shown = [];
  return {
    shown,
    deps: {
      secrets: s.secrets,
      accountToken: async () => ACCOUNT,
      labSite: LAB,
      fetch,
      now: () => extra.now ?? NOW,
      notify: (m) => shown.push(m),
    },
  };
}
// The leak check: a token-shaped fixture (or its digest) must not appear in any visible text.
const leaked = (text) => text.includes(ISSUER) || text.includes(OLD) || text.includes(sha(ISSUER)) || text.includes(sha(OLD));

await t("#117 creator 200 (manual): the issuer lands in the slot, one POST with the account Bearer and no body", async () => {
  const s = store();
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  const d = deps(s, l.fetch);
  const out = await requestInstructorIssuer(d.deps);
  assert.equal(out.kind, "issued");
  assert.equal(l.calls.length, 1);
  assert.equal(l.calls[0].url, `${LAB}${INSTRUCTOR_ISSUER_PATH}`);
  assert.equal(l.calls[0].init.method, "POST");
  assert.equal(l.calls[0].init.headers.authorization, `Bearer ${ACCOUNT}`);
  assert.equal(l.calls[0].init.body, undefined, "a manual press sends no rejected hash");
  assert.equal(s.m.get(ISSUER_TOKEN_KEY), ISSUER);
  assert.equal(Number(s.m.get(ACCOUNT_ISSUER_EXP_KEY)), expiryMs(NOW / 1000 + 86400));
  assert.equal(s.m.get(ACCOUNT_ISSUER_HASH_KEY), sha(ISSUER));
  assert.equal(d.shown.length, 0);
  assert.equal(leaked(JSON.stringify(out)), false, "the outcome carries no token or digest");
  assert.equal(OPEN_DONE_SENTENCE, "강사 모드를 열었어요.");
});

await t("#117 control: a notice that carries the issuer is caught by the same leak check", () => {
  assert.equal(leaked(`토큰 ${ISSUER}`), true, "the detector must see a planted token");
  assert.equal(leaked(`digest ${sha(ISSUER)}`), true, "the detector must see a planted digest");
  assert.equal(leaked("학생 토큰을 클립보드에 복사했습니다."), false);
});

await t("#117 refusal 403: one Korean sentence, slot empty, records dropped, no retry", async () => {
  const s = store();
  const l = lab(() => json(403, { error: "이 계정으로는 열 수 없어요.", reason: "not_creator" }));
  const d = deps(s, l.fetch);
  assert.deepEqual(await requestInstructorIssuer(d.deps), { kind: "refused", sentence: OPEN_REFUSED_SENTENCE });
  assert.equal(s.m.get(ISSUER_TOKEN_KEY), undefined);
  assert.equal(s.m.get(ACCOUNT_ISSUER_EXP_KEY), undefined);
  assert.equal((await requestInstructorIssuer(d.deps)).kind, "limited", "a second press inside the window is limited");
  assert.equal(l.calls.length, 1, "no second request after a refusal");
});

await t("#117 401: the session-ended sentence, no issuer stored", async () => {
  const s = store();
  const l = lab(() => json(401, { error: "unauthorized" }));
  assert.deepEqual(await requestInstructorIssuer(deps(s, l.fetch).deps), { kind: "signedOut", sentence: OPEN_SESSION_ENDED_SENTENCE });
  assert.equal(s.m.get(ISSUER_TOKEN_KEY), undefined);
});

await t("#117 no signed-in account: no Lab request, the sign-in sentence", async () => {
  const s = store();
  const l = lab(() => json(200, { token: ISSUER, exp: 1 }));
  const out = await requestInstructorIssuer({ ...deps(s, l.fetch).deps, accountToken: async () => undefined });
  assert.deepEqual(out, { kind: "signedOut", sentence: OPEN_SIGNED_OUT_SENTENCE });
  assert.equal(l.calls.length, 0);
});

await t("#117 Lab unreachable or 503: the unavailable sentence, nothing stored", async () => {
  const s = store();
  const l = lab(() => { throw new TypeError("network down"); });
  assert.deepEqual(await requestInstructorIssuer(deps(s, l.fetch).deps), { kind: "failed", sentence: OPEN_UNAVAILABLE_SENTENCE });
  const s2 = store();
  const l2 = lab(() => json(503, {}));
  assert.equal((await requestInstructorIssuer(deps(s2, l2.fetch).deps)).kind, "failed");
  assert.equal(s2.m.get(ISSUER_TOKEN_KEY), undefined);
});

await t("#117 a 200 without a token or exp is a failure, not a stored issuer", async () => {
  const s = store();
  const l = lab(() => json(200, { exp: NOW / 1000 + 10 }));
  assert.equal((await requestInstructorIssuer(deps(s, l.fetch).deps)).kind, "failed");
  assert.equal(s.m.get(ISSUER_TOKEN_KEY), undefined);
});

await t("#117 rehearsal return held: the new issuer is not stored and the held sentence is shown", async () => {
  const s = store({ [REHEARSAL_RETURN_KEY]: "synthetic-held-return" });
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  const d = deps(s, l.fetch);
  assert.deepEqual(await requestInstructorIssuer(d.deps), { kind: "held" });
  assert.equal(s.m.get(ISSUER_TOKEN_KEY), undefined, "the slot is not overwritten during a rehearsal");
  assert.equal(s.m.get(REHEARSAL_RETURN_KEY), "synthetic-held-return");
  assert.deepEqual(d.shown, [ISSUER_REPLACE_BLOCKED]);
});

await t("#117 held control: with no return held the same 200 is stored", async () => {
  const s = store();
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  assert.equal((await requestInstructorIssuer(deps(s, l.fetch).deps)).kind, "issued");
  assert.equal(s.m.get(ISSUER_TOKEN_KEY), ISSUER);
});

await t("#117 client limit: a second manual press inside 10 minutes makes no Lab call", async () => {
  const s = store();
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  assert.equal((await requestInstructorIssuer(deps(s, l.fetch).deps)).kind, "issued");
  const out = await requestInstructorIssuer(deps(s, l.fetch, { now: NOW + REQUEST_GAP_MS - 1 }).deps);
  assert.deepEqual(out, { kind: "limited", sentence: OPEN_LIMITED_SENTENCE });
  assert.equal(l.calls.length, 1);
});

await t("#117 client limit control: after 10 minutes the Lab is asked again", async () => {
  const s = store();
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  await requestInstructorIssuer(deps(s, l.fetch).deps);
  const l2 = lab(() => json(200, { token: "synthetic-issuer-2.payload", exp: NOW / 1000 + 86400 }));
  assert.equal((await requestInstructorIssuer(deps(s, l2.fetch, { now: NOW + REQUEST_GAP_MS }).deps)).kind, "issued");
  assert.equal(l2.calls.length, 1, "the Lab is asked again after the window");
});

// #4936 (chalk-po): the rule changed. A failed attempt (here a 503) no longer holds the manual limit; the next open may ask the Lab.
// The request time is cleared, so a stored time is not left behind. T6 in test/return-opens-again.smoke.mjs covers the timing.
await t("#117 (changed in #4936) a failed manual request does not hold the manual limit: its time is cleared", async () => {
  const s = store();
  const l = lab(() => json(503, {}));
  await requestInstructorIssuer(deps(s, l.fetch).deps);
  assert.equal(s.m.get(ACCOUNT_ISSUER_MANUAL_KEY), undefined);
});

await t("#117 contract: 403 {error, reason:duplicate_member} gives the duplicate sentence, slot stays empty", async () => {
  const s = store();
  const l = lab(() => json(403, { error: "이 계정은 이미 다른 강사 계정으로 등록되어 있어요.", reason: "duplicate_member" }));
  assert.deepEqual(await requestInstructorIssuer(deps(s, l.fetch).deps), { kind: "refused", sentence: OPEN_DUPLICATE_SENTENCE });
  assert.equal(s.m.get(ISSUER_TOKEN_KEY), undefined);
});

await t("#117 contract: 422 {error, reason:too_many_templates} gives the too-many sentence, slot stays empty", async () => {
  const s = store();
  const l = lab(() => json(422, { error: "수업 템플릿이 허용 개수를 넘었어요.", reason: "too_many_templates" }));
  assert.deepEqual(await requestInstructorIssuer(deps(s, l.fetch).deps), { kind: "refused", sentence: OPEN_TOO_MANY_SENTENCE });
  assert.equal(s.m.get(ISSUER_TOKEN_KEY), undefined);
});

await t("#117 control: an unknown reason on 403 keeps the plain refusal sentence", async () => {
  const s = store();
  const l = lab(() => json(403, { error: "다른 사유", reason: "something_else" }));
  assert.deepEqual(await requestInstructorIssuer(deps(s, l.fetch).deps), { kind: "refused", sentence: OPEN_REFUSED_SENTENCE });
});

await t("#117 429: the rate sentence, not the unavailable sentence", async () => {
  const s = store();
  const l = lab(() => json(429, { error: "rate", reason: "rate_limited" }));
  const out = await requestInstructorIssuer(deps(s, l.fetch).deps);
  assert.deepEqual(out, { kind: "limited", sentence: OPEN_RATE_SENTENCE });
  assert.notEqual(out.sentence, OPEN_UNAVAILABLE_SENTENCE);
});

await t("#117 single flight: two concurrent requests make one Lab call", async () => {
  const s = store();
  const l = lab(async () => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  const d = deps(s, l.fetch).deps;
  const [a, b] = await Promise.all([requestInstructorIssuer(d), requestInstructorIssuer(d)]);
  assert.equal(a.kind, "issued");
  assert.equal(b.kind, "issued");
  assert.equal(l.calls.length, 1);
});

await t("#117 silent renewal: a rejected issuer this flow stored is renewed once; the request carries the SHA-256 of it", async () => {
  const s = seeded(OLD, NOW + 5 * 3600_000);
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  const d = deps(s, l.fetch);
  assert.equal(await renewInstructorIssuerIfDue(d.deps, true), "renewed");
  assert.equal(s.m.get(ISSUER_TOKEN_KEY), ISSUER);
  assert.equal(l.calls.length, 1);
  assert.equal(l.calls[0].init.headers["content-type"], "application/json");
  assert.equal(l.calls[0].init.body, JSON.stringify({ rejected_sha256: sha(OLD) }));
  assert.equal(l.calls[0].init.body.includes(OLD), false, "the body carries no token");
  assert.deepEqual(d.shown, [], "no notice on a silent renewal");
});

await t("#117 silent renewal: a second rejection inside 10 minutes does not call the Lab and stops the renewal", async () => {
  const s = seeded(OLD, NOW + 5 * 3600_000);
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  assert.equal(await renewInstructorIssuerIfDue(deps(s, l.fetch).deps, true), "renewed");
  assert.equal(await renewInstructorIssuerIfDue(deps(s, l.fetch, { now: NOW + 60_000 }).deps, true), "not_renewed");
  assert.equal(l.calls.length, 1, "the Lab was called once only");
  assert.equal(s.m.get(ACCOUNT_ISSUER_EXP_KEY), undefined, "the records are dropped");
});

await t("#117 silent renewal: less than one hour left triggers it; more than one hour does not", async () => {
  const soon = seeded(OLD, NOW + RENEW_MIN_LEFT_MS - 1);
  const l1 = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  assert.equal(await renewInstructorIssuerIfDue(deps(soon, l1.fetch).deps, false), "renewed");
  const far = seeded(OLD, NOW + RENEW_MIN_LEFT_MS + 1000);
  const l2 = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  assert.equal(await renewInstructorIssuerIfDue(deps(far, l2.fetch).deps, false), "skipped");
  assert.equal(l2.calls.length, 0);
});

await t("#117 silent renewal skips an issuer this flow did not store (a typed token is left alone)", async () => {
  const s = store({ [ISSUER_TOKEN_KEY]: "synthetic-typed" });
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  assert.equal(await renewInstructorIssuerIfDue(deps(s, l.fetch).deps, true), "skipped");
  assert.equal(l.calls.length, 0);
  assert.equal(s.m.get(ISSUER_TOKEN_KEY), "synthetic-typed");
});

await t("#117 refused by the Lab during renewal: not renewed, records dropped, the timer does not ask again", async () => {
  const s = seeded(OLD, NOW + 1000);
  const l = lab(() => json(403, { error: "x", reason: "duplicate_member" }));
  assert.equal(await renewInstructorIssuerIfDue(deps(s, l.fetch).deps, true), "not_renewed");
  assert.equal(await renewInstructorIssuerIfDue(deps(s, l.fetch, { now: NOW + 3600_000 }).deps, false), "skipped");
  assert.equal(l.calls.length, 1);
});

await t("#117 restart: a new session with the same secrets does not ask the Lab after a refusal", async () => {
  const s = seeded(OLD, NOW + 1000);
  const first = lab(() => json(403, {}));
  await renewInstructorIssuerIfDue(deps(s, first.fetch).deps, true);
  const afterRestart = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  assert.equal(await renewInstructorIssuerIfDue(deps(s, afterRestart.fetch, { now: NOW + 3600_000 }).deps, false), "skipped");
  assert.equal(afterRestart.calls.length, 0);
});

await t("#117 expired issuer on the timer: no Lab call, the records are kept", async () => {
  const s = seeded(OLD, NOW - 1);
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  assert.equal(await renewInstructorIssuerIfDue(deps(s, l.fetch).deps, false), "skipped");
  assert.equal(l.calls.length, 0);
  assert.equal(s.m.get(ACCOUNT_ISSUER_HASH_KEY), sha(OLD), "the timer leaves the records for a later rejection");
});

await t("#117 sleep: the timer ticks first on an expired issuer, then whoami rejects it: one Lab call with the hash, renewed", async () => {
  const s = seeded(OLD, NOW - 1000);
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  const later = NOW + 8 * 3600_000;
  assert.equal(await renewInstructorIssuerIfDue(deps(s, l.fetch, { now: later }).deps, false), "skipped");
  assert.equal(await renewInstructorIssuerIfDue(deps(s, l.fetch, { now: later }).deps, false), "skipped");
  assert.equal(l.calls.length, 0, "the timer never asks the Lab for an expired issuer");
  assert.equal(await renewInstructorIssuerIfDue(deps(s, l.fetch, { now: later }).deps, true), "renewed");
  assert.equal(l.calls.length, 1);
  assert.equal(l.calls[0].init.body, JSON.stringify({ rejected_sha256: sha(OLD) }));
  assert.equal(s.m.get(ISSUER_TOKEN_KEY), ISSUER);
});

await t("#117 expired issuer, timer ticks only: many ticks, zero Lab calls", async () => {
  const s = seeded(OLD, NOW - 1000);
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  for (let i = 1; i <= 5; i++) {
    assert.equal(await renewInstructorIssuerIfDue(deps(s, l.fetch, { now: NOW + i * 300_000 }).deps, false), "skipped");
  }
  assert.equal(l.calls.length, 0);
});

await t("#117 a whoami rejection whose renewal fails drops the records, so the fallback can run", async () => {
  const s = seeded(OLD, NOW - 1000);
  const l = lab(() => json(503, {}));
  assert.equal(await renewInstructorIssuerIfDue(deps(s, l.fetch).deps, true), "not_renewed");
  assert.equal(s.m.get(ACCOUNT_ISSUER_EXP_KEY), undefined);
});

await t("#117 a background failure does not show the manual 'just tried' sentence to a later press", async () => {
  const s = seeded(OLD, NOW + 1000);
  const l = lab(() => json(503, {}));
  assert.equal(await renewInstructorIssuerIfDue(deps(s, l.fetch).deps, true), "not_renewed");
  const manual = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  const out = await requestInstructorIssuer(deps(s, manual.fetch, { now: NOW + 60_000 }).deps);
  assert.notEqual(out.kind, "limited");
  assert.notEqual(out.sentence, OPEN_LIMITED_SENTENCE);
  assert.equal(manual.calls.length, 1);
});

await t("#117 a manual press does not block a background renewal", async () => {
  const s = seeded(OLD, NOW + 2 * 3600_000);
  const manual = lab(() => json(503, {}));
  await requestInstructorIssuer(deps(s, manual.fetch).deps);
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  assert.equal(await renewInstructorIssuerIfDue(deps(s, l.fetch, { now: NOW + 60_000 }).deps, true), "renewed");
});

await t("#117 the same token back is not a renewal: nothing stored, the background renewal stops", async () => {
  const s = seeded(OLD, NOW + 1000);
  const l = lab(() => json(200, { token: OLD, exp: NOW / 1000 + 86400 }));
  assert.equal(await renewInstructorIssuerIfDue(deps(s, l.fetch).deps, true), "not_renewed");
  assert.equal(s.m.get(ISSUER_TOKEN_KEY), OLD);
  assert.equal(s.m.get(ACCOUNT_ISSUER_EXP_KEY), undefined);
  assert.equal(await renewInstructorIssuerIfDue(deps(s, l.fetch, { now: NOW + 3600_000 }).deps, false), "skipped");
});

await t("#117 rehearsal return held: the renewal is skipped and the Lab is not called", async () => {
  const s = seeded(OLD, NOW + 1000);
  s.m.set(REHEARSAL_RETURN_KEY, "synthetic-held-return");
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  assert.equal(await renewInstructorIssuerIfDue(deps(s, l.fetch).deps, true), "skipped");
  assert.equal(l.calls.length, 0);
});

await t("#117 two renewal checks at once make one Lab call", async () => {
  const s = seeded(OLD, NOW + 1000);
  const l = lab(async () => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  const d = deps(s, l.fetch).deps;
  const [a, b] = await Promise.all([renewInstructorIssuerIfDue(d, true), renewInstructorIssuerIfDue(d, true)]);
  assert.equal(a, "renewed");
  assert.equal(b, "renewed");
  assert.equal(l.calls.length, 1);
});

await t("#117 a pasted token replaces the slot: renewal does not overwrite it and asks no one", async () => {
  const s = seeded(OLD, NOW + 1000);
  s.m.set(ISSUER_TOKEN_KEY, PASTED);
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  assert.equal(await renewInstructorIssuerIfDue(deps(s, l.fetch).deps, true), "skipped");
  assert.equal(s.m.get(ISSUER_TOKEN_KEY), PASTED);
  assert.equal(l.calls.length, 0);
});

await t("#117 a deleted slot: renewal does not run", async () => {
  const s = seeded(OLD, NOW + 1000);
  s.m.delete(ISSUER_TOKEN_KEY);
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  assert.equal(await renewInstructorIssuerIfDue(deps(s, l.fetch).deps, true), "skipped");
  assert.equal(l.calls.length, 0);
});

await t("#117 a seeded slot (another token, old records): renewal does not run", async () => {
  const s = seeded(OLD, NOW + 1000);
  s.m.set(ISSUER_TOKEN_KEY, "synthetic-seed-token");
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  assert.equal(await renewInstructorIssuerIfDue(deps(s, l.fetch).deps, true), "skipped");
  assert.equal(l.calls.length, 0);
});

await t("#117 the issuer and its digest stay out of notices, outcomes and the records' values beyond the hash", async () => {
  const s = store();
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  const d = deps(s, l.fetch);
  const out = await requestInstructorIssuer(d.deps);
  const records = [...s.m.entries()].filter(([k]) => k !== ISSUER_TOKEN_KEY).map(([, v]) => v).join(" ");
  assert.equal(records.includes(ISSUER), false, "no record holds the token");
  assert.equal(leaked(JSON.stringify(out)), false);
  assert.equal(leaked(d.shown.join(" ")), false);
});

await t("#117 SecretStorage only: a run writes the issuer only through secrets, never globalState, workspaceState or settings", async () => {
  const s = store();
  const writes = [];
  const spy = { get: s.secrets.get, delete: s.secrets.delete, store: async (k, v) => { writes.push(k); await s.secrets.store(k, v); } };
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  await requestInstructorIssuer({ ...deps(s, l.fetch).deps, secrets: spy });
  assert.equal(s.m.get(ISSUER_TOKEN_KEY), ISSUER);
  const src = readFileSync(`${process.cwd()}/src/instructorAccountIssuer.ts`, "utf8");
  assert.equal(/globalState|workspaceState|getConfiguration|configuration\.update/.test(src), false, "the module names no settings or state store");
  for (const k of writes) assert.equal(k.startsWith("hypeproofChat."), true, `secret key ${k} is in the extension namespace`);
});

await t("expiry: the Service form (seconds) and milliseconds are both read", () => {
  assert.equal(expiryMs(1_800_000_000), 1_800_000_000_000);
  assert.equal(expiryMs(1_800_000_000_000), 1_800_000_000_000);
});

await t("#117 clearing the records stops the renewal", async () => {
  const s = seeded(OLD, NOW + 1000);
  await clearAccountIssuerRecord(s.secrets);
  const l = lab(() => json(200, { token: ISSUER, exp: 1 }));
  assert.equal(await renewInstructorIssuerIfDue(deps(s, l.fetch).deps, true), "skipped");
});

await t("#117 storage rule: the module imports no vscode API and writes no console, webview or output line", () => {
  const src = readFileSync(`${process.cwd()}/src/instructorAccountIssuer.ts`, "utf8");
  assert.equal(/from\s+["']vscode["']/.test(src), false, "no vscode import");
  assert.equal(/console\.|postMessage|appendLine|showInformationMessage/.test(src), false, "no log, webview or notice call of its own");
});

await t("#117 storage rule: every fixed notice is one sentence without the issuer or its digest", async () => {
  const sentences = [OPEN_SIGNED_OUT_SENTENCE, OPEN_SESSION_ENDED_SENTENCE, OPEN_REFUSED_SENTENCE, OPEN_DUPLICATE_SENTENCE, OPEN_TOO_MANY_SENTENCE, OPEN_UNAVAILABLE_SENTENCE, OPEN_LIMITED_SENTENCE, OPEN_RATE_SENTENCE, OPEN_DONE_SENTENCE];
  for (const sentence of sentences) assert.equal(leaked(sentence), false);
});

// ── review round 2 (#4929): A manual re-press, B expired but rejected, C rehearsal before slot check, D flight key ──

await t("#117 A: a manual press while the issuer is still valid gets the same token back: issued, records kept, no internet sentence", async () => {
  const s = seeded(OLD, NOW + 3 * 3600_000);
  s.m.set(ISSUER_TOKEN_KEY, ISSUER);
  s.m.set(ACCOUNT_ISSUER_HASH_KEY, sha(ISSUER));
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  const d = deps(s, l.fetch);
  const out = await requestInstructorIssuer(d.deps);
  assert.equal(out.kind, "issued");
  assert.equal(s.m.get(ISSUER_TOKEN_KEY), ISSUER);
  assert.equal(s.m.get(ACCOUNT_ISSUER_HASH_KEY), sha(ISSUER), "the records stay");
  assert.notEqual(s.m.get(ACCOUNT_ISSUER_EXP_KEY), undefined, "the records stay");
  assert.equal(d.shown.length, 0);
  assert.notEqual(out.sentence, OPEN_UNAVAILABLE_SENTENCE, "no internet sentence");
});

await t("#117 A control: the same token back to a renewal of a rejected token is still no renewal", async () => {
  const s = seeded(ISSUER, NOW + 3 * 3600_000);
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  assert.equal(await renewInstructorIssuerIfDue(deps(s, l.fetch).deps, true), "not_renewed");
  assert.equal(s.m.get(ACCOUNT_ISSUER_EXP_KEY), undefined);
});

await t("#117 B: an expired issuer that whoami rejected is renewed once with the hash body; no start page is needed", async () => {
  const s = seeded(OLD, NOW - 1000);
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  assert.equal(await renewInstructorIssuerIfDue(deps(s, l.fetch).deps, true), "renewed");
  assert.equal(l.calls.length, 1);
  assert.equal(l.calls[0].init.body, JSON.stringify({ rejected_sha256: sha(OLD) }));
  assert.equal(s.m.get(ISSUER_TOKEN_KEY), ISSUER);
});

await t("#117 C: a rehearsal runs with the slot empty; the timer keeps the records; after the return the renewal works", async () => {
  const s = seeded(OLD, NOW + 1000);
  s.m.delete(ISSUER_TOKEN_KEY);
  s.m.set(REHEARSAL_RETURN_KEY, "synthetic-held-return");
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  assert.equal(await renewInstructorIssuerIfDue(deps(s, l.fetch, { now: NOW + 3600_000 }).deps, false), "skipped");
  assert.notEqual(s.m.get(ACCOUNT_ISSUER_EXP_KEY), undefined, "the records survive the rehearsal tick");
  assert.notEqual(s.m.get(ACCOUNT_ISSUER_HASH_KEY), undefined);
  assert.equal(l.calls.length, 0);
  // the return restores the issuer to the slot and removes the return key
  s.m.set(ISSUER_TOKEN_KEY, OLD);
  s.m.delete(REHEARSAL_RETURN_KEY);
  assert.equal(await renewInstructorIssuerIfDue(deps(s, l.fetch, { now: NOW }).deps, false), "renewed");
  assert.equal(l.calls.length, 1);
});

await t("#117 D: a manual request and a background request at once make two Lab calls, each with its own outcome", async () => {
  const s = store();
  const l = lab(async (n) => json(200, { token: n === 1 ? ISSUER : "synthetic-issuer-2.payload", exp: NOW / 1000 + 86400 }));
  const d = deps(s, l.fetch).deps;
  const [manual, background] = await Promise.all([requestInstructorIssuer(d), requestInstructorIssuer(d, { kind: "background" })]);
  assert.equal(manual.kind, "issued");
  assert.equal(background.kind, "issued");
  assert.equal(l.calls.length, 2);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
