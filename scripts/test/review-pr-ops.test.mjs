// #5355 — review-pr.sh --ops helpers against the real Service routes, in process (testkit app + SQLite D1).
// Run with the testkit loader:
//   node --import @hypeproof/service-testkit/test/harness/loader.mjs --experimental-strip-types scripts/test/review-pr-ops.test.mjs
// No network: requests go to the Service app object. Synthetic ids only; no token value is printed.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, writeFileSync, mkdtempSync, statSync, rmSync, symlinkSync, realpathSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { mintReviewOpsIssuer, reviewOpsCapabilities, parseIssuerArgs, classOpeningGrant } from "../review-pr-ops-issuer.mjs";
import { isMainModule } from "../review-pr-main.mjs";
import { MIGRATION_LEDGER_CREATE, MIGRATION_LEDGER_SELECT, migrationRecordSql, appliedFromWranglerJson, pendingMigrations, endClassSql, endedClassCount } from "../review-pr-ops.mjs";
import { reviewProfile } from "../review-pr-profiles.mjs";
import { classroomMigrations, opsFlags, setupReviewRun, assertLocalBase, summaryLine, REVIEW_SEATS, REVIEW_OPS_VERSION, REVIEW_OPS_SETTING_VERSION, REVIEW_OPS_COURSE, REVIEW_HELP_QUESTION, helpSharingAllowed } from "../review-pr-ops.mjs";

const workerDir = dirname(fileURLToPath(import.meta.resolve("@hypeproof/service-testkit/wrangler.toml")));
const { localOps } = await import("@hypeproof/service-testkit/test/harness/classroom-ops.mjs");
const { TEST_SECRET, makeCtx, bootApp, createMockEnv } = await import("@hypeproof/service-testkit/test/harness/index.mjs");
const { sqliteBinding } = await import("@hypeproof/service-testkit/test/harness/access.mjs");
const { endSession } = await import("@hypeproof/service-testkit/src/lib/kv.ts");
// review-pr.sh starts from a fresh local D1 and KV with no class open; the fixture opens one, so close it first.
const freshOps = async (opts) => { const local = await localOps(opts); await endSession(local.env.HPS_KV, local.cohort); return local; };

let n = 0, failed = 0;
const t = async (name, fn) => {
  try { await fn(); n++; console.log(`  ok   ${name}`); }
  catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e?.message ?? e}`); }
};

const tmp = mkdtempSync(join(tmpdir(), "review-pr-ops-"));
const issuerArgs = (cohort, profile) => ["--instructor", "review-instructor", "--cohorts", cohort, "--profiles", profile,
  "--max-hours", "4", "--days", "1", "--can-start-session", "--max-session-hours", "3"];
const requester = (local, token) => async (method, path, body, bearer) => {
  const as = bearer === undefined ? token : bearer;
  const r = await local.app.fetch(new Request("https://service.test" + path, {
    method, headers: { ...(as ? { authorization: "Bearer " + as } : {}), "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), local.env, makeCtx());
  let json; try { json = JSON.parse(await r.text()); } catch { json = undefined; }
  return { status: r.status, json };
};

console.log("=== migrations ===");

// Re-run safety is checked through the migration record below ("migration record: applying the list twice through the
// record …"): since testkit 0.1.17 the list holds an ALTER TABLE … ADD COLUMN migration, which no package can make
// re-appliable, so review-pr.sh keeps the record and this check applies the list once, as a fresh local D1 does.
await t("the harness migration list exists in the package and applies on schema.sql without error", async () => {
  const files = await classroomMigrations(workerDir);
  assert.ok(files.length >= 3, "at least the three classroom migrations");
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(join(workerDir, "schema.sql"), "utf8"));
  for (const f of files) db.exec(readFileSync(f, "utf8"));
  for (const table of ["class_run_instructors", "classroom_question_answers", "class_run_join_codes"]) {
    assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table), table);
  }
  db.close();
});

// #5402 — review-pr.sh's migration step, on SQLite: the same record SQL and selection the script runs through wrangler.
// `asWrangler` gives the read the shape `wrangler d1 execute --json` prints, banner text included.
const asWrangler = (db) => "wrangler banner\n" + JSON.stringify([{ results: db.prepare(MIGRATION_LEDGER_SELECT).all(), success: true, meta: {} }]);
function applyWithRecord(db, files) {
  db.exec(MIGRATION_LEDGER_CREATE);
  const applied = [];
  for (const f of pendingMigrations(files, appliedFromWranglerJson(asWrangler(db)))) {
    const name = f.split("/").pop().replace(/\.sql$/, "");
    try { db.exec(readFileSync(f, "utf8")); } catch (e) { throw new Error(`classroom migration failed: ${name}.sql (not recorded)`); }
    db.exec(migrationRecordSql(name));
    applied.push(name);
  }
  return applied;
}
const ledgerTmp = mkdtempSync(join(tmpdir(), "review-pr-ledger-"));
const addColumn = join(ledgerTmp, "9999-review-ledger-add-column.sql");
writeFileSync(addColumn, "ALTER TABLE class_run_instructors ADD COLUMN review_ledger_note TEXT;\n");
const freshDb = () => { const db = new DatabaseSync(":memory:"); db.exec(readFileSync(join(workerDir, "schema.sql"), "utf8")); return db; };

await t("migration record: control — the add-column fixture really fails when applied twice", async () => {
  const db = freshDb();
  for (const f of await classroomMigrations(workerDir)) db.exec(readFileSync(f, "utf8"));
  db.exec(readFileSync(addColumn, "utf8"));
  assert.throws(() => db.exec(readFileSync(addColumn, "utf8")), /duplicate column name/);
  db.close();
});

await t("migration record: applying the list twice through the record succeeds; the second pass applies nothing", async () => {
  const db = freshDb(), files = [...await classroomMigrations(workerDir), addColumn];
  assert.deepEqual(applyWithRecord(db, files).length, files.length, "first pass applies every migration");
  assert.deepEqual(applyWithRecord(db, files), [], "second pass applies none");
  assert.ok(db.prepare("SELECT 1 FROM pragma_table_info('class_run_instructors') WHERE name='review_ledger_note'").get(), "the added column exists once");
  db.close();
});

await t("migration record: a failing migration stops the step, is not recorded, and is the only one tried again", async () => {
  const db = freshDb(), bad = join(ledgerTmp, "9998-review-ledger-bad.sql");
  writeFileSync(bad, "CREATE TABLE review_ledger_bad (;\n");
  const files = [...await classroomMigrations(workerDir), bad];
  assert.throws(() => applyWithRecord(db, files), /classroom migration failed: 9998-review-ledger-bad\.sql \(not recorded\)/);
  const recorded = appliedFromWranglerJson(asWrangler(db));
  assert.equal(recorded.has("9998-review-ledger-bad"), false);
  assert.equal(recorded.size, files.length - 1, "the migrations before it are recorded");
  assert.deepEqual(pendingMigrations(files, recorded), [bad]);
  db.close();
});

await t("migration record: the wrangler read is parsed strictly; record SQL refuses a name that is not a migration name", () => {
  assert.deepEqual([...appliedFromWranglerJson('x\n[{"results":[{"name":"0077-a"},{"name":"0078-b"}],"success":true}]')], ["0077-a", "0078-b"]);
  assert.throws(() => appliedFromWranglerJson('[{"results":[],"success":false}]'), /read failed/);
  assert.throws(() => appliedFromWranglerJson("no json here"), /no JSON/);
  for (const bad of ["a'); DROP TABLE x;--", "", "../x", "a b"]) assert.throws(() => migrationRecordSql(bad), /not a migration name/, bad);
});

console.log("\n=== ops issuer ===");

await t("ops issuer: same caps as the classroom e2e instructor, all known to the Service", async () => {
  const caps = await reviewOpsCapabilities(workerDir);
  for (const c of ["observe", "manage", "command", "pause", "collect", "review", "deliver", "distribute", "lesson_settings"]) assert.ok(caps.includes(c), c);
});
await t("ops issuer: token scope carries ops, session start and the short lifetime", async () => {
  const out = await mintReviewOpsIssuer(workerDir, issuerArgs("c-1", "p-1"), TEST_SECRET);
  assert.equal(out.scopes.length, 1);
  assert.equal(out.scopes[0].can_start_session, true);
  assert.equal(out.scopes[0].max_hours, 4);
  assert.equal(out.exp_days, 1);
  assert.deepEqual(out.scopes[0].ops, await reviewOpsCapabilities(workerDir));
  assert.equal(typeof out.token, "string");
});
await t("ops issuer: missing cohorts or bad hours are refused", () => {
  assert.throws(() => parseIssuerArgs(["--instructor", "x", "--profiles", "p"]), /--cohorts/);
  assert.throws(() => parseIssuerArgs(["--instructor", "x", "--cohorts", "c", "--profiles", "p", "--max-session-hours", "30"]), /1\.\.24/);
});

console.log("\n=== class run setup through the real routes ===");

await t("setup: run configured with two synthetic seats, every flag, the frozen lesson, and the reviewer as owner", async () => {
  const local = await freshOps({ ownership: "strict" });
  try {
    const { token } = await mintReviewOpsIssuer(workerDir, issuerArgs(local.cohort, local.profile), TEST_SECRET);
    const out = join(tmp, "student-token.txt");
    const flags = await opsFlags(workerDir);
    const result = await setupReviewRun({ request: requester(local, token), cohort: local.cohort, profile: local.profile, flags, student: "review-student-1", studentTokenOut: out });
    assert.equal(result.seats, REVIEW_SEATS.length);
    assert.deepEqual(result.flags, flags);
    assert.ok(Object.values(flags).every(Boolean) && Object.keys(flags).length >= 8, "all ops flags on");
    assert.equal(statSync(out).mode & 0o777, 0o600, "student token file is private");
    const owner = local.db.prepare("SELECT role FROM class_run_instructors WHERE class_run_id=? AND instructor_id=?").get(result.runId, "review-instructor");
    assert.equal(owner?.role, "owner");
    const lesson = JSON.parse(local.db.prepare("SELECT lesson_json FROM class_run_ops WHERE class_run_id=?").get(result.runId).lesson_json);
    assert.deepEqual(lesson.steps, ["intro", "build"]);
    const status = await requester(local, token)("GET", `/admin/cohorts/${local.cohort}/classroom/runs/${result.runId}/status`);
    assert.equal(status.status, 200, "instructor reads the board status");
    const line = summaryLine(result);
    assert.match(line, /^Ops: class run \S+ configured \(2 synthetic seats\); ops scopes active; help seed: OK \(1 open help request\)\.$/);
    assert.ok(!line.includes(token), "summary carries no token");
  } finally { local.close(); }
});

// #5380 — review-pr.sh --ops writes HPS_LESSON_BINDINGS="enforce" to the local .dev.vars; the env object stands in for it.
await t("lesson settings: with bindings enforced the picker lists the run version and a second selectable version", async () => {
  const local = await freshOps({ ownership: "strict" });
  try {
    local.env.HPS_LESSON_BINDINGS = "enforce";
    const { token } = await mintReviewOpsIssuer(workerDir, issuerArgs(local.cohort, local.profile), TEST_SECRET);
    const result = await setupReviewRun({ request: requester(local, token), cohort: local.cohort, profile: local.profile, flags: await opsFlags(workerDir), student: "review-student-1" });
    assert.deepEqual(result.versions, [REVIEW_OPS_VERSION, REVIEW_OPS_SETTING_VERSION]);
    const pinned = JSON.parse(local.db.prepare("SELECT lesson_json FROM class_run_ops WHERE class_run_id=?").get(result.runId).lesson_json);
    assert.equal(pinned.version, REVIEW_OPS_VERSION, "the run keeps the first version");
    const r = await requester(local, token)("GET", `/admin/cohorts/${local.cohort}/classroom/runs/${result.runId}/setting-options`);
    assert.equal(r.status, 200, `setting-options ${r.status} ${r.json?.reason ?? ""}`);
    assert.equal(r.json.run_version, REVIEW_OPS_VERSION);
    const byVersion = Object.fromEntries(r.json.options.map((o) => [o.version, o]));
    assert.deepEqual(Object.keys(byVersion).sort(), [REVIEW_OPS_VERSION, REVIEW_OPS_SETTING_VERSION].sort());
    assert.equal(byVersion[REVIEW_OPS_VERSION].is_run_version, true);
    assert.equal(byVersion[REVIEW_OPS_SETTING_VERSION].is_run_version, false);
    assert.equal(byVersion[REVIEW_OPS_SETTING_VERSION].selectable, true, `second version reason: ${byVersion[REVIEW_OPS_SETTING_VERSION].reason}`);
  } finally { local.close(); }
});

await t("negative: without the bindings env the same picker read answers 503 lesson_bindings_not_enforced", async () => {
  const local = await freshOps({ ownership: "strict" });
  try {
    local.env.HPS_LESSON_BINDINGS = undefined;
    const { token } = await mintReviewOpsIssuer(workerDir, issuerArgs(local.cohort, local.profile), TEST_SECRET);
    const result = await setupReviewRun({ request: requester(local, token), cohort: local.cohort, profile: local.profile, flags: await opsFlags(workerDir), student: "review-student-1" });
    const r = await requester(local, token)("GET", `/admin/cohorts/${local.cohort}/classroom/runs/${result.runId}/setting-options`);
    assert.equal(r.status, 503);
    assert.equal(r.json?.reason, "lesson_bindings_not_enforced");
  } finally { local.close(); }
});

// #5383 — the help list and the answer form (hypeproof-chalk#171) need one open help request in the review run.
await t("help request: one open request from the first seat; the instructor opens it and saves an answer", async () => {
  const local = await freshOps({ ownership: "strict" });
  try {
    const { token } = await mintReviewOpsIssuer(workerDir, issuerArgs(local.cohort, local.profile), TEST_SECRET);
    const ask = requester(local, token);
    const result = await setupReviewRun({ request: ask, cohort: local.cohort, profile: local.profile, flags: await opsFlags(workerDir), student: "review-student-1" });
    assert.equal(result.helpRequests, 1);
    assert.equal(result.help.state, "OK");
    assert.ok(!/eyJ[A-Za-z0-9_-]{8,}/.test(JSON.stringify(result)), "the result carries no token");
    const shares = `/admin/cohorts/${local.cohort}/classroom/shares`;
    const open = await ask("GET", `${shares}?session_id=${encodeURIComponent(result.runId)}&kind=help&status=open`);
    assert.equal(open.status, 200);
    assert.equal(open.json.shares.length, 1, "exactly one open help request");
    const item = open.json.shares[0];
    assert.equal(item.student_id, REVIEW_SEATS[0].student_id);
    assert.equal(item.kind, "help");
    const one = await ask("GET", `${shares}/${item.id}`);
    assert.equal(one.status, 200);
    assert.equal(one.json.content?.question, REVIEW_HELP_QUESTION);
    const saved = await ask("PUT", `${shares}/${item.id}`, { expected_revision: one.json.revision, status: "answered", feedback: "검수용 합성 답변", next_action: "검수용 합성 다음 할 일" });
    assert.equal(saved.status, 200, `answer save ${saved.status} ${saved.json?.reason ?? ""}`);
    const after = await ask("GET", `${shares}?session_id=${encodeURIComponent(result.runId)}&kind=help&status=open`);
    assert.equal(after.json.shares.length, 0, "an answered request leaves the open list");
    const status = await ask("GET", `/admin/cohorts/${local.cohort}/classroom/runs/${result.runId}/status`);
    const seat1 = status.json.seats.find((s) => s.seat_id === REVIEW_SEATS[0].seat_id), seat2 = status.json.seats.find((s) => s.seat_id === REVIEW_SEATS[1].seat_id);
    assert.equal(seat1.connection?.state, "active", "the first seat is connected from the synthetic device");
    assert.equal(seat2.connection, null, "the second seat is left unconnected");
  } finally { local.close(); }
});

await t("negative: the Service refuses a help request from a seat without a connection (not_connected)", async () => {
  const local = await freshOps({ ownership: "strict" });
  try {
    const { token } = await mintReviewOpsIssuer(workerDir, issuerArgs(local.cohort, local.profile), TEST_SECRET);
    const ask = requester(local, token);
    const result = await setupReviewRun({ request: ask, cohort: local.cohort, profile: local.profile, flags: await opsFlags(workerDir), student: "review-student-1" });
    const learner = await ask("POST", `/admin/cohorts/${local.cohort}/authoring/${REVIEW_OPS_COURSE}/versions/${REVIEW_OPS_VERSION}/participants`, { user: REVIEW_SEATS[1].student_id, hours: 1 });
    assert.equal(learner.status, 200);
    const refused = await ask("POST", "/v1/classroom/shares", { id: "review-negative-0001", recipient_id: "review-instructor", kind: "help", consent: true, duration_minutes: 60, content: { question: REVIEW_HELP_QUESTION } }, learner.json.token);
    assert.equal(refused.status, 403);
    assert.equal(refused.json?.reason, "not_connected");
    const open = await ask("GET", `/admin/cohorts/${local.cohort}/classroom/shares?session_id=${encodeURIComponent(result.runId)}&kind=help&status=open`);
    assert.equal(open.json.shares.length, 1, "only the seeded request is open");
  } finally { local.close(); }
});

// #5392 — review-pr.sh's default run. The tests above use the classroom fixture (an adult profile in another cohort), so
// they never met the default review profile, a minor one, where the Service turns sharing off. This builds the same
// fresh store review-pr.sh starts from (no roster, no session) with the cohort and profile it resolves by default
// (#5394: the neutral kids template from scripts/review-pr-profiles.mjs).
const serviceProfile = (role) => spawnSync(process.execPath, ["--import", "@hypeproof/service-testkit/test/harness/loader.mjs", "--experimental-strip-types", "--no-warnings",
  join(dirname(dirname(fileURLToPath(import.meta.url))), "service-profile.mjs"), role], { cwd: join(dirname(fileURLToPath(import.meta.url)), "../.."), encoding: "utf8" }).stdout.trim();
async function reviewStore(cohort, profile) {
  const db = new DatabaseSync(":memory:"); db.exec("PRAGMA foreign_keys=ON"); db.exec(readFileSync(join(workerDir, "schema.sql"), "utf8"));
  for (const m of await classroomMigrations(workerDir)) db.exec(readFileSync(m, "utf8"));
  const env = createMockEnv({ withSession: false, withRoster: false, environment: "dev", env: { HPS_DB: sqliteBinding(db), HPS_CLASSROOM_OPS: "enabled", HPS_LESSON_BINDINGS: "enforce" } });
  const app = await bootApp(), { token } = await mintReviewOpsIssuer(workerDir, issuerArgs(cohort, profile), TEST_SECRET);
  return { db, token, ask: requester({ app, env }, token) };
}

await t("kids review role: the run is set up, the help seed is SKIPPED (minor_profile) and the seats stay untouched", async () => {
  const kids = await reviewProfile(workerDir, "kids"), cohort = kids.session.cohort_id, profile = kids.id;
  assert.ok(cohort && profile, "the kids role's cohort and profile resolve");
  const { db, ask } = await reviewStore(cohort, profile);
  try {
    const helpSharing = await helpSharingAllowed(workerDir, profile);
    assert.deepEqual(helpSharing, { allowed: false, reason: "minor_profile" });
    const result = await setupReviewRun({ request: ask, cohort, profile, flags: await opsFlags(workerDir), student: "review-student-1", helpSharing });
    assert.equal(result.seats, REVIEW_SEATS.length, "the run the other ops surfaces need is configured");
    assert.deepEqual(result.help, { state: "SKIPPED", reason: "minor_profile", requests: 0 });
    assert.match(summaryLine(result), /; help seed: SKIPPED \(minor_profile: .*--profile.*\)\.$/);
    const status = await ask("GET", `/admin/cohorts/${cohort}/classroom/runs/${result.runId}/status`);
    for (const s of status.json.seats) { assert.equal(s.connection, null, `${s.seat_id} not connected`); assert.equal(s.token, null, `${s.seat_id} no learner token`); }
    // #5395 docs: the lesson setting picker works on the kids role too.
    const picker = await ask("GET", `/admin/cohorts/${cohort}/classroom/runs/${result.runId}/setting-options`);
    assert.equal(picker.status, 200, `setting-options ${picker.status} ${picker.json?.reason ?? ""}`);
    assert.equal(picker.json.options.filter((o) => o.selectable).length, 2, "both lesson versions are selectable");
    // Since testkit 0.1.17 a children's template seats no learner in its own cohort: the instructor's learner token
    // request is refused, which is why this role reviews instructor surfaces only (docs table).
    const learner = await ask("POST", `/admin/cohorts/${cohort}/authoring/${REVIEW_OPS_COURSE}/versions/${REVIEW_OPS_VERSION}/participants`, { user: REVIEW_SEATS[0].student_id, hours: 1 });
    assert.equal(learner.status, 403);
    assert.equal(learner.json?.reason, "template_not_reviewed");
    // The help pre-check follows the Service: a learner token of this profile, signed directly, is refused sharing too.
    const { issue } = await import("@hypeproof/service-testkit/src/lib/tokens.ts");
    const { token: direct } = await issue({ u: REVIEW_SEATS[0].student_id, c: cohort, p: profile }, 1, TEST_SECRET);
    const refused = await ask("POST", "/v1/classroom/shares", { id: "review-negative-0002", recipient_id: "review-instructor", kind: "help", consent: true, duration_minutes: 60, content: { question: REVIEW_HELP_QUESTION } }, direct);
    assert.equal(refused.status, 403, "the Service refuses sharing for this profile");
  } finally { db.close(); }
});

await t("help seed failure: the run is still set up and the summary says FAILED with the step and status", async () => {
  const local = await freshOps({ ownership: "strict" });
  try {
    const { token } = await mintReviewOpsIssuer(workerDir, issuerArgs(local.cohort, local.profile), TEST_SECRET);
    const real = requester(local, token);
    const ask = async (method, path, body, bearer) => (method === "POST" && path === "/v1/classroom/shares" ? { status: 403, json: { error: "refused " + token } } : real(method, path, body, bearer));
    const result = await setupReviewRun({ request: ask, cohort: local.cohort, profile: local.profile, flags: await opsFlags(workerDir), student: "review-student-1" });
    assert.equal(result.seats, REVIEW_SEATS.length);
    assert.deepEqual(result.help, { state: "FAILED", reason: "help request failed: HTTP 403", requests: 0 });
    const line = summaryLine(result);
    assert.match(line, /; help seed: FAILED \(help request failed: HTTP 403\)\.$/);
    assert.ok(!line.includes(token), "the summary carries no token or Service body");
  } finally { local.close(); }
});

await t("helpSharingAllowed: the fixture's adult profile may share, the default kids profile may not", async () => {
  const local = await freshOps();
  try { assert.deepEqual(await helpSharingAllowed(workerDir, local.profile), { allowed: true }); } finally { local.close(); }
  assert.equal((await helpSharingAllowed(workerDir, serviceProfile("kids-lower"))).allowed, false);
});

// #5394 — the review shows its cohort and profile on screen and in the log, so the default must name no customer.
const customerNames = (lines) => {
  const dir = mkdtempSync(join(tmpdir(), "review-ids-")), file = join(dir, "ids.txt");
  writeFileSync(file, lines.join("\n"));
  const r = spawnSync("python3", [join(dirname(dirname(fileURLToPath(import.meta.url))), "check-customer-names.py"), file], { encoding: "utf8" });
  rmSync(dir, { recursive: true, force: true });
  return r.status;
};

await t("review profile kids: one neutral execution template with the traits of the earlier customer kids profile", async () => {
  const kids = await reviewProfile(workerDir, "kids"), { getProfile } = await import("@hypeproof/service-testkit/src/profiles/index.ts");
  const old = getProfile(serviceProfile("kids-lower"));
  assert.equal(kids.execution_template, true);
  assert.ok(!kids.synthetic);
  for (const k of [(p) => p.game?.template_tier, (p) => p.coach_runtime, (p) => p.minor_cohort, (p) => !!p.session?.requires_open_session, (p) => p.audience?.age_range?.[1] <= 10])
    assert.equal(k(kids), k(old), "same trait as the earlier default");
  assert.equal(await helpSharingAllowed(workerDir, kids.id).then((x) => x.allowed), false, "still a minor profile: the help seed is skipped as before");
  await assert.rejects(reviewProfile(workerDir, "unknown-role"), /unknown review role/);
});

await t("review profile kids: its IDs and name pass the customer-name check; the earlier customer kids profile fails it (control)", async () => {
  const kids = await reviewProfile(workerDir, "kids"), { getProfile } = await import("@hypeproof/service-testkit/src/profiles/index.ts");
  assert.equal(customerNames([kids.id, kids.session.cohort_id, kids.display_name ?? ""]), 0, "no customer name in the review IDs");
  const old = getProfile(serviceProfile("kids-lower"));
  assert.equal(customerNames([old.id, old.session.cohort_id]), 1, "the check does flag the earlier customer-derived IDs");
});

// #5395 — `--profile adult`: a neutral adult template where sharing and the help request flow are on.
await t("review profile adult: one neutral adult template; its IDs and name pass the customer-name check", async () => {
  const adult = await reviewProfile(workerDir, "adult");
  assert.equal(adult.execution_template, true);
  assert.ok(!adult.synthetic && !adult.session?.requires_open_session);
  assert.deepEqual(await helpSharingAllowed(workerDir, adult.id), { allowed: true });
  assert.equal(customerNames([adult.id, adult.session.cohort_id, adult.display_name ?? ""]), 0);
});

await t("default review role adult: --ops on a fresh store seeds the help request, which the instructor opens and answers", async () => {
  const adult = await reviewProfile(workerDir, "adult"), cohort = adult.session.cohort_id, profile = adult.id;
  const { db, ask } = await reviewStore(cohort, profile);
  try {
    const result = await setupReviewRun({ request: ask, cohort, profile, flags: await opsFlags(workerDir), student: "review-student-1", helpSharing: await helpSharingAllowed(workerDir, profile) });
    assert.deepEqual(result.help, { state: "OK", requests: 1 });
    assert.match(summaryLine(result), /; help seed: OK \(1 open help request\)\.$/);
    const shares = `/admin/cohorts/${cohort}/classroom/shares`;
    const open = await ask("GET", `${shares}?session_id=${encodeURIComponent(result.runId)}&kind=help&status=open`);
    assert.equal(open.json.shares.length, 1);
    const one = await ask("GET", `${shares}/${open.json.shares[0].id}`);
    assert.equal(one.json.content?.question, REVIEW_HELP_QUESTION);
    const saved = await ask("PUT", `${shares}/${one.json.id}`, { expected_revision: one.json.revision, status: "answered", feedback: "검수용 합성 답변", next_action: "검수용 합성 다음 할 일" });
    assert.equal(saved.status, 200);
  } finally { db.close(); }
});

await t("negative: an instructor without ops scopes cannot configure the run", async () => {
  const local = await freshOps({ ownership: "strict" });
  try {
    const { issueIssuer } = await import("@hypeproof/service-testkit/src/lib/tokens.ts");
    const { token } = await issueIssuer({ issuer: "review-instructor", scopes: [{ cohort: local.cohort, profiles: [local.profile], max_hours: 4, can_start_session: true, max_session_hours: 3 }] }, 24, TEST_SECRET);
    await assert.rejects(setupReviewRun({ request: requester(local, token), cohort: local.cohort, profile: local.profile, flags: await opsFlags(workerDir), student: "review-student-1" }),
      /class run configure failed: HTTP 403/);
  } finally { local.close(); }
});

await t("negative: with classroom ops off in the Service the run is not configured", async () => {
  const local = await freshOps({ enabled: false, ownership: "strict" });
  try {
    const { token } = await mintReviewOpsIssuer(workerDir, issuerArgs(local.cohort, local.profile), TEST_SECRET);
    await assert.rejects(setupReviewRun({ request: requester(local, token), cohort: local.cohort, profile: local.profile, flags: await opsFlags(workerDir), student: "review-student-1" }),
      /class run configure failed: HTTP 4\d\d/);
  } finally { local.close(); }
});

await t("negative: a failed step names the step and status, never the Service body or token", async () => {
  const token = "synthetic-token-value-0000000000";
  const request = async () => ({ status: 409, json: { error: "body text " + token, reason: "not_in_roster" } });
  await assert.rejects(setupReviewRun({ request, cohort: "c", profile: "p", flags: {}, student: "s" }), (e) => {
    assert.equal(e.message, "session open failed: HTTP 409 (not_in_roster)");
    return true;
  });
});

await t("negative: only http on a loopback host is accepted as the Service base URL", () => {
  assert.equal(assertLocalBase("http://127.0.0.1:8787"), "http://127.0.0.1:8787");
  assert.equal(assertLocalBase("http://localhost:8787/"), "http://localhost:8787");
  for (const bad of ["https://api.hypeproof-ai.xyz", "https://127.0.0.1:8787", "http://example.com:8787", "http://user:pw@127.0.0.1:8787", "not a url"]) {
    assert.throws(() => assertLocalBase(bad), /local Service only|does not parse/, bad);
  }
});

console.log("\n=== entry point through a symlinked path (#5378) ===");

// review-pr.sh runs these helpers from the review worktree. Under a symlinked directory (macOS /var is
// /private/var) the old `import.meta.url === pathToFileURL(argv[1])` check was false, so each helper
// exited 0 and did nothing. Run the real scripts through a symlink and check that they do their work.
const scriptsDir = dirname(dirname(fileURLToPath(import.meta.url)));
const linkDir = join(mkdtempSync(join(tmpdir(), "review-pr-ops-link-")), "scripts");
symlinkSync(scriptsDir, linkDir, "dir");
const loader = join(workerDir, "test/harness/loader.mjs");
const runScript = (script, args, env = {}) => spawnSync(process.execPath,
  ["--import", pathToFileURL(loader).href, "--experimental-strip-types", "--no-warnings", join(linkDir, script), ...args],
  { encoding: "utf8", env: { ...process.env, ...env } });

await t("symlink: the link really differs from the real path (guards this group against a no-op setup)", () => {
  assert.notEqual(join(linkDir, "review-pr-ops.mjs"), realpathSync(join(linkDir, "review-pr-ops.mjs")));
});
await t("symlink: isMainModule matches the module through a symlink, a real path, and refuses others", () => {
  const url = pathToFileURL(join(scriptsDir, "review-pr-ops.mjs")).href;
  assert.equal(isMainModule(url, join(linkDir, "review-pr-ops.mjs")), true);
  assert.equal(isMainModule(url, join(scriptsDir, "review-pr-ops.mjs")), true);
  assert.equal(isMainModule(url, join(scriptsDir, "review-pr-ops-issuer.mjs")), false);
  assert.equal(isMainModule(url, undefined), false);
});
await t("symlink: review-pr-ops.mjs migrations prints the migration files", async () => {
  const r = runScript("review-pr-ops.mjs", ["migrations", workerDir]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split("\n"), await classroomMigrations(workerDir));
});
await t("symlink: review-pr-ops-issuer.mjs prints the token JSON with ops scopes", async () => {
  const r = runScript("review-pr-ops-issuer.mjs", [workerDir, ...issuerArgs("c-1", "p-1")], { HPS_SIGNING_SECRET: TEST_SECRET });
  assert.equal(r.status, 0, "issuer exit status");
  const out = JSON.parse(r.stdout);
  assert.equal(typeof out.token, "string");
  assert.ok(out.token.length > 0, "token present");
  assert.deepEqual(out.scopes[0].ops, await reviewOpsCapabilities(workerDir));
});
rmSync(dirname(linkDir), { recursive: true, force: true });

console.log("\n=== class opening (#5499) ===");

const { verify } = await import("@hypeproof/service-testkit/src/lib/tokens.ts");
const { classSeatLesson } = await import("@hypeproof/service-testkit/src/lib/class-openings.ts");
const DAY = 86_400_000;
const classBody = (profile, endsInMs) => ({
  template: profile, course_id: "review-own-course", version: "m2026.12.30-1", name: "검수용 반",
  operation_id: "review-open-0001", starts_at: new Date(Date.now()).toISOString(), ends_at: new Date(Date.now() + endsInMs).toISOString(),
});

await t("class opening: without the option the signed token has no can_open_classes claim, and opening a class is 403", async () => {
  const local = await freshOps({ ownership: "strict" });
  try {
    const out = await mintReviewOpsIssuer(workerDir, issuerArgs(local.cohort, local.profile), TEST_SECRET);
    const p = await verify(out.token, TEST_SECRET);
    assert.equal(p.can_open_classes, undefined);
    assert.equal(p.can_open_classes_until, undefined);
    assert.equal(out.can_open_classes, undefined);
    const r = await requester(local, out.token)("POST", "/admin/issuers/classes", classBody(local.profile, DAY / 2));
    assert.equal(r.status, 403);
    assert.match(r.json?.error ?? "", /not permitted to open classes/);
  } finally { local.close(); }
});

await t("class opening: with --can-open-classes-days 2 the signed token carries the grant inside its own life", async () => {
  const before = Date.now();
  const out = await mintReviewOpsIssuer(workerDir, [...issuerArgs("c-1", "p-1"), "--can-open-classes-days", "2"], TEST_SECRET);
  const p = await verify(out.token, TEST_SECRET);
  assert.equal(p.can_open_classes, true);
  const until = Date.parse(p.can_open_classes_until);
  assert.ok(until >= Math.floor(before / 1000) * 1000 + 2 * DAY && until <= Date.now() + 2 * DAY, "end date is two days from now");
  assert.ok(until <= p.exp * 1000, "end date is not after the token expiry");
  assert.equal(out.exp_days, 2, "the token lives as long as the grant");
  assert.equal(out.can_open_classes_until, p.can_open_classes_until, "the JSON reports the signed end date");
});

await t("class opening: a class ending after the grant is refused with ends_after_permission (the Dev refusal text)", async () => {
  const local = await freshOps({ ownership: "strict" });
  try {
    const { token } = await mintReviewOpsIssuer(workerDir, [...issuerArgs(local.cohort, local.profile), "--can-open-classes-days", "1"], TEST_SECRET);
    const r = await requester(local, token)("POST", "/admin/issuers/classes", classBody(local.profile, 2 * DAY));
    assert.equal(r.status, 403, JSON.stringify(r.json));
    assert.equal(r.json?.reason, "ends_after_permission");
  } finally { local.close(); }
});

await t("class opening: the grant rules match the Service admin route, and bad day counts are refused", () => {
  const now = Date.now();
  assert.throws(() => classOpeningGrant(3, 24, now), /after the token expires/);
  assert.throws(() => classOpeningGrant(0, 24, now), /in the future/);
  assert.equal(classOpeningGrant(1, 24, now).can_open_classes_until, new Date(Math.floor(now / 1000) * 1000 + DAY).toISOString());
  for (const bad of ["0", "91", "x"]) assert.throws(() => parseIssuerArgs(["--instructor", "x", "--cohorts", "c", "--profiles", "p", "--can-open-classes-days", bad]), /1\.\.90/, bad);
});

await t("ended class seed: only ends_at of the named open class changes, and the Service then answers opening_expired", async () => {
  const local = await freshOps({ ownership: "strict" });
  try {
    const now = Date.now();
    const row = (id, starts, revoked) => [id, local.cohort, local.profile, "review-own-course", "m2026.12.30-1", "review-instructor", "op-" + id, "i:hash", starts, now + DAY, revoked, new Date(now).toISOString()];
    local.db.exec("PRAGMA foreign_keys=OFF");
    const ins = local.db.prepare("INSERT INTO authoring_openings (class_cohort,template_cohort,profile_id,course_id,version,owner_id,operation_id,request_hash,starts_at,ends_at,revoked,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)");
    ins.run(...row("class-2026-12-30-aa01", now - 3_600_000, 0));
    ins.run(...row("class-2026-12-30-aa02", now - 3_600_000, 0));
    ins.run(...row("class-2026-12-30-aa03", now - 3_600_000, 1));
    ins.run(...row("class-2026-12-30-aa04", now + 3_600_000, 0));
    local.db.exec("PRAGMA foreign_keys=ON");
    const read = () => Object.fromEntries(local.db.prepare("SELECT * FROM authoring_openings ORDER BY class_cohort").all().map((r) => [r.class_cohort, { ...r }]));
    assert.equal((await classSeatLesson(local.env, "class-2026-12-30-aa01", local.profile, now)).reason === "opening_expired", false, "control: open before the seed");
    const before = read();
    const sqlNow = Date.now();
    assert.equal(local.db.prepare(endClassSql("class-2026-12-30-aa01", sqlNow)).all().length, 1);
    for (const id of ["class-2026-12-30-aa03", "class-2026-12-30-aa04"]) assert.equal(local.db.prepare(endClassSql(id, sqlNow)).all().length, 0, `${id} left alone`);
    const after = read();
    assert.deepEqual(Object.keys(after), Object.keys(before));
    for (const [id, r] of Object.entries(after)) {
      const { ends_at: endA, ...restA } = r, { ends_at: endB, ...restB } = before[id];
      assert.deepEqual(restA, restB, `${id}: only ends_at may change`);
      assert.equal(endA, id === "class-2026-12-30-aa01" ? sqlNow - 1000 : endB, `${id} ends_at`);
    }
    const seat = await classSeatLesson(local.env, "class-2026-12-30-aa01", local.profile, Date.now());
    assert.equal(seat.reason, "opening_expired");
    assert.equal(seat.status, 403);
    assert.notEqual((await classSeatLesson(local.env, "class-2026-12-30-aa02", local.profile, Date.now())).reason, "opening_expired", "the other class stays open");
  } finally { local.close(); }
});

await t("ended class seed: the SQL takes only a class id, and the count reads wrangler JSON", () => {
  for (const bad of ["", "x", "class-", "class-a'; DROP TABLE x;--", "cohort-1"]) assert.throws(() => endClassSql(bad, Date.now()), /not a class id/, bad);
  assert.match(endClassSql("class-2026-12-30-ab12", 5000), /^UPDATE authoring_openings SET ends_at=4000 WHERE class_cohort='class-2026-12-30-ab12' AND revoked=0 AND starts_at<4000 RETURNING class_cohort$/);
  assert.equal(endedClassCount('noise\n[{"results":[{"class_cohort":"x"}],"success":true}]'), 1);
  assert.equal(endedClassCount('[{"results":[],"success":true}]'), 0);
  assert.throws(() => endedClassCount('[{"results":[],"success":false}]'), /failed/);
});

rmSync(tmp, { recursive: true, force: true });
rmSync(ledgerTmp, { recursive: true, force: true });
if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log(`\n${n} review-pr --ops checks passed`);
process.exit(0);
