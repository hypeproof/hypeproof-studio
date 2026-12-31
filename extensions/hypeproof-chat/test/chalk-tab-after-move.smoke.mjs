// #5463 — after a same-process rehearsal move (#5425: the Dev app with in-memory secrets changes the workspace
// folders, so only the extension host restarts) the window showed one more "HypeProof Chalk" tab. VS Code keeps the
// webview tabs of the old host, and the new host's Chalk opens its panel again. The move now closes the Chalk tabs
// first, as a window reload does (Chalk registers no webview serializer, so a reload drops them).
// The window model: `tabs` are the editor tabs of the window. A host restart keeps them; a reload keeps only tabs
// with a serializer. Chalk's panel guard (`if (!this.view)`) lives in one host: a new host starts without a view.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CHALK_VIEW_TYPE_PREFIX, STUDIO_START_VIEW_TYPE, isChalkWebviewTab, isLeftBehindWebviewTab, moveInProcess, seatReopenMode, DEV_INMEMORY_SECRETS_ENV } from "../src/devSeatReopen.ts";
import { DEV_APP_NAME } from "../src/devIssuerSeed.ts";
import { configureDistribution } from "../src/distribution.ts";

let failed = 0;
async function t(name, fn) {
  try { await fn(); console.log(`  ok   ${name}`); }
  catch (err) { failed++; console.log(`  FAIL ${name}\n       ${err && err.message}`); }
}

const HOME = "/work/instructor-home";
const REHEARSAL = "/global/rehearsal-seat/rh-5463";
const LOCAL = "http://127.0.0.1:8787/v1";
const MARK = { [DEV_INMEMORY_SECRETS_ENV]: "1" };
const CHALK = "mainThreadWebview-hypeproof.chalk.instructor";

function makeWindow({ mode, closeTabs = true, otherTabs = [] }) {
  const w = { folders: [HOME], tabs: [], next: 1, host: 1, chalkView: undefined, log: [], reloads: 0 };
  const add = (viewType, serializer = false) => { const tab = { id: w.next++, viewType, serializer }; w.tabs.push(tab); return tab; };
  for (const o of otherTabs) add(o.viewType, o.serializer);
  const ws = {
    folders: () => w.folders,
    update: (start, deleteCount, folder) => {
      w.log.push(["update", folder]);
      w.folders.splice(start, deleteCount, ...(folder ? [folder] : []));
      w.host++; w.chalkView = undefined; // the extension host restarts; the tabs stay
      return true;
    },
  };
  const tabs = {
    webviewTabs: () => w.tabs.map(tab => ({ tab, viewType: tab.viewType })),
    close: async (list) => { w.log.push(["close", list.map(x => x.viewType)]); w.tabs = w.tabs.filter(x => !list.includes(x)); return true; },
  };
  // Chalk's reveal(): one panel per host.
  w.chalkActivates = () => { if (!w.chalkView) w.chalkView = add(CHALK); };
  w.chalkTabs = () => w.tabs.filter(x => x.viewType === CHALK).length;
  w.move = async (folder) => {
    if (mode === "same-process") {
      if (closeTabs) return moveInProcess(ws, tabs, folder);
      return ws.update(0, w.folders.length, folder); // control: the move without closing
    }
    // vscode.openFolder: the window reloads; only tabs with a serializer come back.
    w.log.push(["openFolder", folder]);
    w.folders = [folder]; w.tabs = w.tabs.filter(x => x.serializer); w.host++; w.chalkView = undefined; w.reloads++;
  };
  return w;
}

// Instructor seat (Chalk opens its tab) → enter the rehearsal (learner seat, Chalk stays closed) → return (Chalk opens).
async function enterAndReturn(w) {
  w.chalkActivates();
  assert.equal(w.chalkTabs(), 1, "one Chalk tab before the rehearsal");
  await w.move(REHEARSAL);
  await w.move(HOME);
  w.chalkActivates();
}

await t("T1 same-process: enter and return leave one Chalk tab", async () => {
  const w = makeWindow({ mode: "same-process" });
  await enterAndReturn(w);
  assert.equal(w.chalkTabs(), 1);
  assert.equal(w.reloads, 0, "no window reload");
});

await t("T2 control: the same-process move without closing leaves two Chalk tabs (the #5463 symptom)", async () => {
  const w = makeWindow({ mode: "same-process", closeTabs: false });
  await enterAndReturn(w);
  assert.equal(w.chalkTabs(), 2);
});

await t("T3 same-process: the open Chalk tab closes before the folders change; a move with none open closes nothing", async () => {
  const w = makeWindow({ mode: "same-process" });
  await enterAndReturn(w);
  assert.deepEqual(w.log, [["close", [CHALK]], ["update", REHEARSAL], ["update", HOME]],
    "close then update on entry; on the return no Chalk tab is open, so nothing is closed");
});

await t("T4 same-process: other webview tabs stay (Studio's other panels and other extensions')", async () => {
  const others = [
    { viewType: "mainThreadWebview-hypeproof.automation" },
    { viewType: "mainThreadWebview-hypeproof.startPage" },
    { viewType: "mainThreadWebview-other.extension.view" },
    { viewType: "mainThreadWebview-hypeproof.chalkish" },
  ];
  const w = makeWindow({ mode: "same-process", otherTabs: others });
  await enterAndReturn(w);
  assert.deepEqual(w.tabs.filter(x => x.viewType !== CHALK).map(x => x.viewType), others.map(o => o.viewType));
  assert.equal(w.chalkTabs(), 1);
});

await t("T5 release path and the Dev app with secrets on disk: the window move, no tab is closed by the seat", async () => {
  configureDistribution("direct");
  for (const [label, app, env] of [["release app", "HypeProof Studio", MARK], ["Dev app, secrets on disk", DEV_APP_NAME, {}]]) {
    const mode = seatReopenMode(app, LOCAL, env);
    assert.equal(mode, "window", label);
    const w = makeWindow({ mode, otherTabs: [{ viewType: "mainThreadWebview-hypeproof.automation" }] });
    await enterAndReturn(w);
    assert.equal(w.log.some(e => e[0] === "close"), false, `${label}: the seat closes no tab`);
    assert.deepEqual(w.log.map(e => e[0]), ["openFolder", "openFolder"], `${label}: two window moves`);
    assert.equal(w.chalkTabs(), 1, `${label}: one Chalk tab (the reload dropped the old one)`);
  }
});

await t("T6 the Chalk tab test: the main thread prefix or none; nothing else matches", () => {
  assert.equal(CHALK_VIEW_TYPE_PREFIX, "hypeproof.chalk.");
  for (const v of [CHALK, "hypeproof.chalk.instructor", "mainThreadWebview-hypeproof.chalk.courseList", "mainThreadWebview-hypeproof.chalk.designForm"]) assert.equal(isChalkWebviewTab(v), true, v);
  for (const v of ["mainThreadWebview-hypeproof.chalkish", "hypeproof.chalk", "mainThreadWebview-x.hypeproof.chalk.y", "mainThreadWebview-hypeproof.start", "", "hypeproof.Chalk.instructor"]) assert.equal(isChalkWebviewTab(v), false, v);
});

await t("T6b chalk#324: Studio's start / AI와 작업 panel is closed too, by its exact viewType", () => {
  assert.equal(STUDIO_START_VIEW_TYPE, "hypeproof.start");
  for (const v of ["mainThreadWebview-hypeproof.start", "hypeproof.start", CHALK]) assert.equal(isLeftBehindWebviewTab(v), true, v);
  for (const v of ["mainThreadWebview-hypeproof.startPage", "mainThreadWebview-hypeproof.automation", "mainThreadWebview-x.hypeproof.start", "mainThreadWebview-other.extension.view"]) assert.equal(isLeftBehindWebviewTab(v), false, v);
});

await t("T6c chalk#324: two rehearsal round trips leave one Chalk tab of each kind and at most one AI와 작업 tab", async () => {
  const w = makeWindow({ mode: "same-process" });
  const LIST = "mainThreadWebview-hypeproof.chalk.courseList", START = "mainThreadWebview-hypeproof.start";
  const count = (v) => w.tabs.filter(x => x.viewType === v).length;
  // The instructor seat: Chalk's panel and its course list. The learner seat: Studio's start page becomes AI와 작업.
  const instructorOpens = () => { w.chalkActivates(); if (!w.tabs.some(x => x.viewType === LIST && x.host === w.host)) w.tabs.push({ id: w.next++, viewType: LIST, host: w.host }); };
  const learnerOpens = () => { w.tabs.push({ id: w.next++, viewType: START, host: w.host }); };
  instructorOpens();
  for (let trip = 1; trip <= 2; trip++) {
    await w.move(REHEARSAL); learnerOpens();
    await w.move(HOME); instructorOpens();
    assert.equal(w.chalkTabs(), 1, `trip ${trip}: one HypeProof Chalk tab`);
    assert.equal(count(LIST), 1, `trip ${trip}: one 강의 목록 tab`);
    assert.ok(count(START) <= 1, `trip ${trip}: at most one AI와 작업 tab (${count(START)})`);
  }
});

await t("T7 same-process with no Chalk tab: no close call, the folders still change", async () => {
  const w = makeWindow({ mode: "same-process" });
  await w.move(REHEARSAL);
  assert.deepEqual(w.log, [["update", REHEARSAL]]);
});

await t("T8 wiring: the same-process move goes through moveInProcess with the window's webview tabs", () => {
  const ext = readFileSync(new URL("../src/extension.ts", import.meta.url), "utf8");
  assert.match(ext, /if \(currentSeatReopenMode\(\) === "same-process"\) return moveInProcess\(vscodeWorkspaceFolderEdit, vscodeWebviewTabs, folder\);/);
  assert.match(ext, /webviewTabs: \(\) => vscode\.window\.tabGroups\.all\.flatMap\(g => g\.tabs\)\s*\.flatMap\(tab => \(tab\.input instanceof vscode\.TabInputWebview \? \[\{ tab, viewType: tab\.input\.viewType \}\] : \[\]\)\),/);
  assert.match(ext, /close: \(tabs\) => vscode\.window\.tabGroups\.close\(tabs\),/);
});

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log("\nchalk-tab-after-move: all passed");
