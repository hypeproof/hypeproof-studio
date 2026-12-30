// #5485 — the band button returns at once after a sent report, and asks once in the panel otherwise (no fading
// notification). The host side is leaveFromBandInPanel; the panel's question is drawn by the webview (rehearsal-band-leave
// render test). The window model is the one of rehearsal-seat.smoke.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  REHEARSAL_RETURN_KEY, REHEARSAL_REPORT_SENT_KEY, enterRehearsal, resumeOnActivation, recordReportSent, leaveFromBandInPanel,
} from "../src/rehearsalSeat.ts";
import { ISSUER_TOKEN_KEY } from "../src/mintStudentTokenHelpers.ts";

let failed = 0;
async function t(name, fn) {
  try { await fn(); console.log(`  ok   ${name}`); }
  catch (err) { failed++; console.log(`  FAIL ${name}\n       ${err && err.message}`); }
}

const ISSUER = "synthetic-issuer-4048-aaaa";
const STUDENT = "synthetic-student-4048-bbbb";
const HOME = "/work/instructor-home";
const HOUR = 3600_000;

// One simulated window (the host). `store` is shared by every window of the same install (SecretStorage).
function makeWindow({ store, root, openFails = 0, now = 1_000_000 }) {
  const writes = [];
  const events = { bound: [], released: [], opened: [], notified: [], asked: 0 };
  let failOpens = openFails;
  const secrets = {
    get: async (k) => store.get(k),
    store: async (k, v) => { writes.push([k, v]); store.set(k, v); },
    delete: async (k) => { writes.push([k, null]); store.delete(k); },
  };
  const host = {
    secrets,
    currentRoot: () => win.root,
    rehearsalFolderFor: (id) => `/global/rehearsal-seat/${id}`,
    makeFolder: () => {},
    openFolder: async (folder) => {
      if (failOpens > 0) { failOpens--; throw new Error("open failed"); }
      events.opened.push(folder);
      win.root = folder || undefined; // a reload: the next activation runs in the new folder, or in a window without one
    },
    bindStudentToken: async (token) => {
      if (token !== STUDENT) throw new Error("wrong token");
      events.bound.push(win.root);
      store.set("__student_binding__", win.root);
    },
    releaseStudentBinding: async (folder) => {
      events.released.push(folder);
      store.delete("__student_binding__");
    },
    askResume: async () => { events.asked++; return undefined; },
    notify: (m) => events.notified.push(m),
    now: () => now,
  };
  const win = { root, host, events, writes };
  return win;
}

const fresh = (root = HOME, extra = {}) => {
  const store = new Map([[ISSUER_TOKEN_KEY, ISSUER]]);
  return { store, win: makeWindow({ store, root, ...extra }) };
};
const REHEARSAL_ID = "rh-4048";
const folder = `/global/rehearsal-seat/${REHEARSAL_ID}`;
const enterInput = (expiresAt = 1_000_000 + HOUR) => ({ token: STUDENT, expiresAt, rehearsalId: REHEARSAL_ID });

// Enter, then the window reloads into the rehearsal folder and the activation binds the student token.
async function enterAndBind(store, win) {
  await enterRehearsal(win.host, enterInput());
  const r = await resumeOnActivation(win.host); // in the rehearsal folder: binds
  assert.equal(r, "bound", `activation after enter: ${r}`);
}


await t("B1 outside the seat: none, nothing changes", async () => {
  const { store, win } = fresh();
  await enterAndBind(store, win);
  const home = makeWindow({ store, root: HOME });
  assert.equal(await leaveFromBandInPanel(home.host, false), "none");
  assert.equal(await leaveFromBandInPanel(home.host, true), "none");
  assert.equal(store.get(REHEARSAL_RETURN_KEY), ISSUER);
});

await t("B2 a sent report: the button returns at once (no question), the issuer comes back home", async () => {
  const { store, win } = fresh();
  await enterAndBind(store, win);
  const inRehearsal = makeWindow({ store, root: folder });
  await recordReportSent(inRehearsal.host);
  const r = await leaveFromBandInPanel(inRehearsal.host, false);
  assert.ok(r === "reloading" || r === "done", r);
  assert.deepEqual(inRehearsal.events.opened, [HOME]);
  assert.equal(store.get(ISSUER_TOKEN_KEY), ISSUER);
});

await t("B3 no report: the first press asks (confirm) and changes nothing", async () => {
  const { store, win } = fresh();
  await enterAndBind(store, win);
  const inRehearsal = makeWindow({ store, root: folder });
  const before = JSON.stringify([...store]);
  assert.equal(await leaveFromBandInPanel(inRehearsal.host, false), "confirm");
  assert.equal(JSON.stringify([...store]), before, "no key changed");
  assert.deepEqual(inRehearsal.events.opened, []);
});

await t("B4 no report, confirmed in the panel: returns home with the issuer", async () => {
  const { store, win } = fresh();
  await enterAndBind(store, win);
  const inRehearsal = makeWindow({ store, root: folder });
  const r = await leaveFromBandInPanel(inRehearsal.host, true);
  assert.ok(r === "reloading" || r === "done", r);
  assert.deepEqual(inRehearsal.events.opened, [HOME]);
  assert.equal(store.get(ISSUER_TOKEN_KEY), ISSUER);
});

await t("B5 a report mark for another seat does not skip the question", async () => {
  const { store, win } = fresh();
  await enterAndBind(store, win);
  const inRehearsal = makeWindow({ store, root: folder });
  store.set(REHEARSAL_REPORT_SENT_KEY, "rh-other-seat");
  assert.equal(await leaveFromBandInPanel(inRehearsal.host, false), "confirm");
});

await t("B6 wiring: the band message goes to the in-panel leave and posts the question only on confirm", () => {
  const provider = readFileSync(new URL("../src/chatPanelProvider.ts", import.meta.url), "utf8");
  assert.match(provider, /case "rehearsalSeatEnd": \{\n\s*if \(await leaveRehearsalFromBandInPanel\(msg\.confirmed === true\) === "confirm"\) await this\.post\(\{ type: "rehearsalLeaveConfirm" \}\);\n\s*return;/);
  const ext = readFileSync(new URL("../src/extension.ts", import.meta.url), "utf8");
  assert.match(ext, /export async function leaveRehearsalFromBandInPanel\(confirmed: boolean\)[\s\S]*?return leaveFromBandInPanel\(seatHost, confirmed\)/);
  // The palette item keeps its own question (leaveFromBand); only the band changed.
  assert.match(ext, /registerCommand\("hypeproof-chat\.endRehearsalSeat", \(\) => leaveRehearsalFromBand\(\)\)/);
});

await t("B7 the band stays on screen: the shell's band child is sticky under the header with an opaque base (layout: rehearsal-band-sticky-browser)", () => {
  const css = readFileSync(new URL("../webview-ui/src/styles.css", import.meta.url), "utf8");
  const rule = css.match(/\.hps-shell > \.hps-rehearsal-seat \{([^}]*)\}/)?.[1] ?? "";
  assert.match(rule, /position: sticky;/);
  assert.match(rule, /inset-block-start: var\(--hps-edge-head, 0px\);/);
  assert.match(rule, /background: linear-gradient\(var\(--ds-c-studio-styles-surface-50\)/);
});

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log("\nrehearsal-band-leave: all passed");
