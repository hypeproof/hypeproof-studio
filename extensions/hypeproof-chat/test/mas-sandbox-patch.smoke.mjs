// MAS build: what VS Code core must not do, or must do differently, under App Sandbox
// (scripts/patches/core/hps-mas-sandbox.patch, REQ-STUDIO-MAS-CORE).
// 1. The patch applies to the pristine VS Code 1.116 files.
// 2. The folder list (hpsMasFolderAccess.ts) keeps, restores and bounds the bookmarks.
// 3. The patched methods are extracted from the pristine AND the patched files and run against
//    stand-ins: they change under the MAS flag, and equal upstream without it.
// This does not start Studio. Access after a relaunch was measured with a small Electron app on
// 2026-12-13; the first packaged proof is mas-sandbox-smoke.mjs on a release with this patch.
//   node --experimental-strip-types test/mas-sandbox-patch.smoke.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const here = path.dirname(fileURLToPath(import.meta.url));
const ts = createRequire(import.meta.url)("typescript");
const coreDir = path.resolve(here, "../../..", "scripts/patches/core");
const patch = path.join(coreDir, "hps-mas-sandbox.patch");
const upstream = path.join(coreDir, "upstream");
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const js = (source) => ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;

/** Runs an import-free source and returns the named exports. */
function load(source, names, context = {}) {
  vm.createContext(context);
  vm.runInContext(js(source.replace(/^export /gm, "")) + "\n" + names.map((n) => `this.${n} = ${n};`).join(" "), context);
  return context;
}
/** The text from `from` up to `to`; both must be there. */
function between(text, from, to, what) {
  const start = text.indexOf(from), end = text.indexOf(to, start + from.length);
  assert.ok(start >= 0 && end > start, `${what} not found`);
  return text.slice(start, end);
}
const plain = (value) => JSON.parse(JSON.stringify(value));

const DIALOG = "src/vs/platform/dialogs/electron-main/dialogMainService.ts";
const SHELL = "src/vs/platform/shell/node/shellEnv.ts";
const PROFILES = "src/vs/platform/terminal/node/terminalProfiles.ts";
const ALLOWED = "src/vs/platform/extensionManagement/common/allowedExtensionsService.ts";
const TERMINAL = "src/vs/workbench/contrib/terminal/browser/terminalService.ts";
const TERMINAL_VIEW = "src/vs/workbench/contrib/terminal/browser/terminal.contribution.ts";
const MENUBAR = "src/vs/workbench/browser/parts/titlebar/menubarControl.ts";
const EXTENSIONS = "src/vs/workbench/contrib/extensions/browser/extensions.contribution.ts";
const FOLDERS = "src/vs/platform/dialogs/electron-main/hpsMasFolderAccess.ts";
const FLAGS = "src/vs/platform/product/common/hpsMas.ts";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hps-mas-sandbox-"));
try {
  // 1. Apply to the pristine copies.
  for (const rel of [DIALOG, SHELL, PROFILES, ALLOWED, TERMINAL, TERMINAL_VIEW, MENUBAR, EXTENSIONS]) {
    fs.mkdirSync(path.join(tmp, path.dirname(rel)), { recursive: true });
    fs.copyFileSync(path.join(upstream, rel), path.join(tmp, rel));
  }
  run("git", ["init", "-q"], tmp);
  run("git", ["apply", patch], tmp);
  const before = (rel) => fs.readFileSync(path.join(upstream, rel), "utf8");
  const after = (rel) => fs.readFileSync(path.join(tmp, rel), "utf8");
  for (const rel of [FOLDERS, FLAGS]) assert.doesNotMatch(after(rel), /^\s*import /m, `${rel} stays import-free`);

  // 2. The flags: only the exact values count.
  const { hpsIsMasProduct, hpsIsMasProcess } = load(after(FLAGS), ["hpsIsMasProduct", "hpsIsMasProcess"]);
  assert.equal(hpsIsMasProduct({ hpsDistribution: "mas" }), true);
  assert.equal(hpsIsMasProcess({ mas: true }), true);
  for (const value of [undefined, false, "direct", "MAS", 1]) {
    assert.equal(hpsIsMasProduct({ hpsDistribution: value }), false, `product ${value}`);
    assert.equal(hpsIsMasProcess({ mas: value }), false, `process ${value}`);
  }

  // 3. The folder list.
  const { HpsMasFolderAccess, HPS_MAS_MAX_FOLDERS } = load(after(FOLDERS), ["HpsMasFolderAccess", "HPS_MAS_MAX_FOLDERS"]);
  const host = (stored, { refuse = [], readOnly = false } = {}) => {
    const h = {
      stored, started: [], warnings: [],
      read: () => h.stored,
      write: (text) => { if (readOnly) throw Error("EROFS"); h.stored = text; },
      start: (bookmark) => { if (refuse.includes(bookmark)) throw Error("not usable"); h.started.push(bookmark); },
      warn: (message) => h.warnings.push(message),
    };
    return h;
  };
  const folders = (h) => JSON.parse(h.stored);
  {
    const h = host(undefined);
    new HpsMasFolderAccess(h).restore();
    assert.deepEqual([h.started, h.warnings], [[], []], "a first launch has nothing to restore");
    new HpsMasFolderAccess(h).remember(["/Users/u/a", "/Users/u/b"], ["A", "B"]);
    new HpsMasFolderAccess(h).remember(["/Users/u/b"], ["B2"]);
    assert.deepEqual(folders(h), [{ path: "/Users/u/b", bookmark: "B2" }, { path: "/Users/u/a", bookmark: "A" }], "newest first, one entry per folder");
    new HpsMasFolderAccess(h).restore(); // the next launch
    assert.deepEqual(h.started, ["B2", "A"]);
  }
  {
    const h = host(undefined);
    for (const bookmarks of [undefined, [], [""]]) new HpsMasFolderAccess(h).remember(["/Users/u/a"], bookmarks);
    new HpsMasFolderAccess(h).remember([], []); // cancelled
    assert.equal(h.stored, undefined, "no bookmark, nothing stored");
  }
  {
    const h = host(JSON.stringify([{ path: "/Volumes/usb", bookmark: "GONE" }, { path: "/Users/u/a", bookmark: "A" }]), { refuse: ["GONE"] });
    const kept = h.stored;
    new HpsMasFolderAccess(h).restore();
    assert.deepEqual(h.started, ["A"], "one unusable bookmark does not stop the others");
    assert.equal(h.warnings.length, 1);
    assert.equal(h.stored, kept, "a drive that is not connected today stays in the list");
  }
  for (const broken of ["{", "{}", "null", '[1, null, {"path": 1, "bookmark": "x"}]']) {
    const h = host(broken);
    new HpsMasFolderAccess(h).restore();
    assert.deepEqual(h.started, [], `an unreadable list must not stop the launch: ${broken}`);
    new HpsMasFolderAccess(h).remember(["/Users/u/a"], ["A"]);
    assert.deepEqual(folders(h), [{ path: "/Users/u/a", bookmark: "A" }]);
  }
  {
    const h = host(undefined);
    for (let i = 0; i < HPS_MAS_MAX_FOLDERS + 5; i++) new HpsMasFolderAccess(h).remember([`/f/${i}`], [`b${i}`]);
    assert.equal(folders(h).length, HPS_MAS_MAX_FOLDERS);
    assert.equal(folders(h)[0].path, `/f/${HPS_MAS_MAX_FOLDERS + 4}`, "the oldest folders leave first");
    const full = host(undefined, { readOnly: true });
    new HpsMasFolderAccess(full).remember(["/a"], ["A"]);
    assert.equal(full.warnings.length, 1, "a failed write is logged, the picked folder still opens");
  }

  // 4. The open panel: the real showOpenDialog, with stand-ins for Electron and the queue.
  const dialogClass = (text) => {
    const ctor = between(text, "\tconstructor(", "\tpickFileFolder(", "constructor")
      .replace(/@I\w+ private readonly (\w+): \w+/g, "readonly $1: any");
    const open = between(text, "\tasync showOpenDialog(", "\tprivate acquireFileDialogLock(", "showOpenDialog");
    return `class D { hpsMasFolderAccess: any;\n${ctor}\n${open}\nnormalizePaths(p: string[]) { return p; } acquireFileDialogLock() { return {}; } getWindowDialogQueue() { return { queue: (f: any) => f() }; } }`;
  };
  const dialog = async (text, mas, { bookmarks } = {}) => {
    const files = new Map([["/ud/hpsFolderAccess.json", JSON.stringify([{ path: "/Users/u/old", bookmark: "OLD" }])]]);
    const seen = { started: [], options: undefined, files };
    const context = load(dialogClass(text), ["D"], {
      process: { mas, platform: "darwin" }, hpsIsMasProcess, HpsMasFolderAccess, join: path.posix.join,
      existsSync: (f) => files.has(f), readFileSync: (f) => files.get(f), writeFileSync: (f, t) => files.set(f, t),
      Promises: { exists: async () => true }, dispose: () => {},
      electron: {
        app: { getPath: () => "/ud", startAccessingSecurityScopedResource: (b) => { seen.started.push(b); return () => {}; } },
        dialog: { showOpenDialog: async (...args) => { seen.options = args.at(-1); return { canceled: false, filePaths: ["/Users/u/new"], bookmarks }; } },
      },
    });
    const service = new context.D({ error() {}, warn() {} }, {});
    const asked = { properties: ["openDirectory"] };
    seen.result = await service.showOpenDialog(asked, undefined);
    assert.deepEqual(asked, { properties: ["openDirectory"] }, "the caller's options are not changed");
    return seen;
  };
  {
    const mas = await dialog(after(DIALOG), true, { bookmarks: ["NEW"] });
    assert.deepEqual(mas.started, ["OLD"], "known folders are reopened when the main process starts");
    assert.equal(mas.options.securityScopedBookmarks, true);
    assert.deepEqual(JSON.parse(mas.files.get("/ud/hpsFolderAccess.json")).map((f) => f.path), ["/Users/u/new", "/Users/u/old"]);
    const direct = await dialog(after(DIALOG), undefined), pristine = await dialog(before(DIALOG), undefined);
    assert.deepEqual(plain(direct), plain(pristine), "the direct build asks the panel for exactly what upstream asks");
    assert.deepEqual([direct.started, direct.options], [[], { properties: ["openDirectory"] }]);
  }

  // 5. The login shell is not started on MAS, and is started exactly as before elsewhere.
  const shellEnv = async (text, mas) => {
    const started = [];
    const context = load(between(text, "export async function getResolvedShellEnv(", "async function doResolveUnixShellEnv(", "getResolvedShellEnv"), ["getResolvedShellEnv"], {
      process: { mas }, hpsIsMasProcess, isWindows: false, isLaunchedFromCli: () => false, unixShellEnvPromise: undefined,
      Promises: { withAsyncBody: (f) => new Promise((res, rej) => f(res, rej)) }, setTimeout, clearTimeout, clamp: (v) => v,
      CancellationTokenSource: class { token = {}; dispose() {} }, doResolveUnixShellEnv: async () => { started.push(1); return { PATH: "/from/shell" }; },
    });
    const env = await context.getResolvedShellEnv({ getValue: () => undefined }, { trace() {} }, {}, {});
    return { started: started.length, env: plain(env) };
  };
  assert.deepEqual(await shellEnv(after(SHELL), true), { started: 0, env: {} });
  assert.deepEqual(await shellEnv(before(SHELL), true), { started: 1, env: { PATH: "/from/shell" } }, "negative control: upstream starts it on MAS");
  assert.deepEqual(await shellEnv(after(SHELL), undefined), await shellEnv(before(SHELL), undefined));

  // 6. Shell profiles: /etc/shells is never read on MAS.
  const profiles = async (text, mas) => {
    const context = load(between(text, "export function detectAvailableProfiles(", "async function detectAvailableWindowsProfiles(", "detectAvailableProfiles"), ["detectAvailableProfiles"], {
      process: { mas, env: {} }, hpsIsMasProcess, isWindows: false, isLinux: false, isString: (v) => typeof v === "string", isObject: (v) => !!v && typeof v === "object",
      pfs: { SymlinkSupport: {} }, fs: { promises: {} }, TerminalSettingId: {}, detectAvailableUnixProfiles: async () => ["zsh"],
    });
    return plain(await context.detectAvailableProfiles(undefined, undefined, true, { getValue: () => undefined }));
  };
  assert.deepEqual([await profiles(after(PROFILES), true), await profiles(after(PROFILES), undefined), await profiles(before(PROFILES), true)], [[], ["zsh"], ["zsh"]]);

  // 7. Extensions that did not come with the app are refused on MAS, whatever the settings allow.
  const allowed = (text, hpsDistribution, value) => {
    const body = between(text, "\tisAllowed(", "\t\tlet id: string", "isAllowed").replace(/: true \| IMarkdownString \{/, ": any {").replace(/isAllowed\([^)]*\}\)/, "isAllowed(extension: any)");
    const context = load(`class A { productService: any; _allowedExtensionsConfigValue: any;\n${body}\n\t\treturn "upstream rules";\n\t}\n}`, ["A"], {
      hpsIsMasProduct, MarkdownString: class { constructor(value) { this.value = value; } }, nls: { localize: (_key, message) => message },
    });
    const service = Object.assign(new context.A(), { productService: { hpsDistribution }, _allowedExtensionsConfigValue: value });
    return plain(service.isAllowed({ id: "someone.tool", publisherDisplayName: undefined }));
  };
  for (const value of [undefined, { "*": true, "someone.tool": true }]) {
    assert.match(allowed(after(ALLOWED), "mas", value).value, /only the extensions that come with it/);
    assert.deepEqual(allowed(after(ALLOWED), undefined, value), allowed(before(ALLOWED), undefined, value), "the direct build keeps upstream's answer");
  }
  assert.equal(allowed(before(ALLOWED), "mas", undefined), true, "negative control: upstream allows it");

  // The refusal is shown inside a Korean sentence ("{0} 때문에 이 확장을 설치할 수 없습니다."), so it needs Korean text.
  const korean = JSON.parse(fs.readFileSync(path.join(coreDir, "korean/overrides.json"), "utf8"));
  const added = [...fs.readFileSync(patch, "utf8").matchAll(/^\+.*nls\.localize\('([^']+)'/gm)].map((m) => m[1]);
  assert.deepEqual(added, ["hps mas extension not allowed"]);
  assert.match(korean["vs/platform/extensionManagement/common/allowedExtensionsService"][added[0]], /[가-힣]기$/);

  // 8. What the workbench shows: evaluate each patched expression under both flags.
  const evaluate = (expression, hpsDistribution, extra = {}) => plain(vm.runInNewContext(`(${js(`x = ${expression}`).trim().replace(/;$/, "")})`, {
    x: undefined, hpsIsMasProduct, product: { hpsDistribution }, ContextKeyExpr: { false: () => "never" }, ...extra,
  }) ?? null);
  const support = /_processSupportContextKey\.set\((.+)\);/;
  const desktop = { isWeb: false };
  assert.equal(evaluate(support.exec(after(TERMINAL))[1], "mas", desktop), false, "terminal commands are off on MAS");
  assert.equal(evaluate(support.exec(after(TERMINAL))[1], undefined, desktop), evaluate(support.exec(before(TERMINAL))[1], undefined, desktop));
  const when = /\.\.\.\((hpsIsMasProduct\(product\) \? .+)\),$/m;
  for (const [rel, anchor] of [[TERMINAL_VIEW, "ctorDescriptor: new SyncDescriptor(TerminalViewPane)"], [MENUBAR, "order: 7"]]) {
    const text = after(rel), hit = when.exec(text);
    assert.ok(hit && text.slice(hit.index + hit[0].length).trimStart().startsWith(anchor), `${rel}: the condition is on the terminal entry`);
    assert.deepEqual(evaluate(hit[1], "mas"), { when: "never" });
    assert.equal(evaluate(hit[1], undefined), null, "the direct build adds no condition");
  }
  const local = /if \((this\.extensionManagementServerService\.localExtensionManagementServer.*)\) \{\n\t\t\thasLocalServerContext/;
  const server = (text, flag) => {
    const expression = local.exec(text)[1].replace("this.extensionManagementServerService.localExtensionManagementServer", "server");
    return !!evaluate(`!!(${expression})`, flag, { server: {} });
  };
  assert.deepEqual([server(after(EXTENSIONS), "mas"), server(after(EXTENSIONS), undefined), server(before(EXTENSIONS), "mas")], [false, true, true], "install commands are hidden on MAS only");

  console.log("mas-sandbox-patch: ok (folder access, login shell, shell profiles, extensions, terminal entries; direct build equals upstream)");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
