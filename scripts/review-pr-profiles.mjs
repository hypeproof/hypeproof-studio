// review-pr.sh (#5394): the Service profile and cohort a review runs on, chosen by what they are.
//
//   node --import <worker-dir>/test/harness/loader.mjs --experimental-strip-types --no-warnings \
//     scripts/review-pr-profiles.mjs <worker-dir> <role> <profile|cohort>
//       prints the profile ID or its cohort ID for the role, one line
//
// A review shows the cohort and profile on screen (cohort picker, course setting picker, status bar) and in the
// log, so every capture would carry them. Customer profiles name a customer. The Service also ships reviewed,
// institution-neutral execution templates (its test locks their no-customer-branding rule); a review runs on
// those. Each role must match exactly one template, so a new template that makes a role ambiguous fails here
// instead of silently changing what a review covers.
//
// This file is run from the checkout that holds review-pr.sh, with the PR worktree's pinned Service package as
// <worker-dir>, so a review of an older PR branch picks its profile the same way.
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { isMainModule } from "./review-pr-main.mjs";

const tier = (p) => p.game?.template_tier;

// `kids` mirrors the earlier default review profile: the lower-grade kids quest on the SDK runtime, minor, no
// open-session requirement.
export const REVIEW_ROLES = {
  kids: (p, minor) => tier(p) === "kids-quest" && minor && (p.audience?.age_range?.[1] ?? 99) <= 10,
};

export async function reviewProfile(workerDir, role) {
  const select = REVIEW_ROLES[role];
  if (!select) throw new Error(`unknown review role "${role}" (known: ${Object.keys(REVIEW_ROLES).join(", ")})`);
  const { listProfiles } = await import(pathToFileURL(join(workerDir, "src/profiles/index.ts")).href);
  const { isMinorCohort } = await import(pathToFileURL(join(workerDir, "src/lib/moderation.ts")).href);
  const found = listProfiles().filter((p) => p.execution_template === true && !p.synthetic
    && p.coach_runtime === "agent-sdk" && !p.session?.requires_open_session && select(p, isMinorCohort(p)));
  if (found.length !== 1) throw new Error(`review role "${role}": expected exactly one execution template, found ${found.length}`);
  return found[0];
}

if (isMainModule(import.meta.url)) {
  const [workerDir, role, what] = process.argv.slice(2);
  try {
    if (!workerDir || !role || !["profile", "cohort"].includes(what)) throw new Error("usage: review-pr-profiles.mjs <worker-dir> <role> <profile|cohort>");
    const p = await reviewProfile(workerDir, role);
    console.log(what === "profile" ? p.id : p.session.cohort_id);
  } catch (e) {
    process.stderr.write(`review-pr-profiles: ${e?.message ?? e}\n`);
    process.exit(1);
  }
}
