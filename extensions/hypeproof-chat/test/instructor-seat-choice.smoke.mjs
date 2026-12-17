// #4934 — the instructor seat over an account pass seat, and "학생으로 돌아가기". The learner credential is held aside, never
// deleted; the seat choice is a plain value that survives a restart; a rehearsal hold is not overwritten; the notice
// "강사 모드를 열었어요." needs whoami ok and an active Chalk session. Negative controls are noted beside the tests they test.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { decideMode } from "../src/modeDecision.ts";
import {
  SEAT_CHOICE_KEY,
  effectiveSeatChoice,
  instructorOpenVerdict,
  readSeatChoice,
  writeSeatChoice,
  OPEN_WHOAMI_REJECTED_SENTENCE,
  OPEN_WHOAMI_UNREACHABLE_SENTENCE,
  OPEN_WHOAMI_UNKNOWN_SENTENCE,
  OPEN_CHALK_SENTENCE,
  SEAT_HEADER_INSTRUCTOR,
  SEAT_HEADER_LEARNER,
  RETURN_TO_LEARNER_SENTENCE,
  learnerSeatLabelFor,
  openInstructorEntryVisible,
} from "../src/instructorSeatChoice.ts";
import {
  ACCOUNT_ISSUER_EXP_KEY,
  ACCOUNT_ISSUER_HASH_KEY,
  INSTRUCTOR_ISSUER_PATH,
  renewInstructorIssuerIfDue,
  removeAccountIssuer,
  requestInstructorIssuer,
} from "../src/instructorAccountIssuer.ts";
import { ISSUER_TOKEN_KEY } from "../src/mintStudentTokenHelpers.ts";
import { REHEARSAL_RETURN_KEY, ISSUER_REPLACE_BLOCKED } from "../src/rehearsalSeat.ts";

const LAB = "https://hypeproof-ai.xyz";
const ACCOUNT = "synthetic-account-token";
const LEARNER_KEY = "synthetic-learner-slot";
const LEARNER_TOKEN = "synthetic-pass-learner-token";
const ISSUER = "synthetic-instructor-issuer-PLANTED.payload";
const TYPED = "synthetic-typed-issuer";
const NOW = 1_800_000_000_000;
const sha = (v) => createHash("sha256").update(v, "utf8").digest("hex");

let passed = 0;
let failed = 0;
async function t(name, fn) {
  try { await fn(); passed++; console.log(`  ok   ${name}`); }
  catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); }
}

/** One backing map serves as the secrets (SecretStorage) and as the memento (globalState) of a window. */
function world(initial = {}) {
  const m = new Map(Object.entries(initial));
  const secrets = { get: async (k) => m.get(k), store: async (k, v) => { m.set(k, v); }, delete: async (k) => { m.delete(k); } };
  const memento = { get: (k) => m.get(k), update: async (k, v) => { if (v === undefined) m.delete(k); else m.set(k, v); } };
  return { m, secrets, memento };
}
function lab(responder) {
  const calls = [];
  return { calls, fetch: async (url, init) => { calls.push({ url, init }); return responder(calls.length); } };
}
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
function issuerDeps(w, fetch, now = NOW) {
  const shown = [];
  return {
    shown,
    deps: { secrets: w.secrets, accountToken: async () => ACCOUNT, labSite: LAB, fetch, now: () => now, notify: (x) => shown.push(x) },
  };
}
// the visible text the notices carry; the issuer must never be in it
const leaked = (text) => text.includes(ISSUER) || text.includes(sha(ISSUER));

await t("S1 pass learner + 강사 모드 열기: no choice → learner panel; after the open → instructor panel, notice only after whoami ok and Chalk active", async () => {
  const w = world({ [LEARNER_KEY]: LEARNER_TOKEN });
  assert.equal(decideMode({ studentToken: LEARNER_TOKEN, studentProfileStatus: "ok" }), "student", "before: the pass seat shows");
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  const d = issuerDeps(w, l.fetch);
  assert.equal((await requestInstructorIssuer(d.deps)).kind, "issued");
  await writeSeatChoice(w.memento, "instructor");
  const mode = decideMode({ studentToken: LEARNER_TOKEN, studentProfileStatus: "ok", seatChoice: readSeatChoice(w.memento) });
  assert.equal(mode, "instructor", "the instructor seat is active over the held pass credential");
  assert.deepEqual(instructorOpenVerdict({ whoami: "ok", chalkActive: true }), { ok: true }, "the notice may appear now");
  assert.equal(d.shown.length, 0);
  assert.equal(leaked(JSON.stringify(instructorOpenVerdict({ whoami: "ok", chalkActive: true }))), false);
});

// Negative control for S1 (checked by hand): removing the seatChoice line from decideMode makes this test fail.
await t("S1 control: without the seat choice the pass learner keeps the learner panel (the decision alone is not enough)", () => {
  assert.equal(decideMode({ studentToken: LEARNER_TOKEN, studentProfileStatus: "ok", seatChoice: undefined }), "student");
});

await t("S1 notice gate: whoami rejected, unreachable, unknown, or Chalk not active → one sentence, no success notice", () => {
  assert.deepEqual(instructorOpenVerdict({ whoami: "rejected", chalkActive: true }), { ok: false, sentence: OPEN_WHOAMI_REJECTED_SENTENCE });
  assert.deepEqual(instructorOpenVerdict({ whoami: "unreachable", chalkActive: true }), { ok: false, sentence: OPEN_WHOAMI_UNREACHABLE_SENTENCE });
  assert.equal(instructorOpenVerdict({ whoami: null, chalkActive: true }).ok, false);
  assert.deepEqual(instructorOpenVerdict({ whoami: "ok", chalkActive: false }), { ok: false, sentence: OPEN_CHALK_SENTENCE });
});

await t("S2 학생으로 돌아가기: the learner panel comes back, the account issuer and its record go, the learner credential stays", async () => {
  const w = world({ [LEARNER_KEY]: LEARNER_TOKEN });
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  await requestInstructorIssuer(issuerDeps(w, l.fetch).deps);
  await writeSeatChoice(w.memento, "instructor");
  assert.equal(await removeAccountIssuer(w.secrets), true, "the account-stored issuer left the slot");
  await writeSeatChoice(w.memento, "learner");
  assert.equal(w.m.get(ISSUER_TOKEN_KEY), undefined);
  assert.equal(w.m.get(ACCOUNT_ISSUER_EXP_KEY), undefined);
  assert.equal(w.m.get(ACCOUNT_ISSUER_HASH_KEY), undefined);
  assert.equal(w.m.get(LEARNER_KEY), LEARNER_TOKEN, "the learner credential is not deleted");
  assert.equal(decideMode({ studentToken: LEARNER_TOKEN, studentProfileStatus: "ok", seatChoice: readSeatChoice(w.memento) }), "student");
});

// Negative control for S2 (checked by hand): if removeAccountIssuer keeps the record, the renewal below runs and this test fails.
await t("S2 no renewal afterwards: the timer and a whoami rejection both make zero Lab calls", async () => {
  const w = world({ [LEARNER_KEY]: LEARNER_TOKEN });
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  await requestInstructorIssuer(issuerDeps(w, l.fetch).deps);
  await removeAccountIssuer(w.secrets);
  const later = issuerDeps(w, l.fetch, NOW + 3600_000 * 20);
  assert.equal(await renewInstructorIssuerIfDue(later.deps, false), "skipped");
  assert.equal(await renewInstructorIssuerIfDue(later.deps, true), "skipped");
  assert.equal(l.calls.length, 1, "only the original open called the Lab");
});

await t("S3 restart keeps the last seat choice, in both directions (a plain value, no token in the store)", async () => {
  const w = world();
  await writeSeatChoice(w.memento, "instructor");
  const afterRestart = { get: (k) => w.m.get(k) }; // a new window reads the same backing store
  assert.equal(readSeatChoice(afterRestart), "instructor");
  await writeSeatChoice(w.memento, "learner");
  assert.equal(readSeatChoice({ get: (k) => w.m.get(k) }), "learner");
  assert.equal(typeof w.m.get(SEAT_CHOICE_KEY), "string", "only the plain choice is stored");
  w.m.set(SEAT_CHOICE_KEY, "junk-value");
  assert.equal(readSeatChoice({ get: (k) => w.m.get(k) }), undefined, "an unknown stored value reads as no choice");
});

await t("S4 rehearsal: a held return is not overwritten by the seat choice or by the return", async () => {
  const w = world({ [REHEARSAL_RETURN_KEY]: "synthetic-held-return", [LEARNER_KEY]: LEARNER_TOKEN });
  await writeSeatChoice(w.memento, "instructor");
  assert.equal(w.m.get(REHEARSAL_RETURN_KEY), "synthetic-held-return", "the choice writes no rehearsal key");
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  const d = issuerDeps(w, l.fetch);
  assert.deepEqual(await requestInstructorIssuer(d.deps), { kind: "held" });
  assert.equal(w.m.get(ISSUER_TOKEN_KEY), undefined, "no issuer is stored during the rehearsal");
  assert.deepEqual(d.shown, [ISSUER_REPLACE_BLOCKED]);
  assert.equal(await removeAccountIssuer(w.secrets), false, "nothing to remove while the return is held");
  assert.equal(w.m.get(REHEARSAL_RETURN_KEY), "synthetic-held-return", "the return key survives 학생으로 돌아가기");
  assert.equal(effectiveSeatChoice("instructor", true), undefined, "the rehearsal ignores the picked instructor seat");
  assert.equal(decideMode({ studentToken: LEARNER_TOKEN, studentProfileStatus: "ok", seatChoice: effectiveSeatChoice("instructor", true) }), "student");
  assert.equal(effectiveSeatChoice("instructor", false), "instructor", "control: outside a rehearsal the choice applies");
});

await t("S5 a typed issuer is not removed by 학생으로 돌아가기 (only the account-stored one)", async () => {
  const w = world({ [ISSUER_TOKEN_KEY]: TYPED });
  assert.equal(await removeAccountIssuer(w.secrets), false);
  assert.equal(w.m.get(ISSUER_TOKEN_KEY), TYPED);
});

await t("S6 static: the choice module stores only the plain key, names no secret store, and logs nothing", () => {
  const src = readFileSync(`${process.cwd()}/src/instructorSeatChoice.ts`, "utf8");
  assert.equal(/SecretStorage|secrets\.|console\.|postMessage|showInformationMessage/.test(src), false);
  assert.equal(/update\(SEAT_CHOICE_KEY|update\(key/.test(src), true, "the memento write is the only write");
  assert.equal(/ISSUER_TOKEN_KEY|TOKEN_KEY/.test(src), false, "the module knows no token key");
});

await t("S7 wiring: the band shows the seat and a 학생 모드로 돌아가기 button that posts returnToLearnerSeat; the command is registered", () => {
  const panel = readFileSync(`${process.cwd()}/webview-ui/src/InstructorChatPanel.tsx`, "utf8");
  assert.match(panel, /data-testid="instructor-seat"/);
  assert.match(panel, /onReturnToLearner/);
  const app = readFileSync(`${process.cwd()}/webview-ui/src/App.tsx`, "utf8");
  assert.match(app, /postToHost\(\{ type: "returnToLearnerSeat" \}\)/);
  const ext = readFileSync(`${process.cwd()}/src/extension.ts`, "utf8");
  assert.match(ext, /registerCommand\("hypeproof-chat\.returnToLearnerSeat"/);
  const pkg = readFileSync(`${process.cwd()}/package.json`, "utf8");
  assert.match(pkg, /"title": "HypeProof: 학생 모드로 돌아가기"/);
  assert.match(ext, /provider\.returnToLearnerSource = returnToLearnerSeat/);
});

await t("S8 copy (chalk-po, #4936): the seat names and the sentences are the approved text", () => {
  assert.equal(SEAT_HEADER_INSTRUCTOR, "강사 모드");
  assert.equal(SEAT_HEADER_LEARNER, "학생 모드 · 이용권");
  assert.equal(RETURN_TO_LEARNER_SENTENCE, "학생 모드로 돌아왔어요.");
  assert.equal(OPEN_WHOAMI_REJECTED_SENTENCE, "강사 권한을 받지 못했어요. Lab에 쓰는 Google 계정으로 로그인했는지 확인해 주세요.");
  assert.equal(OPEN_WHOAMI_UNREACHABLE_SENTENCE, "서버에 연결하지 못해 강사 모드를 열지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.");
  assert.equal(OPEN_WHOAMI_UNKNOWN_SENTENCE, "강사 모드를 열지 못했어요. 다시 시도해 주세요.");
  assert.equal(OPEN_CHALK_SENTENCE, "강사 화면을 켜지 못했어요. 다시 시도해 주세요.");
});

await t("S9 learner header: an ordinary learner sees nothing; an account that went back to the learner seat sees 학생 모드 · 이용권", async () => {
  const ordinary = world({ [LEARNER_KEY]: LEARNER_TOKEN });
  assert.equal(learnerSeatLabelFor({ studentSeat: true, storedChoice: readSeatChoice(ordinary.memento) }), undefined, "no stored choice: no header");
  const w = world({ [LEARNER_KEY]: LEARNER_TOKEN });
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  await requestInstructorIssuer(issuerDeps(w, l.fetch).deps);
  await writeSeatChoice(w.memento, "instructor");
  assert.equal(learnerSeatLabelFor({ studentSeat: false, storedChoice: readSeatChoice(w.memento) }), undefined, "instructor seat: no learner header");
  await writeSeatChoice(w.memento, "instructor");
  await removeAccountIssuer(w.secrets);
  await writeSeatChoice(w.memento, "learner");
  assert.equal(learnerSeatLabelFor({ studentSeat: true, storedChoice: readSeatChoice(w.memento) }), SEAT_HEADER_LEARNER);
  assert.equal(learnerSeatLabelFor({ studentSeat: false, storedChoice: "learner" }), undefined, "not on the learner seat: no header");
  assert.equal(l.calls.length, 1, "deciding the header made no Lab call");
});

await t("S10 the header decision makes zero fetch calls (it reads local state only)", () => {
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response("{}"); };
  try {
    for (let i = 0; i < 1000; i++) learnerSeatLabelFor({ studentSeat: true, storedChoice: "learner" });
  } finally {
    globalThis.fetch = real;
  }
  assert.equal(calls, 0);
});

await t("S11 wiring: the provider sends learnerSeatLabel from local state; the student header renders it", () => {
  const provider = readFileSync(`${process.cwd()}/src/chatPanelProvider.ts`, "utf8");
  assert.match(provider, /learnerSeatLabelFor\(\{ studentSeat: panelMode === "student"/);
  assert.match(provider, /\.\.\.\(learnerSeatLabel \? \{ learnerSeatLabel \} : \{\}\)/);
  const chat = readFileSync(`${process.cwd()}/webview-ui/src/ChatPanel.tsx`, "utf8");
  assert.match(chat, /data-testid="learner-seat"/);
});

await t("S12 entry: the 강사 모드 열기 item in the 대화 메뉴 shows for a signed-in account and not when signed out; the decision makes zero fetch calls", () => {
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response("{}"); };
  try {
    const signedIn = { view: () => ({ status: "signedIn" }) };
    const signedOut = { view: () => ({ status: "signedOut" }) };
    const visible = (acc) => openInstructorEntryVisible({ signedIn: acc?.view().status === "signedIn" });
    assert.equal(visible(signedIn), true, "a signed-in account sees the item");
    assert.equal(visible(signedOut), false, "a signed-out account does not");
    assert.equal(visible(undefined), false, "no account host: not shown");
    for (let i = 0; i < 500; i++) visible(signedIn);
  } finally {
    globalThis.fetch = real;
  }
  assert.equal(calls, 0, "the visibility decision makes no Lab call");
});

await t("S13 wiring: the 대화 메뉴 item posts openInstructorMode; the host routes it to the same flow as the command; the config carries accountSignedIn from local sign-in state", () => {
  const chat = readFileSync(`${process.cwd()}/webview-ui/src/ChatPanel.tsx`, "utf8");
  assert.match(chat, /postToHost\(\{ type: 'openInstructorMode' \}\)/);
  assert.match(chat, /config\?\.accountSignedIn/);
  const provider = readFileSync(`${process.cwd()}/src/chatPanelProvider.ts`, "utf8");
  assert.match(provider, /case "openInstructorMode": await this\.openInstructorSource\?\.\(\); return;/);
  assert.match(provider, /accountSignedIn: openInstructorEntryVisible\(\{ signedIn: this\.accountSignedInSource/);
  const ext = readFileSync(`${process.cwd()}/src/extension.ts`, "utf8");
  assert.match(ext, /provider\.openInstructorSource = openInstructorMode;/);
  assert.match(ext, /provider\.accountSignedInSource = \(\) => accounts\?\.view\(\)\.status === "signedIn";/);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
