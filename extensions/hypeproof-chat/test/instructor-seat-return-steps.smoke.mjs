// #4966 — 학생 모드로 돌아가기 as a pure function (returnToLearnerSteps), run with fake secrets, memento, refresh and
// notify; and the facts-only lines the open and the return write to the diagnostic channel "HypeProof 리허설 기록".
// This replaces T4 of test/return-opens-again.smoke.mjs (a source-order assertion on the command): the refusal and the
// clear are now measured by what the keys hold after the call.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  returnToLearnerSteps,
  seatOpenLogLine,
  seatReturnLogLine,
  readSeatChoice,
  writeSeatChoice,
  SEAT_CHOICE_KEY,
  RETURN_TO_LEARNER_SENTENCE,
  RETURN_BLOCKED_REHEARSAL_SENTENCE,
  OPEN_WHOAMI_REJECTED_SENTENCE,
  OPEN_WHOAMI_UNREACHABLE_SENTENCE,
  OPEN_WHOAMI_UNKNOWN_SENTENCE,
  OPEN_CHALK_SENTENCE,
} from "../src/instructorSeatChoice.ts";
import {
  ACCOUNT_ISSUER_BACKGROUND_KEY,
  ACCOUNT_ISSUER_MANUAL_KEY,
  ACCOUNT_ISSUER_HASH_KEY,
  ACCOUNT_ISSUER_EXP_KEY,
  ACCOUNT_ISSUER_ACCOUNT_KEY,
  OPEN_LIMITED_SENTENCE,
  OPEN_RATE_SENTENCE,
  requestInstructorIssuer,
} from "../src/instructorAccountIssuer.ts";
import { ISSUER_TOKEN_KEY } from "../src/mintStudentTokenHelpers.ts";
import { REHEARSAL_RETURN_KEY } from "../src/rehearsalSeat.ts";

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

const sha = (v) => createHash("sha256").update(v, "utf8").digest("hex");
// Fixtures that must never reach a log line.
const ISSUER = "issuer-token-fixture-7f3a9c";
const RETURN_ISSUER = "return-issuer-fixture-1b2c";
const ACC = "account-id-fixture-42";
const EMAIL = "teacher-fixture@example.com";
const COHORT = "cohort-fixture-alpha";
const FOLDER = "/fixture-root/rehearsal-seat/r1";
const NOW = 1_800_000_000_000;
const NOW_ISO = new Date(NOW).toISOString();

// One ordered log of every read and write, so the order of the steps is measured, not read from source.
function world(initialSecrets = {}, initialMemento = {}) {
  const events = [];
  const m = new Map(Object.entries(initialSecrets));
  const mem = new Map(Object.entries(initialMemento));
  const secrets = {
    get: async (k) => { events.push(["get", k]); return m.get(k); },
    store: async (k, v) => { events.push(["store", k]); m.set(k, v); },
    delete: async (k) => { events.push(["delete", k]); m.delete(k); },
  };
  const memento = {
    get: (k) => mem.get(k),
    update: async (k, v) => { events.push(["update", k]); if (v === undefined) mem.delete(k); else mem.set(k, v); },
  };
  const notices = [];
  let refreshes = 0;
  const deps = {
    secrets,
    memento,
    accountId: () => ACC,
    refresh: async () => { events.push(["refresh"]); refreshes++; },
    notify: (s) => { events.push(["notify"]); notices.push(s); },
  };
  return { m, mem, events, notices, deps, refreshes: () => refreshes };
}

// An instructor seat with an account-stored issuer: slot, record, manual and background open times, the choice.
function instructorSeat(extraSecrets = {}) {
  const w = world(
    {
      [ISSUER_TOKEN_KEY]: ISSUER,
      [ACCOUNT_ISSUER_HASH_KEY]: sha(ISSUER),
      [ACCOUNT_ISSUER_EXP_KEY]: String(NOW / 1000 + 86400),
      [ACCOUNT_ISSUER_ACCOUNT_KEY]: ACC,
      [ACCOUNT_ISSUER_MANUAL_KEY]: String(NOW),
      [ACCOUNT_ISSUER_BACKGROUND_KEY]: String(NOW - 1000),
      ...extraSecrets,
    },
    { [SEAT_CHOICE_KEY]: { choice: "instructor", accountId: ACC } },
  );
  return w;
}

console.log("=== returnToLearnerSteps ===");
await t("(a) a held rehearsal return: refused, no key, choice or issuer changes, one blocked notice, no refresh", async () => {
  const w = instructorSeat({ [REHEARSAL_RETURN_KEY]: RETURN_ISSUER });
  const secretsBefore = new Map(w.m);
  const result = await returnToLearnerSteps(w.deps);
  assert.deepEqual(result, { ok: false, reason: "rehearsal" });
  assert.deepEqual(w.m, secretsBefore, "every secret is unchanged (manual, background, issuer, record, return)");
  assert.equal(w.m.get(ACCOUNT_ISSUER_MANUAL_KEY), String(NOW), "the manual open limit stays");
  assert.equal(w.m.get(ACCOUNT_ISSUER_BACKGROUND_KEY), String(NOW - 1000), "the background renewal time stays");
  assert.equal(w.m.get(ISSUER_TOKEN_KEY), ISSUER, "the issuer stays");
  assert.equal(readSeatChoice(w.deps.memento, ACC), "instructor", "the seat choice stays");
  assert.deepEqual(w.events.filter(([op]) => op !== "get"), [["notify"]], "no store, delete, update or refresh; one notice");
  assert.deepEqual(w.notices, [RETURN_BLOCKED_REHEARSAL_SENTENCE]);
});

await t("(b) no rehearsal hold: manual limit cleared, background kept, issuer gone, choice learner, one notice, ok", async () => {
  const w = instructorSeat();
  const result = await returnToLearnerSteps(w.deps);
  assert.deepEqual(result, { ok: true });
  assert.equal(w.m.get(ACCOUNT_ISSUER_MANUAL_KEY), undefined, "the manual open limit is cleared");
  assert.equal(w.m.get(ACCOUNT_ISSUER_BACKGROUND_KEY), String(NOW - 1000), "the background renewal time is kept");
  assert.equal(w.m.get(ISSUER_TOKEN_KEY), undefined, "the account-stored issuer goes");
  assert.equal(w.m.get(ACCOUNT_ISSUER_HASH_KEY), undefined, "its record goes");
  assert.deepEqual(w.mem.get(SEAT_CHOICE_KEY), { choice: "learner", accountId: ACC }, "the choice is learner for this account");
  assert.equal(w.refreshes(), 1, "one refresh");
  assert.deepEqual(w.notices, [RETURN_TO_LEARNER_SENTENCE], "one notice");
});

await t("(c) order: the hold is read before any write; the clear, the choice, the refresh and the notice follow in that order", async () => {
  const w = instructorSeat();
  await returnToLearnerSteps(w.deps);
  const holdRead = w.events.findIndex(([op, k]) => op === "get" && k === REHEARSAL_RETURN_KEY);
  const firstWrite = w.events.findIndex(([op]) => op === "store" || op === "delete" || op === "update");
  assert.ok(holdRead >= 0, "the hold is read");
  assert.ok(firstWrite > holdRead, "no write before the refusal check");
  const manualClear = w.events.findIndex(([op, k]) => op === "delete" && k === ACCOUNT_ISSUER_MANUAL_KEY);
  const choice = w.events.findIndex(([op, k]) => op === "update" && k === SEAT_CHOICE_KEY);
  const refresh = w.events.findIndex(([op]) => op === "refresh");
  const notice = w.events.findIndex(([op]) => op === "notify");
  assert.ok(holdRead < manualClear && manualClear < choice && choice < refresh && refresh < notice,
    `order ${JSON.stringify({ holdRead, manualClear, choice, refresh, notice })}`);
});

await t("(d) a silent renewal in flight when the return runs stores nothing (the return cancels it)", async () => {
  const w = instructorSeat();
  w.m.delete(ISSUER_TOKEN_KEY);
  w.m.delete(ACCOUNT_ISSUER_HASH_KEY);
  let release;
  const gate = new Promise((r) => { release = r; });
  const pending = requestInstructorIssuer({
    secrets: w.deps.secrets,
    accountToken: async () => "account-token",
    labSite: "https://lab.example",
    fetch: async () => { await gate; return new Response(JSON.stringify({ token: ISSUER, exp: NOW / 1000 + 86400 }), { status: 200 }); },
    now: () => NOW + 60 * 60_000,
    notify: () => undefined,
    accountId: () => ACC,
  }, { kind: "background" });
  assert.deepEqual(await returnToLearnerSteps(w.deps), { ok: true });
  release();
  assert.equal((await pending).kind, "cancelled");
  assert.equal(w.m.get(ISSUER_TOKEN_KEY), undefined, "the slot stays empty");
});

await t("(d) control: the same renewal without a return stores the issuer", async () => {
  const w = world();
  const outcome = await requestInstructorIssuer({
    secrets: w.deps.secrets,
    accountToken: async () => "account-token",
    labSite: "https://lab.example",
    fetch: async () => new Response(JSON.stringify({ token: ISSUER, exp: NOW / 1000 + 86400 }), { status: 200 }),
    now: () => NOW,
    notify: () => undefined,
    accountId: () => ACC,
  }, { kind: "background" });
  assert.equal(outcome.kind, "issued");
  assert.equal(w.m.get(ISSUER_TOKEN_KEY), ISSUER);
});

await t("(e) the command runs the steps and returns their result; the issuer module is called only from the steps", () => {
  const ext = readFileSync(new URL("../src/extension.ts", import.meta.url), "utf8");
  const body = ext.slice(ext.indexOf("const returnToLearnerSeat"), ext.indexOf("context.subscriptions.push(vscode.commands.registerCommand(\"hypeproof-chat.openInstructorMode\""));
  assert.match(body, /const result = await returnToLearnerSteps\(\{/);
  assert.match(body, /return result;/);
  assert.doesNotMatch(ext, /leaveInstructorSeat\(|returnToLearnerBlocked\(|cancelPendingAccountIssuer\(/, "no second copy of the steps in extension.ts");
  assert.match(ext, /registerCommand\("hypeproof-chat\.returnToLearnerSeat", \(\) => returnToLearnerSeat\(\)\)/);
});

console.log("=== log lines ===");
const LINE_OPEN = /^\[instructor-seat\] open at=\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z outcome=(issued|limited|rate|refused|failed|cancelled|held|signedOut) verdict=(ok|whoami-rejected|whoami-unreachable|whoami-unknown|chalk-inactive|other|-)$/;
const LINE_RETURN = /^\[instructor-seat\] return at=\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z result=(ok|rehearsal)$/;
// Every outcome object also carries stray fields with the fixtures, as a careless caller might pass: none may leak.
const stray = { token: ISSUER, hash: sha(ISSUER), accountId: ACC, email: EMAIL, cohort: COHORT, path: FOLDER };
const FORBIDDEN = [ISSUER, sha(ISSUER), RETURN_ISSUER, ACC, EMAIL, COHORT, FOLDER, "@", "/fixture-root", "account-token"];
const leaks = (line) => FORBIDDEN.filter((f) => line.includes(f));

const openCases = [
  [{ kind: "issued", expiresAt: NOW / 1000 + 86400 }, { ok: true }, "issued", "ok"],
  [{ kind: "issued", expiresAt: NOW / 1000 + 86400 }, { ok: false, sentence: OPEN_WHOAMI_REJECTED_SENTENCE }, "issued", "whoami-rejected"],
  [{ kind: "issued", expiresAt: NOW / 1000 + 86400 }, { ok: false, sentence: OPEN_WHOAMI_UNREACHABLE_SENTENCE }, "issued", "whoami-unreachable"],
  [{ kind: "issued", expiresAt: NOW / 1000 + 86400 }, { ok: false, sentence: OPEN_WHOAMI_UNKNOWN_SENTENCE }, "issued", "whoami-unknown"],
  [{ kind: "issued", expiresAt: NOW / 1000 + 86400 }, { ok: false, sentence: OPEN_CHALK_SENTENCE }, "issued", "chalk-inactive"],
  [{ kind: "issued", expiresAt: NOW / 1000 + 86400 }, { ok: false, sentence: "다른 문장 " + EMAIL }, "issued", "other"],
  [{ kind: "limited", sentence: OPEN_LIMITED_SENTENCE }, undefined, "limited", "-"],
  [{ kind: "limited", sentence: OPEN_RATE_SENTENCE }, undefined, "rate", "-"],
  [{ kind: "refused", sentence: "거절 " + COHORT }, undefined, "refused", "-"],
  [{ kind: "failed", sentence: "실패 " + FOLDER }, undefined, "failed", "-"],
  [{ kind: "cancelled" }, undefined, "cancelled", "-"],
  [{ kind: "held" }, undefined, "held", "-"],
  [{ kind: "signedOut", sentence: "로그아웃 " + EMAIL }, undefined, "signedOut", "-"],
  // a verdict passed with a non-issued outcome is not written (the verdict exists only after an issue)
  [{ kind: "limited", sentence: OPEN_LIMITED_SENTENCE }, { ok: true }, "limited", "-"],
];

await t("L1 one open line per outcome, exact format, the verdict word only after an issue", () => {
  for (const [outcome, verdict, word, verdictWord] of openCases) {
    const line = seatOpenLogLine({ at: NOW, outcome, verdict });
    assert.equal(line, `[instructor-seat] open at=${NOW_ISO} outcome=${word} verdict=${verdictWord}`);
    assert.match(line, LINE_OPEN);
  }
  assert.equal(seatOpenLogLine({ at: NOW, outcome: { kind: "issued", expiresAt: 1 } }), `[instructor-seat] open at=${NOW_ISO} outcome=issued verdict=-`, "issued without a verdict");
});

await t("L2 the return line: ok or rehearsal, exact format", () => {
  assert.equal(seatReturnLogLine({ at: NOW, result: { ok: true } }), `[instructor-seat] return at=${NOW_ISO} result=ok`);
  assert.equal(seatReturnLogLine({ at: NOW, result: { ok: false, reason: "rehearsal" } }), `[instructor-seat] return at=${NOW_ISO} result=rehearsal`);
});

await t("L3 no token, hash, account id, email, cohort, path or sentence in any line, even with stray fields on the input", () => {
  const lines = [];
  for (const [outcome, verdict] of openCases) {
    lines.push(seatOpenLogLine({ at: NOW, outcome: { ...outcome, ...stray }, verdict: verdict && { ...verdict, ...stray } }));
  }
  lines.push(seatReturnLogLine({ at: NOW, result: { ok: true, ...stray } }));
  lines.push(seatReturnLogLine({ at: NOW, result: { ok: false, reason: "rehearsal", ...stray } }));
  for (const line of lines) {
    assert.deepEqual(leaks(line), [], "leak in: " + line);
    assert.doesNotMatch(line, /\//, "no path separator in: " + line);
    assert.doesNotMatch(line, /[가-힣]/, "no sentence in: " + line);
    assert.ok(LINE_OPEN.test(line) || LINE_RETURN.test(line), "only the fixed format: " + line);
  }
});

await t("L4 the host writes the two lines to the existing seat channel, after the outcome and after the return", () => {
  const ext = readFileSync(new URL("../src/extension.ts", import.meta.url), "utf8");
  assert.equal((ext.match(/createOutputChannel\(/g) ?? []).length, 1, "no new channel");
  assert.match(ext, /createOutputChannel\("HypeProof 리허설 기록"\)/);
  assert.match(ext, /rehearsalSeatChannel\(\)\.appendLine\(seatOpenLogLine\(\{ at: Date\.now\(\), outcome, verdict \}\)\)/);
  assert.match(ext, /if \(outcome\.kind !== "issued"\) logOpen\(\);/);
  assert.match(ext, /const verdict = await provider\.instructorOpenVerdict\(\);\n\s*logOpen\(verdict\);/);
  assert.match(ext, /rehearsalSeatChannel\(\)\.appendLine\(seatReturnLogLine\(\{ at: Date\.now\(\), result \}\)\);/);
});

if (failed) {
  console.log(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nall instructor-seat-return-steps checks passed");
