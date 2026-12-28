// #5355 — runs scripts/test/review-pr-ops.test.mjs (review-pr.sh --ops helpers against the real Service
// routes, in process) under the Service testkit loader. It lives in the smoke chain because the smoke
// shards are the CI lane that installs the pinned testkit at the repository root.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const run = spawnSync(process.execPath, [
  "--import", "@hypeproof/service-testkit/test/harness/loader.mjs",
  "--experimental-strip-types", "--no-warnings",
  join(root, "scripts/test/review-pr-ops.test.mjs"),
], { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
process.stdout.write(run.stdout ?? "");
process.stderr.write(run.stderr ?? "");
if (run.error || run.status !== 0) {
  console.error(`review-pr-ops: test exited ${run.status ?? run.error?.message}`);
  process.exit(1);
}
