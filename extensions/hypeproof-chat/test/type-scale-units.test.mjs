// #4119: exercise the entries discovered by the full extension runner, with its 600s budget.
// Keep this integration driver outside the smoke glob: nesting the three units in one smoke
// would put their combined duration back under a single per-piece timeout.
//   node --experimental-strip-types --test extensions/hypeproof-chat/test/type-scale-units.test.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { readDesignFile } from "./lib/design-token-values.mjs";

const extension = fileURLToPath(new URL("../", import.meta.url));
const entries = ["test/type-scale.smoke.mjs", "test/type-scale-size-controls.smoke.mjs", "test/type-scale-type-controls.smoke.mjs"];
const budget = 600_000;

function run(args, cwd = extension) {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const child = spawn(process.execPath, ["--experimental-strip-types", ...args], {
      cwd, stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "", stderr = "", timedOut = false;
    child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
    const timer = setTimeout(() => { timedOut = true; child.kill("SIGKILL"); }, budget);
    child.on("error", (error) => { clearTimeout(timer); reject(error); });
    child.on("close", (status, signal) => {
      clearTimeout(timer);
      resolve({ status, signal, timedOut, stdout, stderr, elapsed: performance.now() - started });
    });
  });
}

function passed(result, unit) {
  const detail = JSON.stringify(result);
  assert.equal(result.timedOut, false, detail);
  assert.equal(result.signal, null, detail);
  assert.equal(result.status, 0, detail);
  assert.ok(result.elapsed < budget, detail);
  assert.match(result.stdout, new RegExp(`^type-scale unit ${unit}/3 OK in [\\d.]+s:`, "m"), detail);
}

async function discoveredEntries() {
  const result = await run(["scripts/run-smoke-shard.mjs", "--shard", "1/1", "--list"]);
  assert.equal(result.status, 0, result.stderr);
  const selected = result.stdout.trim().split("\n").filter((line) => /^test\/type-scale(?:-(?:size|type)-controls)?\.smoke\.mjs$/.test(line));
  assert.deepEqual([...selected].sort(), [...entries].sort(), "the real runner discovers all three entries exactly once");
  return entries.map((entry) => selected.find((file) => file === entry));
}

// TC-0971
test("test_tc_0971_three_concurrent_suites_finish_each_type_scale_unit_within_600_seconds", async (t) => {
  const files = await discoveredEntries();
  // Reproduce the reported three-suite contention, with at most three children at a time.
  await Promise.all(Array.from({ length: 3 }, async (_, suite) => {
    for (const [index, file] of files.entries()) {
      const result = await run([file]);
      passed(result, index + 1);
      t.diagnostic(`suite ${suite + 1}: ${result.stdout.trim()}`);
    }
  }));
});

function fixture(t) {
  // Local temporary files keep tests usable in the same restricted worktree as development.
  const root = mkdtempSync(path.join(extension, "test", ".type-scale-units-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ["test/lib", "webview-ui/src"]) mkdirSync(path.join(root, dir), { recursive: true });
  for (const file of [...entries, "test/lib/design-token-values.mjs", "test/lib/expand-design-tokens.mjs"]) {
    copyFileSync(path.join(extension, file), path.join(root, file));
  }
  for (const file of readdirSync(path.join(extension, "webview-ui/src"))) {
    if (file.endsWith(".css") || ["TaskWorkspace.tsx", "ChatPanel.tsx"].includes(file)) {
      copyFileSync(path.join(extension, "webview-ui/src", file), path.join(root, "webview-ui/src", file));
    }
  }
  return root;
}

function rejected(result, reason) {
  assert.equal(result.timedOut, false, result.stderr);
  assert.equal(result.signal, null, result.stderr);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, reason);
  assert.doesNotMatch(result.stdout, /type-scale unit \d\/3 OK/);
}

// TC-0972
test("test_tc_0972_units_report_12_viewports_and_46_controls_and_reject_13px_but_accept_14px", async (t) => {
  const files = await discoveredEntries();
  const results = await Promise.all(files.map((file) => run([file])));
  results.forEach((result, index) => passed(result, index + 1));
  const output = results.map((result) => result.stdout).join("\n");
  assert.match(output, /personal and \d+ classroom probes ≥14px across 12 viewports/);
  const caught = [...output.matchAll(/: (\d+) negative controls caught/g)].map((match) => Number(match[1]));
  assert.deepEqual(caught, [23, 23]);
  assert.equal(caught.reduce((sum, count) => sum + count, 0), 46);
  t.diagnostic(output.trim());

  const root = fixture(t);
  const tokenFile = path.join(root, "webview-ui/src/tokens.css");
  const tokens = readDesignFile(new URL("../webview-ui/src/tokens.css", import.meta.url));
  const original = "--hp-font-caption: calc(14px + var(--hp-font-step))";
  assert.ok(tokens.includes(original), "the existing 14px caption is the mutation input");
  writeFileSync(tokenFile, tokens.replace(original, "--hp-font-caption: calc(13px + var(--hp-font-step))"));
  const small = await run([files[0]], root);
  rejected(small, /type-scale: \d+ findings/);
  assert.match(small.stderr, /hp-font-caption is calc\(13px/);
  assert.match(small.stderr, /computes to 13px at \d+x\d+/);

  writeFileSync(tokenFile, tokens);
  const restored = await run([files[0]], root);
  passed(restored, 1);
  assert.doesNotMatch(restored.stderr, /findings|computes to 13px/);
});

test("narrow_only_floor_violation_is_reported_at_690px", async (t) => {
  const root = fixture(t);
  const file = path.join(root, "webview-ui/src/styles.css");
  writeFileSync(file, `${readFileSync(file, "utf8")}\n@media (max-width: 700px) {
    .tw-workspace .hps-shell[data-chat-detail="personal"] .hps-cit-chip { font-size: 13px; }
  }\n`);
  const result = await run([entries[0]], root);
  rejected(result, /hps-cit-chip computes to 13px at 690x900/);
  assert.doesNotMatch(result.stderr, /hps-cit-chip computes to 13px at 1280x900/);
});

test("original_styles_pass_again_in_the_same_process_after_both_control_units", async () => {
  // The same runUnit entry invoked by the smoke wrappers shares its caches across these runs.
  const result = await run(["--input-type=module", "-e", `
    import { runUnit } from './test/type-scale.smoke.mjs';
    runUnit(1);
    await import('./test/type-scale-size-controls.smoke.mjs');
    await import('./test/type-scale-type-controls.smoke.mjs');
    runUnit(1);
  `]);
  for (const unit of [1, 2, 3]) passed(result, unit);
  assert.equal([...result.stdout.matchAll(/type-scale unit 1\/3 OK/g)].length, 2);
  assert.doesNotMatch(result.stderr, /findings/);
});

test("a_control_that_misses_its_defect_or_fails_for_another_reason_cannot_report_OK", async (t) => {
  const root = fixture(t);
  const smoke = path.join(root, entries[0]);
  const source = readFileSync(smoke, "utf8");
  // Mutation-test the actual executable unit. Only its first control's replacement is changed;
  // the real cascade and expected finding stay intact, so success cannot come from a stub.
  const replacement = '"--hp-font-caption: calc(13px + var(--hp-font-step))"';
  assert.equal(source.split(replacement).length, 2, "one caption control replacement");
  for (const [size, reason] of [[14, /negative control not caught: caption token below the floor/], [15, /caption token below the floor.*caught for the wrong reason/]]) {
    writeFileSync(smoke, source.replace(replacement, `"--hp-font-caption: calc(${size}px + var(--hp-font-step))"`));
    rejected(await run([entries[1]], root), reason);
  }
  writeFileSync(smoke, source);
  passed(await run([entries[1]], root), 2);
});
