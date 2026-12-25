// REQ-STUDIO-LINK-BUTTON — what the form starts with, the time that is counted, and the words for the Service's limits.
//   node --experimental-strip-types test/publish-start.smoke.mjs
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { hypothesisInBrief, publishStart, START_TEXT } from "../src/publishStart.ts";
import { CODE_ENDED, PublishSession } from "../src/publishSession.ts";

// The forms a pair's brief.md had in the walk with eight people, and the ones beside them.
const SAID = "정원이 3명일 때 남은 자리는 한 개만 줄어든다.";
for (const [name, text, expected] of [
  ["a heading", `# 예약 앱\n\n## 2. 오늘 확인할 가설 (하나)\n${SAID}\n\n## 기능 범위\n- 신청`, SAID],
  ["a blank line and a list mark", `### 가설\r\n\r\n- **${SAID}**\r\n`, SAID],
  ["one line", `문제: 자리가 안 맞는다\n**가설**: ${SAID}`, SAID],
  ["a list line", `- 가설 하나: ${SAID}`, SAID],
  ["the word in running text only", "이 가설이 맞으면 다음으로 간다.", null],
  ["an empty part", "## 가설\n\n## 기능 범위\n신청", null],
  ["nothing", "", null], ["no file", null, null],
]) assert.equal(hypothesisInBrief(text), expected, name);
assert.equal(hypothesisInBrief(`## 가설\n${"가".repeat(900)}`).length, 300);

const test = (over = {}) => ({ week: 1, question: "q", method: "interview", success_criteria: ["a", "b"], hypothesis_id: "h1", ...over });
const H = [{ id: "h1" }, { id: "h2" }];
const none = publishStart({ week: 1, experiments: [], hypotheses: [] });
assert.deepEqual(none, { source: "studio", hypothesis_id: "", hypothesis: START_TEXT.hypothesis, question: START_TEXT.question, method: "task_test", criteria: START_TEXT.criteria });
for (const field of ["hypothesis", "question", "criteria"]) assert.ok(none[field].trim(), `${field}: nobody has to invent it`);
assert.deepEqual(publishStart({ week: 1, experiments: [], hypotheses: [], brief: `## 가설\n${SAID}` }), { ...none, source: "brief", hypothesis: SAID });
assert.deepEqual(publishStart({ week: 1, experiments: [], hypotheses: H, brief: `## 가설\n${SAID}` }), { ...none, source: "hypothesis", hypothesis_id: "h2", hypothesis: "" });
assert.deepEqual(publishStart({ week: 1, experiments: [test({ question: "old" }), test()], hypotheses: H }), { source: "test", hypothesis_id: "h1", hypothesis: "", question: "q", method: "interview", criteria: "a\nb" });
assert.equal(publishStart({ week: 2, experiments: [test()], hypotheses: H }).source, "hypothesis", "last week's test is not this week's");
assert.equal(publishStart({ week: 1, experiments: [test({ hypothesis_id: "gone" })], hypotheses: H }).source, "hypothesis");

// A person who reads for five minutes did not wait five minutes for Studio.
const root = fs.mkdtempSync(path.join(os.tmpdir(), "hps-start-")); fs.writeFileSync(path.join(root, "index.html"), "<h1>x</h1>");
const code = (exp) => `${Buffer.from(JSON.stringify({ u: "a", exp })).toString("base64url")}.sig`;
let clock = 1_000_000_000_000, answer = null, sending = 0, brief = null, projects = [{ id: "p" }];
const session = (token) => new PublishSession({
  previewVisitor: async () => { clock += 200_000; return true; }, confirmOutbound: async () => { clock += 100_000; return true; }, newLinkRefusal: () => null, switchOn: () => true,
  publishNotice: { acknowledged: () => true, record: async () => true }, token: async () => token, base: () => "https://api.invalid/v1/curriculum", scopeKey: () => "s",
  root: () => root, entry: () => "/", events: async () => [], projectId: () => undefined, setProjectId: async () => {}, week: () => 1, defaultTitle: () => "t", now: () => clock, qr: () => "data:,", brief: () => brief,
  fetchImpl: async (url, init) => {
    const method = init?.method ?? "GET", p = new URL(String(url)).pathname, json = (body, status = 200) => new Response(JSON.stringify(body), { status });
    const said = answer?.(method, p); if (said) return json({ error: { code: said[1] } }, said[0]);
    if (method !== "GET") clock += sending;
    if (method === "GET" && /projects$/.test(p)) return json({ projects });
    if (method === "GET") return json({ project: { id: "p", title: "t", members: ["a"] }, test_origin: "https://test.invalid", versions: [], hypotheses: [], experiments: [], links: [] });
    return json(/links$/.test(p) ? { share_url: "https://test.invalid/l/new/" } : { experiment: { id: "e" }, project: { id: "p" } });
  },
});
const FORM = { expires_in_days: 1, question: "q", method: "task_test", success_criteria: ["c"], hypothesis: "h" };
const live = code(clock / 1000 + 3600);
let s = session(live);
assert.equal((await s.submit(FORM)).ok, true);
assert.equal((await s.view()).timing.ok, true, "the reading time is not counted");
sending = 6_000; s = session(live);
assert.equal((await s.submit(FORM)).ok, true);
const slow = (await s.view()).timing; assert.equal(slow.ok, false); assert.equal(slow.ms, 18_000, "what publishing itself took still is"); sending = 0;
brief = `## 가설\n${SAID}`; assert.equal((await s.view()).start.hypothesis, SAID);

// Every limit of the Service is a sentence, never a number in brackets.
const at = { project_limit: /projects$/, version_limit: /versions/, experiment_limit: /experiments$/, hypothesis_limit: /experiments$/, link_limit: /links$/, experiment_data_deleted: /links$/, test_origin_unavailable: /links$/ };
for (const [limit, where] of Object.entries(at)) {
  projects = limit === "project_limit" ? [] : [{ id: "p" }];
  answer = (method, p) => (method !== "GET" && where.test(p) ? [409, limit] : null);
  const r = await session(live).submit(FORM);
  assert.equal(r.ok, false, limit); assert.doesNotMatch(r.message, /\(\d+\)|_/, limit); assert.match(r.message, /요\.$/, limit);
}
answer = () => [404, "not_found"];
assert.deepEqual({ ...await session(code(clock / 1000 - 60)).submit(FORM) }, { ok: false, message: CODE_ENDED }, "the code has ended");
assert.notEqual((await session(live).submit(FORM)).message, CODE_ENDED, "a code that has not ended is not called ended");
assert.equal((await session(code(clock / 1000 - 60)).view()).reason, CODE_ENDED);
fs.rmSync(root, { recursive: true, force: true });
console.log("PASS publish start: brief, first values, time, limits, ended code");
