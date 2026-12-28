// REQ-N11 (2026-11-05) — the persist:hp-safe core patch, ported from the vscodium fork branch
// feat/306-hp-safe-session into Studio's own core patches.
// 1. It applies to the pristine VS Code 1.116 files (scripts/patches/core/upstream) and changes only them.
// 2. Default off: the view uses the hardened session only when `hypeproof.browser.hardenedSessionEnabled`
//    (default false) AND the extension's `safeSession` are true; all three settings are application-scoped.
// 3. Every top-level load (not only renderer navigations) meets the allowlist.
// 4. The shipped URL matcher, extracted from the patched file and run here, agrees with the chat
//    extension's `hostAllowed` on http(s) URLs, keeps local pages and refuses look-alikes.
// 5. stage-core-patches.sh stages it as a 99- user patch.
//   node --experimental-strip-types test/safe-session-patch.smoke.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const { hostAllowed } = await import("../src/browserSafetyHelpers.ts");
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const coreDir = path.join(repo, "scripts/patches/core");
const patch = path.join(coreDir, "hps-safe-session.patch");
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const FILES = [
  "src/vs/platform/browserView/common/browserView.ts",
  "src/vs/platform/browserView/electron-main/browserSession.ts",
  "src/vs/platform/browserView/electron-main/browserView.ts",
  "src/vs/platform/browserView/electron-main/browserViewMainService.ts",
  "src/vs/workbench/contrib/browserView/common/browserView.ts",
  "src/vs/workbench/contrib/browserView/electron-browser/browserView.contribution.ts",
  "src/vs/workbench/contrib/browserView/electron-browser/browserViewActions.ts",
];

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hps-safe-session-patch-"));
try {
  // 1. A stand-in VS Code checkout with the pristine upstream files at HEAD.
  const tree = path.join(tmp, "vscode");
  for (const rel of FILES) {
    fs.mkdirSync(path.dirname(path.join(tree, rel)), { recursive: true });
    fs.copyFileSync(path.join(coreDir, "upstream", rel), path.join(tree, rel));
  }
  run("git", ["init", "-q"], tree);
  run("git", ["add", "-A"], tree);
  run("git", ["-c", "user.name=t", "-c", "user.email=t@invalid", "commit", "-qm", "upstream"], tree);
  const text = fs.readFileSync(patch, "utf8");
  assert.deepEqual([...text.matchAll(/^diff --git a\/(\S+) /gm)].map((m) => m[1]), FILES, "the patch edits exactly the seven browserView files");
  run("git", ["apply", "--check", "--ignore-whitespace", patch], tree); // prepare_vscode.sh's apply_patch flags
  run("git", ["apply", patch], tree);
  const read = (rel) => fs.readFileSync(path.join(tree, rel), "utf8");

  // 2. Default off, application-scoped.
  const model = read(FILES[4]);
  // The gate (flag AND minor seat, REQ-N11 lock included) lives in hpSafeSessionOptions; browser-settings-lock.smoke.mjs runs it.
  assert.match(model, /const on = \(configurationService\.getValue<boolean>\('hypeproof\.browser\.hardenedSessionEnabled'\) === true \|\| lock\?\.hardened === true\)\n\t\t&& \(configurationService\.getValue<boolean>\('hypeproof\.browser\.safeSession'\) === true \|\| lock\?\.safeSession === true\);/, "the gate: flag AND minor seat");
  assert.match(model, /const safe = hpSafeSessionOptions\(this\.configurationService, this\.storageService\);/, "off → no safe options, upstream call unchanged");
  const contribution = read(FILES[5]);
  for (const key of ["hardenedSessionEnabled", "safeSession", "safeAllowlist"]) {
    const block = contribution.split(`'hypeproof.browser.${key}': {`)[1]?.split("\n\t\t}")[0] ?? "";
    assert.match(block, /scope: ConfigurationScope\.APPLICATION,/, `${key} is application-scoped (no workspace override)`);
    assert.match(block, key === "safeAllowlist" ? /default: \[\],/ : /default: false,/, `${key} defaults off/empty`);
  }
  assert.match(contribution, /import \{ ConfigurationScope, IConfigurationRegistry, Extensions as ConfigurationExtensions \} from '..\/..\/..\/..\/platform\/configuration\/common\/configurationRegistry\.js';/);

  // 3. Hardening on the session and the contents.
  const session = read(FILES[1]);
  assert.match(session, /if \(this\.sessionKind === 'safe'\) \{[\s\S]{0,700}setPermissionRequestHandler\(\(_webContents, _permission, callback\) => callback\(false\)\);[\s\S]{0,200}setPermissionCheckHandler\(\(\) => false\);[\s\S]{0,200}'will-download', \(event\) => event\.preventDefault\(\)/, "deny-all permissions and downloads");
  assert.match(session, /webRequest\.onBeforeRequest\(\(details, callback\) => \{\n\t\t\t\tcallback\(\{ cancel: \(details\.resourceType === 'mainFrame' && !this\.isUrlAllowed\(details\.url\)\) \|\| hpsOutboundBlockedRequest\(details, BrowserSession\.hpOutbound\) \}\);/, "main-process loads (loadURL, CDP) meet the allowlist; the #4209 outbound rule joins the one listener");
  // #4209: non-safe sessions get the outbound rule too (the hardened session is off by default).
  assert.match(session, /\} else \{[\s\S]{0,700}webRequest\.onBeforeRequest\(\(details, callback\) => \{\n\t\t\t\tcallback\(\{ cancel: hpsOutboundBlockedRequest\(details, BrowserSession\.hpOutbound\) \}\);/, "every browser session applies the minor seat's outbound rule");
  assert.match(read(FILES[3]), /async setOutboundPolicy\(policy: IBrowserOutboundPolicy \| undefined\): Promise<void> \{\n\t\tBrowserSession\.hpOutbound = policy \? \{ allowlist: \[\.\.\.policy\.allowlist\] \} : undefined;/, "the main service sets the policy");
  assert.match(contribution, /void browserViewService\.setOutboundPolicy\(hpOutboundPolicy\(configurationService, storageService\)\);/, "the workbench pushes the policy with or without the hardened session");
  assert.match(model, /const minor = lock\?\.safeSession === true \|\| configurationService\.getValue<boolean>\('hypeproof\.browser\.safeSession'\) === true;/, "a minor seat: the lock or the setting");
  assert.match(session, /static getOrCreateSafe\(allowlist: readonly string\[\] = \[\]\): BrowserSession \{\n\t\tconst electronSession = session\.fromPartition\('persist:hp-safe'\);/);
  const view = read(FILES[2]);
  assert.match(view, /if \(this\.session\.sessionKind === 'safe'\) \{\n\t\t\t\treturn \{ action: 'deny' \};/, "no popups");
  assert.match(view, /webContents\.on\('will-navigate', guardNavigation\);\n\t\t\tthis\._view\.webContents\.on\('will-redirect', guardNavigation\);/);
  assert.match(view, /toggleDevTools\(\): void \{\n\t\t\/\/ HypeProof #306 — devtools stay disabled for minor cohorts\.\n\t\tif \(this\.session\.sessionKind === 'safe'\) \{\n\t\t\treturn;/);
  // Non-safe sessions keep upstream's permission policy byte for byte.
  assert.match(session, /\} else \{\n\t\t\tthis\.electronSession\.setPermissionRequestHandler\(\(_webContents, permission, callback\) => \{\n\t\t\t\treturn callback\(allowedPermissions\.has\(permission\)\);/);

  // 4. The shipped matcher, run as shipped.
  const fn = session.slice(session.indexOf("export function hpsSafeUrlAllowed("));
  assert.ok(fn.startsWith("export function hpsSafeUrlAllowed(url: string, allowlist: readonly string[]): boolean {"));
  const modFile = path.join(tmp, "matcher.ts");
  fs.writeFileSync(modFile, fn);
  const { hpsSafeUrlAllowed, hpsOutboundBlocked, hpsOutboundBlockedRequest, hpsLoopbackHost, hpsOutboundCsp, hpsOutboundHeaders } = await import(pathToFileURL(modFile).href);
  const list = ["example.org", "*.school.example", ".kids.example", "https://docs.example.net/guide", "https://hypeproof-ai.xyz/live/x/gallery", " HTTPS://Upper.Example/ ", "", "https://", "exa mple.org", "/example.org", 42];
  const URLS = [
    // admitted
    "https://example.org/", "http://www.example.org/x", "https://a.b.school.example/", "https://kids.example/a", "https://docs.example.net/guide",
    "https://docs.example.net/guide/page", "https://hypeproof-ai.xyz/live/x/gallery/abc?room=1", "https://EXAMPLE.ORG./x", "https://upper.example/any/path",
    // refused
    "https://evilexample.org/", "https://example.org.evil.com/", "https://docs.example.net/guidebook", "http://docs.example.net/guide",
    "https://docs.example.net/", "https://example.org@evil.com/", "https://games.example.com/", "https://hypeproof-ai.xyz/live/y/",
    "http://localhost.evil.com/", "http://127.0.0.1.nip.io/",
  ];
  for (const u of URLS) assert.equal(hpsSafeUrlAllowed(u, list), hostAllowed(new URL(u), list), `parity with the extension: ${u}`);
  assert.equal(URLS.filter((u) => hpsSafeUrlAllowed(u, list)).length, 9, "nine admitted, ten refused (controls)");
  // Local pages always open; other schemes and junk never do; an empty list confines to local pages.
  for (const u of ["file:///Users/learner/site/index.html", "about:blank", "http://localhost:5500/", "http://127.0.0.1:3000/", "http://[::1]:8080/", "http://2130706433/"]) {
    assert.equal(hpsSafeUrlAllowed(u, []), true, u);
  }
  for (const u of ["javascript:alert(1)", "data:text/html,<h1>x</h1>", "blob:https://example.org/1", "mailto:a@example.org", "not a url", "https://example.org/"]) {
    assert.equal(hpsSafeUrlAllowed(u, []), false, u);
  }

  // 4b. #4209 (Jay 2026-11-15): the outbound rule, run as shipped. A minor seat's AI-made (loopback) page may not open a
  // WebSocket to a host that is neither loopback nor on the list; everything else is unchanged.
  const pol = { allowlist: ["https://hypeproof-ai.xyz/live/x/gallery", "lesson.example"] };
  const AI = "http://127.0.0.1:5500/index.html";
  const blocked = [
    ["webSocket", AI, "ws://collect.example/s"], ["webSocket", AI, "wss://collect.example/s"], ["webSocket", "http://localhost:3000/", "wss://evil.example:443/x"],
    ["webSocket", "http://[::1]:8080/", "ws://lesson.example.evil.com/"], ["webSocket", AI, "wss://hypeproof-ai.xyz/live/y/"], ["webSocket", AI, "not a url"],
    ["webSocket", AI, "ftp://collect.example/"],
  ];
  const allowed = [
    ["webSocket", AI, "ws://127.0.0.1:5173/__vite_hmr"], ["webSocket", AI, "ws://localhost:35729/livereload"], ["webSocket", AI, "wss://lesson.example/chat"],
    ["webSocket", AI, "wss://hypeproof-ai.xyz/live/x/gallery/room"], ["webSocket", "https://news.example/", "wss://collect.example/s"],
    ["webSocket", "not a url", "wss://collect.example/s"], ["xhr", AI, "https://collect.example/s"], ["ping", AI, "https://collect.example/s"],
    ["mainFrame", AI, "https://collect.example/"], ["image", AI, "https://cdn.example/a.png"],
  ];
  for (const [t, top, u] of blocked) assert.equal(hpsOutboundBlocked(t, top, u, pol), true, `blocked: ${t} ${top} -> ${u}`);
  for (const [t, top, u] of allowed) assert.equal(hpsOutboundBlocked(t, top, u, pol), false, `unchanged: ${t} ${top} -> ${u}`);
  for (const [t, top, u] of blocked) assert.equal(hpsOutboundBlocked(t, top, u, undefined), false, `adult seat (no policy): ${u}`);
  // One meaning of loopback, the same as the extension's isLoopbackHost (#4222), for the top and the target.
  const host = (u) => new URL(u).hostname;
  for (const u of ["http://localhost/", "http://localhost./", "http://LOCALHOST../", "http://a.localhost/", "http://b.a.localhost./", "http://127.255.1.2/", "http://2130706433/",
    "http://0x7f.1/", "http://[::1]/", "http://[::ffff:127.0.0.1]/", "http://[::ffff:7f12:3456]/", "http://0.0.0.0/", "http://[::]/"]) assert.equal(hpsLoopbackHost(host(u)), true, `loopback: ${u}`);
  for (const u of ["http://localhost.evil.com/", "http://localhostx/", "http://127.0.0.1.nip.io/", "http://128.0.0.1/", "http://[::ffff:8.8.8.8]/", "http://[::2]/", "http://10.0.0.1/", "http://0.0.0.1/"])
    assert.equal(hpsLoopbackHost(host(u)), false, `not loopback: ${u}`);
  for (const top of ["http://a.localhost:5173/", "http://localhost.:5500/", "http://0.0.0.0:3000/", "http://[::ffff:7f00:1]/"])
    assert.equal(hpsOutboundBlocked("webSocket", top, "wss://collect.example/", pol), true, `a top on ${top} is held`);
  for (const target of ["ws://a.localhost:24678/", "ws://0.0.0.0:35729/", "ws://[::ffff:127.0.0.1]:8080/", "ws://localhost./x"])
    assert.equal(hpsOutboundBlocked("webSocket", AI, target, pol), false, `a target on ${target} is loopback, not off-list`);
  // The details shape: frame.top.url first, then the contents' URL; a throwing getter is no top (unchanged).
  assert.equal(hpsOutboundBlockedRequest({ resourceType: "webSocket", url: "wss://collect.example/", frame: { top: { url: AI } } }, pol), true, "frame.top.url");
  assert.equal(hpsOutboundBlockedRequest({ resourceType: "webSocket", url: "wss://collect.example/", frame: null, webContents: { getURL: () => AI } }, pol), true, "webContents fallback");
  assert.equal(hpsOutboundBlockedRequest({ resourceType: "webSocket", url: "wss://collect.example/", frame: { top: { url: "https://news.example/" } } }, pol), false, "a non-loopback top");
  assert.equal(hpsOutboundBlockedRequest({ resourceType: "webSocket", url: "wss://collect.example/", webContents: { getURL: () => { throw new Error("gone"); } } }, pol), false, "no readable top");

  // 4c. #4209: the same rule as a policy on this machine's own responses, for the workers whose sockets Electron does not
  // show onBeforeRequest. safe-session-workers-browser.smoke.mjs runs it in a real browser.
  assert.match(session, /webRequest\.onHeadersReceived\(\(details, callback\) => \{\n\t\t\tconst responseHeaders = hpsOutboundHeaders\(details, BrowserSession\.hpOutbound\);/, "every browser session adds the policy");
  // Electron keeps one listener per session: VS Code 1.116 registers this event only on the default session and on the page
  // reader's own partition, never on a browser session, and this file registers it once.
  assert.equal(session.match(/onHeadersReceived\(/g).length, 1, "one listener for a browser session");
  assert.doesNotMatch(session, /defaultSession/, "a browser session is never the default session");
  const csp = hpsOutboundCsp({ allowlist: [...pol.allowlist, "http://old.example:8080/", "https://semi.example/a;b,c", "", "https://", "exa mple.org", "x;script-src", 42] }).split(" ");
  assert.equal(csp[0], "connect-src");
  for (const s of ["http:", "https:", "ws://localhost:*", "ws://127.0.0.1:*", "wss://hypeproof-ai.xyz/live/x/gallery", "wss://hypeproof-ai.xyz/live/x/gallery/", "wss://lesson.example:*", "wss://*.lesson.example:*", "ws://old.example:8080", "wss://semi.example/a%3Bb%2Cc"])
    assert.ok(csp.includes(s), `policy source: ${s}`);
  assert.doesNotMatch(csp.join(" "), /[;,]|mple\.org|script-src|wss:\/\/ |wss:( |$)|ws:( |$)/, "a malformed entry adds nothing and no socket scheme is open as a whole");
  const page = { url: AI, responseHeaders: { "content-security-policy": ["img-src 'self'"], "x-a": ["1"] } };
  assert.deepEqual(hpsOutboundHeaders(page, pol), { "content-security-policy": ["img-src 'self'", hpsOutboundCsp(pol)], "x-a": ["1"] }, "added next to the page's own policy");
  assert.equal(page.responseHeaders["content-security-policy"].length, 1, "the given headers are not changed");
  assert.equal(hpsOutboundHeaders(page, undefined), undefined, "adult seat (no policy): unchanged");
  assert.equal(hpsOutboundHeaders({ url: "https://news.example/", responseHeaders: {} }, pol), undefined, "another site's answer: unchanged");

  // 5. Staging.
  const fake = path.join(tmp, "studio");
  fs.mkdirSync(path.join(fake, "scripts/patches/core"), { recursive: true });
  fs.copyFileSync(path.join(repo, "scripts/stage-core-patches.sh"), path.join(fake, "scripts/stage-core-patches.sh"));
  fs.copyFileSync(patch, path.join(fake, "scripts/patches/core/hps-safe-session.patch"));
  run("bash", [path.join(fake, "scripts/stage-core-patches.sh")], fake);
  assert.deepEqual(fs.readdirSync(path.join(fake, "vscodium-base/patches/user")), ["99-hps-safe-session.patch"]);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

// The chat extension's side: no settings write without a served profile (the keys are registered now).
const provider = fs.readFileSync(path.join(repo, "extensions/hypeproof-chat/src/chatPanelProvider.ts"), "utf8");
assert.match(provider, /private async applyBrowserSafety\(profile: ResolvedProfile \| null\): Promise<void> \{\n    if \(profile\) \{/, "a failed fetch keeps the last served values");
// REQ-N11 (2026-11-07): the extension writes hardenedSessionEnabled only through the settings lock, whose value is the
// served `browser_session.hardened` or the registered default (off): never on by itself before the real-device check.
assert.doesNotMatch(provider, /update\("hardenedSessionEnabled"/, "no direct write of the flag");
const { browserSettingsLockFrom } = await import("../src/browserSafetyHelpers.ts");
assert.equal(browserSettingsLockFrom({ minor_cohort: true, browser_session: { mode: "safe", allowlist: ["a.example"] } }, false, 1).hardened, false, "not served: stays off");

console.log("safe-session core patch: applies to pristine 1.116, default off, application-scoped, every top-level load checked, matcher matches the extension, staged PASS");
