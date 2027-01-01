// REQ-I25 — no upstream feedback or help links.
//   node --experimental-strip-types test/product-links.smoke.mjs
// 1. The real scripts/apply-product-overrides.sh on a product.json with the addresses the base sets; control: without its del(...) line.
// 2. hps-upstream-feedback.patch applies to the pristine VS Code 1.116 files; the patched code runs against stand-ins.
//    Controls: the pristine code without an address, and the patched code with one.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ts = createRequire(import.meta.url)("typescript");
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const read = (p) => fs.readFileSync(path.join(repo, p), "utf8");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hps-product-links-"));

// What vscodium-base/prepare_vscode.sh writes at the pinned commit.
const go = "https://go.microsoft.com/fwlink/?";
const LINKS = {
  reportIssueUrl: "https://github.com/VSCodium/vscodium/issues/new", requestFeatureUrl: `${go}LinkID=533482`, documentationUrl: `${go}LinkID=533484#vscode`,
  introductoryVideosUrl: `${go}linkid=832146`, tipsAndTricksUrl: `${go}linkid=852118`,
  keyboardShortcutsUrlMac: `${go}linkid=832143`, keyboardShortcutsUrlWin: `${go}linkid=832145`, keyboardShortcutsUrlLinux: `${go}linkid=832144`,
};
const names = Object.keys(LINKS).sort();
const present = (product) => Object.keys(product).filter((k) => names.includes(k)).sort();

function finished(script) {
  const product = path.join(tmp, "product.json");
  fs.writeFileSync(product, JSON.stringify({ ...LINKS, licenseUrl: "https://example.invalid/base", kept: "yes" }));
  const env = { ...process.env, PRODUCT_JSON: product, HPS_VERSION: "1.2.3" };
  delete env.HPS_DISTRIBUTION;
  for (const k of script.matchAll(/\$\{(HPS_[A-Z0-9_]+):\?/g)) env[k[1]] = "fixture";
  // Beside the real one, so that it finds resolve-version.sh.
  const file = path.join(tmp, "scripts", "apply.sh");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.copyFileSync(path.join(repo, "scripts/resolve-version.sh"), path.join(tmp, "scripts/resolve-version.sh"));
  fs.writeFileSync(file, script);
  execFileSync("bash", [file], { env, stdio: "pipe" });
  return JSON.parse(fs.readFileSync(product, "utf8"));
}

/** Runs one VS Code file with every import replaced by a stand-in; `given` names the ones that matter. */
function load(root, rel, given) {
  const { outputText } = ts.transpileModule(fs.readFileSync(path.join(root, rel), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, experimentalDecorators: true, useDefineForClassFields: false, esModuleInterop: true } });
  const known = new Map();
  const stand = (name) => {
    if (name in given) return given[name];
    if (!known.has(name)) known.set(name, new Proxy(class { _register(x) { return x; } }, {
      get: (t, p) => (typeof p === "symbol" || p in t ? t[p] : stand(`${name}.${p}`)),
      apply: () => stand(`${name}()`),
      construct: (t, args, nt) => Reflect.construct(t, args, nt),
    }));
    return known.get(name);
  };
  const mod = { exports: {} };
  new Function("exports", "require", "module", outputText)(mod.exports, (id) => new Proxy({}, {
    get: (_, p) => (p === "__esModule" ? true : p === "default" ? given[path.basename(id, ".js")] : stand(String(p))),
  }), mod);
  return { ...mod.exports, stand };
}

const REL = {
  common: "src/vs/workbench/contrib/issue/common/issue.contribution.ts",
  native: "src/vs/workbench/contrib/issue/electron-browser/issue.contribution.ts",
  service: "src/vs/workbench/contrib/issue/electron-browser/issueService.ts",
  troubleshoot: "src/vs/workbench/contrib/issue/browser/issueTroubleshoot.ts",
  running: "src/vs/workbench/contrib/extensions/electron-browser/runtimeExtensionsEditor.ts",
  slow: "src/vs/workbench/contrib/extensions/electron-browser/extensionsSlowActions.ts",
  bisect: "src/vs/workbench/services/extensionManagement/browser/extensionBisect.ts",
};

/** Every way to the form that is open in this tree with this product. */
async function ways(root, product) {
  const open = [];
  const text = { localize: (_k, message) => message, localize2: (_k, message) => message };
  const settings = { getValue: () => true, onDidChangeConfiguration: (f) => { settings.changed = f; } };
  const accessorOf = (stand, services) => ({ get: (id) => Object.entries(services).find(([name]) => stand(name) === id)?.[1] ?? assert.fail("a service this test does not know") });

  const commands = new Map();
  { // menu, command list and the command itself
    const menus = [];
    const { BaseIssueContribution } = load(root, REL.common, { ...text, MenuRegistry: { appendMenuItem: (menu, item) => menus.push(item) }, CommandsRegistry: { registerCommand: (c) => commands.set(c.id, c.handler) } });
    new BaseIssueContribution(product, { getValue: () => true });
    if (menus.length) open.push("menu and command list");
    const command = commands.get("workbench.action.openIssueReporter");
    command?.({ get: () => ({ openReporter: () => open.push("command") }) });
  }
  { // performance report and quick access
    const actions = [];
    let quick = 0, Contribution;
    load(root, REL.native, { ...text, registerAction2: (a) => actions.push(a), Registry: { as: () => ({ registerWorkbenchContribution: (c) => { Contribution = c; }, registerQuickAccessProvider: () => { quick++; return { dispose() {} }; } }) } });
    new Contribution(product, settings);
    settings.changed?.({}); settings.changed = undefined;
    if (actions.length) open.push("performance report");
    if (quick) open.push("quick access");
  }
  { // the service every direct caller uses
    const { NativeIssueService } = load(root, REL.service, { ...text, product, ExtensionType: { System: 0 }, getZoomLevel: () => 0 });
    let opened = 0;
    const service = new NativeIssueService({ openReporter: async () => { opened++; } }, { getColorTheme: () => ({ getColor: () => undefined }) }, { getInstalled: async () => [] }, {},
      { isWorkspaceTrusted: () => true }, { getCurrentExperiments: async () => [] }, { getSessions: async () => [] }, { isPure: async () => ({ isPure: true }) });
    await service.openReporter();
    if (opened) open.push("form");
  }
  { // "Troubleshoot Issue..."
    const actions = [];
    load(root, REL.troubleshoot, { ...text, product, registerAction2: (a) => actions.push(a.name) });
    if (actions.includes("TroubleshootIssueAction")) open.push("troubleshooting");
  }
  { // the running-extensions list
    const { RuntimeExtensionsEditor } = load(root, REL.running, { ...text, product });
    const editor = Object.assign(Object.create(RuntimeExtensionsEditor.prototype), { _instantiationService: { createInstance: () => ({}) } });
    if (editor._createReportExtensionIssueAction({ marketplaceInfo: {} })) open.push("running extensions: report");
    if (editor._createSlowExtensionAction({ unresponsiveProfile: {} })) open.push("running extensions: slow");
  }
  { // an extension that blocks the editor: the lookup of its issue page, and the button
    let requests = 0;
    const { createSlowExtensionAction, stand } = load(root, REL.slow, { ...text, product, URI: { parse: (u) => ({ with: () => ({ toString: () => new URL(u).origin }) }) }, CancellationToken: {}, asText: async () => '{"total_count":0}' });
    const accessor = accessorOf(stand, { IRequestService: { request: async () => { requests++; return {}; } }, IInstantiationService: { createInstance: () => ({}) } });
    const action = await createSlowExtensionAction(accessor, { bugs: { url: "https://github.com/o/r/issues" } }, {});
    if (requests) open.push("slow extension: request");
    if (action) open.push("slow extension: button");
  }
  { // the end of the extension bisect, with the command as registered above
    const actions = [];
    const { stand } = load(root, REL.bisect, { ...text, registerAction2: (a) => actions.push(a) });
    let disabled, reset = 0;
    const accessor = accessorOf(stand, {
      IHostService: { reload() {} }, IDialogService: { confirm: async () => ({ confirmed: true, checkboxChecked: true }) }, IProductService: product,
      "createDecorator()": { isActive: true, next: async () => ({ id: "a.b", bad: false }), reset: async () => { reset++; } }, 
      ICommandService: { executeCommand: async (id) => { if (!commands.has(id)) throw new Error(`command '${id}' not found`); } },
      IGlobalExtensionEnablementService: { disableExtension: async (e) => { disabled = e.id; } },
    });
    const next = Object.create(actions.map((A) => A.prototype).find((p) => typeof p._checkForBad === "function"));
    await next.run(accessor, false).catch(() => {});
    assert.equal(disabled, "a.b", "the extension it found is switched off");
    if (reset !== 1) open.push("bisect does not end");
  }
  return open;
}

try {
  // 1. The finished product.json.
  const script = read("scripts/apply-product-overrides.sh");
  const done = finished(script);
  assert.deepEqual(present(done), [], "no upstream link is left");
  assert.ok(!/VSCodium|microsoft\.com|issues\/new/i.test(JSON.stringify(done)), "nor its address under another name");
  assert.equal(done.kept, "yes");
  assert.match(done.licenseUrl, /hypeproof-studio\/blob\/main\/LICENSE$/, "the licence entry stays");
  const line = script.split("\n").filter((l) => /^\s+\| del\(\.reportIssueUrl/.test(l));
  assert.equal(line.length, 1);
  assert.deepEqual(present(finished(script.replace(`${line[0]}\n`, ""))), names, "control: without the line the base's addresses stay");
  for (const build of ["build-mac.yml", "build-windows.yml"]) assert.match(read(`.github/workflows/${build}`), /run: bash \.\.\/scripts\/apply-product-overrides\.sh/, `${build} runs the same script`);

  // The release gate on the same two files.
  const gate = /LINKS=\$\(jq -r '([^']+)' "\$PJSON"\)/.exec(read("scripts/verify-branding.sh"))?.[1];
  const links = (product) => execFileSync("jq", ["-r", gate], { input: JSON.stringify(product), encoding: "utf8" }).trim();
  assert.equal(links(done), "");
  assert.deepEqual(links({ ...done, ...LINKS }).split(", ").sort(), names, "control: the gate names each address");
  assert.equal(links({ ...done, defaultChatAgent: { documentationUrl: "x" } }), "", "only the menu's addresses count");

  // 2. The core patch.
  const upstream = path.join(repo, "scripts/patches/core/upstream"), patched = path.join(tmp, "patched");
  for (const rel of Object.values(REL)) { fs.mkdirSync(path.dirname(path.join(patched, rel)), { recursive: true }); fs.copyFileSync(path.join(upstream, rel), path.join(patched, rel)); }
  execFileSync("git", ["init", "-q"], { cwd: patched });
  execFileSync("git", ["apply", "--ignore-whitespace", path.join(repo, "scripts/patches/core/hps-upstream-feedback.patch")], { cwd: patched, stdio: "pipe" });
  const with_ = { nameLong: "Studio", nameShort: "Studio", reportIssueUrl: "https://example.invalid/new" }, without = { nameLong: "Studio", nameShort: "Studio" };
  const all = ["menu and command list", "command", "performance report", "quick access", "form", "troubleshooting", "running extensions: report", "running extensions: slow", "slow extension: request", "slow extension: button"];
  assert.deepEqual(await ways(patched, without), [], "no way to the form is open");
  assert.deepEqual(await ways(patched, with_), all, "control: with an address the patched code is as before");
  assert.deepEqual(await ways(upstream, without), ["quick access", "form", "troubleshooting", "running extensions: report", "running extensions: slow", "slow extension: request", "slow extension: button", "bisect does not end"], "control: without the patch these stay open");
  console.log("product-links: OK");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
