// HP Studio app icon (2026-12-11 logo): the committed assets and the two scripts that ship them.
//   scripts/install-app-icon.sh  copies them into the VSCodium resource tree before build_icons.sh
//   scripts/stamp-mac-icon.sh    replaces the icon inside a built .app (full build and repack)
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const ICONS = join(ROOT, "assets", "app-icon");
const read = (name) => readFileSync(join(ICONS, name));

function plist(iconFile) {
  const key = iconFile === undefined ? "" : `<key>CFBundleIconFile</key><string>${iconFile}</string>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>CFBundleName</key><string>HypeProof Studio</string>${key}</dict></plist>`;
}

function fakeApp(iconFile) {
  const dir = mkdtempSync(join(tmpdir(), "app-icon-"));
  const app = join(dir, "HypeProof Studio.app");
  mkdirSync(join(app, "Contents", "Resources"), { recursive: true });
  writeFileSync(join(app, "Contents", "Info.plist"), plist(iconFile));
  // The old icon a cached base still carries.
  writeFileSync(join(app, "Contents", "Resources", "HypeProof Studio.icns"), "old icon");
  return { dir, app };
}

function icnsChunks(buf) {
  assert.equal(buf.subarray(0, 4).toString("latin1"), "icns");
  assert.equal(buf.readUInt32BE(4), buf.length);
  const types = [];
  for (let i = 8; i < buf.length; ) {
    types.push(buf.subarray(i, i + 4).toString("latin1"));
    i += buf.readUInt32BE(i + 4);
  }
  return types;
}

function icoSizes(buf) {
  assert.equal(buf.readUInt16LE(2), 1, "ICO type");
  const n = buf.readUInt16LE(4);
  return Array.from({ length: n }, (_, k) => buf[6 + 16 * k] || 256).sort((a, b) => a - b);
}

function pngSize(buf) {
  assert.equal(buf.subarray(1, 4).toString("latin1"), "PNG");
  return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
}

test("the committed icons are well-formed at the sizes each platform needs", () => {
  const icns = icnsChunks(read("hp-studio.icns"));
  for (const t of ["ic10", "ic09", "ic08", "ic07", "ic04"]) assert.ok(icns.includes(t), `icns has ${t}: ${icns}`);
  assert.deepEqual(icoSizes(read("win32-code.ico")), [16, 20, 24, 32, 48, 64, 96, 128, 256]);
  assert.deepEqual(icoSizes(read("server-favicon.ico")), [16, 32, 48, 64]);
  assert.deepEqual(pngSize(read("linux-code.png")), [1024, 1024]);
  assert.deepEqual(pngSize(read("server-code-512.png")), [512, 512]);
  assert.deepEqual(pngSize(read("server-code-192.png")), [192, 192]);
  assert.deepEqual(pngSize(read("hp-studio-icon-1024.png")), [1024, 1024]);
  assert.deepEqual(pngSize(read("hp-studio-icon-macos-1024.png")), [1024, 1024]);
});

test("stamp-mac-icon.sh writes the icon the bundle's CFBundleIconFile names, idempotently", () => {
  const { dir, app } = fakeApp("HypeProof Studio.icns");
  try {
    for (let run = 0; run < 2; run++) {
      execFileSync("bash", [join(ROOT, "scripts", "stamp-mac-icon.sh"), app], { stdio: "pipe" });
      assert.ok(read("hp-studio.icns").equals(readFileSync(join(app, "Contents", "Resources", "HypeProof Studio.icns"))));
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("stamp-mac-icon.sh adds .icns to a bare CFBundleIconFile", () => {
  const { dir, app } = fakeApp("Code");
  try {
    execFileSync("bash", [join(ROOT, "scripts", "stamp-mac-icon.sh"), app], { stdio: "pipe" });
    assert.ok(read("hp-studio.icns").equals(readFileSync(join(app, "Contents", "Resources", "Code.icns"))));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("stamp-mac-icon.sh refuses a bundle without CFBundleIconFile or with a path in it", () => {
  for (const iconFile of [undefined, "../evil.icns"]) {
    const { dir, app } = fakeApp(iconFile);
    try {
      const r = spawnSync("bash", [join(ROOT, "scripts", "stamp-mac-icon.sh"), app], { encoding: "utf8" });
      assert.notEqual(r.status, 0, `refused ${iconFile}`);
      assert.equal(readFileSync(join(app, "Contents", "Resources", "HypeProof Studio.icns"), "utf8"), "old icon");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
});

test("install-app-icon.sh fills every platform slot build_icons.sh would otherwise generate", () => {
  const res = mkdtempSync(join(tmpdir(), "app-icon-res-"));
  try {
    mkdirSync(join(res, "linux", "rpm"), { recursive: true });
    writeFileSync(join(res, "linux", "rpm", "code.xpm"), "stale xpm from the old icon");
    execFileSync("bash", [join(ROOT, "scripts", "install-app-icon.sh")], {
      stdio: "pipe", env: { ...process.env, HPS_ICON_RESOURCES: res },
    });
    const expected = {
      "darwin/code.icns": "hp-studio.icns",
      "win32/code.ico": "win32-code.ico",
      "linux/code.png": "linux-code.png",
      "server/code-192.png": "server-code-192.png",
      "server/code-512.png": "server-code-512.png",
      "server/favicon.ico": "server-favicon.ico",
    };
    for (const [slot, src] of Object.entries(expected)) {
      assert.ok(read(src).equals(readFileSync(join(res, slot))), slot);
    }
    assert.equal(existsSync(join(res, "linux", "rpm", "code.xpm")), false, "stale xpm removed so build_icons.sh regenerates it");
  } finally { rmSync(res, { recursive: true, force: true }); }
});

test("both Mac build paths and the local build reach the icon scripts", () => {
  const src = (p) => readFileSync(join(ROOT, p), "utf8");
  assert.match(src("scripts/stamp-mac-app.sh"), /^bash "\$REPO_ROOT\/scripts\/stamp-mac-icon\.sh" "\$APP"$/m);
  assert.match(src("scripts/repack-mac.sh"), /stamp-mac-app\.sh/);
  assert.match(src(".github/workflows/build-mac.yml"), /run: bash scripts\/stamp-mac-app\.sh/);
  const all = src("scripts/build-all.sh");
  assert.equal((all.match(/bash scripts\/install-app-icon\.sh\n  \(cd vscodium-base && bash icons\/build_icons\.sh\)/g) || []).length, 2);
  assert.match(src("scripts/verify-branding.sh"), /cmp -s "\$ICNS" "\$REPO_ROOT\/assets\/app-icon\/hp-studio\.icns"/);
});
