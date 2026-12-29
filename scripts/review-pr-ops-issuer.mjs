// review-pr.sh --ops (#5355): mint the local review instructor with classroom operations scopes.
//
//   HPS_SIGNING_SECRET=… node --import <worker-dir>/test/harness/loader.mjs --experimental-strip-types \
//     scripts/review-pr-ops-issuer.mjs <worker-dir> --instructor <id> --cohorts <c> --profiles <p> \
//     --max-hours <h> --days <d> [--can-start-session --max-session-hours <h>]
//
// Same arguments and the same JSON fields (`token`, `jti`, `scopes`) as the testkit issuer CLI, which has
// no ops option. The capabilities are the ones Studio's classroom e2e gives an instructor: the testkit
// fixture's OPS_ALL plus distribute and lesson_settings. Prints the JSON to stdout only; nothing else.
import { pathToFileURL } from "node:url";
import { isMainModule } from "./review-pr-main.mjs";
import { join } from "node:path";

export const EXTRA_REVIEW_OPS = ["distribute", "lesson_settings"];

export async function reviewOpsCapabilities(workerDir) {
  const { OPS_ALL } = await import(pathToFileURL(join(workerDir, "test/harness/classroom-ops.mjs")).href);
  const { OPS_CAPABILITIES } = await import(pathToFileURL(join(workerDir, "src/lib/classroom-ops.ts")).href);
  const caps = [...new Set([...OPS_ALL, ...EXTRA_REVIEW_OPS])];
  const unknown = caps.filter((c) => !OPS_CAPABILITIES.includes(c));
  if (unknown.length) throw new Error(`ops capabilities unknown to this Service package: ${unknown.join(", ")}`);
  return caps;
}

export function parseIssuerArgs(argv) {
  const value = (flag, fallback) => {
    const i = argv.indexOf(flag);
    if (i < 0 || !argv[i + 1]) {
      if (fallback === undefined) throw new Error(`missing ${flag}`);
      return fallback;
    }
    return argv[i + 1];
  };
  const list = (flag) => value(flag).split(",").map((s) => s.trim()).filter(Boolean);
  const args = {
    instructor: value("--instructor"),
    cohorts: list("--cohorts"),
    profiles: list("--profiles"),
    maxHours: parseInt(value("--max-hours", "4"), 10),
    days: parseInt(value("--days", "1"), 10),
    canStartSession: argv.includes("--can-start-session"),
    maxSessionHours: parseInt(value("--max-session-hours", "4"), 10),
  };
  if (!args.cohorts.length || !args.profiles.length) throw new Error("--cohorts and --profiles each need at least one value");
  for (const [k, v] of [["--max-hours", args.maxHours], ["--days", args.days], ["--max-session-hours", args.maxSessionHours]]) {
    if (!Number.isInteger(v) || v <= 0) throw new Error(`${k} must be a positive integer`);
  }
  if (args.maxSessionHours > 24) throw new Error("--max-session-hours must be 1..24");
  return args;
}

export async function mintReviewOpsIssuer(workerDir, argv, secret) {
  const a = parseIssuerArgs(argv);
  const ops = await reviewOpsCapabilities(workerDir);
  const { issueIssuer } = await import(pathToFileURL(join(workerDir, "src/lib/tokens.ts")).href);
  const scopes = a.cohorts.map((cohort) => ({
    cohort,
    profiles: a.profiles,
    max_hours: a.maxHours,
    ...(a.canStartSession ? { can_start_session: true, max_session_hours: a.maxSessionHours } : {}),
    ops,
  }));
  const { token, jti } = await issueIssuer({ issuer: a.instructor, scopes }, a.days * 24, secret);
  return { type: "issuer-token", instructor: a.instructor, scopes, jti, exp_days: a.days, token };
}

if (isMainModule(import.meta.url)) {
  const [workerDir, ...rest] = process.argv.slice(2);
  const secret = process.env.HPS_SIGNING_SECRET ?? "";
  try {
    if (!workerDir) throw new Error("usage: review-pr-ops-issuer.mjs <worker-dir> <issuer args…>");
    if (!secret) throw new Error("HPS_SIGNING_SECRET is not set");
    process.stdout.write(JSON.stringify(await mintReviewOpsIssuer(workerDir, rest, secret), null, 2) + "\n");
  } catch (e) {
    process.stderr.write(`review-pr-ops-issuer: ${e?.message ?? e}\n`);
    process.exit(1);
  }
}
