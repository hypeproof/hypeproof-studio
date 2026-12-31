// REQ-STUDIO-CLEAR-CLASS-COMPUTER: the small program that brings Studio on a class computer back to its first start.
//
// Studio keeps its own data open while it runs, so it cannot delete it. It starts this program with its own runtime
// (ELECTRON_RUN_AS_NODE), hands over the job on stdin and quits. The program waits until Studio has quit, moves every
// place away in one step each, deletes what it moved, looks again, writes the result and opens Studio.
//
// The rules it keeps:
// - It does nothing at all when Studio does not quit in time, or when a place is still in use (every move is undone).
// - A keep-list, not a delete-list: in Studio's own folders everything goes except the names the job keeps.
// - Outside Studio's own folders only a folder that Studio made itself goes: same path, same creation time, a real
//   folder. This is checked before the move and again after it, directly before deleting.
// - A link or junction is removed, never followed. Another volume mounted inside a folder is left alone.
// - The home folder, Documents and the like, a drive root and any folder above one of the job's own are refused.
//
// Only Node's own modules: nothing of Studio is loaded here.
import * as cp from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

export interface ClearRoot { path: string; keep: string[] }
export interface ClearFolder { path: string; birth: number }
export interface ClearJob {
  v: 1;
  /** Studio's main process and the program file it runs from. */
  app: { pid: number; exe: string };
  /** `code.lock` of Studio's data folder: holds the process id of a running Studio. */
  lock: string;
  /** How long to wait for Studio to quit, and for a place that is still in use. */
  waitMs: number;
  holdMs: number;
  roots: ClearRoot[];
  folders: ClearFolder[];
  /** Folders of the class that stay, because no record says Studio made them. Only named in the result. */
  stay?: string[];
  /** Where the result goes. Its name must be on the keep-list of the root it lies in. */
  result: string;
  /** Studio's settings file, when the automatic update was off on this computer: it is off again afterwards. Nothing else of the old settings stays. */
  updatesOff?: string;
  reopen?: { command: string; args: string[]; env?: Record<string, string> };
}
/**
 * - `not-closed`: Studio did not quit in time. Nothing was touched.
 * - `in-use`: a place was still held by a program. Every move was undone.
 * - `refused`: the job named a place this program does not delete. Nothing was touched.
 * - `deleting`: moving or deleting. Seen by Studio only when this program was stopped meanwhile.
 * - `left`: something is still there; `left` names it.
 * - `done`: the second look found nothing.
 */
export type ClearState = 'not-closed' | 'in-use' | 'refused' | 'deleting' | 'left' | 'done';
export interface ClearResult {
  v: 1; state: ClearState; at: number; pid: number;
  files: number; folders: number;
  /** Class folders that did not match their record: left as they were. */
  skipped: { path: string; why: string }[];
  left: string[];
  /** Only with `in-use`: the place that could not be moved, and the system's reason. */
  held?: { path: string; why: string };
  /** With `deleting` and `left`: what was moved away (or was about to be), so that the next start can finish. */
  moved?: string[];
  /** The run stopped before every place was moved away: deleting `moved` does not clear the whole computer. */
  partial?: true;
  ms: { wait: number; move: number; remove: number };
}

const MOVED = /\.hps-clearing-[0-9a-f]{12}$/;
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const code = (e: unknown) => (e as NodeJS.ErrnoException)?.code ?? 'unknown';
const fold = (p: string) => { const r = path.resolve(p); return process.platform === 'linux' ? r : r.toLowerCase().normalize('NFC'); };
/** `above(a, b)`: b is a itself or lies inside it. */
export function above(a: string, b: string): boolean {
  const rel = path.relative(fold(a), fold(b));
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}

/** Places nobody's job may name, and nobody's job may name a folder above. */
export function protectedPlaces(env: NodeJS.ProcessEnv = process.env, home = os.homedir()): string[] {
  const at = (...p: string[]) => path.join(home, ...p);
  return [home, at('Documents'), at('Desktop'), at('Downloads'), at('Pictures'), at('Movies'), at('Music'), at('OneDrive'),
    at('Library'), at('Library', 'Application Support'), at('.config'), at('.local'), at('AppData'), at('AppData', 'Roaming'), at('AppData', 'Local'),
    env.APPDATA, env.LOCALAPPDATA, env.OneDrive, env.PUBLIC, os.tmpdir()].filter((p): p is string => typeof p === 'string' && path.isAbsolute(p));
}
/** Why this path may not be deleted whatever it holds, or undefined. */
export function refusedPath(target: string, others: string[], places: string[]): string | undefined {
  if (!path.isAbsolute(target) || path.resolve(target) !== target.replace(/[\\/]+$/, '')) return 'not a plain full path';
  if (path.dirname(path.resolve(target)) === path.resolve(target)) return 'the root of a drive';
  if (places.some(p => above(target, p))) return 'the home folder, one of its main folders, or a folder above it';
  if (others.some(p => fold(p) !== fold(target) && above(target, p))) return 'a folder above another place of this computer';
  return undefined;
}
/** Is this still the folder Studio made? A real folder at exactly this path, with the recorded creation time. */
export function changedFolder(at: string, birth: number, expectPath = at): string | undefined {
  let s: fs.Stats;
  try { s = fs.lstatSync(at); } catch (e) { return code(e) === 'ENOENT' ? 'gone' : code(e); }
  if (s.isSymbolicLink() || !s.isDirectory()) return 'not a folder any more';
  if (s.birthtime.getTime() !== birth) return 'another folder with the same name';
  try { if (fold(fs.realpathSync(at)) !== fold(expectPath)) return 'reached through a link'; } catch (e) { return code(e); }
  return undefined;
}

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return code(e) !== 'ESRCH'; } };
function lockHeld(lock: string): boolean {
  try { const pid = Number(fs.readFileSync(lock, 'utf8').trim()); return Number.isSafeInteger(pid) && pid > 0 && alive(pid); } catch { return false; }
}
/**
 * Studio's processes of this person, without this program (it runs from the same file). `undefined`: could not be asked;
 * then the main process, the lock file and the moves themselves decide.
 */
export function studioProcesses(exe: string, self = process.pid): number[] | undefined {
  try {
    if (process.platform === 'win32') {
      const out = cp.execFileSync(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tasklist.exe'), ['/FO', 'CSV', '/NH', '/FI', `IMAGENAME eq ${path.basename(exe)}`], { encoding: 'utf8', windowsHide: true, timeout: 15_000 });
      const rows = [...out.matchAll(/^"[^"]*","(\d+)","[^"]*","(\d+)"/gm)].map(m => ({ pid: Number(m[1]), session: m[2] }));
      const own = rows.find(r => r.pid === self)?.session;
      return rows.filter(r => r.pid !== self && (own === undefined || r.session === own)).map(r => r.pid);
    }
    const bundle = exe.replace(/\/Contents\/MacOS\/[^/]+$/, '/Contents/');
    const out = cp.execFileSync('/bin/ps', ['-xo', 'pid=,command='], { encoding: 'utf8', timeout: 15_000, maxBuffer: 1 << 26 });
    return out.split('\n').map(l => /^\s*(\d+)\s+(.*)$/.exec(l)).filter((m): m is RegExpExecArray => !!m && m[2].startsWith(bundle)).map(m => Number(m[1])).filter(pid => pid !== self);
  } catch { return undefined; }
}
async function studioClosed(job: ClearJob): Promise<boolean> {
  const end = Date.now() + job.waitMs;
  for (;;) {
    if (!alive(job.app.pid) && !lockHeld(job.lock) && (studioProcesses(job.app.exe) ?? []).length === 0) return true;
    if (Date.now() >= end) return false;
    await sleep(250);
  }
}

/** Delete a tree without following a link, staying on one volume. Returns the number of files; `left` gets what stays. */
export function removeTree(top: string, left: string[]): number {
  let files = 0;
  const volume = fs.lstatSync(top).dev;
  const gone = (work: () => void, p: string): boolean => {
    try { work(); return true; } catch (e) { if (code(e) === 'ENOENT') return true; left.push(p); return false; }
  };
  const go = (p: string): void => {
    let s: fs.Stats;
    try { s = fs.lstatSync(p); } catch (e) { if (code(e) !== 'ENOENT') left.push(p); return; }
    if (s.isSymbolicLink()) { gone(() => { try { fs.unlinkSync(p); } catch (e) { if (code(e) === 'ENOENT') return; fs.rmdirSync(p); } }, p); return; }
    if (!s.isDirectory()) { if (gone(() => fs.unlinkSync(p), p)) files++; return; }
    if (s.dev !== volume) { left.push(p); return; }
    let names: string[];
    try { names = fs.readdirSync(p); } catch {
      try { fs.chmodSync(p, 0o700); names = fs.readdirSync(p); } catch { left.push(p); return; }
    }
    if (process.platform !== 'win32' && (s.mode & 0o300) !== 0o300) { try { fs.chmodSync(p, 0o700); } catch { /* the names below then stay and are named */ } }
    const before = left.length;
    for (const name of names) go(path.join(p, name));
    if (left.length === before) gone(() => fs.rmdirSync(p), p);
  };
  go(top);
  return files;
}
/** The next start finishes what a run left: only what such a run had moved away. */
export async function finishClearing(result: ClearResult, holdMs = 10_000): Promise<ClearResult> {
  const moved = (result.moved ?? []).filter(p => MOVED.test(p) && path.isAbsolute(p));
  // Called inside Studio, whose runtime reads an .asar file as a folder unless told otherwise.
  const runtime = process as { noAsar?: boolean }, asar = runtime.noAsar;
  runtime.noAsar = true;
  const removed = await removeAll(moved, holdMs).finally(() => { runtime.noAsar = asar; });
  // What the second look found outside the moved places is not this function's to delete: it stays named.
  const other = result.left.filter(p => !moved.some(m => above(m, p)) && fs.existsSync(p)), left = [...removed.left, ...other];
  const next: ClearResult = { ...result, state: left.length ? 'left' : 'done', files: result.files + removed.files, left, at: Date.now() };
  if (next.state === 'done') delete next.moved;
  return next;
}
async function removeAll(moved: string[], holdMs: number): Promise<{ files: number; left: string[] }> {
  let files = 0, left: string[] = [];
  const end = Date.now() + holdMs;
  for (;;) {
    left = [];
    for (const p of moved) { if (!MOVED.test(p)) { left.push(p); continue; } try { fs.lstatSync(p); } catch { continue; } files += removeTree(p, left); }
    if (!left.length || Date.now() >= end) return { files, left };
    await sleep(500);
  }
}

export function writeResult(file: string, result: ClearResult): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const next = `${file}.${crypto.randomBytes(4).toString('hex')}`;
  fs.writeFileSync(next, JSON.stringify(result), { mode: 0o600 });
  fs.renameSync(next, file);
}

export async function clearComputer(job: ClearJob): Promise<ClearResult> {
  const id = crypto.randomBytes(6).toString('hex'), started = Date.now();
  const result: ClearResult = { v: 1, state: 'refused', at: started, pid: process.pid, files: 0, folders: 0, skipped: (job.stay ?? []).map(path => ({ path, why: 'no record' })), left: [], ms: { wait: 0, move: 0, remove: 0 } };
  const end = (state: ClearState): ClearResult => { result.state = state; result.at = Date.now(); if (state !== 'left') { delete result.moved; delete result.partial; } try { writeResult(job.result, result); } catch { /* told by the return value */ } return result; };
  // 1. The job itself: Studio's own folders must be plain folders in plain places. One wrong entry stops everything.
  const places = protectedPlaces(), all = [...job.roots.map(r => r.path), ...job.folders.map(f => f.path), job.app.exe];
  for (const root of job.roots) {
    let why = refusedPath(root.path, [job.app.exe], places);
    if (!why) try { const s = fs.lstatSync(root.path); if (s.isSymbolicLink() || !s.isDirectory()) why = 'not a plain folder'; } catch (e) { if (code(e) !== 'ENOENT') why = code(e); }
    if (why) { result.skipped = [{ path: root.path, why }]; return end('refused'); }
  }
  // 2. Wait for the end of Studio. No end, no deletion.
  if (!(await studioClosed(job))) { result.ms.wait = Date.now() - started; return end('not-closed'); }
  result.ms.wait = Date.now() - started;
  // 3. Move every place away. One that is in use undoes them all.
  const moving = Date.now(), moved: { from: string; to: string }[] = [];
  const undo = (): string[] => { const stuck: string[] = []; for (const m of moved.reverse()) try { fs.renameSync(m.to, m.from); } catch { stuck.push(m.to); } return stuck; };
  const away = async (from: string): Promise<string | undefined> => {
    const to = `${from}.hps-clearing-${id}`, until = moving + job.holdMs;
    for (;;) {
      try { fs.renameSync(from, to); moved.push({ from, to }); return to; } catch (e) {
        if (code(e) === 'ENOENT') return undefined;
        if (Date.now() >= until) { result.held = { path: from, why: code(e) }; throw e; }
        await sleep(250);
      }
    }
  };
  // Written down before the first move, so that a run that is cut off can be finished.
  const own: string[] = [];
  for (const root of job.roots) {
    if (!root.keep.length) { own.push(root.path); continue; }
    try { for (const name of fs.readdirSync(root.path)) if (!root.keep.some(k => fold(k) === fold(name))) own.push(path.join(root.path, name)); } catch { /* not there */ }
  }
  Object.assign(result, { state: 'deleting', partial: true, moved: [...own, ...job.folders.map(f => f.path)].map(p => `${p}.hps-clearing-${id}`) });
  try { writeResult(job.result, result); } catch { /* the moves are undone or finished by this run */ }
  try {
    for (const place of own) await away(place);
    for (const folder of job.folders) {
      if (job.roots.some(r => above(r.path, folder.path))) continue; // went with Studio's own folder
      const why = refusedPath(folder.path, all, places) ?? changedFolder(folder.path, folder.birth);
      if (why) { if (why !== 'gone') result.skipped.push({ path: folder.path, why }); continue; }
      const to = await away(folder.path);
      if (!to) continue;
      const now = changedFolder(to, folder.birth); // the folder that was really moved
      if (now) { fs.renameSync(to, folder.path); moved.pop(); result.skipped.push({ path: folder.path, why: now }); continue; }
      result.folders++;
    }
  } catch {
    result.folders = 0;
    result.left = undo(); result.moved = result.left;
    result.ms.move = Date.now() - moving;
    return end(result.left.length ? 'left' : 'in-use');
  }
  result.ms.move = Date.now() - moving;
  // 4. Delete, with a note that lets the next start finish after a power cut.
  const removing = Date.now();
  result.moved = moved.map(m => m.to); delete result.partial;
  try { writeResult(job.result, result); } catch { /* the deletion matters more than the note */ }
  const removed = await removeAll(result.moved, job.holdMs);
  result.files = removed.files; result.left = removed.left;
  // 5. The second look: nothing that was moved is there, and nothing came back in Studio's folders.
  for (const m of moved) if (!result.left.length) try { fs.lstatSync(m.to); result.left.push(m.to); } catch { /* gone */ }
  if ((studioProcesses(job.app.exe) ?? []).length === 0) for (const root of job.roots) {
    let names: string[] = [];
    try { names = fs.readdirSync(root.path); } catch { continue; }
    if (!root.keep.length) { result.left.push(root.path); continue; }
    for (const name of names) if (!root.keep.some(k => fold(k) === fold(name)) && !MOVED.test(name)) result.left.push(path.join(root.path, name));
  }
  // 6. A computer that keeps one version for the class keeps it. After the second look, so that the look stays strict.
  if (job.updatesOff && job.roots.some(r => above(r.path, job.updatesOff!))) try {
    fs.mkdirSync(path.dirname(job.updatesOff), { recursive: true });
    fs.writeFileSync(job.updatesOff, '{ "hypeproofChat.autoUpdate": false }\n', { flag: 'wx' });
  } catch { /* Studio then updates itself, as on a new computer */ }
  result.ms.remove = Date.now() - removing;
  return end(result.left.length ? 'left' : 'done');
}

function reopen(job: ClearJob): void {
  if (!job.reopen) return;
  const env: NodeJS.ProcessEnv = { ...process.env, ...job.reopen.env };
  for (const key of Object.keys(env)) if (/^(ELECTRON_|VSCODE_)/i.test(key)) delete env[key];
  try { cp.spawn(job.reopen.command, job.reopen.args, { detached: true, stdio: 'ignore', cwd: os.homedir(), env }).on('error', () => undefined).unref(); } catch { /* the person opens it */ }
}

/** The job arrives as a file, is deleted at once, and `<job>.ready` says that this program has it. */
export async function main(file: string): Promise<void> {
  (process as { noAsar?: boolean }).noAsar = true; // Electron's runtime would read an .asar file as a folder
  const job = JSON.parse(fs.readFileSync(file, 'utf8')) as ClearJob;
  fs.unlinkSync(file);
  if (job.v !== 1) process.exit(2);
  process.chdir(os.tmpdir()); // on Windows a program's own folder cannot be moved
  fs.writeFileSync(`${file}.ready`, String(process.pid));
  const result = await clearComputer(job);
  try { fs.rmSync(path.dirname(file), { recursive: true, force: true }); } catch { /* an empty folder in the temp folder */ }
  if (result.state !== 'not-closed' && result.state !== 'refused') reopen(job);
  process.exit(result.state === 'done' ? 0 : 1);
}
