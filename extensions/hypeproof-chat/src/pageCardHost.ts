// REQ-STUDIO-PAGE-CARD (CGP-ART-R-010) — host side of the page card: which rows a turn's folder diff
// yields, the in-memory cards per task, and the gate every 열기 / 폴더에서 보기 press passes.
// Node fs only, no vscode: the caller supplies open (Studio preview) and reveal (revealFileInOS).
//
// A path is acted on only when it is a row of a card this host issued for the current task, and it
// still resolves to a regular file inside that card's work folder: every segment is checked with
// lstat (a link anywhere is refused, inside or not), and the real path must stay inside the
// canonical folder (folderConsent.ts canonicalFolder / isInsideFolder).
//
// Check-then-use: a process the coach left running can swap the file (or a directory on its path)
// for a link between the check and the use. 열기 therefore never reads by name: it opens the final
// component with O_NOFOLLOW, fstats the handle, requires the same dev+ino as the checked file and
// reads from that handle, so the bytes shown are the checked inode's. 폴더에서 보기 hands a path to the
// OS, so the best available is to walk the path again right before the call and refuse on any link
// or a different inode. The preview's reload-on-save reads through the same handle-based read.

import * as fs from "node:fs";
import * as path from "node:path";
import { canonicalFolder, isInsideFolder } from "./folderConsent.ts";
import { isPagePath, pageCandidates, PAGE_CARD_COPY, type PageCardView, type PageCardPresentation } from "./pageCard.ts";

export type PageRefusal = "not-page" | "outside" | "link" | "missing" | "not-file" | "changed" | "too-large";
export type PageResolve =
  | { ok: true; abs: string; dev: number; ino: number }
  | { ok: false; cause: PageRefusal };

/**
 * Test seam: runs between the path check and the use (open or reveal), so a test can swap the file
 * for a link at exactly that moment. Production never sets it.
 */
export const pageCardSeam: { afterCheck: ((abs: string) => void) | null; realpath: ((p: string) => string) | null } = { afterCheck: null, realpath: null };

/**
 * `exactRoot`: the caller recorded `root` as a canonical folder earlier (a page card's turn root, a saved deck PDF's served
 * root) and the walk must stay in THAT folder. Without it the root is re-canonicalized now, so a root path swapped for a
 * link after it was recorded would silently move the whole walk somewhere else (verify-r004 on #4066). With it, a root
 * that no longer canonicalizes to itself is refused as outside.
 */
export interface WalkOptions { exactRoot?: boolean }

/**
 * The form a root must be recorded in for an `exactRoot` walk: canonicalFolder's, the same function the walk re-resolves
 * with. JS realpath is not that form: on Windows it keeps the drive letter as given (`c:\…`, workspaceRouting.ts) where
 * canonicalFolder uppercases it, and on a case-insensitive volume it keeps the opened path's case where the native
 * realpath reports the on-disk case. A root recorded any other way would refuse every legitimate walk. Throws when the
 * folder cannot be resolved.
 */
export function recordedRoot(root: string): string {
  return canonicalFolder(root, pageCardSeam.realpath ?? undefined);
}

/** Resolve a card row to the real file inside `root`, refusing links, climbs and non-files. */
export function resolvePageInFolder(root: string, rel: string, opts: WalkOptions = {}): PageResolve {
  if (!isPagePath(rel)) return { ok: false, cause: path.isAbsolute(rel) || rel.split(/[\\/]/).includes("..") ? "outside" : "not-page" };
  return walkInFolder(root, rel, opts);
}

/**
 * The same walk for any file (CGP-ART-R-023: the exported deck.pdf): every segment lstat-checked under the canonical
 * root, no link, a regular file, inside the root. A rooted or climbing path is refused before any filesystem call.
 */
export function resolveFileInFolder(root: string, rel: string, opts: WalkOptions = {}): PageResolve {
  if (typeof rel !== "string" || !rel || path.isAbsolute(rel) || rel.split(/[\\/]/).some((part) => part === ".." || part === "")) return { ok: false, cause: "outside" };
  return walkInFolder(root, rel, opts);
}

/** The walk both share (unchanged from the page card's): canonical root, every segment lstat-checked, a file inside it. */
function walkInFolder(root: string, rel: string, opts: WalkOptions = {}): PageResolve {
  let base: string;
  try { base = canonicalFolder(root, pageCardSeam.realpath ?? undefined); } catch { return { ok: false, cause: "outside" }; }
  if (opts.exactRoot && base !== root) return { ok: false, cause: "outside" };
  let cur = base;
  try {
    for (const part of rel.split("/")) {
      cur = path.join(cur, part);
      if (fs.lstatSync(cur).isSymbolicLink()) return { ok: false, cause: "link" };
    }
    const st = fs.lstatSync(cur);
    if (!st.isFile()) return { ok: false, cause: "not-file" };
    // Defense in depth: with every segment lstat-checked under the canonical base this cannot fail today.
    if (!isInsideFolder(canonicalFolder(cur, pageCardSeam.realpath ?? undefined), base)) return { ok: false, cause: "outside" };
    return { ok: true, abs: cur, dev: st.dev, ino: st.ino };
  } catch (e) {
    return { ok: false, cause: (e as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "outside" };
  }
}

/** A page larger than this is not opened: the read blocks Studio, and no page a learner makes here comes near it. */
export const PAGE_MAX_BYTES = 20 * 1024 * 1024;
/** The whole file, or null over the limit. The bytes are counted as they come: a file may grow after its size was asked. */
function readCapped(fd: number): Buffer | null {
  if (fs.fstatSync(fd).size > PAGE_MAX_BYTES) return null;
  const parts: Buffer[] = [];
  let total = 0;
  for (;;) {
    const part = Buffer.allocUnsafe(1024 * 1024);
    const n = fs.readSync(fd, part, 0, part.length, null);
    if (n === 0) return Buffer.concat(parts);
    if ((total += n) > PAGE_MAX_BYTES) return null;
    parts.push(part.subarray(0, n));
  }
}

/**
 * Read a card row's bytes from the checked inode only: O_NOFOLLOW open of the final component (a
 * swapped-in link fails with ELOOP), then the handle's dev+ino must equal the checked file's (a
 * directory on the path swapped for a link lands on another inode).
 */
export function readPageInFolder(root: string, rel: string, opts: WalkOptions = {}): { ok: true; abs: string; text: string } | { ok: false; cause: PageRefusal } {
  const read = readChecked(resolvePageInFolder(root, rel, opts));
  return read.ok ? { ok: true, abs: read.abs, text: read.bytes.toString("utf8") } : read;
}
/** The same read for any file of the folder, as bytes (a picture that goes into the learner's saved page). */
export function readFileInFolder(root: string, rel: string, opts: WalkOptions = {}): { ok: true; abs: string; bytes: Buffer } | { ok: false; cause: PageRefusal } {
  return readChecked(resolveFileInFolder(root, rel, opts));
}
function readChecked(checked: PageResolve): { ok: true; abs: string; bytes: Buffer } | { ok: false; cause: PageRefusal } {
  if (!checked.ok) return checked;
  pageCardSeam.afterCheck?.(checked.abs);
  let fd: number | undefined;
  try {
    fd = fs.openSync(checked.abs, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.dev !== checked.dev || st.ino !== checked.ino) return { ok: false, cause: "changed" };
    const bytes = readCapped(fd);
    return bytes === null ? { ok: false, cause: "too-large" } : { ok: true, abs: checked.abs, bytes };
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    return { ok: false, cause: code === "ELOOP" ? "link" : code === "ENOENT" ? "missing" : "changed" };
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/** For 폴더에서 보기: the path is walked again right before the OS call and must still be the checked inode. */
export function recheckPageInFolder(root: string, rel: string, opts: WalkOptions = {}): PageResolve {
  return recheckIn(resolvePageInFolder, root, rel, opts);
}
/** recheckPageInFolder for any file (the exported deck.pdf). */
export function recheckFileInFolder(root: string, rel: string, opts: WalkOptions = {}): PageResolve {
  return recheckIn(resolveFileInFolder, root, rel, opts);
}
function recheckIn(resolve: (root: string, rel: string, opts: WalkOptions) => PageResolve, root: string, rel: string, opts: WalkOptions): PageResolve {
  const first = resolve(root, rel, opts);
  if (!first.ok) return first;
  pageCardSeam.afterCheck?.(first.abs);
  const again = resolve(root, rel, opts);
  if (!again.ok) return again;
  return again.dev === first.dev && again.ino === first.ino ? again : { ok: false, cause: "changed" };
}

/**
 * The card for one coach turn, or null when the turn changed no page. Rows come from the turn-end
 * folder diff (added, then changed); a row that does not resolve inside the folder is dropped.
 */
export function buildPageCard(args: {
  root: string;
  turnId: string;
  anchorId: string;
  changes: { added: readonly string[]; changed: readonly string[]; deleted?: readonly string[] };
}): PageCardView | null {
  const pages = pageCandidates(args.changes).filter((p) => resolvePageInFolder(args.root, p.path).ok);
  return pages.length ? { turnId: args.turnId, anchorId: args.anchorId, pages } : null;
}

interface Entry { taskKey: string; root: string; view: PageCardView }

/** Whose cards they are: `owner` is a digest of the signed-in person, so on a shared computer nobody is led to another's page. */
export interface PageCardPlace { owner: string; scope: string; taskKey: string }
/** REQ-STUDIO-PAGE-REOPEN — what outlives a closed window: which pages a turn of this person, activity and task made, never their bytes. */
export interface SavedPageCard extends PageCardPlace { root: string; turnId: string; anchorId: string; pages: { path: string; kind: "added" | "changed" }[] }
export const SAVED_PAGE_CARDS_KEY = "hps.pageCards.v1";
const SAVED_PER_TASK = 5, SAVED_MAX = 50;

const inPlace = (c: PageCardPlace, p: PageCardPlace) => c.owner === p.owner && c.scope === p.scope && c.taskKey === p.taskKey;
function savedCards(raw: unknown): SavedPageCard[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((c): c is SavedPageCard => !!c && [c.owner, c.scope, c.taskKey, c.root, c.turnId, c.anchorId].every((v) => typeof v === "string" && v)
    && Array.isArray(c.pages) && c.pages.every((p: any) => p && isPagePath(p.path) && (p.kind === "added" || p.kind === "changed")));
}
/** The stored list with this card as the newest; the last few of a task stay, so an undone newest turn still leaves one. */
export function withSavedPageCard(raw: unknown, place: PageCardPlace, root: string, view: PageCardView): SavedPageCard[] {
  const rest = savedCards(raw).filter((c) => !(inPlace(c, place) && c.turnId === view.turnId));
  const same = rest.filter((c) => inPlace(c, place));
  const dropped = new Set(same.slice(0, Math.max(0, same.length - SAVED_PER_TASK + 1)));
  const { owner, scope, taskKey } = place;
  const card: SavedPageCard = { owner, scope, taskKey, root, turnId: view.turnId, anchorId: view.anchorId, pages: view.pages.map(({ path, kind }) => ({ path, kind })) };
  return [...rest.filter((c) => !dropped.has(c)), card].slice(-SAVED_MAX);
}
/** The stored list without a task's cards (its conversation was cleared, or the task was deleted). */
export function withoutSavedPageCards(raw: unknown, scope: string, taskKey: string): SavedPageCard[] {
  return savedCards(raw).filter((c) => !(c.scope === scope && c.taskKey === taskKey));
}
/** This person's cards of the activity, task and folder whose pages are still there, oldest first. */
export function savedPageCards(raw: unknown, place: PageCardPlace, root: string): PageCardView[] {
  return savedCards(raw).filter((c) => inPlace(c, place) && c.root === root).flatMap((c) => {
    const pages = c.pages.filter((p) => resolvePageInFolder(root, p.path, { exactRoot: true }).ok).map(({ path, kind }) => ({ path, kind }));
    return pages.length ? [{ turnId: c.turnId, anchorId: c.anchorId, pages }] : [];
  });
}

/** Cards of this session, newest last, bounded. The host brings the saved ones back (savedPageCards). */
export class PageCardRegistry {
  private entries: Entry[] = [];
  private readonly max: number;
  constructor(max = 50) { this.max = max; }
  add(taskKey: string, root: string, view: PageCardView): void {
    this.entries = this.entries.filter((e) => !(e.taskKey === taskKey && e.view.turnId === view.turnId));
    this.entries.push({ taskKey, root, view });
    if (this.entries.length > this.max) this.entries = this.entries.slice(-this.max);
  }
  forTask(taskKey: string): PageCardView[] {
    return this.entries.filter((e) => e.taskKey === taskKey).map((e) => e.view);
  }
  get(taskKey: string, turnId: string): PageCardView | undefined {
    return this.entry(taskKey, turnId)?.view;
  }
  entry(taskKey: string, turnId: string): Entry | undefined {
    return this.entries.find((e) => e.taskKey === taskKey && e.view.turnId === turnId);
  }
  forgetTask(taskKey: string): void { this.entries = this.entries.filter((e) => e.taskKey !== taskKey); }
  setPresentation(taskKey:string, turnId:string, rel:string, presentation:PageCardPresentation): void {
    const e=this.entry(taskKey,turnId);
    if(e)e.view={...e.view,pages:e.view.pages.map(p=>p.path===rel?{...p,presentation}:p)};
  }
  setNotice(taskKey: string, turnId: string, notice: string | undefined): void {
    const e = this.entry(taskKey, turnId);
    if (e) e.view = { ...e.view, notice };
  }
}

/** The bytes of a card's page for a press that takes the page along: the same row, folder and inode rules as 열기. */
export function cardPage(registry: PageCardRegistry, taskKey: string, turnId: string, rel: string, currentRoot: string | undefined): { root: string; rel: string; html: string } | null {
  const entry = registry.entry(taskKey, turnId);
  if (!entry?.view.pages.some((p) => p.path === rel) || !currentRoot) return null;
  try { if (recordedRoot(currentRoot) !== entry.root) return null; } catch { return null; }
  const read = readPageInFolder(entry.root, rel, { exactRoot: true });
  return read.ok ? { root: entry.root, rel, html: read.text } : null;
}

export type PageCardMessage = { type: "pageCardOpen" | "pageCardReveal"; turnId: string; path: string };

/**
 * The gate behind both buttons. Returns ok when the action was handed to `deps`; otherwise the
 * card carries a one-line notice (an unknown turn or another task's card changes nothing).
 */
export async function handlePageCardAction(
  registry: PageCardRegistry,
  taskKey: string,
  msg: PageCardMessage,
  deps: {
    /** Gets the bytes already read from the checked inode, and a reader for later reloads (null when refused). */
    open(abs: string, text: string, reload: () => string | null): void | Promise<void>;
    reveal(abs: string): void | Promise<void>;
    /** The folder the seat works in now. A page of another folder is not opened or read again (REQ-STUDIO-PAGE-WAY-BACK). */
    currentRoot?(): string | undefined;
  },
): Promise<{ ok: true; abs: string } | { ok: false; notice?: string }> {
  const entry = registry.entry(taskKey, msg.turnId);
  if (!entry) return { ok: false };
  const refuse = () => {
    registry.setNotice(taskKey, msg.turnId, PAGE_CARD_COPY.refused);
    return { ok: false as const, notice: PAGE_CARD_COPY.refused };
  };
  if (!entry.view.pages.some((p) => p.path === msg.path)) return refuse();
  const root = entry.root;
  const rel = msg.path;
  let abs: string;
  if (msg.type === "pageCardOpen") {
    // The card's root was recorded canonical at turn time: the walk must stay in that folder (exactRoot).
    const here = () => { if (!deps.currentRoot) return true; const now = deps.currentRoot(); try { return !!now && recordedRoot(now) === root; } catch { return false; } };
    if (!here()) return refuse();
    const read = readPageInFolder(root, rel, { exactRoot: true });
    if (!read.ok) return refuse();
    abs = read.abs;
    registry.setNotice(taskKey, msg.turnId, undefined);
    const reload = () => { if (!here()) return null; const again = readPageInFolder(root, rel, { exactRoot: true }); return again.ok ? again.text : null; };
    try { await deps.open(abs, read.text, reload); } catch { /* the press passed the gate; a failed open adds no claim */ }
  } else {
    const checked = recheckPageInFolder(root, rel, { exactRoot: true });
    if (!checked.ok) return refuse();
    abs = checked.abs;
    registry.setNotice(taskKey, msg.turnId, undefined);
    try { await deps.reveal(abs); } catch { /* as above */ }
  }
  return { ok: true, abs };
}
