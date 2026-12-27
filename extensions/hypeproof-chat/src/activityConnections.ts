import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type * as vscode from 'vscode';
import type { AccountPassBinding } from './accountSession';
import type { ResolvedProfile } from './protocol';
import type { ActivitySummary } from './startPageProtocol';
import { FREE_FOLDER_COUNT, isFreeSeat } from './seatVocabulary';
import { holdsNoWork } from './starterPage';
import { masDistribution } from './distribution';
export type { ActivitySummary } from './startPageProtocol';

export class ActivityConnectionError extends Error {}
/** Someone else holds this folder (another activity, or another window mid-open): the folder is not ours to remove. */
export class ActivityFolderInUseError extends ActivityConnectionError { readonly folderInUse = true; }
/** The refusal for a folder another activity holds. The free-start path never shows it (it moves on). */
/** A lock that cannot name an owner is treated as a write in progress for this long, then as stale. */
export const LOCK_GRACE_MS = 10_000;
function lockIsOlderThanGrace(lock:string):boolean {
  try { return Date.now() - fs.statSync(lock).mtimeMs > LOCK_GRACE_MS; } catch { return false; }
}
/** REQ-STUDIO-CLASS-SHARED-COMPUTER — the learner's own class folder was renamed, moved or deleted. */
export const folderLostMessage = (folder: string) => `작업 폴더(${path.basename(folder)})를 찾을 수 없어요. 이름을 바꾸거나 옮겼다면 ‘다른 작업 폴더 선택’을 눌러 그 폴더를 골라 주세요.`;
/** Another window took the folder between the card and the start: the card now names the next one. */
/** A saved class seat that was left with 연결 해제, also in another window: only its code brings it back. */
export const SEAT_LEFT_MESSAGE = '이 활동은 연결이 해제됐어요. 참여 코드를 다시 입력해 주세요.';
export const folderMovedOnMessage = (folder: string) => `다른 창에서 그 폴더를 먼저 쓰기 시작했어요. 작업 폴더를 ${path.basename(folder)}(으)로 바꿨어요. 한 번 더 눌러 주세요.`;
export const FOLDER_TAKEN_MESSAGE = '이 폴더는 다른 활동에 연결돼 있습니다. 다른 작업 폴더를 선택해 주세요.';
/**
 * #3213 — the work folder could not be created: its path is taken by a link whose target is gone
 * (an old local setup's leftover) or by something that is not a folder. Named, so the person can act
 * on it instead of reading the generic entry failure.
 */
export const folderUnavailableMessage = (root: string): string => {
  const home = os.homedir();
  const shown = root === home || root.startsWith(home + path.sep) ? '~' + root.slice(home.length) : root;
  return `작업 폴더(${shown})를 만들 수 없습니다. 같은 이름의 바로가기나 파일이 있는지 확인해 주세요. 기존 작업 파일은 그대로 있습니다.`;
};
/** A symbolic link whose target does not resolve: `existsSync` says no, yet nothing can be created there. */
export function danglingLink(folder: string): boolean {
  try { if (!fs.lstatSync(folder).isSymbolicLink()) return false; } catch { return false; }
  try { fs.statSync(folder); return false; } catch { return true; }
}
export const ACTIVITY_TOKEN_KEY = 'hypeproofChat.workshopToken';
const PREFIX = 'hps.activity.credential.';
const ACTIVE = 'hps.activity.active';
const DISCONNECTED_REF = 'hps.activity.disconnectedRef';
export interface ActivityRecord extends ActivitySummary {
  version: 1; service: string; serverId: string;
  token: string; savedAt: number; accountPass?: AccountPassBinding;
  /** A class seat that was left with 연결 해제: kept for its folder, not listed. */
  left?: true;
}
const digest = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
export function activityService(url: string): string {
  const u = new URL(url);
  if (u.username || u.password || u.search || u.hash) throw new ActivityConnectionError('Service 주소를 확인해 주세요.');
  return u.href.replace(/\/+$/, '');
}
/**
 * The one spelling of a folder used for stored identities (binding file names, resume keys,
 * `record.workspace`). JS `realpathSync` keeps the drive letter as given, and Windows paths reach
 * us both ways: `C:\…` from `os.homedir()`, `c:\…` from `workspaceFolders`. Hashing both made the
 * folder opened by a reload miss its own binding, so entry fell back to the start page.
 */
const upperDrive = (p: string) => p.replace(/^[a-z]:/, (d) => d.toUpperCase());
export const canonicalRoot = (root: string) => upperDrive(fs.realpathSync(root));
const canonical = canonicalRoot;
/** canonicalRoot for a folder that may not exist yet (deleted, or about to be created): its parent's spelling plus its name. */
const canonicalLoose = (root: string) => { try { return canonical(root); } catch { return upperDrive(path.join(fs.realpathSync(path.dirname(root)), path.basename(root))); } };
/**
 * REQ-L12 — a bought pass continues in its home folder, the way Claude Code continues in the folder
 * it is started in (Jay, 2026-10-14). Only the profile's own `workspace_root` can be taken over, and
 * only by a pass. A local folder choice must not change the Service profile's home.
 */
export function passTakesOver(p: Pick<ResolvedProfile, 'pass' | 'workspace_root'>, root: string): boolean {
  return !!p.pass && isHome(p, root);
}
function expandHome(p: Pick<ResolvedProfile, 'workspace_root'>): string | undefined {
  if (!p.workspace_root) return undefined;
  return p.workspace_root.startsWith('~/') ? path.join(os.homedir(), p.workspace_root.slice(2)) : p.workspace_root;
}
function isHome(p: Pick<ResolvedProfile, 'workspace_root'>, root: string): boolean {
  const home = expandHome(p);
  if (!home) return false;
  try { return canonicalLoose(home) === canonicalLoose(root); } catch { return false; }
}
/** How many learners of one class can each have a folder on one computer account. */
const CLASS_FOLDER_COUNT = 200;
/** The free seat's home and its numbered siblings (`~/HypeProofTrial-2`, `-3`, …): where a free seat may work. */
export function freeFolderCandidates(p: Pick<ResolvedProfile, 'workspace_root'>, count = FREE_FOLDER_COUNT): string[] {
  const home = expandHome(p);
  if (!home) return [];
  return [home, ...Array.from({ length: count - 1 }, (_, i) => `${home}-${i + 2}`)];
}
function isFreeFolder(p: Pick<ResolvedProfile, 'workspace_root'>, root: string): boolean {
  let r: string;
  try { r = canonicalLoose(root); } catch { return false; }
  return freeFolderCandidates(p).some(c => { try { return canonicalLoose(c) === r; } catch { return false; } });
}
/**
 * Who holds a folder, as far as a new free seat is concerned. Resolved asynchronously from
 * SecretStorage (`ActivityConnections.folderOwners`) before the synchronous `prepare()`.
 * - `free`    — an earlier free seat.
 * - `trial`   — an earlier non-pass trial (`kind: 'trial'`, no pass): the code-issued trials.
 * - `unknown` — the binding's record is gone or unreadable.
 * - `held`    — a class or lesson activity, a personal activity, or a pass.
 */
export type FolderOwner = 'free' | 'trial' | 'unknown' | 'held';
export type FolderOwners = ReadonlyMap<string, FolderOwner>;
/** A binding's identity for the owner lookup. A binding rewritten after the lookup (another ref) misses it. */
export const bindingOwnerKey = (bound: { id?: unknown; ref?: unknown }) => JSON.stringify([bound.id ?? null, bound.ref ?? null]);
/**
 * REQ-L12 ⑭ / REQ-STUDIO-FREE-START — a new free seat may take over its own free folder (its
 * `workspace_root` home, or a numbered sibling it fell back to) from the machine owner's earlier
 * solo use: an earlier free seat, an earlier code-issued trial, or an owner whose record is lost.
 *
 * Why an unknown owner counts as the machine owner's own: records live in this install's
 * SecretStorage (the OS keychain of this user account). A class or pass record that is still
 * there resolves to `held`. A record that is missing means the keychain was cleared or the app
 * reinstalled, and the binding can no longer be entered from this machine at all (`forWorkspace`
 * refuses it); refusing the folder would lock the newcomer out of the home the Service named,
 * while the files stay either way.
 *
 * A folder held by a class, a lesson or a pass stays held. Files are never moved or deleted; the
 * earlier activity keeps its saved record and, selected later, reports the folder as taken.
 *
 * REQ-STUDIO-MAS-FREE-START — the store build has no free folder of its own: the person picks one in
 * the open panel. Picked again after a reinstall (a new install id, so another activity), a folder an
 * earlier free seat holds is taken over there too. Any other holder keeps it.
 */
export function freeTakesOver(p: Parameters<typeof isFreeSeat>[0] & Pick<ResolvedProfile, 'workspace_root'>, root: string, bound: { free?: unknown } | undefined, owner?: FolderOwner): boolean {
  if (!isFreeSeat(p)) return false;
  if (!isFreeFolder(p, root)) return masDistribution() && (bound?.free === true || owner === 'free');
  return bound?.free === true || owner === 'free' || owner === 'trial' || owner === 'unknown';
}
const contexts = new WeakMap<vscode.ExtensionContext, ActivityConnections>();
export function activityConnections(context: vscode.ExtensionContext): ActivityConnections | undefined { return contexts.get(context); }

/** Local binding over VS Code's existing stores. This class grants no remote authority. */
export class ActivityConnections {
  private active?: ActivityRecord;
  private readonly dir: string;
  constructor(private raw: vscode.ExtensionContext, private service: () => string, private root: () => string | undefined,
    private validate: (token: string) => Promise<ResolvedProfile>) {
    this.dir = path.join(raw.globalStorageUri.fsPath, 'activity-bindings');
  }
  accountToken?: (binding: AccountPassBinding) => Promise<string | undefined>;
  get current(): ActivityRecord | undefined { return this.active; }
  get scope(): string | undefined { return this.active?.id; }
  get matchesService(): boolean { try { return !!this.active && this.active.service === activityService(this.service()); } catch { return false; } }
  async initialize(): Promise<void> {
    const ref = this.raw.workspaceState.get<string | null>(ACTIVE);
    const root = this.root();
    const disconnectedRef = this.raw.workspaceState.get<string>(DISCONNECTED_REF);
    // A disconnect applies to that saved generation, not a later explicit re-entry from another folder.
    if (ref === null && (!disconnectedRef || !root || (await this.forWorkspace(root))?.ref === disconnectedRef)) return;
    let record: ActivityRecord | undefined;
    if (root && fs.existsSync(root)) {
      // The folder binding is authoritative, even if this workspace has a stale pointer.
      record = await this.forWorkspace(root);
    } else if (ref?.startsWith(PREFIX)) record = await this.read(ref);
    if (record) this.active = record; // pinned to this window, never follows another window's writes
  }
  async forWorkspace(root: string): Promise<ActivityRecord | undefined> {
    const file = [this.bindingPath(root), this.legacyBindingPath(root)].find((f): f is string => !!f && fs.existsSync(f));
    if (!file) return;
    const bound = JSON.parse(fs.readFileSync(file, 'utf8'));
    const record = typeof bound.ref === 'string' ? await this.read(bound.ref) : undefined;
    if (!record || bound.version !== 1 || bound.id !== record.id || record.workspace !== canonical(root))
      throw new ActivityConnectionError('이 폴더의 활동 연결을 읽지 못했습니다. 저장된 활동을 선택해 다시 연결해 주세요.');
    if (record.service !== activityService(this.service()))
      throw new ActivityConnectionError('이 폴더는 다른 서버의 활동에 연결돼 있습니다. 연결 서버를 확인해 주세요.');
    // Found under the old spelling: carry it to the new name once. Otherwise the next claim()
    // (acquire, on send) writes a ref-less binding there, and the reload after that finds it
    // first and can no longer read the folder's activity.
    const current = this.bindingPath(root);
    if (file !== current) {
      try { fs.writeFileSync(current, fs.readFileSync(file), { flag: 'wx', mode: 0o600 }); }
      catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; }
    }
    return record;
  }
  private async read(ref: string): Promise<ActivityRecord | undefined> {
    if (!ref.startsWith(PREFIX)) return;
    const value = await this.raw.secrets.get(ref);
    if (!value) return;
    let r: ActivityRecord;
    try { r=JSON.parse(value); } catch { throw new ActivityConnectionError('저장된 활동 연결을 읽지 못했습니다. 코드를 다시 입력해 주세요.'); }
    if (r.version !== 1 || r.ref !== ref || typeof r.token !== 'string' || typeof r.name !== 'string' || !Number.isFinite(r.savedAt) || !/^[a-f0-9]{64}$/.test(r.serverId) ||
      r.id !== digest(JSON.stringify([r.service, r.serverId])) || !path.isAbsolute(r.workspace)) throw new ActivityConnectionError('저장된 활동 연결을 읽지 못했습니다. 코드를 다시 입력해 주세요.');
    // Saved before canonicalRoot: the drive letter may be VS Code's `c:`. Compare in one spelling.
    r.workspace = upperDrive(r.workspace);
    return r;
  }
  /** CGP-SHELL-R-028: the unscoped SecretStorage, read only, so a work export can redact every value it holds. */
  heldSecrets(): { get(key: string): Thenable<string | undefined>; keys(): Thenable<string[]> } {
    return { get: key => this.raw.secrets.get(key), keys: () => this.raw.secrets.keys() };
  }
  async hasLegacyConnection():Promise<boolean> { return (await this.raw.secrets.keys()).includes(ACTIVITY_TOKEN_KEY); }
  async list(): Promise<ActivitySummary[]> {
    const found = new Map<string, ActivityRecord>();
    for (const ref of await this.raw.secrets.keys()) {
      if (!ref.startsWith(PREFIX)) continue;
      const r = await this.read(ref);
      if (r?.service !== activityService(this.service())) continue;
      // #4048 — a same-window rehearsal's folder is not a saved activity of the instructor.
      if (this.inRehearsalSeat(r.workspace)) continue;
      if (!found.has(r.id) || found.get(r.id)!.savedAt < r.savedAt) found.set(r.id, r);
    }
    return [...found.values()].filter(r => !r.left).map(({ref,id,name,kind,pass,free,lesson,workspace}) => ({ref,id,name,kind,...(pass?{pass:true}:{}),...(free&&!pass?{free:true}:{}),...(lesson?{lesson:true}:{}),workspace}));
  }
  async candidate(ref: string): Promise<ActivityRecord> {
    const r = await this.read(ref);
    if (!r || r.service !== activityService(this.service())) throw new ActivityConnectionError('현재 서버의 저장된 활동이 아닙니다.');
    if (r.left) throw new ActivityConnectionError(SEAT_LEFT_MESSAGE);
    if (r.accountPass) { const token = await this.accountToken?.(r.accountPass); if (!token) throw new ActivityConnectionError('Google로 다시 로그인해 주세요.'); return { ...r, token }; }
    return r;
  }
  /** The card of a saved activity can be older than a 연결 해제 in another window: asked again before the start. */
  async refuseIfLeft(ref: string): Promise<void> {
    if ((await this.read(ref))?.left) throw new ActivityConnectionError(SEAT_LEFT_MESSAGE);
  }
  /** The class seat of the open folder was left, but the folder is still open (unsaved work, or closing it failed). */
  async leftFolderOpen(): Promise<boolean> {
    const root = this.root();
    if (!root || this.active) return false;
    try { return (await this.forWorkspace(root))?.left === true; } catch { return false; }
  }
  async token(): Promise<string | undefined> {
    if (!this.matchesService || !this.active) return;
    return this.active.accountPass ? this.accountToken?.(this.active.accountPass) : this.active.token;
  }
  /** Revoking an account removes only that session's credentials; classroom records and files remain. */
  async forgetAccount(sessionId: string): Promise<boolean> {
    const wasActive = this.active?.accountPass?.sessionId === sessionId;
    if (wasActive) await this.disconnect();
    for (const key of await this.raw.secrets.keys()) {
      if (!key.startsWith(PREFIX)) continue;
      const r = await this.read(key);
      if (r?.accountPass?.sessionId === sessionId) await this.raw.secrets.delete(key);
    }
    return wasActive;
  }
  private bindingPath(root: string): string { return path.join(this.dir, digest(canonicalLoose(root)) + '.json'); }
  /**
   * The same folder's binding as written before canonicalRoot, when the window's root was
   * VS Code's `c:\…`. Read only, so an update keeps every folder's activity; new writes use
   * bindingPath. Undefined where there is no drive letter (macOS, Linux).
   */
  private legacyBindingPath(root: string): string | undefined {
    const c = canonicalLoose(root), lower = c.replace(/^[A-Z]:/, (d) => d.toLowerCase());
    return lower === c ? undefined : path.join(this.dir, digest(lower) + '.json');
  }
  private claim(root: string, id: string, takeover: boolean | ((bound: { free?: unknown; ref?: unknown; id?: unknown }) => boolean) = false, free = false): void {
    fs.mkdirSync(this.dir, {recursive:true,mode:0o700});
    const file = this.bindingPath(root);
    const fresh = JSON.stringify({version:1,id,...(free?{free:true}:{})});
    try { fs.writeFileSync(file, fresh, {flag:'wx',mode:0o600}); }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; }
    const bound = JSON.parse(fs.readFileSync(file,'utf8'));
    if (bound.id === id) return;
    // The earlier activity keeps its saved record; selecting it later reports this folder as taken.
    if (typeof takeover === 'function' ? takeover(bound) : takeover) { fs.writeFileSync(file, fresh, {mode:0o600}); return; }
    throw new ActivityFolderInUseError(FOLDER_TAKEN_MESSAGE);
  }
  /** The binding files that may hold this folder, under the current and the pre-canonicalRoot spelling. */
  private bindingFiles(root: string): string[] {
    return [this.bindingPath(root), this.legacyBindingPath(root)].filter((f): f is string => !!f && fs.existsSync(f));
  }
  /**
   * True when any activity (including the current one) has a binding record for `root`, whether or
   * not the folder still exists on disk. "Start new" uses it to skip names whose record would make
   * claim() refuse the folder. Never throws: if the records cannot be inspected we answer true so the
   * caller moves on to the next name instead of landing on a possibly taken folder.
   */
  hasBinding(root: string): boolean {
    try { return this.bindingFiles(root).length > 0; } catch { return true; }
  }
  /**
   * Resolve who holds `root` (see FolderOwner) before the synchronous `prepare()` and the claim
   * in `commit()`. Never throws: an unreadable record is `unknown`, a missing folder has no owner.
   */
  async folderOwners(root: string): Promise<FolderOwners> {
    const owners = new Map<string, FolderOwner>();
    let files: string[];
    try { files = this.bindingFiles(root); } catch { return owners; }
    for (const file of files) {
      let bound: { id?: unknown; ref?: unknown; free?: unknown };
      try { bound = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { continue; }
      let owner: FolderOwner = 'unknown';
      if (bound.free === true) owner = 'free';
      else if (typeof bound.ref === 'string') {
        try {
          const r = await this.read(bound.ref);
          if (r && r.id === bound.id) owner = r.pass || r.accountPass ? 'held' : r.free ? 'free' : r.kind === 'trial' ? 'trial' : 'held';
        } catch { /* unreadable record: unknown */ }
      }
      owners.set(bindingOwnerKey(bound), owner);
    }
    return owners;
  }
  /**
   * REQ-STUDIO-FREE-START — the folder a free seat enters, without a question: its home when it is
   * free to use or may be taken over, otherwise the first numbered sibling that is (`~/HypeProofTrial-2`,
   * `-3`, …). A sibling already holding someone's files that no binding names is skipped, never
   * reused. Undefined only for a profile that is not a free seat or names no home.
   */
  async freeWorkspace(p: ResolvedProfile, skip: ReadonlySet<string> = new Set()): Promise<string | undefined> {
    if (!isFreeSeat(p) || !/^[a-f0-9]{64}$/.test(p.activity_id ?? '')) return undefined;
    const id = digest(JSON.stringify([activityService(this.service()), p.activity_id]));
    const candidates = freeFolderCandidates(p);
    const loose = (f: string) => { try { return canonicalLoose(f); } catch { return f; } };
    const skipped = new Set([...skip].map(loose));
    for (const [i, folder] of candidates.entries()) {
      if (skipped.has(loose(folder))) continue;
      // #3213 — a dangling link cannot hold a folder; the next numbered folder is used instead.
      if (danglingLink(folder)) continue;
      try {
        const exists = fs.existsSync(folder);
        if (exists && !fs.statSync(folder).isDirectory()) continue;
        const files = this.bindingFiles(folder);
        if (!files.length) {
          // The home is always the seat's own; a sibling is used only while it is new or empty.
          if (!exists || i === 0 || fs.readdirSync(folder).every(n => n.startsWith('.'))) return folder;
          continue;
        }
        const owners = await this.folderOwners(folder);
        const usable = files.every(f => {
          const bound = JSON.parse(fs.readFileSync(f, 'utf8'));
          return bound.id === id || freeTakesOver(p, folder, bound, owners.get(bindingOwnerKey(bound)));
        });
        if (usable) return folder;
      } catch { /* an unreadable candidate is skipped, never fatal */ }
    }
    return undefined;
  }
  /**
   * REQ-STUDIO-CLASS-SHARED-COMPUTER — two learners, one computer account. The folder for a class code:
   * the one this activity already has, else, when the class's own folder is not free, the first numbered
   * sibling (`<home>-2`, …) that is. Not free: another activity holds it, or nothing remembers it and it
   * holds work (left from an earlier class). Nothing is taken over, moved or deleted. A folder of this activity that is gone (renamed, moved) is still the answer:
   * `folderLost` then stops the start, instead of an empty folder in the place of the learner's work.
   * Undefined: the class's own folder, or not a class seat.
   */
  async classWorkspace(p: ResolvedProfile): Promise<string | undefined> {
    const id = this.classId(p);
    if (!id) return undefined;
    const holders = (folder: string): unknown[] => this.bindingFiles(folder).map(f => JSON.parse(fs.readFileSync(f, 'utf8')).id);
    const mine = (folder: string) => { try { const held = holders(folder); return !!held.length && held.every(h => h === id); } catch { return false; } };
    // More numbers than a free seat has: running out would put a learner into a folder with somebody's work.
    const [home, ...siblings] = freeFolderCandidates(p, CLASS_FOLDER_COUNT);
    const isFolder = (folder: string) => { try { return fs.statSync(folder).isDirectory(); } catch { return false; } };
    const olderWork = (folder: string) => !holders(folder).length && isFolder(folder) && !holdsNoWork(folder, p);
    try { if (!home || !(holders(home).some(h => h !== id) || this.folderLost(p, home) || olderWork(home) || (!holders(home).length && siblings.some(mine)))) return undefined; } catch { return undefined; }
    const saved: ActivityRecord[] = [];
    for (const ref of await this.raw.secrets.keys()) {
      try { const r = await this.read(ref); if (r?.id === id && mine(r.workspace)) saved.push(r); } catch { /* an unreadable record names no folder */ }
    }
    const own = [...saved.sort((a, b) => b.savedAt - a.savedAt).map(r => r.workspace), ...siblings.filter(mine)];
    const known = own.find(f => fs.existsSync(f)) ?? own[0];
    if (known) return known;
    for (const folder of siblings) {
      if (danglingLink(folder)) continue;
      try {
        if (!holders(folder).length && (!fs.existsSync(folder) || (isFolder(folder) && holdsNoWork(folder, p)))) return folder;
      } catch { /* an unreadable candidate is skipped, never fatal */ }
    }
    return undefined;
  }
  /** The binding id of a class seat, else undefined. The store build has no folder of its own to number. */
  private classId(p: ResolvedProfile): string | undefined {
    if (masDistribution() || p.activity_kind !== 'classroom' || p.pass || !/^[a-f0-9]{64}$/.test(p.activity_id ?? '')) return undefined;
    return digest(JSON.stringify([activityService(this.service()), p.activity_id]));
  }
  /** True when this class activity worked in `folder` and the folder is no longer there. */
  folderLost(p: ResolvedProfile, folder: string): boolean {
    const id = this.classId(p);
    if (!id || fs.existsSync(folder) || danglingLink(folder)) return false;
    try { return this.bindingFiles(folder).some(f => JSON.parse(fs.readFileSync(f, 'utf8')).id === id); } catch { return false; }
  }
  prepare(root:string,p:ResolvedProfile,prepare:()=>void,owners?:FolderOwners):void {
    if (!/^[a-f0-9]{64}$/.test(p.activity_id ?? '')) throw new ActivityConnectionError('활동 정보를 다시 확인해 주세요.');
    if (danglingLink(root)) throw new ActivityConnectionError(folderUnavailableMessage(root));
    try { fs.mkdirSync(root,{recursive:true}); }
    catch (e) { console.error('[activity] work folder unavailable:', (e as NodeJS.ErrnoException).code ?? 'unknown'); throw new ActivityConnectionError(folderUnavailableMessage(root)); }
    fs.mkdirSync(this.dir,{recursive:true,mode:0o700});
    const release=this.lock(root);
    try {
      // Preparation must not replace the binding that commit snapshots for rollback.
      const id=digest(JSON.stringify([activityService(this.service()),p.activity_id]));
      const taken=[this.bindingPath(root),this.legacyBindingPath(root)].some(f=>{
        if (!f || !fs.existsSync(f)) return false;
        const bound=JSON.parse(fs.readFileSync(f,'utf8'));
        return bound.id !== id && !freeTakesOver(p,root,bound,owners?.get(bindingOwnerKey(bound)));
      });
      if (taken && !passTakesOver(p,root)) {
        throw new ActivityFolderInUseError(FOLDER_TAKEN_MESSAGE);
      }
      prepare();
    } finally { release(); }
  }
  /**
   * `replacesFree` (CONV-PURCHASE-R-005): the binding id of the free seat a paid pass replaces in
   * place. Only that free seat's binding, and only for a pass, may be taken over through it; any
   * other holder stays held exactly as before.
   */
  async commit(token: string, p: ResolvedProfile, root: string, accountPass?: AccountPassBinding, opts?: { replacesFree?: string }): Promise<() => Promise<void>> {
    if (!/^[a-f0-9]{64}$/.test(p.activity_id ?? '')) throw new ActivityConnectionError('서버가 활동 분리를 지원하지 않습니다. 연결 서버를 업데이트해 주세요.');
    const service = activityService(this.service()), workspace = canonical(root);
    const id = digest(JSON.stringify([service,p.activity_id]));
    fs.mkdirSync(this.dir,{recursive:true,mode:0o700});
    // Resolved before the lock; a binding rewritten in between misses the lookup and stays held.
    const owners = isFreeSeat(p) ? await this.folderOwners(workspace) : undefined;
    const release=this.lock(workspace);
    const previous = this.active;
    const previousPointer = this.raw.workspaceState.get<string | null>(ACTIVE);
    const bindingFile = this.bindingPath(workspace);
    const oldBinding = fs.existsSync(bindingFile) ? fs.readFileSync(bindingFile,'utf8') : undefined;
    // The window's folder may be gone (REQ-STUDIO-MISSING-TASK-FOLDER: 다시 고르기 commits a new folder
    // from a window whose folder was moved away); a root that no longer resolves is not this folder.
    const sameWindowRoot = (() => { const open = this.root(); if (!open) return false; try { return canonical(open) === workspace; } catch { return false; } })();
    const ref = PREFIX + crypto.randomUUID();
    const next: ActivityRecord = {version:1,ref,id,service,serverId:p.activity_id!,workspace,token,...(accountPass ? {accountPass} : {}),
      name:p.lesson?.content.title ?? p.display_name,kind:p.activity_kind,...(p.pass?{pass:true}:{}),...(p.lesson?{lesson:true}:{}),...(isFreeSeat(p)?{free:true}:{}),savedAt:Date.now()};
    const restore = () => {
      if (!fs.existsSync(bindingFile)) return;
      const bound=JSON.parse(fs.readFileSync(bindingFile,'utf8'));
      // Ours: written with this ref, or claimed for this id without a ref yet.
      if (bound.ref !== ref && !(bound.id===id && !bound.ref)) return;
      if (oldBinding===undefined) fs.unlinkSync(bindingFile);
      else fs.writeFileSync(bindingFile,oldBinding,{mode:0o600});
    };
    const tmp = bindingFile + '.' + crypto.randomUUID();
    try {
      const free = isFreeSeat(p);
      const replacesFree = (bound: { free?: unknown; id?: unknown }) => !!p.pass && !!opts?.replacesFree && bound.id === opts.replacesFree && bound.free === true;
      this.claim(workspace,id,(bound)=>passTakesOver(p,workspace) || freeTakesOver(p,workspace,bound,owners?.get(bindingOwnerKey(bound))) || replacesFree(bound),free);
      await this.raw.secrets.store(ref,JSON.stringify(next));
      fs.writeFileSync(tmp,JSON.stringify({version:1,id,ref,...(free?{free:true}:{})}),{flag:'wx',mode:0o600});
      fs.renameSync(tmp,bindingFile);
      if (sameWindowRoot) await this.raw.workspaceState.update(ACTIVE,ref);
      this.active = next;
    } catch (e) {
      restore();
      await this.raw.secrets.delete(ref);
      throw e;
    } finally {
      if(fs.existsSync(tmp)) fs.unlinkSync(tmp);
      release();
    }
    return async () => {
      const unlock=this.lock(workspace);
      try {
        if (sameWindowRoot && this.raw.workspaceState.get(ACTIVE)===ref) await this.raw.workspaceState.update(ACTIVE,previousPointer);
        restore();
        this.active = previous;
        await this.raw.secrets.delete(ref);
      } finally { unlock(); }
    };
  }
  /** #4048 — the folder root where same-window rehearsal folders live (`globalStorage/rehearsal-seat/<id>`). */
  private rehearsalSeatRoot(): string {
    const root = path.join(this.raw.globalStorageUri.fsPath, 'rehearsal-seat');
    try { return canonicalLoose(root); } catch { return root; }
  }
  /** #4048 — true for a workspace folder inside the rehearsal seat root. */
  inRehearsalSeat(workspace: string): boolean {
    const root = this.rehearsalSeatRoot();
    return upperDrive(workspace).startsWith(root + path.sep);
  }
  /**
   * #4048 — drop a rehearsal folder's binding: its saved record, its binding file, and this window's pointer when
   * the window is that folder. Leaves every other folder's binding and record alone.
   */
  async dropBindingFor(root: string): Promise<void> {
    for (const file of this.bindingFiles(root)) {
      let bound: { ref?: unknown } | undefined;
      try { bound = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { bound = undefined; }
      if (bound && typeof bound.ref === 'string' && bound.ref.startsWith(PREFIX)) await this.raw.secrets.delete(bound.ref);
      fs.unlinkSync(file);
    }
    let workspace: string | undefined;
    try { workspace = canonical(root); } catch { workspace = undefined; }
    if (this.active && workspace && this.active.workspace === workspace) await this.disconnect();
  }
  async disconnect(): Promise<void> {
    const { active } = this;
    if (active) await this.raw.workspaceState.update(DISCONNECTED_REF, active.ref);
    // REQ-STUDIO-CLASS-SHARED-COMPUTER — a class seat that was left is not offered to the next learner; its code brings it back.
    if (active?.kind === 'classroom' && !active.pass && await this.raw.secrets.get(active.ref)) await this.raw.secrets.store(active.ref, JSON.stringify({ ...active, left: true }));
    await this.raw.workspaceState.update(ACTIVE, null);
    this.active = undefined;
  }
  /** One active writer per physical folder across extension-host processes. */
  acquire(): () => void {
    const r = this.active, root = this.root();
    if (!r || !this.matchesService) throw new ActivityConnectionError('활동에 다시 연결한 뒤 보내 주세요.');
    if (!root || canonical(root) !== r.workspace) throw new ActivityConnectionError('이 활동의 작업 폴더를 열고 다시 보내 주세요.');
    this.claim(root,r.id);
    return this.lock(root);
  }
  /**
   * Remove a lock whose content cannot name an owner, only if it is still byte-for-byte what was judged
   * stale and still older than the grace period (a new owner replacing it in between is never removed).
   * Serialized with the dead-pid recovery barrier. Deletes the lock file only.
   */
  private removeStaleLock(lock:string, recovery:string, raw:string, busy:()=>ActivityFolderInUseError):void {
    try { fs.mkdirSync(recovery,{mode:0o700}); } catch { throw busy(); }
    try {
      let latest: string;
      try { latest = fs.readFileSync(lock,'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return; throw busy(); }
      if (latest !== raw || !lockIsOlderThanGrace(lock)) throw busy();
      fs.unlinkSync(lock);
    } finally { fs.rmdirSync(recovery); }
  }
  private lock(root:string):()=>void {
    const lock = this.bindingPath(root) + '.lock';
    const recovery=lock+'.recovery';
    const busy=()=>new ActivityFolderInUseError('다른 창에서 이 폴더를 사용 중입니다. 작업이 끝난 뒤 다시 보내 주세요.');
    const nonce = crypto.randomUUID();
    for (let attempt=0;attempt<2;attempt++) {
      if (fs.existsSync(recovery)) throw busy();
      try { fs.writeFileSync(lock,JSON.stringify({pid:process.pid,nonce}),{flag:'wx',mode:0o600});
        if (fs.existsSync(recovery)) { fs.unlinkSync(lock); throw busy(); }
        return () => { if (fs.existsSync(lock) && JSON.parse(fs.readFileSync(lock,'utf8')).nonce === nonce) fs.unlinkSync(lock); };
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
        // A lock another window is still writing (or one we cannot read) is someone else's: in use, not a generic failure.
        // Once it is older than the grace period nobody is still writing it: an empty, corrupt or pid-less
        // lock is stale and is cleaned like a dead-pid lock (only the lock file, never the learner's folder).
        let raw: string;
        try { raw = fs.readFileSync(lock,'utf8'); } catch { throw busy(); }
        let owner: { pid?: unknown; nonce?: unknown } = {};
        let readable = true;
        try { const parsed = JSON.parse(raw); if (parsed && typeof parsed === 'object') owner = parsed; else readable = false; } catch { readable = false; }
        if (!readable || !Number.isInteger(owner.pid) || (owner.pid as number) < 1) {
          if (!lockIsOlderThanGrace(lock)) throw busy();
          this.removeStaleLock(lock, recovery, raw, busy);
          continue;
        }
        try { process.kill(owner.pid as number,0); }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ESRCH') {
            // Serialize dead-owner recovery. Acquirers check this barrier both
            // before and after creating a lock, so recovery cannot unlink a new owner.
            try { fs.mkdirSync(recovery,{mode:0o700}); } catch { throw busy(); }
            try {
              if (fs.existsSync(lock)) {
                let latest: { nonce?: unknown }; try { latest=JSON.parse(fs.readFileSync(lock,'utf8')); } catch { throw busy(); }
                if (latest.nonce===owner.nonce) fs.unlinkSync(lock);
              }
            } finally { fs.rmdirSync(recovery); }
            continue;
          }
        }
        throw busy();
      }
    }
    throw new ActivityFolderInUseError('작업 폴더 잠금을 얻지 못했습니다. 다시 시도해 주세요.');
  }
  wrap(): vscode.ExtensionContext {
    const original = this.raw.secrets;
    const scoped = Object.create(this.raw) as vscode.ExtensionContext;
    const secrets: vscode.SecretStorage = {
      get:key => key===ACTIVITY_TOKEN_KEY ? this.token() : original.get(key),
      store:async (key,value) => {
        if (key!==ACTIVITY_TOKEN_KEY) return original.store(key,value);
        const root=this.root(); if (!root) throw new ActivityConnectionError('작업 폴더를 먼저 선택해 주세요.');
        await this.commit(value,await this.validate(value),root,value === await this.token() ? this.active?.accountPass : undefined);
      },
      delete:key => key===ACTIVITY_TOKEN_KEY ? this.disconnect() : original.delete(key),
      keys:()=>original.keys(), onDidChange:original.onDidChange,
    };
    Object.defineProperty(scoped,'secrets',{value:secrets});
    contexts.set(scoped,this);
    return scoped;
  }
}
