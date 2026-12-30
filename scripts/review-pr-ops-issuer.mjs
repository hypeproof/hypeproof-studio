// review-pr.sh --ops (#5355): mint the local review instructor with classroom operations scopes.
//
//   HPS_SIGNING_SECRET=… node --import <worker-dir>/test/harness/loader.mjs --experimental-strip-types \
//     scripts/review-pr-ops-issuer.mjs <worker-dir> --instructor <id> --cohorts <c> --profiles <p> \
//     --max-hours <h> --days <d> [--can-start-session --max-session-hours <h>] [--can-open-classes-days <n>]
//
// --can-open-classes-days (review-pr.sh --instructor-can-open-classes, #5499): the token also carries
// can_open_classes: true and can_open_classes_until = now + n days, and lives at least n days. The Service admin route
// refuses an end date that is not in the future or that falls after the token expiry; classOpeningGrant checks both.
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
    canOpenClassesDays: argv.includes("--can-open-classes-days") ? parseInt(value("--can-open-classes-days"), 10) : null,
  };
  if (!args.cohorts.length || !args.profiles.length) throw new Error("--cohorts and --profiles each need at least one value");
  for (const [k, v] of [["--max-hours", args.maxHours], ["--days", args.days], ["--max-session-hours", args.maxSessionHours]]) {
    if (!Number.isInteger(v) || v <= 0) throw new Error(`${k} must be a positive integer`);
  }
  if (args.maxSessionHours > 24) throw new Error("--max-session-hours must be 1..24");
  if (args.canOpenClassesDays !== null && !(Number.isInteger(args.canOpenClassesDays) && args.canOpenClassesDays >= 1 && args.canOpenClassesDays <= MAX_CAN_OPEN_DAYS)) {
    throw new Error(`--can-open-classes-days must be 1..${MAX_CAN_OPEN_DAYS}`);
  }
  return args;
}

// The Service admin route's issuer lifetime cap (routes/admin.ts MAX_DAYS).
export const MAX_CAN_OPEN_DAYS = 90;

/**
 * The class-opening grant for a token that lives `tokenHours` from `now` (ms). The same two rules as the Service admin
 * route: the end date must be in the future, and it must not fall after the token expiry.
 */
export function classOpeningGrant(days, tokenHours, now) {
  // Whole seconds: the Service signs exp as floor(now / 1000) + hours * 3600, so an end date with this millisecond
  // part could fall up to one second after the token expiry.
  const untilMs = Math.floor(now / 1000) * 1000 + days * 86_400_000;
  if (!(untilMs > now)) throw new Error("can_open_classes_until must be in the future");
  if (untilMs > now + tokenHours * 3_600_000) throw new Error("can_open_classes_until is after the token expires");
  return { can_open_classes: true, can_open_classes_until: new Date(untilMs).toISOString() };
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
  const days = a.canOpenClassesDays === null ? a.days : Math.max(a.days, a.canOpenClassesDays);
  const grant = a.canOpenClassesDays === null ? {} : classOpeningGrant(a.canOpenClassesDays, days * 24, Date.now());
  const { token, jti } = await issueIssuer({ issuer: a.instructor, scopes, ...grant }, days * 24, secret);
  return { type: "issuer-token", instructor: a.instructor, scopes, ...grant, jti, exp_days: days, token };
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
