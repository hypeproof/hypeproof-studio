// #5484 — the help section in a rehearsal seat. A rehearsal has no class connection, and the Service has no rehearsal help
// route (classroom.ts helpAssignment needs an active class session and a connection grant). So the seat shows the rehearsal
// sentence, sends nothing and reads nothing from the Service. A class seat keeps today's behavior exactly.
// The REAL host adapter (src/classroomHelpHost.ts, bundled with esbuild, `vscode` stubbed) against a recording fetch.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url)), ext = path.resolve(here, "..");
const require = createRequire(path.join(ext, "package.json"));
const { build } = require("esbuild");
const bundle = (await build({ entryPoints: [path.join(ext, "src/classroomHelpHost.ts")], bundle: true, platform: "node", format: "cjs", write: false, external: ["vscode"] })).outputFiles[0].text;
const H = await import(path.join(ext, "src/classroomHelp.ts"));
const mod = { exports: {} };
let calls = [];
const fetchImpl = async (url, init = {}) => {
  calls.push([init.method ?? "GET", new URL(url).pathname.replace(/^.*\/classroom\//, "")]);
  const rest = new URL(url).pathname.replace(/^.*\/classroom\//, "");
  if (rest === "help-recipient") return new Response(JSON.stringify({ available: true, recipient_id: "teacher-a", class_run_id: "run", seat_id: "A1", grant_id: "grant-1", class_ends_at: "2099-01-01T00:00:00Z", expires_cap: 4_000_000_000 }), { status: 200 });
  return new Response(JSON.stringify({ shares: [] }), { status: 200 });
};
vm.runInNewContext(bundle, { module: mod, exports: mod.exports, require: (id) => (id === "vscode" ? {} : require(id)), fetch: (...a) => fetchImpl(...a), AbortSignal, Date, console, atob, TextDecoder, Uint8Array, setTimeout, clearTimeout, Response, URL, process, Buffer });
const { ClassroomHelpHost } = mod.exports;

const tok = Buffer.from(JSON.stringify({ u: "learner-1", c: "cohort", p: "profile" })).toString("base64url") + ".sig";
const CONN = { grant_id: "grant-1", class_run_id: "run", seat_id: "A1", connected_at: 1, student: { u: "learner-1", c: "cohort", p: "profile" } };
const memento = { get: () => undefined, update: async () => {} };
const SENTENCE = "리허설에서는 도움 요청을 강사에게 보내지 않습니다. 실제 수업에서는 여기에서 강사에게 도움을 요청할 수 있습니다.";

function host({ rehearsal, conn = null, token = tok }) {
  const views = [];
  const deps = { token: async () => token, connection: () => conn, base: () => "http://127.0.0.1:8787/v1", history: () => [], post: (v) => views.push(v), log: () => {} };
  if (rehearsal !== undefined) deps.rehearsal = async () => rehearsal;
  const h = new ClassroomHelpHost(memento, mkdtempSync(path.join(os.tmpdir(), "help-rehearsal-")), deps);
  return { h, views, last: () => views[views.length - 1] };
}

let failed = 0;
async function t(name, fn) {
  calls = [];
  try { await fn(); console.log(`  ok   ${name}`); }
  catch (err) { failed++; console.log(`  FAIL ${name}\n       ${err && err.message}`); }
}

await t("H1 the rehearsal sentence is the approved one (no code is named)", () => {
  assert.equal(H.REASON_TEXT.rehearsal, SENTENCE);
  assert.equal(/연결|코드/.test(H.REASON_TEXT.rehearsal), false);
});

await t("H2 rehearsal seat, no class connection: reason rehearsal, no draft key, nothing fetched", async () => {
  const x = host({ rehearsal: true });
  await x.h.refresh();
  assert.deepEqual(JSON.parse(JSON.stringify(x.last().availability)), { state: "unavailable", reason: "rehearsal" });
  assert.equal(x.last().draft_key, null);
  assert.deepEqual(calls, []);
});

await t("H3 rehearsal seat with a class connection left in the window: still the rehearsal reason, nothing fetched", async () => {
  const x = host({ rehearsal: true, conn: CONN });
  await x.h.refresh();
  assert.equal(x.last().availability.reason, "rehearsal");
  assert.deepEqual(calls, []);
});

await t("H4 rehearsal seat: preview and send post nothing to the Service", async () => {
  const x = host({ rehearsal: true, conn: CONN });
  const key = H.draftKey({ c: "cohort", p: "profile", u: "learner-1", run: "run" });
  await x.h.preview(key, { question: "막혔어요", turnId: null, duration: 30 });
  await x.h.send(key, "req-1", true);
  assert.equal(calls.some(([m]) => m === "POST"), false, JSON.stringify(calls));
  assert.equal(calls.some(([, p]) => p.startsWith("help-recipient")), false, JSON.stringify(calls));
});

await t("H4b control for H4: the same preview in a class seat asks the Service for the signed end time", async () => {
  const x = host({ rehearsal: false, conn: CONN });
  const key = H.draftKey({ c: "cohort", p: "profile", u: "learner-1", run: "run" });
  await x.h.preview(key, { question: "막혔어요", turnId: null, duration: 30 });
  assert.ok(calls.some(([, p]) => p.startsWith("help-recipient")), JSON.stringify(calls));
});

await t("H5 control, a class seat with no connection: not_paired, as before", async () => {
  const x = host({ rehearsal: false });
  await x.h.refresh();
  assert.deepEqual(JSON.parse(JSON.stringify(x.last().availability)), { state: "unavailable", reason: "not_paired" });
});

await t("H6 control, a class seat with its connection: the Service is asked and the recipient is ready, as before", async () => {
  const x = host({ rehearsal: false, conn: CONN });
  await x.h.refresh();
  assert.equal(x.last().availability.state, "ready");
  assert.ok(calls.some(([, p]) => p === "help-recipient"), JSON.stringify(calls));
});

await t("H7 a host without the rehearsal check (older wiring): unchanged not_paired", async () => {
  const x = host({});
  await x.h.refresh();
  assert.equal(x.last().availability.reason, "not_paired");
});

await t("H8 wiring: the extension passes the rehearsal band's check to the help host", () => {
  const src = readFileSync(path.join(ext, "src/extension.ts"), "utf8");
  const at = src.indexOf("provider.helpSource = new ClassroomHelpHost(");
  const block = src.slice(at, src.indexOf("});", at));
  assert.match(block, /rehearsal: async \(\) => \{[\s\S]*return rehearsalSeatActiveFor\(context\.secrets, folder\);/);
});

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log("\nclassroom-help-rehearsal: all passed");
