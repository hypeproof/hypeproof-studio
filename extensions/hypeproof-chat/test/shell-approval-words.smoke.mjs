// REQ-0410 (Jay 2026-12-03, Studio UX review, approval rule) — the capability panel's words about commands are true
// for every input of the real approval rule. Behaviour is unchanged: this drives the real resolveActionApproval
// (chatPanelProvider bundled with esbuild, fake VS Code, real git repositories) over each branch and then checks that
// the sentences the panel and its chip show claim nothing the outcomes contradict.
//
// Branches driven: auto mode inside the work folder (silent), auto mode reaching outside with a hard-to-undo command
// (asks), outward send to a new place (asks once, silent after, asks again from another repository), before_changes
// (every command asks, a hard-to-undo command asks again on rerun), a remembered per-command allow (silent on rerun,
// never for a hard-to-undo command), always_ask (the remembered allow is ignored), folder consent short of full
// (refused with no modal), a seat whose shell is off (no row says it runs).
// Run: node --experimental-strip-types test/shell-approval-words.smoke.mjs

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import vm from "node:vm";
import { execFileSync } from "node:child_process";
import { createRequire, registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { webcrypto } from "node:crypto";
import { build } from "esbuild";
import { installCommandApproval } from "./lib/command-approval-harness.mjs";

const stub = new URL("./fixtures/vscode-stub.mjs", import.meta.url).href;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "vscode") return { url: stub, shortCircuit: true };
    if (specifier.startsWith(".") && !/\.[a-z0-9]+$/i.test(specifier)) {
      try { return nextResolve(`${specifier}.ts`, context); } catch { return nextResolve(specifier, context); }
    }
    return nextResolve(specifier, context);
  },
});

const A = await import("../src/taskCommandAllow.ts");
const FC = await import("../src/folderConsent.ts");
const AC = await import("../src/aiCapabilities.ts");

const here = path.dirname(fileURLToPath(import.meta.url));
const extRoot = path.join(here, "..");
const require = createRequire(import.meta.url);
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "shell-words-")));
const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, stdio: ["ignore", "pipe", "ignore"], env: gitEnv }).toString().trim();

try {
  const bundle = await build({ stdin: { contents: "export {ChatPanelProvider} from './src/chatPanelProvider';", resolveDir: extRoot, loader: "ts" }, bundle: true, platform: "node", format: "cjs", external: ["vscode"], write: false, logLevel: "error" });
  const ws = { folder: undefined };
  const toUri = (p) => ({ fsPath: p, path: p, scheme: "file" });
  const vscode = {
    ViewColumn: { One: 1, Two: 2, Beside: 2 }, ProgressLocation: { Window: 10, Notification: 15 },
    Uri: { file: toUri, joinPath: (u, ...parts) => toUri(path.join(u.fsPath, ...parts)), parse: (x) => toUri(x) },
    commands: { executeCommand: async () => undefined },
    window: { showWarningMessage: async () => undefined, showInformationMessage: async () => undefined },
    workspace: {
      get workspaceFolders() { return ws.folder ? [{ uri: toUri(ws.folder), name: path.basename(ws.folder) }] : undefined; },
      getConfiguration: () => ({ get: (_k, fallback) => fallback }),
    },
  };
  const mod = { exports: {} };
  const env = { ...gitEnv };
  delete env.CDPATH;
  vm.runInNewContext(bundle.outputFiles[0].text, { module: mod, exports: mod.exports, require: (id) => (id === "vscode" ? vscode : require(id)), console: { ...console, log() {}, warn() {} }, process: { ...process, env }, Buffer, URL, TextEncoder, TextDecoder, setTimeout, clearTimeout, AbortSignal, crypto: webcrypto });
  const { ChatPanelProvider } = mod.exports;

  const work = path.join(tmp, "work");
  const nested = path.join(work, "nested");
  for (const [d, name] of [[work, "work"], [nested, "nested"]]) {
    fs.mkdirSync(d, { recursive: true });
    git(d, "init", "-q", "-b", "main");
    git(d, "remote", "add", "origin", `https://github.com/learner/${name}.git`);
  }
  fs.mkdirSync(path.join(work, "build"), { recursive: true });

  const state = new Map();
  const adult = { profile_id: "p", activity_id: "e".repeat(64), activity_kind: "personal", sdk_tools: { shell: true }, game: { template_tier: "website" } };
  ws.folder = work;
  state.set(FC.FOLDER_CONSENT_KEY, FC.writeFolderConsent(undefined, adult.activity_id, FC.canonicalFolder(work), "full"));
  const win = Object.create(ChatPanelProvider.prototype);
  Object.assign(win, {
    context: { globalState: { get: (k) => state.get(k), update: async (k, v) => { state.set(k, v); } }, workspaceState: { get: () => undefined, update: async () => {} }, secrets: { get: async () => "tok" } },
    cachedProfile: adult, servedWorkspaceRoot: work, _instructorMode: { isInstructor: false }, activeCohortId: "cohort-1",
    nativeHistoryScope: "activity-1", approvedBrowserOrigins: new Set(), coachDisplayName: () => "코치",
    currentTaskStore: () => ({ getView: () => ({ activeTaskId: "task-1" }) }), turnSeatMinor: false,
    resolveCoachCwd: () => work,
  });
  win.taskCommandAllows = new A.TaskCommandAllows();
  win.prompts = [];
  installCommandApproval(win, (prompt) => { win.prompts.push(prompt); return win.pick; });
  const asked = async (command, shellCwd, pick = "허락") => {
    win.prompts.length = 0; win.pick = pick;
    const payload = shellCwd === undefined ? { command } : { command, shellCwd };
    const approved = await win.resolveActionApproval({ requestId: "r", kind: "executeShell", description: command, payload });
    return { approved, modals: win.prompts.length, prompt: win.prompts[0] };
  };

  // What each outcome says about the rule, collected while driving every branch.
  const seen = { silent: [], asked: [], askedAgain: [], newPlaceAsked: false, otherRepoAskedAgain: false, beforeChangesAsksAll: false, hardAgain: false };

  // auto mode (no preset, adult personal seat)
  win.turnApprovalPreset = null;
  let r = await asked("ls -la", work);
  assert.deepEqual([r.approved, r.modals], [true, 0], "auto: a plain command in the work folder runs without asking");
  seen.silent.push("ls");
  r = await asked("rm -rf build", work);
  assert.deepEqual([r.approved, r.modals], [true, 0], "auto: a hard-to-undo command that stays in the work folder runs without asking");
  seen.silent.push("rm-in-folder");
  r = await asked(`rm -rf ${path.join(tmp, "elsewhere")}`, work);
  assert.equal(r.modals, 1, "auto: a hard-to-undo command reaching outside the work folder asks");
  seen.asked.push("rm-outside");

  // outward: new place asks once, then silent, then another repository to the same address asks again
  r = await asked("git push", nested, "허락");
  assert.equal(r.modals, 1, "outward: a send to a new place asks");
  seen.newPlaceAsked = true;
  assert.equal((await asked("git push", nested, undefined)).modals, 0, "outward: the same place from the same repository runs silently");
  r = await asked("git push https://github.com/learner/nested.git", work, "허락");
  assert.equal(r.modals, 1, "outward: the same address from another local repository asks again");
  seen.otherRepoAskedAgain = true;

  // before_changes: every command asks; a hard-to-undo command asks again on rerun (never remembered)
  win.turnApprovalPreset = "before_changes";
  r = await asked("ls -la", work);
  assert.equal(r.modals, 1, "before_changes: a plain command asks");
  seen.beforeChangesAsksAll = true;
  assert.equal((await asked("rm -rf build", work)).modals, 1, "before_changes: a hard-to-undo command asks");
  r = await asked("rm -rf build", work);
  assert.equal(r.modals, 1, "before_changes: the same hard-to-undo command asks again on rerun");
  seen.hardAgain = true;

  // a minor or unknown seat keeps the tiers: a command asks
  win.turnApprovalPreset = null;
  win.turnSeatMinor = true;
  assert.equal((await asked("ls -la", work)).modals, 1, "minor seat: a plain command asks");

  // remembered per-command allow: "이번 작업 동안 이 명령 허용" makes the same command silent; another still asks
  r = await asked("ls -la", work, "이번 작업 동안 이 명령 허용");
  assert.deepEqual([r.approved, r.modals, r.prompt.rememberAllowed], [true, 1, true], "remembered allow: the first run asks and offers to remember");
  r = await asked("ls -la", work, undefined);
  assert.deepEqual([r.approved, r.modals], [true, 0], "remembered allow: the same command then runs without asking");
  seen.silent.push("remembered");
  assert.equal((await asked("pwd", work)).modals, 1, "remembered allow: a different command still asks");
  r = await asked("rm -rf build", work);
  assert.deepEqual([r.modals, r.prompt.rememberAllowed], [1, false], "remembered allow: a hard-to-undo command asks and is never remembered");
  assert.equal((await asked("rm -rf build", work)).modals, 1, "remembered allow: the hard-to-undo command asks again on rerun");
  seen.askedAgain.push("rm-minor");

  // always_ask: the remembered allow above is ignored and no remember option is offered
  win.turnApprovalPreset = "always_ask";
  r = await asked("ls -la", work);
  assert.deepEqual([r.approved, r.modals, r.prompt.rememberAllowed], [true, 1, false], "always_ask: a remembered command asks again, with no remember option");
  r = await asked("ls -la", work);
  assert.deepEqual([r.approved, r.modals], [true, 1], "always_ask: the command asks again on rerun");
  seen.askedAgain.push("always_ask");
  win.turnApprovalPreset = null;
  win.turnSeatMinor = false;

  // folder consent not full: refused before any allow is read, with no modal, in auto mode and under a preset
  // (the open folder is not the activity's own here, so the learner's folder choice applies)
  win.servedWorkspaceRoot = path.join(tmp, "activity-home");
  const denials = [];
  for (const [level, preset] of [["read", null], ["none", null], [undefined, null], ["read", "before_changes"]]) {
    state.set(FC.FOLDER_CONSENT_KEY, level ? FC.writeFolderConsent(undefined, adult.activity_id, FC.canonicalFolder(work), level) : undefined);
    win.turnApprovalPreset = preset;
    win.prompts.length = 0; win.pick = "허락";
    const ok = await win.resolveActionApproval({ requestId: "r", kind: "executeShell", description: "ls -la", payload: { command: "ls -la", shellCwd: work } }, undefined, (src) => denials.push(src));
    assert.deepEqual([ok, win.prompts.length], [false, 0], `folder consent ${level ?? "undecided"} (${preset ?? "auto"}): the command is refused without asking`);
  }
  assert.deepEqual(denials, ["folder", "folder", "folder", "folder"], "folder consent: each refusal names the folder");
  seen.refused = true;
  state.set(FC.FOLDER_CONSENT_KEY, FC.writeFolderConsent(undefined, adult.activity_id, FC.canonicalFolder(work), "full"));
  win.turnApprovalPreset = null;
  r = await asked("ls -la", work);
  assert.deepEqual([r.approved, r.modals], [true, 0], "folder consent full: auto runs the plain command without asking");
  win.servedWorkspaceRoot = work;

  // ── The words ──
  const rows = (runtime, sdk_tools, approvals = []) => AC.aiCapabilities({ sdk_tools }, runtime, approvals);
  const shellRow = (list) => list.find((x) => x.key === "shell");
  const on = shellRow(rows("agent-sdk", { shell: true }));
  const sentences = [AC.aiCapabilityState(on), AC.SHELL_PANEL_NOTE];
  assert.ok(AC.SHELL_PANEL_NOTE.split(/(?<=요\.)\s*/).filter(Boolean).length <= 2, "the shell note is at most two short sentences (panel: at most three lines)");

  // No sentence says a case is never or always asked: the outcomes above include a command that runs silently, a
  // command that asks, and one that asks again, so absolute words about any of them would contradict a branch.
  // A remembered command (silent) and always_ask (the same command asks again), and a folder refusal (no run at all),
  // also mean no sentence may promise that a command always runs or is always asked.
  assert.ok(seen.silent.length > 0 && seen.asked.length > 0 && seen.beforeChangesAsksAll && seen.hardAgain && seen.otherRepoAskedAgain && seen.newPlaceAsked);
  assert.ok(seen.silent.includes("remembered") && seen.askedAgain.includes("always_ask") && seen.askedAgain.includes("rm-minor") && seen.refused);
  for (const s of sentences) {
    assert.ok(!/모든|항상|언제나|절대|한 번도|꼭|반드시|않아요|안 물어|묻지 않(?!고)/.test(s.replace("안 해요", "")), `no absolute claim: ${s}`);
    assert.ok(!/^물어봐요$/.test(s), "the row does not say plainly that commands are asked (rm -rf and a send can run without asking)");
  }
  assert.match(AC.aiCapabilityState(on), /바로/, "the chip says commands can run at once");
  assert.match(AC.aiCapabilityState(on), /물어/, "the chip says commands can be asked");
  assert.match(AC.SHELL_PANEL_NOTE, /바로/, "the note says commands run without asking at times");
  assert.match(AC.SHELL_PANEL_NOTE, /되돌리기 어렵/, "the note names hard-to-undo commands (in the folder they can run without asking, outside they ask)");
  assert.match(AC.SHELL_PANEL_NOTE, /새 곳/, "the note names sending to a new place as a kind that can ask");
  assert.match(AC.SHELL_PANEL_NOTE, /다시/, "the note says it can ask again");
  assert.match(AC.SHELL_PANEL_NOTE, /언제든/, "the note says it can happen at any time");
  assert.ok(/^[가-힣0-9 .,]+$/.test(AC.SHELL_PANEL_NOTE.replace(/\s/g, " ")) , "plain Korean, no jargon or symbols");

  // A seat whose shell is off reads 안 해요, with no sentence that says commands run.
  for (const off of [rows("agent-sdk", { shell: false }), rows("agent-sdk", undefined), rows("proxy", { shell: true }), AC.aiCapabilities(null, "agent-sdk")]) {
    assert.equal(AC.aiCapabilityState(shellRow(off)), "안 해요", "shell off: the command row says 안 해요");
  }
  console.log("shell-approval-words OK");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
