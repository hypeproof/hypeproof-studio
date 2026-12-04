// UX W1 (REQ-0445) — turning on partial-text streaming must leave the two existing smokes passing as they are.
// Each case runs the unchanged smoke file exactly as CI does (`node --experimental-strip-types <file>` from
// extensions/hypeproof-chat) and checks it exits 0 with its own final success line. The orchestrator-switch smoke runs
// its turns through runSdkCoach, so it runs with streaming turned on as the chat panel does (see TC-0490).

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const extDir = join(dirname(fileURLToPath(import.meta.url)), "..");

function runSmoke(file, nodeArgs = []) {
  return spawnSync(process.execPath, ["--experimental-strip-types", ...nodeArgs, file], {
    cwd: extDir,
    encoding: "utf8",
    timeout: 300_000,
  });
}

// TC-0489
test("sdk-gateway smoke passes with partial-text streaming on (gateway messages)", () => {
  const r = runSmoke("test/sdk-gateway.smoke.mjs");
  assert.equal(r.status, 0, `sdk-gateway smoke failed:\n${r.stdout}\n${r.stderr}`);
  assert.match(r.stdout, /✓ #282: agent-sdk gateway wiring — base-URL derivation, env\/key invariants, flag default, real SDK loadable/);
  assert.match(r.stdout, /✓ A2: served roster → x-hps-orchestrator\/agent\/roster/, "the gateway header checks ran");
});

// TC-0490
test("orchestrator-switch smoke passes with partial-text streaming on (orchestrator switching)", () => {
  // The smoke calls runSdkCoach directly; the preload makes every one of those calls the chat panel's
  // (partialMessages: true) and has the scripted CLI stream its text as stream_events (test/lib/partial-messages-on-shim.mjs).
  const r = runSmoke("test/orchestrator-switch.smoke.mjs", ["--import", "./test/lib/partial-messages-on.mjs"]);
  assert.equal(r.status, 0, `orchestrator-switch smoke failed:\n${r.stdout}\n${r.stderr}`);
  assert.match(r.stdout, /✓ byte-identity: /, "the switch-off turns still equal main");
  assert.match(r.stdout, /✓ inventory: /, "the switch-off inventory ran");
  assert.match(r.stdout, /✓ full turn: /, "the full consult turn ran");
  assert.match(r.stdout, /\n7 orchestrator-switch checks passed/);
  // Streaming really was on: every runSdkCoach turn asked the CLI for partial messages, and the text came as deltas.
  const m = r.stderr.match(/partial-messages-on: turns=(\d+) on=(\d+) deltas=(\d+)/);
  assert.ok(m, `the streaming-on preload ran:\n${r.stderr}`);
  const [turns, on, deltas] = m.slice(1).map(Number);
  assert.ok(turns >= 50, `the smoke's turns went through runSdkCoach with streaming on (${turns})`);
  assert.equal(on, turns, "every query carried includePartialMessages: true");
  assert.ok(deltas >= 50, `the coach's text reached the stream as text deltas (${deltas})`);
});
