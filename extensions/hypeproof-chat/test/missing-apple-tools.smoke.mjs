// A Mac without Apple's developer tools: the coach must not open the window that offers to install them.
//
// Invariants:
//   1. Only macOS, only for a tool whose first match on PATH is Apple's placeholder, only while the developer tools are missing.
//   2. Then stand-ins are first on PATH, for the CLI and (through CLAUDE_ENV_FILE) for the commands it runs.
//   3. A stand-in says so and ends with 127, or runs a real tool of that name from elsewhere on PATH.
//   4. In every other case the environment is the very same object and nothing is written.
//   5. The coach's turn really uses it (source check).
//
// Run: node --experimental-strip-types test/missing-apple-tools.smoke.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const { APPLE_TOOLS, envWithoutToolsWindow, placeholderTools } = await import("../src/missingAppleTools.ts");

const deps = (over = {}) => ({ platform: "darwin", runnable: (f) => f.startsWith("/usr/bin/"), developerDir: () => null, ...over });
const env = { PATH: "/opt/homebrew/bin:/usr/bin:/bin", HOME: "/Users/made-up" };
const top = mkdtempSync(path.join(tmpdir(), "it's a "));
try {
  // 1 + 2. The clean Mac.
  assert.deepEqual(placeholderTools(env, deps()), [...APPLE_TOOLS]);
  const root = path.join(top, "config"), dir = path.join(root, "no-apple-tools"), quiet = envWithoutToolsWindow(env, root, deps());
  assert.deepEqual(quiet, { ...env, PATH: `${dir}:${env.PATH}`, CLAUDE_ENV_FILE: path.join(root, "no-apple-tools.sh") });
  assert.equal(env.PATH, "/opt/homebrew/bin:/usr/bin:/bin", "the host's own environment is not touched");
  assert.deepEqual(readdirSync(dir).sort(), [...APPLE_TOOLS].sort());
  assert.equal(envWithoutToolsWindow({ ...env, CLAUDE_ENV_FILE: "/own" }, root, deps()).CLAUDE_ENV_FILE, "/own", "a file somebody set stays");

  // 3. Real shells, with a PATH in which nothing else can answer. A shell that put /usr/bin in front is turned round again.
  if (process.platform !== "win32") {
    const sh = (command, PATH) => spawnSync("/bin/sh", ["-c", `. "$CLAUDE_ENV_FILE"; ${command}`], { env: { PATH, CLAUDE_ENV_FILE: quiet.CLAUDE_ENV_FILE }, encoding: "utf8" });
    for (const tool of APPLE_TOOLS) {
      const run = sh(`${tool} --version`, `/usr/bin:${dir}`);
      assert.deepEqual([run.status, run.stdout, run.stderr], [127, "", `${tool}: not installed on this Mac\n`]);
    }
    const real = path.join(top, "real tools"); mkdirSync(real);
    writeFileSync(path.join(real, "python3"), '#!/bin/sh\necho "real $# $2"\nexit 7\n'); chmodSync(path.join(real, "python3"), 0o755);
    const run = sh(`python3 -c "a  b"`, `/usr/bin:${dir}:/made-up/no-apple-tools:${real}`);
    assert.deepEqual([run.status, run.stdout, run.stderr], [7, "real 2 a  b\n", ""], "a real python3 further back runs, with its arguments and its exit code");
    writeFileSync(path.join(dir, "git"), "broken");
    envWithoutToolsWindow(env, root, deps());
    assert.equal(sh("git", dir).status, 127, "written anew before every turn");
  }

  // 4. A tool of one's own in front is left alone; the others are not.
  const ownGit = path.join(top, "own-git");
  envWithoutToolsWindow(env, ownGit, deps({ runnable: (f) => f.startsWith("/usr/bin/") || f === "/opt/homebrew/bin/git" }));
  assert.deepEqual(readdirSync(path.join(ownGit, "no-apple-tools")).sort(), APPLE_TOOLS.filter((t) => t !== "git").sort());
  const other = path.join(top, "other");
  for (const [what, d] of [
    ["the developer tools are there", deps({ developerDir: () => "/Library/Developer/CommandLineTools" })],
    ["every tool has another one in front", deps({ runnable: () => true, developerDir: () => assert.fail("asked for nothing") })],
    ["no such tool on PATH", deps({ runnable: () => false })],
    ["Windows", deps({ platform: "win32" })],
    ["Linux", deps({ platform: "linux" })],
  ]) assert.equal(envWithoutToolsWindow(env, other, d), env, what);
  assert.deepEqual(placeholderTools({}, deps()), [], "no PATH");
  assert.equal(existsSync(other), false);

  // A folder that cannot be written: the turn goes on with the old environment.
  writeFileSync(path.join(top, "file"), "");
  const warn = console.warn; console.warn = () => {};
  try { assert.equal(envWithoutToolsWindow(env, path.join(top, "file"), deps()), env); } finally { console.warn = warn; }

  // 5.
  assert.match(readFileSync(new URL("../src/sdkCoach.ts", import.meta.url), "utf8"), /baseEnv: envWithoutToolsWindow\(process\.env, sdkConfigDir\)/);
} finally { rmSync(top, { recursive: true, force: true }); }
console.log("ok - without the developer tools the coach finds stand-ins, and no window opens");
