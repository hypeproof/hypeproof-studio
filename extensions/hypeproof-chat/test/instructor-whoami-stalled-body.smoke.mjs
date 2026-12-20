// #4978 — a whoami answer whose body stalls must not hold checkInstructorMode open.
//
// checkInstructorMode sets the verdict on a 2xx answer and then reads the body once through
// readWhoamiCohorts, which has no time limit of its own. Measured on a local server (headers at once,
// body never ends): the request signal (AbortSignal.timeout(5000)) also ends the stalled body read, so the
// call ends after about 5 s with verdict ok and no cohorts. Without the signal it does not end at all.
// This test pins that behaviour:
//   S1 stalled body → ends in [4 s, 12 s], returns true, lastWhoamiStatus "ok", cohorts undefined, 1 whoami call.
//      The lower bound catches a server that does not really stall the body (a false green).
//   S2 control: the same server with a full body ends at once and reads its cohorts, so the harness can see
//      cohorts when they arrive.
// The server listens on 127.0.0.1, port 0, and is closed (sockets destroyed) in finally.

import assert from "node:assert/strict";
import http from "node:http";
import { InstructorModeManager } from "../src/instructorMode.ts";

const LOWER_MS = 4000;
const UPPER_MS = 12000;

async function withWhoamiServer(mode, fn) {
  const sockets = new Set();
  const responses = [];
  let calls = 0;
  const server = http.createServer((req, res) => {
    calls++;
    responses.push(res);
    res.writeHead(200, { "content-type": "application/json" });
    if (mode === "full") {
      res.end(JSON.stringify({ cohorts: ["cohort-fixture"] }));
      return;
    }
    res.write('{"cohorts":["cohort-fix');
    // The body never ends.
  });
  server.on("connection", (s) => { sockets.add(s); s.on("close", () => sockets.delete(s)); });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    return await fn({ proxyUrl: `http://127.0.0.1:${port}/v1`, calls: () => calls, responses });
  } finally {
    for (const s of sockets) s.destroy();
    await new Promise((resolve) => server.close(resolve));
  }
}

async function timedCheck(mgr, proxyUrl) {
  let timer;
  const t0 = performance.now();
  try {
    const outcome = await Promise.race([
      mgr.checkInstructorMode("instructor-token-fixture", proxyUrl).then((value) => ({ ended: true, value })),
      new Promise((resolve) => { timer = setTimeout(() => resolve({ ended: false }), UPPER_MS); }),
    ]);
    return { ...outcome, ms: Math.round(performance.now() - t0) };
  } finally {
    clearTimeout(timer);
  }
}

let n = 0;
async function t(name, fn) { await fn(); n++; console.log(`  ok   ${name}`); }

console.log("=== #4978 whoami with a stalled body ===");

await t("S1 stalled body: ends near the 5 s request timeout with verdict ok and no cohorts", async () => {
  await withWhoamiServer("stall", async ({ proxyUrl, calls, responses }) => {
    const mgr = new InstructorModeManager();
    const r = await timedCheck(mgr, proxyUrl);
    assert.equal(r.ended, true, `checkInstructorMode did not end within ${UPPER_MS} ms on a stalled body`);
    assert.ok(r.ms >= LOWER_MS, `ended after ${r.ms} ms, before ${LOWER_MS} ms: the body did not stall`);
    assert.ok(r.ms <= UPPER_MS, `ended after ${r.ms} ms, past ${UPPER_MS} ms`);
    assert.equal(responses.length, 1);
    assert.equal(responses[0].writableEnded, false, "the server ended the body; the case did not stall");
    assert.equal(r.value, true);
    assert.equal(mgr.lastWhoamiStatus, "ok");
    assert.equal(mgr.isInstructor, true);
    assert.equal(mgr.cohorts, undefined);
    assert.equal(calls(), 1, "one whoami call");
    console.log(`       ended after ${r.ms} ms`);
  });
});

await t("S2 control: a full body ends at once and its cohorts are read", async () => {
  await withWhoamiServer("full", async ({ proxyUrl, calls }) => {
    const mgr = new InstructorModeManager();
    const r = await timedCheck(mgr, proxyUrl);
    assert.equal(r.ended, true);
    assert.ok(r.ms < LOWER_MS, `a full body took ${r.ms} ms`);
    assert.equal(r.value, true);
    assert.equal(mgr.lastWhoamiStatus, "ok");
    assert.deepEqual(mgr.cohorts, ["cohort-fixture"]);
    assert.equal(calls(), 1, "one whoami call");
  });
});

console.log(`\n${n} passed`);
