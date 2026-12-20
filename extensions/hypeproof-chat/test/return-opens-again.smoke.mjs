// #4936 (⑥ fix) — 학생 모드로 돌아가기 (ok) clears the manual open limit, so the next 강사 모드 열기 asks the Lab at once.
// The fake Lab and the fake SecretStorage are the ones this issuer file's smoke test uses in shape. Background renewal
// timing and the Lab's 429 answer keep their behaviour. A refused return (rehearsal) never reaches the clear (checked in
// the command source below).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as issuer from "../src/instructorAccountIssuer.ts";
const { ACCOUNT_ISSUER_BACKGROUND_KEY, ACCOUNT_ISSUER_MANUAL_KEY, OPEN_LIMITED_SENTENCE, OPEN_RATE_SENTENCE, REQUEST_GAP_MS } = issuer;

let failed = 0;
async function t(name, fn) {
  try {
    await fn();
    console.log("PASS " + name);
  } catch (error) {
    failed++;
    console.log("FAIL " + name + "\n  " + (error?.message ?? error));
  }
}

function fakeSecrets() {
  const m = new Map();
  return {
    m,
    get: async (k) => m.get(k),
    store: async (k, v) => { m.set(k, v); },
    delete: async (k) => { m.delete(k); },
  };
}

// A Lab answer that stores one issuer. `status` 200 by default; 429 for the rate case.
function labFetch(calls, status = 200) {
  return async () => {
    calls.n++;
    if (status === 429) return new Response(JSON.stringify({ error: "limit", reason: "rate_limited" }), { status: 429 });
    const exp = Math.floor(Date.now() / 1000) + 24 * 3600;
    return new Response(JSON.stringify({ token: "issuer-token-value-" + calls.n, exp }), { status: 200 });
  };
}

function deps(secrets, calls, status, now) {
  return {
    secrets,
    accountToken: async () => "account-token",
    labSite: "https://lab.example",
    fetch: labFetch(calls, status),
    now: () => now.t,
    notify: () => undefined,
    accountId: () => "account-1",
  };
}

const base = 1_800_000_000_000;

console.log("=== open, return, open again ===");
await t("T1 open → return → open: the second open asks the Lab once more (not limited)", async () => {
  const secrets = fakeSecrets();
  const calls = { n: 0 };
  const now = { t: base };
  const d = deps(secrets, calls, 200, now);
  const first = await issuer.requestInstructorIssuer(d, { kind: "manual" });
  assert.notEqual(first.kind, "limited", "the first open goes to the Lab");
  assert.equal(calls.n, 1);
  now.t = base + 60_000; // a minute later, still inside the 10-minute window
  await issuer.leaveInstructorSeat(secrets);
  const second = await issuer.requestInstructorIssuer(d, { kind: "manual" });
  assert.notEqual(second.kind, "limited", "after the return the second open is not limited: " + second.kind);
  assert.equal(calls.n, 2, "the Lab was asked again");
});

await t("T1-base (the same steps with the old return, removeAccountIssuer only) stays limited — this is the defect", async () => {
  const secrets = fakeSecrets();
  const calls = { n: 0 };
  const now = { t: base };
  const d = deps(secrets, calls, 200, now);
  await issuer.requestInstructorIssuer(d, { kind: "manual" });
  now.t = base + 60_000;
  await issuer.removeAccountIssuer(secrets);
  const second = await issuer.requestInstructorIssuer(d, { kind: "manual" });
  assert.equal(second.kind, "limited", "the old return keeps the window: the defect the fix removes");
  assert.equal(second.sentence, OPEN_LIMITED_SENTENCE);
  assert.equal(calls.n, 1);
});

console.log("=== the window stays where it should ===");
await t("T2 no return: two opens in a row, the second is limited and the Lab is not asked", async () => {
  const secrets = fakeSecrets();
  const calls = { n: 0 };
  const now = { t: base };
  const d = deps(secrets, calls, 200, now);
  await issuer.requestInstructorIssuer(d, { kind: "manual" });
  now.t = base + 60_000;
  const second = await issuer.requestInstructorIssuer(d, { kind: "manual" });
  assert.equal(second.kind, "limited");
  assert.equal(second.sentence, OPEN_LIMITED_SENTENCE);
  assert.equal(calls.n, 1, "no second Lab request");
});

await t("T3a a Lab 429 gives the rate sentence (base behaviour, no new function used)", async () => {
  const secrets = fakeSecrets();
  const calls = { n: 0 };
  const now = { t: base };
  const d = deps(secrets, calls, 429, now);
  const first = await issuer.requestInstructorIssuer(d, { kind: "manual" });
  assert.equal(first.kind, "limited");
  assert.equal(first.sentence, OPEN_RATE_SENTENCE);
  assert.equal(calls.n, 1);
});

await t("T3b after a return, the open is asked again and the Lab 429 is the answer (not the local limit)", async () => {
  const secrets = fakeSecrets();
  const calls = { n: 0 };
  const now = { t: base };
  const d = deps(secrets, calls, 429, now);
  await issuer.requestInstructorIssuer(d, { kind: "manual" });
  now.t = base + 60_000;
  await issuer.leaveInstructorSeat(secrets);
  const second = await issuer.requestInstructorIssuer(d, { kind: "manual" });
  assert.equal(second.sentence, OPEN_RATE_SENTENCE, "the Lab 429 is still the answer");
  assert.equal(calls.n, 2);
});

await t("T5a the background renewal key survives the old return (base removeAccountIssuer, no new function)", async () => {
  const secrets = fakeSecrets();
  await secrets.store(ACCOUNT_ISSUER_BACKGROUND_KEY, String(base));
  await issuer.removeAccountIssuer(secrets);
  assert.equal(await secrets.get(ACCOUNT_ISSUER_BACKGROUND_KEY), String(base), "the background key is kept");
});

await t("T5b the return clears the manual limit key and keeps the background key", async () => {
  const secrets = fakeSecrets();
  await secrets.store(ACCOUNT_ISSUER_BACKGROUND_KEY, String(base));
  await secrets.store(ACCOUNT_ISSUER_MANUAL_KEY, String(base));
  await issuer.leaveInstructorSeat(secrets);
  assert.equal(await secrets.get(ACCOUNT_ISSUER_MANUAL_KEY), undefined, "the manual limit is cleared");
  assert.equal(await secrets.get(ACCOUNT_ISSUER_BACKGROUND_KEY), String(base), "the background key is kept");
});

console.log("=== a failed attempt does not hold the limit (chalk-po) ===");
// A Lab that could not be reached or answered badly: the request is made, nothing is issued.
function failingFetch(calls, mode) {
  return async () => {
    calls.n++;
    if (mode === "network") throw new TypeError("fetch failed");
    if (mode === "timeout") throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    if (mode === "500") return new Response(JSON.stringify({ error: "server", reason: "internal" }), { status: 500 });
    if (mode === "refused403") return new Response(JSON.stringify({ error: "refused", reason: "forbidden" }), { status: 403 });
    throw new Error("unknown mode " + mode);
  };
}
function depsWith(secrets, calls, fetchFn, now) {
  return { ...deps(secrets, calls, 200, now), fetch: fetchFn };
}

for (const [mode, label] of [["network", "a connection failure"], ["timeout", "a timeout"], ["500", "a 5xx answer"]]) {
  await t("T6 " + label + ": the next open right after it asks the Lab once more (not limited)", async () => {
    const secrets = fakeSecrets();
    const calls = { n: 0 };
    const now = { t: base };
    const d = depsWith(secrets, calls, failingFetch(calls, mode), now);
    const first = await issuer.requestInstructorIssuer(d, { kind: "manual" });
    assert.equal(first.kind, "failed", "the first attempt fails: " + first.kind);
    now.t = base + 5_000;
    const second = await issuer.requestInstructorIssuer(d, { kind: "manual" });
    assert.notEqual(second.kind, "limited", "the failed attempt did not hold the limit: " + second.kind);
    assert.equal(calls.n, 2, "the Lab was asked again");
  });
}

await t("T7 a refused answer (403) keeps the limit: the next open right after it is limited", async () => {
  const secrets = fakeSecrets();
  const calls = { n: 0 };
  const now = { t: base };
  const d = depsWith(secrets, calls, failingFetch(calls, "refused403"), now);
  const first = await issuer.requestInstructorIssuer(d, { kind: "manual" });
  assert.equal(first.kind, "refused");
  now.t = base + 5_000;
  const second = await issuer.requestInstructorIssuer(d, { kind: "manual" });
  assert.equal(second.kind, "limited", "a refusal still holds the limit: " + second.kind);
  assert.equal(second.sentence, OPEN_LIMITED_SENTENCE);
  assert.equal(calls.n, 1, "no second Lab request");
});

await t("T8 a failed background renewal keeps its 10 minutes: the next background check right after it makes no Lab request", async () => {
  const secrets = fakeSecrets();
  const calls = { n: 0 };
  const now = { t: base };
  const d = depsWith(secrets, calls, failingFetch(calls, "500"), now);
  const first = await issuer.requestInstructorIssuer(d, { kind: "background" });
  assert.equal(first.kind, "failed", "the background attempt fails: " + first.kind);
  now.t = base + 5_000;
  const second = await issuer.requestInstructorIssuer(d, { kind: "background" });
  assert.equal(second.kind, "limited", "the background limit is kept after a failure: " + second.kind);
  assert.equal(calls.n, 1, "no second Lab request from the timer");
});

await t("the gap constant is still ten minutes", () => {
  assert.equal(REQUEST_GAP_MS, 10 * 60 * 1000);
});

console.log("=== T4: a refused return (rehearsal) does not clear the limit ===");
await t("T4 the command clears only on the ok path, after the rehearsal refusal returns", () => {
  const ext = readFileSync(new URL("../src/extension.ts", import.meta.url), "utf8");
  const body = ext.slice(ext.indexOf("const returnToLearnerSeat"), ext.indexOf("context.subscriptions.push(vscode.commands.registerCommand(\"hypeproof-chat.openInstructorMode\""));
  const refusal = body.indexOf('return { ok: false, reason: "rehearsal" }');
  const clear = body.indexOf("await leaveInstructorSeat(context.secrets)");
  assert.ok(refusal > 0 && clear > 0, "both the refusal and the clear are in the command");
  assert.ok(refusal < clear, "the refusal returns before the clear");
  assert.equal((ext.match(/leaveInstructorSeat\(/g) ?? []).length, 1, "one call in the command");
  assert.match(ext, /import \{[^}]*\bleaveInstructorSeat\b[^}]*\} from "\.\/instructorAccountIssuer"/, "imported from the issuer module");
});

if (failed) {
  console.log(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nall return-opens-again checks passed");
