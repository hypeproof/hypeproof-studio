// REQ-STUDIO-PAGE-CARD / CGP-ART-R-010 — the card under a coach turn that built or changed a page:
// which rows it lists (pure + real folder), and the host's refusal of anything outside the work folder.
// Each positive case has a negative control beside it (verification.md §2).

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { isPagePath, pageCardRows, PAGE_CARD_COPY, PAGE_CARD_MAX_ROWS } from "../src/pageCard.ts";
import { buildPageCard, handlePageCardAction, pageCardSeam, PageCardRegistry, PAGE_MAX_BYTES, readPageInFolder, recheckFileInFolder, recheckPageInFolder, recordedRoot, resolveFileInFolder, resolvePageInFolder } from "../src/pageCardHost.ts";
import { canonicalFolder } from "../src/folderConsent.ts";

let fail = 0;
const t = async (label, fn) => { try { await fn(); console.log(`  ok   ${label}`); } catch (e) { console.error(`  FAIL ${label}: ${e.message}`); fail++; } };

// Canonical, like the roots the host records (a turn root is realpath()ed): the gate walks with exactRoot.
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hps-page-card-")));
const root = path.join(tmp, "work");
const outside = path.join(tmp, "outside");
fs.mkdirSync(path.join(root, "game"), { recursive: true });
fs.mkdirSync(outside, { recursive: true });
fs.writeFileSync(path.join(root, "index.html"), "<!doctype html><title>a</title>");
fs.writeFileSync(path.join(root, "game", "level.HTM"), "<html></html>");
fs.writeFileSync(path.join(root, "style.css"), "body{}");
fs.writeFileSync(path.join(outside, "secret.html"), "<html>secret</html>");
// Windows without the symlink privilege refuses these with EPERM; the cases that need links then print a skip (as
// consult-tool does) and every other case still runs.
await t("a page over the size limit is refused before it is read; one at the limit opens", () => {
  const big = path.join(root, "big.html");
  fs.writeFileSync(big, ""); fs.truncateSync(big, PAGE_MAX_BYTES + 1);
  assert.deepEqual(readPageInFolder(root, "big.html"), { ok: false, cause: "too-large" });
  fs.truncateSync(big, PAGE_MAX_BYTES);
  assert.equal(readPageInFolder(root, "big.html").text.length, PAGE_MAX_BYTES);
  fs.rmSync(big);
  // More than one part, and a character that lies across the edge of a part.
  const words = "a".repeat(1024 * 1024 - 1) + "가나다";
  fs.writeFileSync(path.join(root, "two.html"), words); assert.equal(readPageInFolder(root, "two.html").text, words); fs.rmSync(path.join(root, "two.html"));
});
let canLink = true;
try {
  fs.symlinkSync(path.join(outside, "secret.html"), path.join(root, "escape.html"));
  fs.symlinkSync(outside, path.join(root, "linked"), "dir");
} catch (e) { if (e.code !== "EPERM") throw e; canLink = false; }
const tl = (label, fn) => (canLink ? t(label, fn) : (console.log(`  skip ${label} (no symlink privilege)`), Promise.resolve()));
for (const n of ["a", "b", "c", "d"]) fs.writeFileSync(path.join(root, `${n}.html`), "<html></html>");

const card = (changes) => buildPageCard({ root, turnId: "turn-1", anchorId: "msg-1", changes });

await t("isPagePath: .html/.htm only, relative, no hidden segment, no climb", () => {
  assert.equal(isPagePath("index.html"), true);
  assert.equal(isPagePath("game/level.HTM"), true);
  for (const bad of ["style.css", "notes.md", "html", ".hypeproof/history/index.html", "../x.html", "/abs/x.html", "a\\b.html", "C:/x.html", ""]) {
    assert.equal(isPagePath(bad), false, bad);
  }
});

await t("a page change gives a card with the right rows (added first, then changed)", () => {
  const view = card({ added: ["game/level.HTM"], changed: ["index.html", "style.css"], deleted: [] });
  assert.ok(view);
  assert.equal(view.turnId, "turn-1");
  assert.equal(view.anchorId, "msg-1");
  assert.deepEqual(view.pages, [{ path: "game/level.HTM", kind: "added" }, { path: "index.html", kind: "changed" }]);
});

await t("negative control: a non-HTML change gives no card", () => {
  assert.equal(card({ added: ["notes.md"], changed: ["style.css"], deleted: [] }), null);
});
await t("negative control: a deleted page is not a row (nothing to open)", () => {
  assert.equal(card({ added: [], changed: [], deleted: ["old.html"] }), null);
});
await t("negative control: a listed page that no longer exists is not a row", () => {
  assert.equal(card({ added: ["gone.html"], changed: [], deleted: [] }), null);
});

await tl("a symlink escaping the folder gives no row (file link and directory link)", () => {
  const view = card({ added: ["escape.html", "linked/secret.html", "index.html"], changed: [], deleted: [] });
  assert.deepEqual(view.pages.map((p) => p.path), ["index.html"]);
  assert.equal(card({ added: ["escape.html", "linked/secret.html"], changed: [], deleted: [] }), null);
});

await t("up to 3 rows plus 외 N개", () => {
  const view = card({ added: ["a.html", "b.html", "c.html", "d.html", "index.html"], changed: [], deleted: [] });
  const { rows, more } = pageCardRows(view);
  assert.equal(PAGE_CARD_MAX_ROWS, 3);
  assert.deepEqual(rows.map((r) => r.path), ["a.html", "b.html", "c.html"]);
  assert.equal(more, 2);
  assert.equal(PAGE_CARD_COPY.more(more), "외 2개");
  const few = pageCardRows(card({ added: ["a.html"], changed: [], deleted: [] }));
  assert.equal(few.more, 0);
});

await tl("resolvePageInFolder: positive control and each refusal", () => {
  const ok = resolvePageInFolder(root, "game/level.HTM");
  assert.equal(ok.ok, true);
  assert.equal(ok.abs, path.join(fs.realpathSync(root), "game", "level.HTM"));
  assert.equal(resolvePageInFolder(root, "../outside/secret.html").ok, false);
  assert.equal(resolvePageInFolder(root, path.join(outside, "secret.html")).ok, false);
  assert.equal(resolvePageInFolder(root, "escape.html").cause, "link");
  assert.equal(resolvePageInFolder(root, "linked/secret.html").cause, "link");
  assert.equal(resolvePageInFolder(root, "style.css").cause, "not-page");
  assert.equal(resolvePageInFolder(root, "missing.html").cause, "missing");
  assert.equal(resolvePageInFolder(path.join(tmp, "nope"), "index.html").ok, false);
});

// Host handler: the action reaches open/reveal only for a row of a card the host issued, inside its folder.
const registry = new PageCardRegistry();
registry.add("task-a", root, card({ added: ["index.html", "game/level.HTM"], changed: [], deleted: [] }));
const calls = [];
const deps = { open: (abs, text) => calls.push(["open", abs, text]), reveal: (abs) => calls.push(["reveal", abs]) };
const act = async (msg, taskKey = "task-a") => handlePageCardAction(registry, taskKey, msg, deps);

await t("열기 and 폴더에서 보기 reach the right host action with the real path", async () => {
  calls.length = 0;
  assert.equal((await act({ type: "pageCardOpen", turnId: "turn-1", path: "index.html" })).ok, true);
  assert.equal((await act({ type: "pageCardReveal", turnId: "turn-1", path: "game/level.HTM" })).ok, true);
  const real = fs.realpathSync(root);
  assert.deepEqual(calls, [["open", path.join(real, "index.html"), "<!doctype html><title>a</title>"], ["reveal", path.join(real, "game", "level.HTM")]]);
});

await tl("the host handler refuses a path outside the folder (and a path not on the card)", async () => {
  calls.length = 0;
  for (const p of ["../outside/secret.html", path.join(outside, "secret.html"), "escape.html", "a.html"]) {
    const out = await act({ type: "pageCardOpen", turnId: "turn-1", path: p });
    assert.equal(out.ok, false, p);
    assert.equal((await act({ type: "pageCardReveal", turnId: "turn-1", path: p })).ok, false, p);
  }
  // A card row the host issued, later swapped for a link out of the folder: refused at click time.
  const swap = path.join(root, "game", "level.HTM");
  fs.rmSync(swap);
  fs.symlinkSync(path.join(outside, "secret.html"), swap);
  const out = await act({ type: "pageCardOpen", turnId: "turn-1", path: "game/level.HTM" });
  assert.equal(out.ok, false);
  assert.equal(out.notice, PAGE_CARD_COPY.refused);
  assert.equal(registry.get("task-a", "turn-1").notice, PAGE_CARD_COPY.refused);
  assert.deepEqual(calls, []);
});

await t("a card belongs to its task; an unknown turn is ignored", async () => {
  calls.length = 0;
  assert.equal((await act({ type: "pageCardOpen", turnId: "turn-1", path: "index.html" }, "task-b")).ok, false);
  assert.equal((await act({ type: "pageCardOpen", turnId: "turn-9", path: "index.html" })).ok, false);
  assert.deepEqual(calls, []);
  assert.deepEqual(registry.forTask("task-b"), []);
  assert.equal(registry.forTask("task-a").length, 1);
});

await t("the registry keeps a bounded number of cards", () => {
  const r = new PageCardRegistry(2);
  for (const id of ["t1", "t2", "t3"]) r.add("k", root, { turnId: id, anchorId: id, pages: [{ path: "index.html", kind: "added" }] });
  assert.deepEqual(r.forTask("k").map((c) => c.turnId), ["t2", "t3"]);
});

// F1 — check-then-use: the seam swaps the checked file (or a directory on its path) for a link to an
// outside page between the check and the use. A by-name read would return OUTSIDE-SECRET.
const race = path.join(tmp, "race");
const raceOut = path.join(tmp, "race-outside");
const resetRace = () => {
  fs.rmSync(race, { recursive: true, force: true });
  fs.mkdirSync(path.join(race, "sub"), { recursive: true });
  fs.mkdirSync(path.join(raceOut, "sub"), { recursive: true });
  fs.writeFileSync(path.join(race, "page.html"), "INSIDE");
  fs.writeFileSync(path.join(race, "sub", "deep.html"), "INSIDE-DEEP");
  fs.writeFileSync(path.join(raceOut, "secret.html"), "OUTSIDE-SECRET");
  fs.writeFileSync(path.join(raceOut, "sub", "deep.html"), "OUTSIDE-SECRET");
};
const swapFile = (abs) => { fs.rmSync(abs); fs.symlinkSync(path.join(raceOut, "secret.html"), abs); };
const swapDir = () => { fs.rmSync(path.join(race, "sub"), { recursive: true }); fs.symlinkSync(path.join(raceOut, "sub"), path.join(race, "sub")); };
const withSeam = (fn, body) => { pageCardSeam.afterCheck = fn; try { return body(); } finally { pageCardSeam.afterCheck = null; } };

await t("positive control: the handle-based read returns the checked bytes", () => {
  resetRace();
  const r = readPageInFolder(race, "page.html");
  assert.equal(r.ok, true);
  assert.equal(r.text, "INSIDE");
});
await tl("F1: the file swapped for a link between check and read is refused, never read", () => {
  resetRace();
  const r = withSeam((abs) => swapFile(abs), () => readPageInFolder(race, "page.html"));
  assert.equal(r.ok, false);
  assert.equal(r.text, undefined);
});
await tl("F1: a directory on the path swapped for a link between check and read is refused (dev+ino)", () => {
  resetRace();
  const r = withSeam(() => swapDir(), () => readPageInFolder(race, "sub/deep.html"));
  assert.equal(r.ok, false);
  assert.equal(r.cause, "changed");
});
await tl("F1: 폴더에서 보기 walks again right before the OS call and refuses a swapped file or directory", () => {
  resetRace();
  assert.equal(recheckPageInFolder(race, "page.html").ok, true);
  assert.equal(withSeam((abs) => swapFile(abs), () => recheckPageInFolder(race, "page.html")).ok, false);
  resetRace();
  assert.equal(withSeam(() => swapDir(), () => recheckPageInFolder(race, "sub/deep.html")).ok, false);
});
await tl("CGP-ART-R-023: the same walk for any file (deck.pdf) — inside, no link, no climb, swapped file or directory refused", () => {
  resetRace();
  fs.writeFileSync(path.join(race, "deck.pdf"), "%PDF");
  assert.equal(resolveFileInFolder(race, "deck.pdf").ok, true, "positive control: a non-page file inside the root");
  assert.equal(resolvePageInFolder(race, "deck.pdf").ok, false, "the page walk still refuses a non-page");
  for (const rel of ["../deck.pdf", "/etc/passwd", "a//deck.pdf", "", "sub/../deck.pdf"]) assert.equal(resolveFileInFolder(race, rel).cause, "outside", rel);
  assert.equal(recheckFileInFolder(race, "deck.pdf").ok, true);
  assert.equal(withSeam((abs) => swapFile(abs), () => recheckFileInFolder(race, "deck.pdf")).ok, false, "swapped for a link at the seam");
  resetRace();
  fs.writeFileSync(path.join(race, "sub", "deck.pdf"), "%PDF");
  assert.equal(withSeam(() => swapDir(), () => recheckFileInFolder(race, "sub/deck.pdf")).ok, false, "a directory on the path swapped at the seam");
});
await tl("F1: through the gate, a swap at the seam reaches neither open nor reveal, and reload re-checks", async () => {
  resetRace();
  const reg = new PageCardRegistry();
  reg.add("k", race, { turnId: "r1", anchorId: "a", pages: [{ path: "page.html", kind: "changed" }] });
  const got = [];
  let reload;
  const d = { open: (abs, text, again) => { got.push(["open", text]); reload = again; }, reveal: (abs) => got.push(["reveal", abs]) };
  assert.equal((await withSeam((abs) => swapFile(abs), () => handlePageCardAction(reg, "k", { type: "pageCardOpen", turnId: "r1", path: "page.html" }, d))).ok, false);
  resetRace();
  assert.equal((await withSeam((abs) => swapFile(abs), () => handlePageCardAction(reg, "k", { type: "pageCardReveal", turnId: "r1", path: "page.html" }, d))).ok, false);
  assert.deepEqual(got, []);
  resetRace();
  assert.equal((await handlePageCardAction(reg, "k", { type: "pageCardOpen", turnId: "r1", path: "page.html" }, d)).ok, true);
  assert.deepEqual(got, [["open", "INSIDE"]]);
  assert.equal(reload(), "INSIDE");
  swapFile(path.join(race, "page.html"));
  assert.equal(reload(), null, "a reload after a swap must not read the link target");
});

await tl("#4066 (verify-r004): the recorded root swapped for a link after the card was made — open, reload, reveal refused", async () => {
  // A copy of the folder elsewhere, then the recorded root path itself becomes a link to it.
  const rootA = path.join(tmp, "swap-root"), elsewhere = path.join(tmp, "swap-elsewhere"), moved = path.join(tmp, "swap-moved");
  for (const d of [rootA, elsewhere, moved]) fs.rmSync(d, { recursive: true, force: true });
  fs.mkdirSync(rootA); fs.mkdirSync(elsewhere);
  fs.writeFileSync(path.join(rootA, "index.html"), "INSIDE"); fs.writeFileSync(path.join(elsewhere, "index.html"), "ELSEWHERE");
  const reg = new PageCardRegistry();
  reg.add("k", rootA, { turnId: "r1", anchorId: "a", pages: [{ path: "index.html", kind: "changed" }] });
  const got = [];
  let reload;
  const d = { open: (abs, text, again) => { got.push(["open", abs, text]); reload = again; }, reveal: (abs) => got.push(["reveal", abs]) };
  // Positive control: before the swap both work, inside the root.
  assert.equal((await handlePageCardAction(reg, "k", { type: "pageCardOpen", turnId: "r1", path: "index.html" }, d)).ok, true);
  assert.equal((await handlePageCardAction(reg, "k", { type: "pageCardReveal", turnId: "r1", path: "index.html" }, d)).ok, true);
  assert.deepEqual(got.map((g) => g[0]), ["open", "reveal"]);
  got.length = 0;
  fs.renameSync(rootA, moved); fs.symlinkSync(elsewhere, rootA);
  assert.equal(reload(), null, "a reload after the root swap must not read the other folder");
  assert.equal((await handlePageCardAction(reg, "k", { type: "pageCardOpen", turnId: "r1", path: "index.html" }, d)).ok, false);
  assert.equal((await handlePageCardAction(reg, "k", { type: "pageCardReveal", turnId: "r1", path: "index.html" }, d)).ok, false);
  assert.deepEqual(got, [], "nothing in the other folder is opened or revealed");
  assert.equal(recheckFileInFolder(rootA, "index.html", { exactRoot: true }).cause, "outside");
  assert.equal(recheckFileInFolder(rootA, "index.html").ok, true, "control: without exactRoot the walk follows the swapped root (why the gate needs it)");
});

await t("#4066 round 2: a root recorded in another spelling of the same folder still opens and reveals (mixed case, Windows drive letter)", async () => {
  // A case-insensitive volume: the opened spelling is WORK, the native realpath reports the on-disk Work. Linux is
  // case-sensitive, so the volume's answer comes from canonicalFolder's injectable realpath (the page card seam).
  const caseDir = path.join(tmp, "case"), actual = path.join(caseDir, "Work"), spelled = path.join(caseDir, "WORK");
  fs.rmSync(caseDir, { recursive: true, force: true }); fs.mkdirSync(actual, { recursive: true });
  fs.writeFileSync(path.join(actual, "index.html"), "INSIDE");
  const volume = (p) => (p.toLowerCase() === spelled.toLowerCase() || p.toLowerCase().startsWith(spelled.toLowerCase() + path.sep) ? actual + p.slice(actual.length) : fs.realpathSync.native(p));
  pageCardSeam.realpath = volume;
  try {
    const got = [];
    const press = async (root) => {
      const reg = new PageCardRegistry();
      reg.add("k", root, { turnId: "r1", anchorId: "a", pages: [{ path: "index.html", kind: "changed" }] });
      const deps = { open: (abs) => got.push(["open", abs]), reveal: (abs) => got.push(["reveal", abs]) };
      return [(await handlePageCardAction(reg, "k", { type: "pageCardOpen", turnId: "r1", path: "index.html" }, deps)).ok,
              (await handlePageCardAction(reg, "k", { type: "pageCardReveal", turnId: "r1", path: "index.html" }, deps)).ok];
    };
    // Negative control: the opened spelling recorded as is (what JS realpath gives) refuses every legitimate press.
    assert.deepEqual(await press(spelled), [false, false], "the round-2 bug: a non-canonical recorded root");
    // The fix: the root recorded in canonicalFolder's form opens and reveals the file inside it.
    assert.equal(recordedRoot(spelled), actual);
    got.length = 0;
    assert.deepEqual(await press(recordedRoot(spelled)), [true, true]);
    assert.deepEqual(got, [["open", path.join(actual, "index.html")], ["reveal", path.join(actual, "index.html")]]);
  } finally { pageCardSeam.realpath = null; }
  // Windows: JS realpath keeps `c:`, canonicalFolder uppercases it. Recorded through recordedRoot, the walk's re-resolved
  // base equals the recorded root (so exactRoot passes); recorded raw, it never does.
  const win = "c:\\Users\\pupil\\work";
  pageCardSeam.realpath = () => win;
  try {
    const rec = recordedRoot(win);
    assert.equal(rec, "C:\\Users\\pupil\\work");
    assert.equal(canonicalFolder(rec, pageCardSeam.realpath), rec, "re-resolving the recorded root gives the same string");
    assert.notEqual(canonicalFolder(win, pageCardSeam.realpath), win, "the raw c: form would fail exactRoot");
  } finally { pageCardSeam.realpath = null; }
});

// Windows (the "extension / windows smokes" CI job): JS realpath keeps a drive letter as given, so a turn root opened as
// `c:\…` is recorded as `c:\…` unless it goes through recordedRoot, while the exactRoot walk re-resolves to `C:\…`.
// A real lowercased-drive spelling of this tmp folder, through fs.promises.realpath, like beginTurnRestore.
if (process.platform === "win32") {
  await t("Windows: a turn root spelled with a lowercase drive opens and reveals once recorded through recordedRoot", async () => {
    const dir = path.join(tmp, "win-drive");
    fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "index.html"), "INSIDE");
    const lower = dir.replace(/^[A-Z]:/, (d) => d.toLowerCase());
    const jsRoot = await fs.promises.realpath(lower);
    // Documented in workspaceRouting.ts; if a Node release ever normalized it, the control below has nothing to show.
    const kept = /^[a-z]:/.test(jsRoot);
    if (!kept) console.log(`  note JS realpath returned ${jsRoot.slice(0, 2)}: the raw-root control is not meaningful on this Node`);
    const press = async (rootAs) => {
      const reg = new PageCardRegistry(), got = [];
      reg.add("k", rootAs, { turnId: "r1", anchorId: "a", pages: [{ path: "index.html", kind: "changed" }] });
      const deps = { open: (abs) => got.push(["open", abs]), reveal: (abs) => got.push(["reveal", abs]) };
      const ok = [(await handlePageCardAction(reg, "k", { type: "pageCardOpen", turnId: "r1", path: "index.html" }, deps)).ok,
                  (await handlePageCardAction(reg, "k", { type: "pageCardReveal", turnId: "r1", path: "index.html" }, deps)).ok];
      return { ok, got };
    };
    if (kept) assert.deepEqual((await press(jsRoot)).ok, [false, false], "control: the raw JS-realpath root is refused (the #4066 round-2 bug)");
    const rec = recordedRoot(jsRoot);
    assert.match(rec, /^[A-Z]:/);
    const r = await press(rec);
    assert.deepEqual(r.ok, [true, true], "recorded through recordedRoot it opens and reveals");
    assert.equal(r.got.length, 2);
  });
} else console.log("  skip Windows lowercase-drive root (not win32)");

fs.rmSync(tmp, { recursive: true, force: true });
if (fail) { console.error(`page-card: ${fail} failed`); process.exit(1); }
console.log("page-card OK");
