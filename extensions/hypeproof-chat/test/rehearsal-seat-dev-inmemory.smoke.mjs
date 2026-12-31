// #5425 — the review Dev app keeps secrets in memory (--use-inmemory-secretstorage, #3569). That store lives
// in the window process: a window reload empties it, and the rehearsal seat written before the move is gone
// (#5424). With the in-memory mark the seat moves by changing the workspace folders instead (the extension
// host restarts, the window and its store stay). With a non-loopback Service the entry is refused, no key touched.
// The window model: `store` is the window's in-memory SecretStorage. A reload gives a new, empty store;
// a same-process move keeps the store and starts a new activation in the new folder.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  REHEARSAL_RETURN_KEY,
  REHEARSAL_SEAT_KEY,
  ENTER_OPEN_FAILED,
  enterRehearsal,
  resumeOnActivation,
  endRehearsal,
  seatFacts,
} from "../src/rehearsalSeat.ts";
import { ISSUER_TOKEN_KEY } from "../src/mintStudentTokenHelpers.ts";
import {
  DEV_INMEMORY_SECRETS_ENV,
  ENTER_DEV_INMEMORY_BLOCKED,
  seatReopenMode,
  reopenInProcess,
} from "../src/devSeatReopen.ts";
import { DEV_APP_NAME } from "../src/devIssuerSeed.ts";
import { configureDistribution } from "../src/distribution.ts";
import { ChalkContractHost, CONTRACT_VERSION } from "../src/chalkContract.ts";

let failed = 0;
async function t(name, fn) {
  try { await fn(); console.log(`  ok   ${name}`); }
  catch (err) { failed++; console.log(`  FAIL ${name}\n       ${err && err.message}`); }
}

const ISSUER = "synthetic-issuer-5425-aaaa";
const STUDENT = "synthetic-student-5425-bbbb";
const HOME = "/work/instructor-home";
const LOCAL = "http://127.0.0.1:8787/v1";
const PROD = "https://api.hypeproof-ai.xyz/v1";
const MARK = { [DEV_INMEMORY_SECRETS_ENV]: "1" };
const HOUR = 3600_000;

// One window process. `mode` is what the host decides (seatReopenMode), as extension.ts does at each move.
function makeProcess({ folders, mode, refuseUpdate = false }) {
  const proc = { store: new Map(), folders: [...folders], reloads: 0, restarts: 0, updates: [], accesses: [] };
  proc.ws = {
    folders: () => proc.folders,
    update: (start, deleteCount, add) => {
      proc.updates.push([start, deleteCount, add]);
      if (refuseUpdate) return false;
      proc.folders.splice(start, deleteCount, ...(add ? [add] : []));
      proc.restarts++;
      return true;
    },
  };
  proc.host = () => {
    const events = { bound: [], released: [], notified: [] };
    const secrets = {
      get: async (k) => { proc.accesses.push(["get", k]); return proc.store.get(k); },
      store: async (k, v) => { proc.accesses.push(["store", k]); proc.store.set(k, v); },
      delete: async (k) => { proc.accesses.push(["delete", k]); proc.store.delete(k); },
    };
    return {
      events,
      secrets,
      currentRoot: () => proc.folders[0],
      rehearsalFolderFor: (id) => `/global/rehearsal-seat/${id}`,
      makeFolder: () => {},
      openFolder: async (folder) => {
        if (mode === "same-process") return reopenInProcess(proc.ws, folder);
        // vscode.openFolder: the window reloads, and an in-memory store comes back empty.
        proc.folders = folder ? [folder] : [];
        proc.store = new Map();
        proc.reloads++;
      },
      enterRefusal: () => mode === "blocked" ? ENTER_DEV_INMEMORY_BLOCKED : undefined,
      bindStudentToken: async (token) => { events.bound.push([token, proc.folders[0]]); proc.store.set("__student_binding__", proc.folders[0]); },
      releaseStudentBinding: async (folder) => { events.released.push(folder); proc.store.delete("__student_binding__"); },
      askResume: async () => undefined,
      notify: (m) => events.notified.push(m),
      now: () => 1_000_000,
    };
  };
  return proc;
}
const entry = { token: STUDENT, expiresAt: 1_000_000 + HOUR, rehearsalId: "rh-5425" };

await t("M1 the mode: only the Dev app with the in-memory mark changes; a non-loopback Service is blocked", () => {
  configureDistribution("direct");
  assert.equal(seatReopenMode("HypeProof Studio", LOCAL, MARK), "window", "release app ignores the mark");
  assert.equal(seatReopenMode(DEV_APP_NAME, LOCAL, {}), "window", "Dev app with secrets on disk");
  assert.equal(seatReopenMode(DEV_APP_NAME, LOCAL, { [DEV_INMEMORY_SECRETS_ENV]: "true" }), "window", "only the exact mark");
  assert.equal(seatReopenMode(DEV_APP_NAME, LOCAL, MARK), "same-process");
  assert.equal(seatReopenMode(DEV_APP_NAME, "http://localhost:8787/v1", MARK), "same-process");
  assert.equal(seatReopenMode(DEV_APP_NAME, PROD, MARK), "blocked", "production address");
  assert.equal(seatReopenMode(DEV_APP_NAME, "http://user:pw@127.0.0.1:8787/v1", MARK), "blocked", "credentials in the URL");
  assert.equal(seatReopenMode(DEV_APP_NAME, "not a url", MARK), "blocked");
  configureDistribution("mas");
  assert.equal(seatReopenMode(DEV_APP_NAME, LOCAL, MARK), "window", "MAS build ignores the mark");
  configureDistribution("direct");
});

await t("M2 blocked: the entry refuses with the sentence before it reads or writes any key", async () => {
  const p = makeProcess({ folders: [HOME], mode: "blocked" });
  p.store.set(ISSUER_TOKEN_KEY, ISSUER);
  const h = p.host();
  await assert.rejects(enterRehearsal(h, entry), (e) => e.message === ENTER_DEV_INMEMORY_BLOCKED);
  assert.deepEqual(p.accesses, [], "no key read or written");
  assert.equal(p.store.get(ISSUER_TOKEN_KEY), ISSUER);
  assert.equal(p.store.has(REHEARSAL_RETURN_KEY), false);
  assert.equal(p.store.has(REHEARSAL_SEAT_KEY), false);
  assert.deepEqual(p.folders, [HOME], "the window stays");
  assert.equal(p.reloads + p.restarts, 0);
});

await t("M3 same-process: enter → the next activation binds the learner in the rehearsal folder (rootMatch), end → issuer back at home", async () => {
  const p = makeProcess({ folders: [HOME], mode: "same-process" });
  p.store.set(ISSUER_TOKEN_KEY, ISSUER);
  await enterRehearsal(p.host(), entry);
  assert.equal(p.reloads, 0, "no window reload");
  assert.equal(p.restarts, 1, "one extension host restart");
  assert.deepEqual(p.updates, [[0, 1, "/global/rehearsal-seat/rh-5425"]]);
  // the new extension host: same window, same store
  const inside = p.host();
  assert.equal(await resumeOnActivation(inside), "bound");
  const facts = await seatFacts(inside);
  assert.deepEqual(facts, { phase: "inside", rootMatch: true, retHeld: true, issuerHeld: false });
  assert.deepEqual(inside.events.bound, [[STUDENT, "/global/rehearsal-seat/rh-5425"]]);
  // the way back
  assert.equal(await endRehearsal(inside), "reloading");
  assert.deepEqual(inside.events.released, ["/global/rehearsal-seat/rh-5425"]);
  assert.deepEqual(p.folders, [HOME]);
  const home = p.host();
  assert.equal(await resumeOnActivation(home), "done");
  assert.equal(p.store.get(ISSUER_TOKEN_KEY), ISSUER);
  assert.equal(p.store.has(REHEARSAL_RETURN_KEY), false);
  assert.equal(p.store.has(REHEARSAL_SEAT_KEY), false);
  assert.equal(p.reloads, 0);
});

await t("M4 control (#5424): the reload move with an in-memory store loses the seat (outcome none, rootMatch false)", async () => {
  const p = makeProcess({ folders: [HOME], mode: "window" });
  p.store.set(ISSUER_TOKEN_KEY, ISSUER);
  await enterRehearsal(p.host(), entry);
  assert.equal(p.reloads, 1);
  const after = p.host();
  assert.equal(await resumeOnActivation(after), "none");
  assert.deepEqual(await seatFacts(after), { phase: "none", rootMatch: false, retHeld: false, issuerHeld: false });
  assert.deepEqual(after.events.bound, []);
});

await t("M5 same-process from a window without a folder (#5160): add, then remove every folder on the way back", async () => {
  const p = makeProcess({ folders: [], mode: "same-process" });
  p.store.set(ISSUER_TOKEN_KEY, ISSUER);
  await enterRehearsal(p.host(), entry);
  assert.deepEqual(p.updates, [[0, 0, "/global/rehearsal-seat/rh-5425"]]);
  const inside = p.host();
  assert.equal(await resumeOnActivation(inside), "bound");
  assert.equal((await seatFacts(inside)).rootMatch, true);
  assert.equal(await endRehearsal(inside), "reloading");
  assert.deepEqual(p.updates[1], [0, 1, undefined]);
  assert.deepEqual(p.folders, []);
  assert.equal(await resumeOnActivation(p.host()), "done");
  assert.equal(p.store.get(ISSUER_TOKEN_KEY), ISSUER);
});

await t("M6 same-process refused by VS Code: the open failure, the issuer restored, no seat keys left", async () => {
  const p = makeProcess({ folders: [HOME], mode: "same-process", refuseUpdate: true });
  p.store.set(ISSUER_TOKEN_KEY, ISSUER);
  await assert.rejects(enterRehearsal(p.host(), entry), (e) => e.message === ENTER_OPEN_FAILED);
  assert.equal(p.store.get(ISSUER_TOKEN_KEY), ISSUER);
  assert.equal(p.store.has(REHEARSAL_RETURN_KEY), false);
  assert.equal(p.store.has(REHEARSAL_SEAT_KEY), false);
  assert.deepEqual(p.folders, [HOME]);
});

await t("M7 wiring: the seat host takes the mode at each move and refuses with the sentence", () => {
  const ext = readFileSync(new URL("../src/extension.ts", import.meta.url), "utf8");
  assert.match(ext, /openFolder: async \(folder\) => \{\n[^\n]*\n[^\n]*\n\s*if \(currentSeatReopenMode\(\) === "same-process"\) return moveInProcess\(vscodeWorkspaceFolderEdit, vscodeWebviewTabs, folder\);/);
  assert.match(ext, /enterRefusal: \(\) => currentSeatReopenMode\(\) === "blocked" \? ENTER_DEV_INMEMORY_BLOCKED : undefined,/);
  assert.match(ext, /const currentSeatReopenMode = \(\) => seatReopenMode\(vscode\.env\.appName,\s*vscode\.workspace\.getConfiguration\("hypeproofChat"\)\.get<string>\("proxyUrl"/);
  assert.match(ext, /vscode\.workspace\.updateWorkspaceFolders\(start, deleteCount, \{ uri: vscode\.Uri\.file\(add\) \}\)/);
});

await t("M8 the Chalk button (contract command): the blocked entry shows the sentence once and returns ok:false", async () => {
  const p = makeProcess({ folders: [HOME], mode: "blocked" });
  p.store.set(ISSUER_TOKEN_KEY, ISSUER);
  const handlers = new Map();
  const bus = {
    registerCommand(id, handler) { handlers.set(id, handler); return { dispose() { handlers.delete(id); } }; },
    async executeCommand(id, ...args) {
      if (id === "hypeproof.chalk.activateInstructor") return { ok: true };
      if (id === "hypeproof.runtime.stop") return undefined;
      const h = handlers.get(id); return h ? h(...args) : undefined;
    },
  };
  const notified = [];
  const host = p.host();
  const ops = {
    openExternal: async () => ({ ok: true }), openReport: async () => ({ ok: true }),
    inboxView: async () => null, inboxOpened: async () => {}, inboxLink: async () => ({ ok: true }),
    reviewPrepare: async () => ({ ok: true }),
    enterRehearsalSeat: (input) => enterRehearsal(host, input),
    notify: (m) => notified.push(m),
  };
  let n = 0;
  const contract = new ChalkContractHost(bus, { available: () => true, run: () => Promise.resolve({}), cancel: () => {}, dispose: () => {} }, ops, () => `nonce-${++n}`);
  contract.register();
  assert.equal((await contract.activate({ issuerToken: "tok-value", verifiedServerUrl: "http://127.0.0.1:8787/v1", connection: "server" })).ok, true);
  const result = await handlers.get("hypeproof.runtime.enterRehearsalSeat")({ contractVersion: CONTRACT_VERSION, sessionNonce: "nonce-1", ...entry });
  assert.deepEqual(result, { ok: false, reason: "failed" });
  assert.deepEqual(notified, [ENTER_DEV_INMEMORY_BLOCKED]);
  assert.deepEqual(p.accesses, []);
  assert.equal(p.store.get(ISSUER_TOKEN_KEY), ISSUER);
});

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log("\nrehearsal-seat-dev-inmemory: all passed");
