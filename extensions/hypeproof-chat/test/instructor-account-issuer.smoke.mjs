// #117 — 강사 모드 열기: the signed-in account asks the Lab once for a one-day issuer; the issuer goes to the existing
// issuer slot (SecretStorage) only. Covers the #117 acceptance lines with a fake Lab fetch and a fake SecretStorage.
// Positive and negative controls sit beside the storage rule checks (rehearsal return held, token-shaped leak detector).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ACCOUNT_ISSUER_ATTEMPT_KEY,
  ACCOUNT_ISSUER_EXP_KEY,
  INSTRUCTOR_ISSUER_PATH,
  OPEN_DONE_SENTENCE,
  OPEN_DUPLICATE_SENTENCE,
  OPEN_TOO_MANY_SENTENCE,
  OPEN_LIMITED_SENTENCE,
  OPEN_REFUSED_SENTENCE,
  OPEN_SESSION_ENDED_SENTENCE,
  OPEN_SIGNED_OUT_SENTENCE,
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
// The leak check the tests use: the synthetic issuer string must not appear in any visible text.
const ISSUER = "synthetic-issuer-PLANTED.payload";
const leaked = (text) => text.includes(ISSUER);

await t("#117 creator 200: the issuer lands in the existing slot, one POST with the account Bearer, no token in any notice", async () => {
  const s = store();
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  const d = deps(s, l.fetch);
  const out = await requestInstructorIssuer(d.deps);
  assert.equal(out.kind, "issued");
  assert.equal(l.calls.length, 1);
  assert.equal(l.calls[0].url, `${LAB}${INSTRUCTOR_ISSUER_PATH}`);
  assert.equal(l.calls[0].init.method, "POST");
  assert.equal(l.calls[0].init.headers.authorization, `Bearer ${ACCOUNT}`);
  assert.equal(s.m.get(ISSUER_TOKEN_KEY), ISSUER);
  assert.equal(Number(s.m.get(ACCOUNT_ISSUER_EXP_KEY)), expiryMs(NOW / 1000 + 86400));
  assert.equal(d.shown.length, 0);
  assert.equal(leaked(JSON.stringify(out)), false, "the outcome carries no token");
  assert.equal(OPEN_DONE_SENTENCE, "강사 모드를 열었어요.");
});

await t("#117 control: a notice that does carry the issuer is caught by the same leak check", () => {
  assert.equal(leaked(`토큰 ${ISSUER}`), true, "the detector must see a planted token");
  assert.equal(leaked("학생 토큰을 클립보드에 복사했습니다."), false);
});

await t("#117 refusal 403 (not a creator or email mismatch): one Korean sentence, issuer slot stays empty, no retry", async () => {
  const s = store();
  const l = lab(() => json(403, { error: "forbidden" }));
  const d = deps(s, l.fetch);
  const out = await requestInstructorIssuer(d.deps);
  assert.deepEqual(out, { kind: "refused", sentence: OPEN_REFUSED_SENTENCE });
  assert.equal(s.m.get(ISSUER_TOKEN_KEY), undefined);
  // a second press inside the window does not reach the Lab
  const again = await requestInstructorIssuer(d.deps);
  assert.equal(again.kind, "limited");
  assert.equal(l.calls.length, 1, "no second request after a refusal");
});

await t("#117 401 (account token not accepted): the session-ended sentence, no issuer stored", async () => {
  const s = store();
  const l = lab(() => json(401, { error: "unauthorized" }));
  const out = await requestInstructorIssuer(deps(s, l.fetch).deps);
  assert.deepEqual(out, { kind: "signedOut", sentence: OPEN_SESSION_ENDED_SENTENCE });
  assert.equal(s.m.get(ISSUER_TOKEN_KEY), undefined);
});

await t("#117 no signed-in account: no Lab request, the sign-in sentence", async () => {
  const s = store();
  const l = lab(() => json(200, { token: ISSUER, exp: 1 }));
  const out = await requestInstructorIssuer({ ...deps(s, l.fetch).deps, accountToken: async () => undefined });
  assert.deepEqual(out, { kind: "signedOut", sentence: OPEN_SIGNED_OUT_SENTENCE });
  assert.equal(l.calls.length, 0);
});

await t("#117 Lab unreachable or a 503: the unavailable sentence, nothing stored", async () => {
  const s = store();
  const l = lab(() => { throw new TypeError("network down"); });
  const out = await requestInstructorIssuer(deps(s, l.fetch).deps);
  assert.deepEqual(out, { kind: "failed", sentence: OPEN_UNAVAILABLE_SENTENCE });
  const s2 = store();
  const l2 = lab(() => json(503, {}));
  assert.equal((await requestInstructorIssuer(deps(s2, l2.fetch).deps)).kind, "failed");
  assert.equal(s2.m.get(ISSUER_TOKEN_KEY), undefined);
});

await t("#117 a 200 without a token or exp is a failure, not a stored issuer", async () => {
  const s = store();
  const l = lab(() => json(200, { exp: NOW / 1000 + 10 }));
  const out = await requestInstructorIssuer(deps(s, l.fetch).deps);
  assert.equal(out.kind, "failed");
  assert.equal(s.m.get(ISSUER_TOKEN_KEY), undefined);
});

await t("#117 rehearsal return held: the new issuer is not stored and the held sentence is shown", async () => {
  const s = store({ [REHEARSAL_RETURN_KEY]: "synthetic-held-return" });
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  const d = deps(s, l.fetch);
  const out = await requestInstructorIssuer(d.deps);
  assert.deepEqual(out, { kind: "held" });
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

await t("#117 client limit: a second request inside 10 minutes makes no Lab call (manual press too)", async () => {
  const s = store();
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  const first = deps(s, l.fetch);
  assert.equal((await requestInstructorIssuer(first.deps)).kind, "issued");
  const later = deps(s, l.fetch, { now: NOW + REQUEST_GAP_MS - 1 });
  const out = await requestInstructorIssuer(later.deps);
  assert.deepEqual(out, { kind: "limited", sentence: OPEN_LIMITED_SENTENCE });
  assert.equal(l.calls.length, 1);
});

await t("#117 client limit control: after 10 minutes the Lab is asked again", async () => {
  const s = store();
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  await requestInstructorIssuer(deps(s, l.fetch).deps);
  const out = await requestInstructorIssuer(deps(s, l.fetch, { now: NOW + REQUEST_GAP_MS }).deps);
  assert.equal(out.kind, "issued");
  assert.equal(l.calls.length, 2);
});

await t("#117 limit counts a failed request too (a refusal is not retried inside the window)", async () => {
  const s = store();
  assert.equal(s.m.get(ACCOUNT_ISSUER_ATTEMPT_KEY), undefined);
  const l = lab(() => json(403, {}));
  await requestInstructorIssuer(deps(s, l.fetch).deps);
  assert.equal(s.m.get(ACCOUNT_ISSUER_ATTEMPT_KEY), String(NOW));
});

await t("#117 silent renewal: a rejected issuer this flow stored is renewed once, the slot gets the new one", async () => {
  const OLD = "synthetic-old-issuer";
  const s = store({ [ISSUER_TOKEN_KEY]: OLD, [ACCOUNT_ISSUER_EXP_KEY]: String(NOW + 5 * 3600_000) });
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  const d = deps(s, l.fetch);
  assert.equal(await renewInstructorIssuerIfDue(d.deps, true), "renewed");
  assert.equal(s.m.get(ISSUER_TOKEN_KEY), ISSUER);
  assert.equal(l.calls.length, 1);
  assert.deepEqual(d.shown, [], "no notice on a silent renewal");
});

await t("#117 silent renewal: a second rejection inside 10 minutes does not call the Lab", async () => {
  const s = store({ [ISSUER_TOKEN_KEY]: "synthetic-old-issuer", [ACCOUNT_ISSUER_EXP_KEY]: String(NOW + 5 * 3600_000) });
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  assert.equal(await renewInstructorIssuerIfDue(deps(s, l.fetch).deps, true), "renewed");
  const second = deps(s, l.fetch, { now: NOW + 60_000 });
  assert.equal(await renewInstructorIssuerIfDue(second.deps, true), "not_renewed");
  assert.equal(l.calls.length, 1, "the Lab was called once only");
});

await t("#117 silent renewal: less than one hour left triggers it; more than one hour does not", async () => {
  const soon = store({ [ACCOUNT_ISSUER_EXP_KEY]: String(NOW + RENEW_MIN_LEFT_MS - 1) });
  const l1 = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  assert.equal(await renewInstructorIssuerIfDue(deps(soon, l1.fetch).deps, false), "renewed");
  const far = store({ [ACCOUNT_ISSUER_EXP_KEY]: String(NOW + RENEW_MIN_LEFT_MS + 1000) });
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

await t("#117 silent renewal refused by the Lab: not renewed, the slot is left for the caller's fallback", async () => {
  const s = store({ [ISSUER_TOKEN_KEY]: "synthetic-old-issuer", [ACCOUNT_ISSUER_EXP_KEY]: String(NOW + 1000) });
  const l = lab(() => json(403, {}));
  assert.equal(await renewInstructorIssuerIfDue(deps(s, l.fetch).deps, true), "not_renewed");
});

await t("#117 clearing the record makes the issuer no longer account-sourced", async () => {
  const s = store({ [ACCOUNT_ISSUER_EXP_KEY]: String(NOW + 9e6) });
  await clearAccountIssuerRecord(s.secrets);
  const l = lab(() => json(200, { token: ISSUER, exp: 1 }));
  assert.equal(await renewInstructorIssuerIfDue(deps(s, l.fetch).deps, true), "skipped");
});

await t("expiry: the Service form (seconds) and milliseconds are both read", () => {
  assert.equal(expiryMs(1_800_000_000), 1_800_000_000_000);
  assert.equal(expiryMs(1_800_000_000_000), 1_800_000_000_000);
});

await t("#117 storage rule: the module imports no vscode API and writes no console, webview or output line", () => {
  const src = readFileSync(`${process.cwd()}/src/instructorAccountIssuer.ts`, "utf8");
  assert.equal(/from\s+["']vscode["']/.test(src), false, "no vscode import");
  assert.equal(/console\.|postMessage|appendLine|showInformationMessage/.test(src), false, "no log, webview or notice call of its own");
});

await t("#117 storage rule: every notice the flow can show is one fixed sentence without the issuer", async () => {
  const sentences = [OPEN_SIGNED_OUT_SENTENCE, OPEN_SESSION_ENDED_SENTENCE, OPEN_REFUSED_SENTENCE, OPEN_UNAVAILABLE_SENTENCE, OPEN_LIMITED_SENTENCE, OPEN_DONE_SENTENCE];
  for (const sentence of sentences) assert.equal(leaked(sentence), false);
});

await t("#117 Lab reason duplicate_member: its own sentence, issuer slot stays empty, no retry", async () => {
  const s = store();
  const l = lab(() => json(403, { error: "이 계정은 이미 등록되어 있어요.", reason: "duplicate_member" }));
  const d = deps(s, l.fetch);
  assert.deepEqual(await requestInstructorIssuer(d.deps), { kind: "refused", sentence: OPEN_DUPLICATE_SENTENCE });
  assert.equal(s.m.get(ISSUER_TOKEN_KEY), undefined);
  assert.equal((await requestInstructorIssuer(d.deps)).kind, "limited");
});

await t("#117 Lab reason too_many_templates: its own sentence, issuer slot stays empty", async () => {
  const s = store();
  const l = lab(() => json(403, { reason: "too_many_templates" }));
  assert.deepEqual(await requestInstructorIssuer(deps(s, l.fetch).deps), { kind: "refused", sentence: OPEN_TOO_MANY_SENTENCE });
  assert.equal(s.m.get(ISSUER_TOKEN_KEY), undefined);
});

// Contract: the Lab's refusal body is {error: "<Korean sentence>", reason: "<code>"} (lab ff1ae534, route.ts:17).
const LAB_DUPLICATE = { error: "이 계정은 이미 다른 강사 계정으로 등록되어 있어요.", reason: "duplicate_member" };
const LAB_TOO_MANY = { error: "수업 템플릿이 허용 개수를 넘었어요.", reason: "too_many_templates" };

await t("#117 contract: 403 {error, reason:duplicate_member} gives the duplicate sentence, slot stays empty", async () => {
  const s = store();
  const l = lab(() => json(403, LAB_DUPLICATE));
  assert.deepEqual(await requestInstructorIssuer(deps(s, l.fetch).deps), { kind: "refused", sentence: OPEN_DUPLICATE_SENTENCE });
  assert.equal(s.m.get(ISSUER_TOKEN_KEY), undefined);
});

await t("#117 contract: 422 {error, reason:too_many_templates} gives the too-many sentence, slot stays empty", async () => {
  const s = store();
  const l = lab(() => json(422, LAB_TOO_MANY));
  assert.deepEqual(await requestInstructorIssuer(deps(s, l.fetch).deps), { kind: "refused", sentence: OPEN_TOO_MANY_SENTENCE });
  assert.equal(s.m.get(ISSUER_TOKEN_KEY), undefined);
});

await t("#117 control: an unknown reason on 403 keeps the plain refusal sentence", async () => {
  const s = store();
  const l = lab(() => json(403, { error: "다른 사유", reason: "something_else" }));
  assert.deepEqual(await requestInstructorIssuer(deps(s, l.fetch).deps), { kind: "refused", sentence: OPEN_REFUSED_SENTENCE });
});

await t("#117 SecretStorage only: a run writes the issuer only through secrets, never globalState, workspaceState or settings", async () => {
  const s = store();
  const writes = [];
  const spy = { get: s.secrets.get, delete: s.secrets.delete, store: async (k, v) => { writes.push(k); await s.secrets.store(k, v); } };
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  await requestInstructorIssuer({ ...deps(s, l.fetch).deps, secrets: spy });
  assert.equal(s.m.get(ISSUER_TOKEN_KEY), ISSUER);
  const src = readFileSync(`${process.cwd()}/src/instructorAccountIssuer.ts`, "utf8");
  assert.equal(/globalState|workspaceState|getConfiguration|\.update\(/.test(src), false, "the module names no settings or state store");
  for (const k of writes) assert.equal(k.startsWith("hypeproofChat."), true, `secret key ${k} is in the extension namespace`);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
