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
  reconcileSeatAccount,
  resolveInstructorSeat,
  WhoamiDecisionRecord,
  returnToLearnerBlocked,
  RETURN_BLOCKED_REHEARSAL_SENTENCE,
} from "../src/instructorSeatChoice.ts";
import {
  ACCOUNT_ISSUER_EXP_KEY,
  ACCOUNT_ISSUER_HASH_KEY,
  INSTRUCTOR_ISSUER_PATH,
  renewInstructorIssuerIfDue,
  removeAccountIssuer,
  requestInstructorIssuer,
  cancelPendingAccountIssuer,
  dropMismatchedAccountIssuer,
  ACCOUNT_ISSUER_ACCOUNT_KEY,
  seatAccountStatus,
} from "../src/instructorAccountIssuer.ts";
import { ISSUER_TOKEN_KEY } from "../src/mintStudentTokenHelpers.ts";
import { REHEARSAL_RETURN_KEY, ISSUER_REPLACE_BLOCKED } from "../src/rehearsalSeat.ts";

const LAB = "https://hypeproof-ai.xyz";
const ACCOUNT = "synthetic-account-token";
const ACC = "synthetic-account-id";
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
  await writeSeatChoice(w.memento, "instructor", ACC);
  const mode = decideMode({ studentToken: LEARNER_TOKEN, studentProfileStatus: "ok", seatChoice: readSeatChoice(w.memento, ACC) });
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
  await writeSeatChoice(w.memento, "instructor", ACC);
  assert.equal(await removeAccountIssuer(w.secrets), true, "the account-stored issuer left the slot");
  await writeSeatChoice(w.memento, "learner", ACC);
  assert.equal(w.m.get(ISSUER_TOKEN_KEY), undefined);
  assert.equal(w.m.get(ACCOUNT_ISSUER_EXP_KEY), undefined);
  assert.equal(w.m.get(ACCOUNT_ISSUER_HASH_KEY), undefined);
  assert.equal(w.m.get(LEARNER_KEY), LEARNER_TOKEN, "the learner credential is not deleted");
  assert.equal(decideMode({ studentToken: LEARNER_TOKEN, studentProfileStatus: "ok", seatChoice: readSeatChoice(w.memento, ACC) }), "student");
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
  await writeSeatChoice(w.memento, "instructor", ACC);
  const afterRestart = { get: (k) => w.m.get(k) }; // a new window reads the same backing store
  assert.equal(readSeatChoice(afterRestart, ACC), "instructor");
  await writeSeatChoice(w.memento, "learner", ACC);
  assert.equal(readSeatChoice({ get: (k) => w.m.get(k) }, ACC), "learner");
  assert.deepEqual(w.m.get(SEAT_CHOICE_KEY), { choice: "learner", accountId: ACC }, "only the plain choice and the account id are stored");
  w.m.set(SEAT_CHOICE_KEY, { choice: "junk-value", accountId: ACC });
  assert.equal(readSeatChoice({ get: (k) => w.m.get(k) }, ACC), undefined, "an unknown stored value reads as no choice");
});

await t("S4 rehearsal: a held return is not overwritten by the seat choice or by the return", async () => {
  const w = world({ [REHEARSAL_RETURN_KEY]: "synthetic-held-return", [LEARNER_KEY]: LEARNER_TOKEN });
  await writeSeatChoice(w.memento, "instructor", ACC);
  assert.equal(w.m.get(REHEARSAL_RETURN_KEY), "synthetic-held-return", "the choice writes no rehearsal key");
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  const d = issuerDeps(w, l.fetch);
  assert.deepEqual(await requestInstructorIssuer(d.deps), { kind: "held" });
  assert.equal(w.m.get(ISSUER_TOKEN_KEY), undefined, "no issuer is stored during the rehearsal");
  assert.deepEqual(d.shown, [ISSUER_REPLACE_BLOCKED]);
  assert.equal(await removeAccountIssuer(w.secrets), false, "nothing to remove while the return is held");
  assert.equal(w.m.get(REHEARSAL_RETURN_KEY), "synthetic-held-return", "the return key survives 학생으로 돌아가기");
  assert.equal(effectiveSeatChoice("instructor", true, true), undefined, "the rehearsal ignores the picked instructor seat");
  assert.equal(decideMode({ studentToken: LEARNER_TOKEN, studentProfileStatus: "ok", seatChoice: effectiveSeatChoice("instructor", true, true) }), "student");
  assert.equal(effectiveSeatChoice("instructor", false, true), "instructor", "control: outside a rehearsal the choice applies");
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

// S7 matches source text only. The path itself is watched by the render test test/instructor-notice-return.test.tsx
// (#4936: the band reaches the 강사 모드 tab through ChatPanel) and by test/instructor-return-band.smoke.mjs.
// #4967 — the band is ChatPanel's InstructorSeatBand. InstructorChatPanel is drawn only when config.isInstructor is
// true, and C-5 never sends that, so its old return button was unreachable and is gone.
await t("S7 wiring: the band shows the seat and a 학생 모드로 돌아가기 button that posts returnToLearnerSeat; the command is registered", () => {
  const chatPanel = readFileSync(`${process.cwd()}/webview-ui/src/ChatPanel.tsx`, "utf8");
  const start = chatPanel.indexOf("function InstructorSeatBand(");
  assert.ok(start >= 0, "ChatPanel defines InstructorSeatBand");
  const band = chatPanel.slice(start, chatPanel.indexOf("\n}\n", start));
  assert.match(band, /data-testid="instructor-seat"/);
  assert.match(band, /const returnToLearner = \(\) => postToHost\(\{ type: 'returnToLearnerSeat' \}\);/);
  assert.match(band, /<button type="button" className="hps-instructor-return" data-testid="return-to-learner" onClick=\{returnToLearner\}>학생 모드로 돌아가기<\/button>/);
  // The … menu's item is the second live return control (instructor-notice-return.test.tsx clicks both).
  assert.match(band, /<HeaderActions personal>\s*<button type="button" onClick=\{returnToLearner\}>학생 모드로 돌아가기<\/button>\s*<\/HeaderActions>/, "the … menu item posts returnToLearnerSeat");
  assert.equal((band.match(/onClick=\{returnToLearner\}/g) ?? []).length, 2, "the band button and the … menu item both call returnToLearner");
  const panel = readFileSync(`${process.cwd()}/webview-ui/src/InstructorChatPanel.tsx`, "utf8");
  assert.doesNotMatch(panel, /onReturnToLearner|data-testid="return-to-learner"/, "no second, unreachable return button");
  const app = readFileSync(`${process.cwd()}/webview-ui/src/App.tsx`, "utf8");
  assert.doesNotMatch(app, /onReturnToLearner/, "App passes no return handler to InstructorChatPanel");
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
  assert.equal(RETURN_BLOCKED_REHEARSAL_SENTENCE, "리허설 중에는 학생 모드로 돌아갈 수 없어요. 리허설을 끝낸 뒤 다시 눌러 주세요.");
});

await t("S9 learner header: an ordinary learner sees nothing; an account that went back to the learner seat sees 학생 모드 · 이용권", async () => {
  const ordinary = world({ [LEARNER_KEY]: LEARNER_TOKEN });
  assert.equal(learnerSeatLabelFor({ studentSeat: true, storedChoice: readSeatChoice(ordinary.memento, ACC) }), undefined, "no stored choice: no header");
  const w = world({ [LEARNER_KEY]: LEARNER_TOKEN });
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  await requestInstructorIssuer(issuerDeps(w, l.fetch).deps);
  await writeSeatChoice(w.memento, "instructor", ACC);
  assert.equal(learnerSeatLabelFor({ studentSeat: false, storedChoice: readSeatChoice(w.memento, ACC) }), undefined, "instructor seat: no learner header");
  await writeSeatChoice(w.memento, "instructor", ACC);
  await removeAccountIssuer(w.secrets);
  await writeSeatChoice(w.memento, "learner", ACC);
  assert.equal(learnerSeatLabelFor({ studentSeat: true, storedChoice: readSeatChoice(w.memento, ACC) }), SEAT_HEADER_LEARNER);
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

// ── #4936 review round: account change (1), the trap (2), the early return (3), the return during a renewal (4) ──
const ACC_B = "synthetic-account-id-B";
const SIGNED = (accountId) => ({ kind: "signedIn", accountId });
const OUT = { kind: "signedOut" };
const UNK = { kind: "unknown" };
const PASS_B = "synthetic-pass-learner-token-B";

await t("R1 account change: A picks the instructor seat, signs out, B signs in → B sees the learner screen, no issuer in the slot, Chalk off", async () => {
  const w = world({ [LEARNER_KEY]: LEARNER_TOKEN });
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  await reconcileSeatAccount({ memento: w.memento, secrets: w.secrets, status: SIGNED(ACC) });
  await requestInstructorIssuer(issuerDeps(w, l.fetch).deps);
  await writeSeatChoice(w.memento, "instructor", ACC);
  assert.equal(readSeatChoice(w.memento, ACC), "instructor");
  assert.equal(await reconcileSeatAccount({ memento: w.memento, secrets: w.secrets, status: OUT }), true, "sign-out is a change");
  assert.equal(await reconcileSeatAccount({ memento: w.memento, secrets: w.secrets, status: SIGNED(ACC_B) }), true, "B signs in is a change");
  assert.equal(w.m.get(ISSUER_TOKEN_KEY), undefined, "A's account-stored issuer is gone");
  assert.equal(readSeatChoice(w.memento, ACC_B), undefined, "A's choice is not B's");
  const seat = await resolveInstructorSeat(
    { studentToken: PASS_B, studentProfileStatus: "ok", choice: readSeatChoice(w.memento, ACC_B), rehearsalHeld: false, issuer: w.m.get(ISSUER_TOKEN_KEY) },
    { whoami: async () => { throw new Error("no whoami for B"); }, renew: async () => undefined, setChoice: async () => {}, dropIssuer: async () => {} },
  );
  assert.equal(seat.panelMode, "student", "B sees the learner screen");
  assert.equal(seat.isInstructor, false, "Chalk stays off");
});

// Negative controls for R1 (run by hand): without the account reconcile the slot keeps A's issuer (the slot assertion fails);
// without the account id on the choice, A's choice is read by B (the choice assertion fails).
await t("R1 control: a choice stored under A is ignored for B even before any cleanup runs", () => {
  const w = world();
  writeSeatChoice(w.memento, "instructor", ACC);
  assert.equal(readSeatChoice(w.memento, ACC_B), undefined);
  assert.equal(readSeatChoice(w.memento, undefined), undefined, "no account: no choice");
});

await t("R2 no issuer in the slot: the instructor choice falls back to the learner seat, the learner header shows, no whoami", async () => {
  let whoami = 0;
  const choices = [];
  const seat = await resolveInstructorSeat(
    { studentToken: PASS_B, studentProfileStatus: "ok", choice: "instructor", rehearsalHeld: false, issuer: undefined },
    { whoami: async () => { whoami++; return { ok: true, status: "ok" }; }, renew: async () => undefined, setChoice: async (c) => { choices.push(c); }, dropIssuer: async () => {} },
  );
  assert.equal(seat.panelMode, "student");
  assert.equal(seat.isInstructor, false);
  assert.equal(whoami, 0);
  assert.deepEqual(choices, ["learner"], "the stored choice becomes learner, so the seat cannot trap");
  assert.equal(learnerSeatLabelFor({ studentSeat: seat.panelMode === "student", storedChoice: seat.choice }), SEAT_HEADER_LEARNER);
});

await t("R2 rejected issuer, renewal ok: the instructor seat opens with the new issuer (renew once, whoami twice)", async () => {
  let renews = 0; const whoamiOf = [];
  const seat = await resolveInstructorSeat(
    { studentToken: undefined, studentProfileStatus: null, choice: "instructor", rehearsalHeld: false, issuer: "old-issuer" },
    {
      whoami: async (issuer) => { whoamiOf.push(issuer); return issuer === "new-issuer" ? { ok: true, status: "ok" } : { ok: false, status: "rejected" }; },
      renew: async () => { renews++; return "new-issuer"; }, setChoice: async () => {}, dropIssuer: async () => {},
    },
  );
  assert.equal(seat.isInstructor, true);
  assert.equal(seat.issuer, "new-issuer");
  assert.equal(renews, 1);
  assert.deepEqual(whoamiOf, ["old-issuer", "new-issuer"]);
});

await t("R2 rejected issuer, renewal fails: the learner seat wins, the choice becomes learner, and the next refresh does not try the instructor seat (no whoami, no renewal)", async () => {
  let renews = 0, whoami = 0, drops = 0; const choices = [];
  const deps = {
    whoami: async () => { whoami++; return { ok: false, status: "rejected" }; },
    renew: async () => { renews++; return undefined; },
    setChoice: async (c) => { choices.push(c); },
    dropIssuer: async () => { drops++; },
  };
  const first = await resolveInstructorSeat({ studentToken: PASS_B, studentProfileStatus: "ok", choice: "instructor", rehearsalHeld: false, issuer: "old-issuer" }, deps);
  assert.equal(first.panelMode, "student");
  assert.equal(first.isInstructor, false);
  assert.deepEqual(choices, ["learner"]);
  assert.equal(drops, 1);
  const before = { whoami, renews };
  const second = await resolveInstructorSeat({ studentToken: PASS_B, studentProfileStatus: "ok", choice: first.choice, rehearsalHeld: false, issuer: first.issuer }, deps);
  assert.equal(second.panelMode, "student");
  assert.equal(whoami, before.whoami, "no whoami on the next refresh");
  assert.equal(renews, before.renews, "no renewal (no Lab call) on the next refresh");
});

await t("R2 unreachable whoami: this refresh uses the learner seat; the choice and the issuer stay", async () => {
  const choices = [];
  const seat = await resolveInstructorSeat(
    { studentToken: PASS_B, studentProfileStatus: "ok", choice: "instructor", rehearsalHeld: false, issuer: "issuer" },
    { whoami: async () => ({ ok: false, status: "unreachable" }), renew: async () => { throw new Error("no renewal"); }, setChoice: async (c) => { choices.push(c); }, dropIssuer: async () => { throw new Error("no drop"); } },
  );
  assert.equal(seat.panelMode, "student");
  assert.equal(seat.issuer, "issuer");
  assert.equal(seat.choice, "instructor");
  assert.deepEqual(choices, []);
});

await t("R3 an early return leaves no verdict: the open notice does not succeed on an old whoami result", () => {
  const rec = new WhoamiDecisionRecord();
  const g1 = rec.begin();
  rec.settle(g1, "ok");
  assert.equal(rec.read(), "ok");
  rec.begin(); // a refresh that returns before the decision settles
  assert.equal(rec.read(), null);
  assert.equal(instructorOpenVerdict({ whoami: rec.read(), chalkActive: true }).ok, false, "no success notice");
  rec.settle(g1, "ok"); // a late settle of the old generation is ignored
  assert.equal(rec.read(), null);
});

await t("R4 학생 모드로 돌아가기 during a silent renewal: the renewal stores nothing after the return", async () => {
  const w = world({ [LEARNER_KEY]: LEARNER_TOKEN });
  let release;
  const gate = new Promise((r) => { release = r; });
  const l = lab(async () => { await gate; return json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }); });
  const pending = requestInstructorIssuer(issuerDeps(w, l.fetch).deps, { kind: "background" });
  // the return: cancel, then remove the account issuer, then the choice (the same order as extension.ts)
  cancelPendingAccountIssuer();
  await removeAccountIssuer(w.secrets);
  await writeSeatChoice(w.memento, "learner", ACC);
  release();
  assert.equal((await pending).kind, "cancelled");
  assert.equal(w.m.get(ISSUER_TOKEN_KEY), undefined, "the slot stays empty");
  assert.equal(w.m.get(ACCOUNT_ISSUER_EXP_KEY), undefined, "no record is written");
  assert.equal(w.m.get(ACCOUNT_ISSUER_HASH_KEY), undefined);
});

await t("R4 control: without a return the same renewal stores the issuer", async () => {
  const w = world({ [LEARNER_KEY]: LEARNER_TOKEN });
  const l = lab(async () => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  assert.equal((await requestInstructorIssuer(issuerDeps(w, l.fetch).deps, { kind: "background" })).kind, "issued");
  assert.equal(w.m.get(ISSUER_TOKEN_KEY), ISSUER);
});

await t("R4 학생 모드로 돌아가기 is refused during a rehearsal return, with one sentence", () => {
  assert.equal(returnToLearnerBlocked(true), RETURN_BLOCKED_REHEARSAL_SENTENCE);
  assert.equal(returnToLearnerBlocked(false), undefined);
});

// ── #4936 second review: a renewal in flight across an account change (Q1), the issuer bound to its account (Q2) ──

await t("Q1 a renewal in flight at sign-out stores nothing: the slot and the records stay empty", async () => {
  const w = world({ [LEARNER_KEY]: LEARNER_TOKEN });
  await reconcileSeatAccount({ memento: w.memento, secrets: w.secrets, status: SIGNED(ACC) });
  let release;
  const gate = new Promise((r) => { release = r; });
  const l = lab(async () => { await gate; return json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }); });
  const pending = requestInstructorIssuer({ ...issuerDeps(w, l.fetch).deps, accountId: () => ACC }, { kind: "background" });
  await reconcileSeatAccount({ memento: w.memento, secrets: w.secrets, status: OUT }); // sign-out
  release();
  assert.equal((await pending).kind, "cancelled");
  assert.equal(w.m.get(ISSUER_TOKEN_KEY), undefined, "the slot stays empty");
  assert.equal(w.m.get(ACCOUNT_ISSUER_EXP_KEY), undefined);
  assert.equal(w.m.get(ACCOUNT_ISSUER_HASH_KEY), undefined);
  assert.equal(w.m.get(ACCOUNT_ISSUER_ACCOUNT_KEY), undefined);
});

await t("Q1 a renewal in flight when B signs in stores nothing for A", async () => {
  const w = world({ [LEARNER_KEY]: LEARNER_TOKEN });
  await reconcileSeatAccount({ memento: w.memento, secrets: w.secrets, status: SIGNED(ACC) });
  let release;
  const gate = new Promise((r) => { release = r; });
  const l = lab(async () => { await gate; return json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }); });
  const pending = requestInstructorIssuer({ ...issuerDeps(w, l.fetch).deps, accountId: () => ACC }, { kind: "background" });
  await reconcileSeatAccount({ memento: w.memento, secrets: w.secrets, status: SIGNED(ACC_B) });
  release();
  assert.equal((await pending).kind, "cancelled");
  assert.equal(w.m.get(ISSUER_TOKEN_KEY), undefined);
  assert.equal(w.m.get(ACCOUNT_ISSUER_HASH_KEY), undefined);
});

// Negative control for Q1 (run by hand): without the cancel call at the start of the change, the two tests above go red.

await t("Q2 the issuer record holds the account id (a plain id), and never an email or a token", async () => {
  const w = world();
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  assert.equal((await requestInstructorIssuer({ ...issuerDeps(w, l.fetch).deps, accountId: () => ACC })).kind, "issued");
  assert.equal(w.m.get(ACCOUNT_ISSUER_ACCOUNT_KEY), ACC);
  assert.equal(JSON.stringify([...w.m.entries()].filter(([k]) => k !== ISSUER_TOKEN_KEY)).includes(ISSUER), false);
});

await t("Q2 the account changed while the app was closed: no whoami, the issuer is removed, the learner seat shows", async () => {
  const w = world({ [LEARNER_KEY]: LEARNER_TOKEN });
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  await requestInstructorIssuer({ ...issuerDeps(w, l.fetch).deps, accountId: () => ACC });
  let whoami = 0;
  const removed = await dropMismatchedAccountIssuer(w.secrets, SIGNED(ACC_B));
  assert.equal(removed, true);
  const seat = await resolveInstructorSeat(
    { studentToken: PASS_B, studentProfileStatus: "ok", choice: "instructor", rehearsalHeld: false, issuer: removed ? undefined : w.m.get(ISSUER_TOKEN_KEY) },
    { whoami: async () => { whoami++; return { ok: true, status: "ok" }; }, renew: async () => undefined, setChoice: async () => {}, dropIssuer: async () => {} },
  );
  assert.equal(whoami, 0, "no whoami for another account's issuer");
  assert.equal(seat.panelMode, "student");
  assert.equal(w.m.get(ISSUER_TOKEN_KEY), undefined);
});

await t("Q2 no signed-in account: the stored issuer is removed before any whoami", async () => {
  const w = world();
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  await requestInstructorIssuer({ ...issuerDeps(w, l.fetch).deps, accountId: () => ACC });
  assert.equal(await dropMismatchedAccountIssuer(w.secrets, OUT), true);
  assert.equal(w.m.get(ISSUER_TOKEN_KEY), undefined);
});

await t("Q2 the same account keeps its issuer (and whoami still runs for it)", async () => {
  const w = world();
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  await requestInstructorIssuer({ ...issuerDeps(w, l.fetch).deps, accountId: () => ACC });
  assert.equal(await dropMismatchedAccountIssuer(w.secrets, SIGNED(ACC)), false);
  assert.equal(w.m.get(ISSUER_TOKEN_KEY), ISSUER);
});

await t("Q2 a hand-typed issuer (no matching hash) is left alone, whatever the account", async () => {
  const w = world({ [ISSUER_TOKEN_KEY]: TYPED });
  assert.equal(await dropMismatchedAccountIssuer(w.secrets, SIGNED(ACC_B)), false);
  assert.equal(await dropMismatchedAccountIssuer(w.secrets, OUT), false);
  assert.equal(w.m.get(ISSUER_TOKEN_KEY), TYPED);
});

await t("Q2 an older record without an account id is removed (one time, after the upgrade)", async () => {
  const w = world({ [ISSUER_TOKEN_KEY]: ISSUER, [ACCOUNT_ISSUER_HASH_KEY]: sha(ISSUER), [ACCOUNT_ISSUER_EXP_KEY]: String(NOW + 9e6) });
  assert.equal(await dropMismatchedAccountIssuer(w.secrets, SIGNED(ACC)), true);
  assert.equal(w.m.get(ISSUER_TOKEN_KEY), undefined);
});

// Negative control for Q2 (run by hand): without the account comparison, the 'another account' and 'no account' tests go red.

// ── #4936 third round: three account states. Unknown (restore pending, offline) decides nothing; only a confirmed
// sign-out (no stored session, a refused or expired one) or another signed-in account removes the stored issuer. ──

await t("U1 restore pending: the issuer stays and nothing is decided; after the restore (same account) the instructor seat opens with one whoami", async () => {
  const w = world({ [LEARNER_KEY]: LEARNER_TOKEN });
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  await requestInstructorIssuer({ ...issuerDeps(w, l.fetch).deps, accountId: () => ACC });
  // the first refresh before the restore answers: no drop, no reconcile, and the caller does not run the seat decision
  assert.equal(await dropMismatchedAccountIssuer(w.secrets, UNK), false);
  assert.equal(await reconcileSeatAccount({ memento: w.memento, secrets: w.secrets, status: UNK }), false);
  assert.equal(w.m.get(ISSUER_TOKEN_KEY), ISSUER, "the issuer stays");
  assert.equal(readSeatChoice(w.memento, ACC), undefined, "no choice was stored, so none to change");
  // after the restore answers for the same account
  assert.equal(await dropMismatchedAccountIssuer(w.secrets, SIGNED(ACC)), false);
  let whoami = 0;
  const seat = await resolveInstructorSeat(
    { studentToken: undefined, studentProfileStatus: null, choice: "instructor", rehearsalHeld: false, issuer: w.m.get(ISSUER_TOKEN_KEY) },
    { whoami: async () => { whoami++; return { ok: true, status: "ok" }; }, renew: async () => undefined, setChoice: async () => {}, dropIssuer: async () => {} },
  );
  assert.equal(seat.isInstructor, true, "the same account opens the instructor seat");
  assert.equal(whoami, 1);
});

await t("U2 offline start: the issuer and the stored choice stay as they are", async () => {
  const w = world({ [LEARNER_KEY]: LEARNER_TOKEN });
  await reconcileSeatAccount({ memento: w.memento, secrets: w.secrets, status: SIGNED(ACC) }); // the last known account
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  await requestInstructorIssuer({ ...issuerDeps(w, l.fetch).deps, accountId: () => ACC });
  await writeSeatChoice(w.memento, "instructor", ACC);
  const before = JSON.stringify([...w.m.entries()]);
  for (let i = 0; i < 3; i++) {
    assert.equal(await dropMismatchedAccountIssuer(w.secrets, UNK), false);
    assert.equal(await reconcileSeatAccount({ memento: w.memento, secrets: w.secrets, status: UNK }), false);
  }
  assert.equal(JSON.stringify([...w.m.entries()]), before, "nothing changed while offline");
  assert.equal(seatAccountStatus({ settled: false, signedIn: false, accountId: undefined }).kind, "unknown", "an unanswered restore is unknown, not signed out");
});

await t("U3 a confirmed sign-out (no stored session, a refused or expired session): the issuer goes, and the expired session stays blocked (no whoami)", async () => {
  const w = world({ [LEARNER_KEY]: LEARNER_TOKEN });
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  await requestInstructorIssuer({ ...issuerDeps(w, l.fetch).deps, accountId: () => ACC });
  assert.equal(seatAccountStatus({ settled: true, signedIn: false, accountId: undefined }).kind, "signedOut", "a settled answer without a session is signed out");
  assert.equal(await dropMismatchedAccountIssuer(w.secrets, OUT), true);
  assert.equal(w.m.get(ISSUER_TOKEN_KEY), undefined);
  // the next refreshes: signed out, no issuer, no whoami and no renewal
  let whoami = 0;
  for (let i = 0; i < 2; i++) {
    assert.equal(await dropMismatchedAccountIssuer(w.secrets, OUT), false);
    const seat = await resolveInstructorSeat(
      { studentToken: LEARNER_TOKEN, studentProfileStatus: "ok", choice: undefined, rehearsalHeld: false, issuer: w.m.get(ISSUER_TOKEN_KEY) },
      { whoami: async () => { whoami++; return { ok: true, status: "ok" }; }, renew: async () => undefined, setChoice: async () => {}, dropIssuer: async () => {} },
    );
    assert.equal(seat.panelMode, "student");
  }
  assert.equal(whoami, 0, "the expired session makes no whoami on later refreshes");
});

await t("U4 another account signed in: the issuer goes", async () => {
  const w = world({ [LEARNER_KEY]: LEARNER_TOKEN });
  const l = lab(() => json(200, { token: ISSUER, exp: NOW / 1000 + 86400 }));
  await requestInstructorIssuer({ ...issuerDeps(w, l.fetch).deps, accountId: () => ACC });
  assert.equal(await dropMismatchedAccountIssuer(w.secrets, SIGNED(ACC_B)), true);
  assert.equal(w.m.get(ISSUER_TOKEN_KEY), undefined);
});

await t("U5 the account state rule is one rule: a settled answer is signed in only with an account id", () => {
  assert.deepEqual(seatAccountStatus({ settled: true, signedIn: true, accountId: ACC }), SIGNED(ACC));
  assert.equal(seatAccountStatus({ settled: true, signedIn: true, accountId: undefined }).kind, "signedOut");
  assert.equal(seatAccountStatus({ settled: false, signedIn: true, accountId: ACC }).kind, "unknown");
});

// Negative control for U1/U2 (run by hand): treating unknown as signed out removes the issuer, and both tests go red.

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
