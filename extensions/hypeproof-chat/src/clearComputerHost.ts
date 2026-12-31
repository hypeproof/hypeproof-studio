// REQ-STUDIO-CLEAR-CLASS-COMPUTER: the dialogs of "이 컴퓨터 비우기", and what Studio says at the next start.
import * as vscode from 'vscode';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { classSeats, clearRoots, forgottenFolders, planFolders, unsavedFiles, unsentRecords, userDataOf, type ClassSeat, type ClearPlan } from './clearComputer.ts';
import type { ClassSession } from './activityAvailability.ts';
import { CLEAR_COPY as C, CLEAR_REFUSED, CLEAR_WORD, clearDetail, clearNotice, type SavedFolder } from './clearComputerWords.ts';
import { finishClearing, writeResult, type ClearJob, type ClearResult } from './clearComputerHelper.ts';
import { startClearing } from './clearComputerLaunch.ts';
import { masDistribution } from './distribution.ts';
import { STUDIO_FOLDERS_KEY, studioFolderRecordOf } from './studioFolderTrust.ts';
import { detectAppBundle } from './updateCheckerHelpers.ts';

export const CLEAR_COMPUTER_COMMAND = 'hypeproof-chat.clearComputer';
/** How long the clearing program waits for Studio to quit (a window can still ask something), and for a file in use. */
const QUIT_MS = 60_000, HOLD_MS = 15_000;

export interface ClearHost {
  /** The extension's own store, not the per-activity view of it: every saved key has to be seen. */
  secrets: { get(key: string): PromiseLike<string | undefined>; keys(): PromiseLike<string[]> };
  /** Is the class of one saved seat open now? Asked with the seat's own code. */
  session(service: string, token: string): Promise<ClassSession>;
  activity(): { turnRunning: boolean; queuedUnsent: boolean };
  /** 파일로 저장하기 for one class folder; undefined when no file was written. */
  save(folder: string): Promise<SavedFolder | undefined>;
  /** Drops a waiting update and starts the program while no installer can start; undefined when one is running. */
  handoff(start: () => Promise<number | undefined>): Promise<number | undefined | 'busy'>;
  sentMark: string;
}

const readJson = (file: string): unknown => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return undefined; } };
function places(context: vscode.ExtensionContext) {
  const userData = userDataOf(context.globalStorageUri.fsPath);
  return userData ? { userData, ...clearRoots({ platform: process.platform, home: os.homedir(), env: process.env, tmp: os.tmpdir(), userData }) } : undefined;
}
/** Studio's program file and its main process, as seen from an extension host. */
/** Not from a disk image or another read-only place: such a copy can be gone when Studio should open again. */
function studioProgram(): { pid: number; exe: string } | undefined {
  const pid = Number(process.env.VSCODE_PID) || process.ppid;
  if (process.platform === 'win32') return { pid, exe: process.execPath };
  const app = detectAppBundle(process.execPath), dir = app && path.join(app, 'Contents', 'MacOS');
  try { const names = dir ? fs.readdirSync(dir).filter(n => !n.startsWith('.')) : []; return dir && names.length === 1 && !readOnlyPlace(app!) ? { pid, exe: path.join(dir, names[0]) } : undefined; } catch { return undefined; }
}
function readOnlyPlace(app: string): boolean {
  try { fs.accessSync(app, fs.constants.W_OK); return false; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EROFS'; }
}
/** One open class is enough. Every seat is asked, also one that was left: the learner's work is the same. */
async function sessionHere(host: Pick<ClearHost, 'secrets' | 'session'>): Promise<ClassSession> {
  const asked = new Map<string, Promise<ClassSession>>();
  for (const key of await host.secrets.keys()) if (key.startsWith('hps.activity.credential.')) {
    let seat: { service?: unknown; token?: unknown } | undefined;
    try { seat = JSON.parse(await host.secrets.get(key) ?? '') as typeof seat; } catch { /* counted as unknown below */ }
    const { service, token } = seat ?? {}, known = typeof service === 'string' && typeof token === 'string';
    const id = known ? `${service}\n${token}` : key;
    if (!asked.has(id)) asked.set(id, known ? host.session(service, token).catch(() => 'unknown' as const) : Promise.resolve('unknown'));
  }
  const said = await Promise.all(asked.values());
  return said.includes('open') ? 'open' : said.includes('unknown') ? 'unknown' : 'closed';
}
async function seatsHere(context: vscode.ExtensionContext, host: Pick<ClearHost, 'secrets'>): Promise<ReturnType<typeof classSeats>> {
  const secrets: { key: string; value: string | undefined }[] = [];
  for (const key of await host.secrets.keys()) secrets.push({ key, value: await host.secrets.get(key) });
  const store = context.globalStorageUri.fsPath, dir = path.join(store, 'activity-bindings');
  let names: string[] = [];
  try { names = fs.readdirSync(dir).filter(n => n.endsWith('.json')); } catch { /* no folder was ever bound */ }
  let rehearsal = path.join(store, 'rehearsal-seat');
  try { rehearsal = fs.realpathSync(rehearsal); } catch { /* never used */ }
  return classSeats(secrets, names.map(n => readJson(path.join(dir, n))), rehearsal, context.globalState.keys());
}
/** The settings sheet draws the button only where a class seat is, or was left, on this computer. */
export async function clearComputerOffered(context: vscode.ExtensionContext, secrets: ClearHost['secrets']): Promise<boolean> {
  if (masDistribution() || !places(context)?.roots) return false;
  for (const key of await secrets.keys()) if (key.startsWith('hps.activity.credential.')) {
    try { if ((JSON.parse(await secrets.get(key) ?? '') as { kind?: unknown }).kind === 'classroom') return true; } catch { /* not a seat */ }
  }
  return false;
}

let running = false;
export async function clearComputer(context: vscode.ExtensionContext, host: ClearHost): Promise<void> {
  if (running) return;
  running = true;
  try { await ask(context, host); } finally { running = false; }
}
async function ask(context: vscode.ExtensionContext, host: ClearHost): Promise<void> {
  const say = (text: string) => vscode.window.showWarningMessage(text, { modal: true });
  const here = places(context), app = studioProgram(), script = path.join(context.extensionPath, 'dist', 'clearComputer.js');
  if (masDistribution() || !here?.roots || !here.result || !app || !fs.existsSync(script)) { await say(C.notHere); return; }
  const { roots, result, userData } = here;
  const blocked = (): string | undefined => {
    const now = host.activity();
    return now.turnRunning ? C.busy : now.queuedUnsent ? C.queued : vscode.workspace.textDocuments.some(d => d.isDirty) ? C.unsaved : undefined;
  };
  const look = async (): Promise<{ plan: ClearPlan; seats: ClassSeat[] } | string> => {
    const stop = blocked();
    if (stop) return stop;
    const found = await seatsHere(context, host);
    if ('refuse' in found) return CLEAR_REFUSED[found.refuse];
    const session = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: C.asking }, () => sessionHere(host));
    if (session === 'open') return C.sessionOpen;
    const since = blocked(); // the question to the Service takes a moment
    if (since) return since;
    const folders = planFolders(found.seats, studioFolderRecordOf(context.globalState.get(STUDIO_FOLDERS_KEY)).folders);
    folders.stay.push(...forgottenFolders(found.seats, os.homedir(), [...folders.folders.map(f => f.path), ...folders.stay]));
    return { seats: found.seats, plan: { ...folders, seats: new Set(found.seats.map(s => s.id)).size, unsent: unsentRecords(path.join(path.dirname(result), 'logs', 'sessions'), host.sentMark), unsaved: unsavedFiles(userData), sessionUnknown: session === 'unknown' } };
  };
  let seen = await look();
  if (typeof seen === 'string') { await say(seen); return; }
  let saved: Map<string, SavedFolder> | undefined;
  for (;;) {
    const answer = await vscode.window.showWarningMessage(C.question, { modal: true, detail: clearDetail(seen.plan, saved) }, ...(seen.plan.shown.length ? [C.save] : []), C.next);
    if (answer === C.next) break;
    if (answer !== C.save) return;
    saved ??= new Map();
    for (const folder of seen.plan.shown) { const done = await host.save(folder.path); if (done) saved.set(folder.path, done); }
    seen = await look();
    if (typeof seen === 'string') { await say(seen); return; }
  }
  const word = await vscode.window.showInputBox({ title: C.typeTitle, prompt: C.type, ignoreFocusOut: true, validateInput: text => !text || text.trim() === CLEAR_WORD ? undefined : C.wrongWord });
  if (word?.trim() !== CLEAR_WORD) return;
  // Looked at again: what was shown is what goes. A seat that came meanwhile (another window) stops the run.
  const now = await look();
  if (typeof now === 'string') { await say(now); return; }
  if (JSON.stringify([now.plan.folders, now.plan.seats]) !== JSON.stringify([seen.plan.folders, seen.plan.seats])) { await say(C.notStarted); return; }
  const job: ClearJob = {
    v: 1, app, lock: path.join(userData, 'code.lock'), waitMs: QUIT_MS, holdMs: HOLD_MS, roots, folders: now.plan.folders, stay: now.plan.stay, result,
    ...(vscode.workspace.getConfiguration('hypeproofChat').get<boolean>('autoUpdate', true) === false ? { updatesOff: path.join(userData, 'User', 'settings.json') } : {}),
    reopen: process.platform === 'darwin' ? { command: '/usr/bin/open', args: ['-a', detectAppBundle(app.exe) ?? app.exe] } : { command: app.exe, args: [] },
  };
  const started = Date.now(), pid = await host.handoff(() => startClearing(app.exe, script, job)).catch(() => undefined);
  if (pid === 'busy') { await say(C.updating); return; }
  if (!pid) { await say(C.notStarted); return; }
  void vscode.commands.executeCommand('workbench.action.quit');
  // Still here after a while: a window kept Studio open. The program has given up by then and says so in its result.
  for (const end = Date.now() + QUIT_MS + HOLD_MS; Date.now() < end;) {
    await new Promise(r => setTimeout(r, 1000));
    const said = readJson(result) as ClearResult | undefined;
    if (said?.v === 1 && said.pid === pid && said.at >= started && said.state !== 'deleting') { await clearResultAtStart(context); return; }
  }
}

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** What the last run did, said once. A run that was cut off is finished when the person says so. */
export async function clearResultAtStart(context: vscode.ExtensionContext): Promise<void> {
  const file = places(context)?.result;
  if (!file) return;
  let said = readJson(file) as ClearResult | undefined;
  for (let i = 0; i < 60 && said?.state === 'deleting' && alive(said.pid); i++) { await new Promise(r => setTimeout(r, 1000)); said = readJson(file) as ClearResult | undefined; }
  while (said?.v === 1) {
    const notice = clearNotice(said);
    const show = notice.again || said.state !== 'done' ? vscode.window.showWarningMessage : vscode.window.showInformationMessage;
    const answer = await show(notice.title, { modal: true, detail: notice.detail }, ...(notice.again ? [C.again] : []));
    if (!notice.again) { fs.rmSync(file, { force: true }); return; }
    if (answer !== C.again) return; // asked again at the next start
    said = await finishClearing(said);
    writeResult(file, said);
  }
}
