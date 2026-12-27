// MAS build: the static IPC sockets fit under the macOS sun_path limit inside the App Sandbox
// container, and nothing changes outside a MAS build (scripts/patches/core/hps-mas-ipc-handle.patch).
// 1. The patch applies to the pristine VS Code 1.116 ipc.net.ts.
// 2. createStaticIPCHandle is extracted from the pristine AND the patched file and run against
//    stand-ins: on a MAS build (darwin + process.mas) the handle is in the sandbox temp directory,
//    is shorter than 103 characters, raises no warning, and is stable per data dir and distinct per
//    data dir and type. On darwin without process.mas, on Linux (with and without XDG_RUNTIME_DIR) and
//    on Windows the patched function returns exactly what the pristine one returns.
//   node --experimental-strip-types test/mas-ipc-handle-patch.smoke.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const here = path.dirname(fileURLToPath(import.meta.url));
const ts = createRequire(import.meta.url)("typescript");
const repo = path.resolve(here, "../../..");
const coreDir = path.join(repo, "scripts/patches/core");
const patch = path.join(coreDir, "hps-mas-ipc-handle.patch");
const REL = "src/vs/base/parts/ipc/node/ipc.net.ts";
const PURE_REL = "src/vs/base/parts/ipc/node/hpsMasIpcHandle.ts";
const MAC_LIMIT = 103; // safeIpcPathLengths[Platform.Mac]; validateIPCHandleLength warns at length >= limit
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const js = (source) => ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;

/** createStaticIPCHandle (+ validateIPCHandleLength) from one ipc.net.ts, run against stand-ins. */
function loadHandle(file, pure) {
  const text = fs.readFileSync(file, "utf8");
  const start = text.indexOf("export function createStaticIPCHandle(");
  const end = text.indexOf("export class Server extends IPCServer");
  assert.ok(start > 0 && end > start, `createStaticIPCHandle not found in ${file}`);
  const fnSource = text.slice(start, end).replace(/^export /gm, "");
  return (env) => {
    const warnings = [];
    const pathMod = env.platform === "win32" ? path.win32 : path.posix;
    const context = {
      createHash,
      join: (...parts) => pathMod.join(...parts),
      tmpdir: () => env.tmpdir,
      process: { platform: env.platform, mas: env.mas, env: env.env ?? {} },
      XDG_RUNTIME_DIR: env.xdg,
      platform: env.platform === "darwin" ? 1 : env.platform === "linux" ? 2 : 3,
      safeIpcPathLengths: { 1: MAC_LIMIT, 2: 107 },
      console: { warn: (m) => warnings.push(m) },
      ...(pure ?? {}),
    };
    vm.createContext(context);
    vm.runInContext(js(fnSource) + "\nthis.__f = createStaticIPCHandle;", context);
    const handle = context.__f(env.dir, env.type ?? "main", env.version ?? "2026.1206.0");
    return { handle, warnings };
  };
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hps-mas-ipc-"));
try {
  // 1. Apply to the pristine copy.
  fs.mkdirSync(path.join(tmp, path.dirname(REL)), { recursive: true });
  fs.copyFileSync(path.join(coreDir, "upstream", REL), path.join(tmp, REL));
  run("git", ["init", "-q"], tmp);
  run("git", ["apply", "--check", patch], tmp);
  run("git", ["apply", patch], tmp);
  const patched = fs.readFileSync(path.join(tmp, REL), "utf8");
  assert.match(patched, /import \{ hpsMasIpcSocketName, hpsUseMasIpcHandle \} from '\.\/hpsMasIpcHandle\.js';/);
  assert.ok(fs.existsSync(path.join(tmp, PURE_REL)), "the helper file is added");
  const pureSource = fs.readFileSync(path.join(tmp, PURE_REL), "utf8");
  assert.doesNotMatch(pureSource, /^\s*import /m, "the helper stays import-free");

  // 2. The pure helper.
  const pureCtx = {};
  vm.createContext(pureCtx);
  vm.runInContext(js(pureSource.replace(/^export /gm, "")) + "\nthis.hpsUseMasIpcHandle = hpsUseMasIpcHandle; this.hpsMasIpcSocketName = hpsMasIpcSocketName;", pureCtx);
  const pure = { hpsUseMasIpcHandle: pureCtx.hpsUseMasIpcHandle, hpsMasIpcSocketName: pureCtx.hpsMasIpcSocketName };
  assert.equal(pure.hpsUseMasIpcHandle("darwin", true), true);
  for (const [p, m] of [["darwin", undefined], ["darwin", false], ["darwin", "true"], ["darwin", 1], ["linux", true], ["win32", true]]) {
    assert.equal(pure.hpsUseMasIpcHandle(p, m), false, `only darwin with process.mas === true: ${p}/${String(m)}`);
  }

  const pristineHandle = loadHandle(path.join(coreDir, "upstream", REL));
  const patchedHandle = loadHandle(path.join(tmp, REL), pure);

  // 3. MAS build: the container paths measured in the 2026-12-11 spike.
  const containerFor = (user) => `/Users/${user}/Library/Containers/ai.hypeproof.studio/Data`;
  const spikeDir = `${containerFor("jay.lee")}/Library/Application Support/HypeProof Studio`;
  const before = pristineHandle({ platform: "darwin", mas: true, dir: spikeDir, tmpdir: `${containerFor("jay.lee")}/tmp` });
  assert.equal(before.handle.length, 118, "the measured spike failure: 118 characters in the container");
  assert.equal(before.warnings.length, 1, "upstream warns (and the main process then quits)");
  for (const user of ["a", "jay.lee", "a-23-character-username"]) {
    const dir = `${containerFor(user)}/Library/Application Support/HypeProof Studio`;
    const tmpdir = `${containerFor(user)}/tmp`; // os.tmpdir() under the sandbox, measured on mac2
    const env = { platform: "darwin", mas: true, dir, tmpdir };
    const { handle, warnings } = patchedHandle(env);
    const scope = createHash("sha256").update(dir).digest("hex").slice(0, 8);
    assert.equal(handle, `${tmpdir}/${scope}-2026-main.sock`, `MAS handle is in the sandbox temp dir (${user})`);
    assert.ok(handle.length < MAC_LIMIT, `MAS handle fits: ${handle.length} < ${MAC_LIMIT} (${user})`);
    assert.deepEqual(warnings, [], `no length warning (${user})`);
    assert.equal(patchedHandle(env).handle, handle, "stable for the same data dir (second instance finds the first)");
    assert.notEqual(patchedHandle({ ...env, dir: `${dir}-2` }).handle, handle, "a second --user-data-dir gets its own socket");
    assert.notEqual(patchedHandle({ ...env, type: "shared" }).handle, handle, "distinct per handle type");
  }

  // 4. Everything that is not a MAS build is upstream's, value for value.
  const dirs = ["/Users/someone/Library/Application Support/HypeProof Studio", "/tmp/ud", "/home/u/.config/HypeProof Studio", "C:\\Users\\u\\AppData\\Roaming\\HypeProof Studio"];
  const cases = [];
  for (const dir of dirs) {
    for (const type of ["main", "shared", "sharedprocess"]) {
      cases.push({ platform: "darwin", mas: undefined, dir, type, tmpdir: "/var/folders/x/T" });
      cases.push({ platform: "darwin", mas: false, dir, type, tmpdir: "/var/folders/x/T" });
      cases.push({ platform: "linux", mas: undefined, dir, type, tmpdir: "/tmp", xdg: "/run/user/1000" });
      cases.push({ platform: "linux", mas: true, dir, type, tmpdir: "/tmp", xdg: "/run/user/1000" });
      cases.push({ platform: "linux", mas: undefined, dir, type, tmpdir: "/tmp", xdg: undefined });
      cases.push({ platform: "linux", mas: undefined, dir, type, tmpdir: "/tmp", xdg: "/run/user/1000", env: { VSCODE_PORTABLE: "/p" } });
      cases.push({ platform: "win32", mas: undefined, dir, type, tmpdir: "C:\\Temp" });
    }
  }
  for (const c of cases) {
    assert.deepEqual(patchedHandle(c), pristineHandle(c), `unchanged outside MAS: ${JSON.stringify(c)}`);
  }
  console.log(`mas-ipc-handle-patch: ok (${cases.length} non-MAS cases identical to upstream; MAS handle ${patchedHandle({ platform: "darwin", mas: true, dir: spikeDir, tmpdir: `${containerFor("jay.lee")}/tmp` }).handle.length} chars, was 118)`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
