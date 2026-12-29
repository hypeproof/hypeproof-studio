// review-pr.sh --ops (#5355): prepare a local class run that instructor ops surfaces can work against.
//
//   node --import <worker-dir>/test/harness/loader.mjs --experimental-strip-types scripts/review-pr-ops.mjs \
//     migrations <worker-dir>
//       prints the classroom migration files the Service test harness applies after schema.sql, one per line
//   node … scripts/review-pr-ops.mjs setup <worker-dir> <base-url> <issuer-token-file> <cohort> <profile> <student-token-out>
//       opens the class session, adds two synthetic seats to the roster, freezes a two-step synthetic lesson,
//       configures the run with every ops flag, then freezes a second version for lesson settings and leaves one
//       open synthetic help request from the first seat; prints one line
//
// Local only: a base URL that is not http on a loopback host is refused before any request. Token values
// are read from and written to files; they are never printed, and Service error bodies are not echoed.
import { readFileSync, writeFileSync, chmodSync, existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { isMainModule } from "./review-pr-main.mjs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

export const REVIEW_SEATS = [
  { seat_id: "review-seat-1", student_id: "synthetic-review-seat-1" },
  { seat_id: "review-seat-2", student_id: "synthetic-review-seat-2" },
];
export const REVIEW_OPS_COURSE = "review-ops-lesson";
export const REVIEW_OPS_VERSION = "m2026.12.28-1";
// A second frozen version of the same course, so the lesson setting picker has a version to switch to (#5380).
export const REVIEW_OPS_SETTING_VERSION = "m2026.12.28-2";
// One open help request for the help list and answer form (#5383). The first seat connects from a synthetic device,
// because the Service accepts a help request only from a learner whose seat has an active connection.
export const REVIEW_HELP_DEVICE = { app_instance_id: "review-instance-0001", boot_id: "review-boot-0000-0001", protocol: 1, app_version: "0.0.0-review", capabilities: ["observe"] };
export const REVIEW_HELP_QUESTION = "검수용 합성 도움 요청입니다.";

const LOOPBACK = ["127.0.0.1", "localhost", "[::1]"];

export function assertLocalBase(baseUrl) {
  let u;
  try { u = new URL(baseUrl); } catch { throw new Error("base URL does not parse"); }
  if (u.protocol !== "http:" || !LOOPBACK.includes(u.hostname) || u.username || u.password) {
    throw new Error("review-pr-ops talks to a local Service only (http on a loopback host)");
  }
  return u.origin;
}

export async function classroomMigrations(workerDir) {
  const { CLASSROOM_MIGRATIONS_AFTER_SCHEMA } = await import(pathToFileURL(join(workerDir, "test/harness/classroom-ops.mjs")).href);
  if (!Array.isArray(CLASSROOM_MIGRATIONS_AFTER_SCHEMA) || CLASSROOM_MIGRATIONS_AFTER_SCHEMA.length === 0) {
    throw new Error("the Service package lists no classroom migrations");
  }
  return CLASSROOM_MIGRATIONS_AFTER_SCHEMA.map((m) => {
    const file = join(workerDir, "migrations", `${m}.sql`);
    if (!existsSync(file)) throw new Error(`classroom migration missing from the Service package: ${m}`);
    return file;
  });
}

export async function opsFlags(workerDir) {
  const { OPS_FLAGS } = await import(pathToFileURL(join(workerDir, "src/lib/classroom-ops.ts")).href);
  return Object.fromEntries(OPS_FLAGS.map((f) => [f, true]));
}

function lessonDesign(revision = 1) {
  const mark = revision > 1 ? ` ${revision}` : "";
  const step = (id, title) => ({ id, title, instructions: `검수용 합성 단계${mark}\n제출 증거: ${id}.md`, hint: "", acceptance: "검수용 합성 기준" });
  return {
    schema: "hps-session-design/1", title: `검수용 합성 수업${mark}`, audience: "검수용 합성 사용자", duration_minutes: 60,
    objective: "강사 운영 화면 검수", prerequisites: "없음", starter: "연습 폴더",
    steps: [step("intro", "시작"), step("build", "만들기")],
  };
}

/**
 * `request(method, path, body, bearer)` returns `{ status, json }`. `bearer` undefined = the instructor token, null = no
 * Authorization header, a string = that token. The caller supplies it, so tests can pass the Service app in process and
 * the CLI passes fetch against the checked local base URL.
 */
export async function setupReviewRun({ request, cohort, profile, flags, student, studentTokenOut }) {
  const step = async (label, method, path, body, ok = [200, 201], bearer) => {
    const r = await request(method, path, body, bearer);
    if (!ok.includes(r.status)) {
      const reason = r.json && typeof r.json.reason === "string" ? ` (${r.json.reason})` : "";
      throw new Error(`${label} failed: HTTP ${r.status}${reason}`);
    }
    return r.json ?? {};
  };
  const opened = await step("session open", "POST", `/admin/cohorts/${cohort}/session/open`,
    { profile_id: profile, user: student, token_hours: 3, session_hours: 3 });
  const runId = opened.session?.session_id;
  if (typeof runId !== "string" || !runId) throw new Error("session open returned no session id");
  if (studentTokenOut && typeof opened.token === "string" && opened.token) {
    writeFileSync(studentTokenOut, opened.token, { mode: 0o600 });
    chmodSync(studentTokenOut, 0o600);
  }
  await step("roster append", "POST", `/admin/cohorts/${cohort}/roster/append`, { users: REVIEW_SEATS.map((s) => s.student_id) });
  const authoring = `/admin/cohorts/${cohort}/authoring/${REVIEW_OPS_COURSE}`;
  await step("lesson draft", "PUT", authoring, { profile_id: profile, request_id: randomUUID(), expected_revision: 0, content: lessonDesign() });
  await step("lesson freeze", "PUT", `${authoring}/versions/${REVIEW_OPS_VERSION}`, { expected_revision: 1 });
  const run = await step("class run configure", "PUT", `/admin/cohorts/${cohort}/classroom/runs/${runId}`, {
    expected_roster_revision: 0, seats: REVIEW_SEATS, flags, lesson: { course_id: REVIEW_OPS_COURSE, version: REVIEW_OPS_VERSION },
  });
  // The run keeps REVIEW_OPS_VERSION; the second version is only something a lesson setting can point to.
  await step("lesson draft 2", "PUT", authoring, { profile_id: profile, request_id: randomUUID(), expected_revision: 1, content: lessonDesign(2) });
  await step("lesson freeze 2", "PUT", `${authoring}/versions/${REVIEW_OPS_SETTING_VERSION}`, { expected_revision: 2 });
  const help = await seedHelpRequest({ step, cohort, runId, version: REVIEW_OPS_VERSION });
  return { runId, seats: run.seats, flags: run.flags, versions: [REVIEW_OPS_VERSION, REVIEW_OPS_SETTING_VERSION], helpRequests: help.length };
}

/**
 * The first seat pairs and connects from REVIEW_HELP_DEVICE, gets a lesson-bound learner token, and sends one help request
 * to the reviewing instructor. That learner token stays in memory for this one request: it is never printed or stored.
 */
async function seedHelpRequest({ step, cohort, runId, version }) {
  const base = `/admin/cohorts/${cohort}/classroom/runs/${runId}`;
  const status = await step("help seat status", "GET", base + "/status");
  const instructor = status.viewer, rosterRevision = status.run?.roster_revision;
  if (typeof instructor !== "string" || !instructor || !Number.isInteger(rosterRevision)) throw new Error("help seat status returned no instructor or roster revision");
  const seat = REVIEW_SEATS[0];
  const pairing = await step("help seat pairing", "POST", base + "/pairings", { seat_id: seat.seat_id, roster_revision: rosterRevision });
  await step("help seat connect", "POST", "/v1/classroom/ops/connect", { ticket: pairing.ticket, ...REVIEW_HELP_DEVICE }, [200, 201], null);
  const learner = await step("help learner token", "POST", `/admin/cohorts/${cohort}/authoring/${REVIEW_OPS_COURSE}/versions/${version}/participants`, { user: seat.student_id, hours: 3 });
  if (typeof learner.token !== "string" || !learner.token) throw new Error("help learner token was not issued");
  const share = await step("help request", "POST", "/v1/classroom/shares", {
    id: randomUUID(), recipient_id: instructor, kind: "help", consent: true, duration_minutes: 180, content: { question: REVIEW_HELP_QUESTION },
  }, [200, 201], learner.token);
  return [share.id ?? share.share?.id ?? "sent"];
}

export function summaryLine(result) {
  return `Ops: class run ${result.runId} configured (${result.seats} synthetic seats, ${result.helpRequests ?? 0} open help request); ops scopes active.`;
}

async function main(argv) {
  const [cmd, workerDir, ...rest] = argv;
  if (cmd === "migrations" && workerDir) {
    for (const f of await classroomMigrations(workerDir)) console.log(f);
    return;
  }
  if (cmd === "setup" && workerDir && rest.length === 5) {
    const [baseUrl, tokenFile, cohort, profile, studentTokenOut] = rest;
    const origin = assertLocalBase(baseUrl);
    const token = readFileSync(tokenFile, "utf8").trim();
    if (!token) throw new Error("issuer token file is empty");
    const request = async (method, path, body, bearer) => {
      const as = bearer === undefined ? token : bearer;
      const r = await fetch(origin + path, {
        method, headers: { ...(as ? { authorization: `Bearer ${as}` } : {}), "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      let json; try { json = await r.json(); } catch { json = undefined; }
      return { status: r.status, json };
    };
    const result = await setupReviewRun({
      request, cohort, profile, flags: await opsFlags(workerDir),
      student: `review-student-${process.ppid}`, studentTokenOut,
    });
    console.log(summaryLine(result));
    return;
  }
  throw new Error("usage: review-pr-ops.mjs migrations <worker-dir> | setup <worker-dir> <base-url> <issuer-token-file> <cohort> <profile> <student-token-out>");
}

if (isMainModule(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => {
    process.stderr.write(`review-pr-ops: ${e?.message ?? e}\n`);
    process.exit(1);
  });
}
