// #4936 — the instructor seat's band and its return control reach the webview from the seat decision, not from
// `isInstructor` (cleared before the config by C-5). The band is drawn by the render test
// test/instructor-notice-return.test.tsx, which goes through ChatPanel. This file checks the host side: the config
// fields, the whoami cohorts that travel to Chalk, and the command result. Negative control: the band fields
// were absent from the config on cdc0db3e, so the render test was red there (_worklog/chalk/engineer/dev-4936-run/neg-control.txt).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { InstructorModeManager, parseWhoamiCohorts } from "../src/instructorMode.ts";
import { returnToLearnerSteps, RETURN_TO_LEARNER_SENTENCE, RETURN_BLOCKED_REHEARSAL_SENTENCE } from "../src/instructorSeatChoice.ts";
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

const provider = readFileSync(new URL("../src/chatPanelProvider.ts", import.meta.url), "utf8");
const extension = readFileSync(new URL("../src/extension.ts", import.meta.url), "utf8");

console.log("=== config fields ===");
await t("the band fields come from the instructor seat, and the student seat never gets them", () => {
  // The only place the instructor band fields are written: the seat decision, not isInstructor.
  assert.equal((provider.match(/instructorReturn: true as const/g) ?? []).length, 1, "one writer of instructorReturn");
  assert.match(provider, /\.\.\.\(instructorSeat \? \{ instructorSeatLabel: SEAT_HEADER_INSTRUCTOR, instructorReturn: true as const \} : \{\}\)/);
  assert.doesNotMatch(provider, /\.\.\.\(isInstructor \? \{ instructorSeatLabel/, "no isInstructor-gated label (C-5 cleared it)");
});

await t("the webview draws the band only with the return flag and a label (no field, no band)", () => {
  const chatPanel = readFileSync(new URL("../webview-ui/src/ChatPanel.tsx", import.meta.url), "utf8");
  assert.match(chatPanel, /band=\{config\.instructorReturn && config\.instructorSeatLabel \? <InstructorSeatBand/);
  assert.match(chatPanel, /postToHost\(\{ type: 'returnToLearnerSeat' \}\)/);
});

console.log("=== command result ===");
// #4966 — the steps moved to returnToLearnerSteps; the answers and the sentences are measured by calling it.
await t("the return command answers { ok: true } or { ok: false, reason: 'rehearsal' }, and keeps Studio's sentences", async () => {
  assert.match(extension, /const returnToLearnerSeat = async \(\): Promise<ReturnToLearnerResult> => \{/);
  assert.match(extension, /const result = await returnToLearnerSteps\(\{/);
  assert.match(extension, /notify: \(sentence\) => \{ void vscode\.window\.showInformationMessage\(sentence\); \},/);
  const run = async (held) => {
    const m = new Map(held ? [[REHEARSAL_RETURN_KEY, "held"]] : []);
    const notices = [];
    const result = await returnToLearnerSteps({
      secrets: { get: async (k) => m.get(k), store: async (k, v) => { m.set(k, v); }, delete: async (k) => { m.delete(k); } },
      memento: { get: () => undefined, update: async () => undefined },
      accountId: () => "account-1",
      refresh: async () => undefined,
      notify: (s) => notices.push(s),
    });
    return { result, notices };
  };
  assert.deepEqual(await run(false), { result: { ok: true }, notices: [RETURN_TO_LEARNER_SENTENCE] });
  assert.deepEqual(await run(true), { result: { ok: false, reason: "rehearsal" }, notices: [RETURN_BLOCKED_REHEARSAL_SENTENCE] });
});

console.log("=== whoami cohorts ===");
await t("parseWhoamiCohorts keeps non-empty strings and drops the rest; none when absent or empty", () => {
  assert.deepEqual(parseWhoamiCohorts({ role: "instructor", cohorts: ["a", "", "b", 3, null] }), ["a", "b"]);
  assert.equal(parseWhoamiCohorts({ cohorts: [] }), undefined);
  assert.equal(parseWhoamiCohorts({ role: "instructor" }), undefined);
  assert.equal(parseWhoamiCohorts({ cohorts: "a" }), undefined);
  assert.equal(parseWhoamiCohorts(null), undefined);
  assert.equal(parseWhoamiCohorts(undefined), undefined);
});

const realFetch = globalThis.fetch;
function stubFetch(response) {
  globalThis.fetch = async () => response;
}
const PROXY = "https://api.example/v1";
const TOKEN_A = "token-a";
const TOKEN_B = "token-b";

await t("an accepted whoami keeps its cohorts with the verdict", async () => {
  const m = new InstructorModeManager();
  stubFetch(new Response(JSON.stringify({ role: "instructor", cohorts: ["cohort-a"] }), { status: 200 }));
  assert.equal(await m.checkInstructorMode(TOKEN_A, PROXY), true);
  assert.deepEqual(m.cohorts, ["cohort-a"]);
});

await t("a rejected whoami gives no cohorts", async () => {
  const m = new InstructorModeManager();
  stubFetch(new Response("{}", { status: 403 }));
  assert.equal(await m.checkInstructorMode(TOKEN_A, PROXY), false);
  assert.equal(m.cohorts, undefined);
});

await t("an accepted whoami with an unreadable body keeps the verdict and omits cohorts (never turns into unreachable)", async () => {
  const m = new InstructorModeManager();
  stubFetch(new Response("not json", { status: 200 }));
  assert.equal(await m.checkInstructorMode(TOKEN_A, PROXY), true);
  assert.equal(m.lastWhoamiStatus, "ok");
  assert.equal(m.cohorts, undefined);
});

// The test stubs in the existing contract tests answer with { ok, status } only (no json method). A body read that
// throws, synchronously or not, must not change the verdict or add a judgment.
await t("a whoami answer whose body cannot be read (no json, or json throws) keeps ok, cohorts undefined, one fetch", async () => {
  for (const response of [
    { ok: true, status: 200 },
    { ok: true, status: 200, json() { throw new TypeError("boom"); } },
    { ok: true, status: 200, json: async () => { throw new SyntaxError("not json"); } },
  ]) {
    const m = new InstructorModeManager();
    let calls = 0;
    globalThis.fetch = async () => { calls++; return response; };
    assert.equal(await m.checkInstructorMode(TOKEN_A, PROXY), true);
    assert.equal(m.lastWhoamiStatus, "ok", "verdict stays ok");
    assert.equal(m.cohorts, undefined);
    assert.equal(calls, 1, "judged once");
  }
});

await t("reset clears the cohorts, and a different token starts without them", async () => {
  const m = new InstructorModeManager();
  stubFetch(new Response(JSON.stringify({ cohorts: ["cohort-a"] }), { status: 200 }));
  await m.checkInstructorMode(TOKEN_A, PROXY);
  m.reset();
  assert.equal(m.cohorts, undefined);
  stubFetch(new Response(JSON.stringify({}), { status: 200 }));
  await m.checkInstructorMode(TOKEN_B, PROXY);
  assert.equal(m.cohorts, undefined);
});

globalThis.fetch = realFetch;

if (failed) {
  console.log(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nall instructor return band checks passed");
