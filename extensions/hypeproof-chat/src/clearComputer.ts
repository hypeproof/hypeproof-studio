// REQ-STUDIO-CLEAR-CLASS-COMPUTER: "이 컴퓨터 비우기" brings Studio on a class computer back to its first start.
// Pure, vscode-free: which places go, when it refuses, and what is counted. The words are in clearComputerWords.ts, the
// deletion itself in clearComputerHelper.ts (a program of its own, after Studio has quit), the dialogs in clearComputerHost.ts.
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { ClearFolder, ClearRoot } from './clearComputerHelper.ts';

/** What stays: only what the next person needs to start without a download. Everything else in Studio's folders goes. */
export const CLEAR_KEEP = { coach: 'sdk', git: 'git' } as const;
export const CLEAR_RESULT = 'cleared.json';
/** attachedImages.ts `stagingRootFor`: pictures picked for a message, one folder per chat panel. */
const STAGED_IMAGES = 'hypeproof-studio-staged-images';

export interface ClearHere { platform: NodeJS.Platform; home: string; env: Record<string, string | undefined>; tmp: string; userData: string }
/** Studio's own folders on this computer, or undefined where the button does not run (Linux, an unusual layout). */
export function clearRoots(here: ClearHere): { roots: ClearRoot[]; result: string } | undefined {
  const at = here.platform === 'win32' ? path.win32 : path.posix;
  const kept = (dir: string, ...keep: string[]): ClearRoot => ({ path: dir, keep });
  const shared = [kept(here.userData), kept(at.join(here.home, '.hypeproof-studio')), kept(at.join(here.tmp, STAGED_IMAGES))];
  if (here.platform === 'darwin') {
    const own = at.join(here.home, 'Library', 'Application Support', 'HypeProof-Studio');
    return { roots: [...shared, kept(own, CLEAR_KEEP.coach, CLEAR_RESULT)], result: at.join(own, CLEAR_RESULT) };
  }
  if (here.platform !== 'win32') return undefined;
  const roaming = here.env.APPDATA || at.join(here.home, 'AppData', 'Roaming'), local = here.env.LOCALAPPDATA || at.join(here.home, 'AppData', 'Local');
  const own = at.join(roaming, 'HypeProof-Studio');
  return { roots: [...shared, kept(own, CLEAR_KEEP.coach, CLEAR_RESULT), kept(at.join(local, 'HypeProof-Studio'), CLEAR_KEEP.git)], result: at.join(own, CLEAR_RESULT) };
}
/** Studio's data folder from the extension's store: `<data>/User/globalStorage/<extension>`. Anything else: undefined. */
export function userDataOf(globalStorage: string, at: path.PlatformPath = path): string | undefined {
  const store = at.dirname(globalStorage), user = at.dirname(store);
  return at.basename(store) === 'globalStorage' && at.basename(user) === 'User' && at.isAbsolute(user) ? at.dirname(user) : undefined;
}

// ── May it run? ──────────────────────────────────────────────────────────────────────────────────────────────────────
const RECORD = 'hps.activity.credential.';
/** globalState: an account was signed in on this computer once. Never taken back, except by clearing the whole computer. */
export const ACCOUNT_SEEN_KEY = 'hypeproofChat.accountSeen.v1';
/** What an account leaves in Studio's own state, also in versions that did not write the mark above. */
const ACCOUNT_TRACE = /^(hypeproof\.(productEvents|productEventsPaused|questionFocus|memberApproval\.v1)\.|hypeproofChat\.(accountSeen\.v1|instructorSeatAccount\.v1)$)/;
export const accountWasHere = (stateKeys: ReadonlyArray<string>): boolean => stateKeys.some(key => ACCOUNT_TRACE.test(key));
/** Saved keys that say nothing about a person: a counter's id, a class connection, a report that was sent. */
const HARMLESS: ReadonlySet<string> = new Set([
  'hypeproofChat.installId.v1', 'hypeproof.classroomOps.credential', 'chalk.rehearsal.reportSent',
]);
const TEACHER: ReadonlySet<string> = new Set(['hypeproofChat.issuerToken', 'chalk.rehearsal.returnIssuer', 'chalk.rehearsal.seat']);
export type ClearRefusal = 'account' | 'accountBefore' | 'personal' | 'teacher' | 'unknown' | 'none';
export interface ClassSeat { id: string; name: string; workspace: string }
/**
 * Every saved thing must be a class seat. The list of what may be there is closed: a key this version does not know
 * refuses, so that a later kind of activity is not deleted by a button that has never heard of it.
 */
export function classSeats(secrets: ReadonlyArray<{ key: string; value: string | undefined }>, bindings: ReadonlyArray<unknown>, rehearsalRoot: string, stateKeys: ReadonlyArray<string> = []): { seats: ClassSeat[] } | { refuse: ClearRefusal } {
  const seats = new Map<string, ClassSeat>();
  const found = new Set<ClearRefusal>();
  // Signed out is not gone: that person's work can still be here, and nothing says which it is.
  if (accountWasHere(stateKeys)) found.add('accountBefore');
  for (const { key, value } of secrets) {
    if (HARMLESS.has(key)) continue;
    if (key === 'hypeproofChat.personalAccount.v1') { found.add('account'); continue; }
    if (key.startsWith('hypeproofChat.instructorAccountIssuer.')) { found.add('accountBefore'); continue; }
    if (TEACHER.has(key)) { found.add('teacher'); continue; }
    if (/^hps\.(google|email-automation)\./.test(key) || key.includes('.hps.google.') || key === 'hypeproofChat.pendingPurchase') { found.add('personal'); continue; }
    if (!key.startsWith(RECORD)) { found.add('unknown'); continue; }
    let r: Record<string, unknown> | undefined;
    try { r = JSON.parse(value ?? '') as Record<string, unknown>; } catch { r = undefined; }
    if (!r || typeof r.id !== 'string' || typeof r.name !== 'string' || typeof r.workspace !== 'string') { found.add('unknown'); continue; }
    if (r.workspace.startsWith(rehearsalRoot + path.sep)) { found.add('teacher'); continue; }
    if (r.kind !== 'classroom' || r.pass || r.free || r.accountPass) { found.add('personal'); continue; }
    seats.set(`${r.id}\n${r.workspace}`, { id: r.id, name: r.name, workspace: r.workspace });
  }
  // A folder's binding can outlive its record. Its chat is still in Studio's data, and nobody can tell whose it is.
  const known = new Set([...seats.values()].map(s => s.id));
  for (const b of bindings) {
    const bound = (b && typeof b === 'object' ? b : {}) as { id?: unknown; free?: unknown };
    if (bound.free === true) found.add('personal');
    else if (typeof bound.id !== 'string' || !known.has(bound.id)) found.add('unknown');
  }
  for (const why of ['account', 'personal', 'teacher', 'accountBefore', 'unknown'] as const) if (found.has(why)) return { refuse: why };
  return seats.size ? { seats: [...seats.values()] } : { refuse: 'none' };
}

// ── What goes ────────────────────────────────────────────────────────────────────────────────────────────────────────
const COUNT_LIMIT = 50_000;
/** Files below a folder, links not followed. Stops at the limit: the number is for a person to compare. */
export function countFiles(top: string, limit = COUNT_LIMIT): { files: number; more: boolean } {
  let files = 0;
  const open = [top];
  while (open.length) {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(open.pop()!, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (e.isDirectory()) open.push(path.join(e.parentPath ?? (e as unknown as { path: string }).path, e.name));
      else if (++files >= limit) return { files, more: true };
    }
  }
  return { files, more: false };
}
export interface PlannedFolder { path: string; name: string; seats: string[]; files: number; more: boolean }
export interface ClearPlan {
  seats: number;
  /** Class folders Studio made itself: path and creation time are on record. They go. */
  folders: ClearFolder[];
  shown: PlannedFolder[];
  /** Class folders that nothing on record explains: they stay and are named, so that nobody takes the computer for empty. */
  stay: string[];
  unsent: number; unsaved: number;
  /** Nobody could say whether the class is over (offline, an expired code). */
  sessionUnknown?: boolean;
}
const same = (a: string, b: string) => process.platform === 'linux' ? a === b : a.toLowerCase().normalize('NFC') === b.toLowerCase().normalize('NFC');
export function planFolders(seats: ClassSeat[], created: ClearFolder[], exists: (p: string) => boolean = fs.existsSync): Pick<ClearPlan, 'folders' | 'shown' | 'stay'> {
  const folders: ClearFolder[] = [], shown: PlannedFolder[] = [], stay: string[] = [];
  const workspaces = seats.map(s => s.workspace).filter((w, i, all) => all.findIndex(o => same(o, w)) === i);
  for (const workspace of workspaces) {
    if (!exists(workspace)) continue;
    const made = created.find(c => same(c.path, workspace));
    if (!made) { stay.push(workspace); continue; }
    folders.push(made);
    shown.push({ path: made.path, name: path.basename(made.path), seats: seats.filter(s => same(s.workspace, workspace)).map(s => s.name), ...countFiles(made.path) });
  }
  for (const made of created) if (exists(made.path) && !workspaces.some(w => same(w, made.path))) stay.push(made.path);
  return { folders, shown, stay };
}
/**
 * Class folders that Studio does not remember (its data was cleared by hand, or an older version made them): the numbered
 * neighbours of a seat's folder, and folders in the home folder with a name Studio gives. Only named, never deleted.
 */
export function forgottenFolders(seats: ClassSeat[], home: string, known: ReadonlyArray<string>): string[] {
  const names = new Map<string, RegExp[]>([[home, [/^HypeProof[A-Z][A-Za-z]*(-\d+)?$/]]]);
  for (const { workspace } of seats) {
    const base = path.basename(workspace).replace(/-\d+$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), dir = path.dirname(workspace);
    names.set(dir, [...names.get(dir) ?? [], new RegExp(`^${base}(-\\d+)?$`, 'i')]);
  }
  const found: string[] = [];
  for (const [dir, patterns] of names) {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (!e.isDirectory() || !patterns.some(p => p.test(e.name.normalize('NFC'))) || [...known, ...found].some(k => same(k, full))) continue;
      // An empty folder holds nobody's work; one that cannot be read may.
      try { if (!fs.readdirSync(full).length) continue; } catch { /* named */ }
      found.push(full);
    }
  }
  return found;
}
/** Class records on this computer that carry no "sent" mark. A class that never sends its records has them too. */
export function unsentRecords(sessions: string, sentMark: string): number {
  let unsent = 0;
  const list = (dir: string) => { try { return fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => path.join(dir, e.name)); } catch { return []; } };
  for (const day of list(sessions)) for (const session of list(day)) if (fs.existsSync(path.join(session, 'events.jsonl')) && !fs.existsSync(path.join(session, sentMark))) unsent++;
  return unsent;
}
/** Text that was typed into a file and not saved, as the editor keeps it for the next start (also of other windows). */
export function unsavedFiles(userData: string): number {
  let unsaved = 0;
  const list = (dir: string) => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
  const backups = path.join(userData, 'Backups');
  for (const window of list(backups)) if (window.isDirectory()) for (const kind of list(path.join(backups, window.name))) if (kind.isDirectory()) unsaved += list(path.join(backups, window.name, kind.name)).filter(e => e.isFile()).length;
  return unsaved;
}
