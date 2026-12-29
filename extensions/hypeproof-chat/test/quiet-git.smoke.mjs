// A Mac without Apple's developer tools: the coach's CLI must not open the window that offers to install git.
//
// Invariants:
//   1. Only macOS, only when the first git on PATH is Apple's placeholder, only while the developer tools are missing.
//   2. Then a git that ends with 127 is first on PATH; the rest of PATH and every other variable stay.
//   3. In every other case the environment is the very same object.
//   4. The coach's turn really uses it (source check).
//
// Run: node --experimental-strip-types test/quiet-git.smoke.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const { envWithQuietGit, gitWouldAskToInstall } = await import("../src/quietGit.ts");

const deps = (over = {}) => ({ platform: "darwin", runnable: (f) => f === "/usr/bin/git", developerDir: () => null, ...over });
const env = { PATH: "/opt/homebrew/bin:/usr/bin:/bin", HOME: "/Users/made-up" };
const top = mkdtempSync(path.join(tmpdir(), "quiet git "));
try {
  // 1 + 2. The clean Mac.
  assert.equal(gitWouldAskToInstall(env, deps()), true);
  const dir = path.join(top, "no-git"), quiet = envWithQuietGit(env, dir, deps());
  assert.deepEqual(quiet, { ...env, PATH: `${dir}:${env.PATH}` });
  assert.equal(env.PATH, "/opt/homebrew/bin:/usr/bin:/bin", "the host's own environment is not touched");
  if (process.platform !== "win32") {
    const run = spawnSync("git", ["status"], { env: { ...process.env, PATH: quiet.PATH }, encoding: "utf8" });
    assert.equal(run.status, 127); assert.equal(run.stdout, ""); assert.match(run.stderr, /not installed/);
    writeFileSync(path.join(dir, "git"), "broken");
    envWithQuietGit(env, dir, deps());
    assert.equal(spawnSync("git", [], { env: { ...process.env, PATH: quiet.PATH } }).status, 127, "written anew before every turn");
  }

  // 3. Nothing changes elsewhere, and nothing is written.
  const other = path.join(top, "other");
  for (const [what, d] of [
    ["the developer tools are there", deps({ developerDir: () => "/Library/Developer/CommandLineTools" })],
    ["another git comes first", deps({ runnable: () => true })],
    ["no git on PATH at all", deps({ runnable: () => false })],
    ["Windows", deps({ platform: "win32" })],
    ["Linux", deps({ platform: "linux" })],
  ]) assert.equal(envWithQuietGit(env, other, d), env, what);
  assert.equal(existsSync(other), false);
  assert.equal(gitWouldAskToInstall({}, deps()), false, "no PATH");
  // xcode-select is not asked when its answer cannot matter.
  envWithQuietGit(env, other, deps({ runnable: () => true, developerDir: () => assert.fail("asked for nothing") }));

  // A folder that cannot be written: the turn goes on with the old environment.
  writeFileSync(path.join(top, "file"), "");
  const warn = console.warn; console.warn = () => {};
  try { assert.equal(envWithQuietGit(env, path.join(top, "file", "no-git"), deps()), env); } finally { console.warn = warn; }

  // 4.
  const source = readFileSync(new URL("../src/sdkCoach.ts", import.meta.url), "utf8");
  assert.match(source, /baseEnv: envWithQuietGit\(process\.env, path\.join\(sdkConfigDir, "no-git"\)\)/);
} finally { rmSync(top, { recursive: true, force: true }); }
console.log("ok - the coach finds no git on a Mac without the developer tools, and no window opens");
