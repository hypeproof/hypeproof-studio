/**
 * #5425 — how the rehearsal seat moves the window to the rehearsal folder and back. Pure: no VS Code API.
 *
 * The review Dev app runs with `--use-inmemory-secretstorage` (#3569). That store lives in the window
 * (renderer) process, so `vscode.openFolder` (a window reload) empties it, and the seat keys written
 * before the move are gone in the new window (#5424). Changing the workspace folders instead only
 * restarts the extension host; the window and its in-memory store stay. `studio-dev.py` marks such a
 * launch with `HPS_DEV_INMEMORY_SECRETS=1`. Nothing here reads a secret or a keychain item.
 *
 * - "window": the normal move (`vscode.openFolder` in this window). Release builds, the Mac App Store
 *   build, any other app name, and a Dev app with secrets on disk always get it: the flag is not read.
 * - "same-process": the Dev app with in-memory secrets and a loopback Service. Secrets stay in memory.
 * - "blocked": the Dev app with in-memory secrets and any other Service address (for example production).
 *   The entry stops before any key is written, with ENTER_DEV_INMEMORY_BLOCKED.
 */
import { masDistribution } from "./distribution.ts";
import { DEV_APP_NAME } from "./devIssuerSeed.ts";

export const DEV_INMEMORY_SECRETS_ENV = "HPS_DEV_INMEMORY_SECRETS";
export const ENTER_DEV_INMEMORY_BLOCKED = "Dev 메모리 모드에서는 리허설 창으로 옮길 수 없습니다.";

export type SeatReopenMode = "window" | "same-process" | "blocked";

const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

function loopbackService(proxyUrl: string): boolean {
  let u: URL;
  try { u = new URL(proxyUrl); } catch { return false; }
  return u.protocol === "http:" && LOOPBACK_HOSTS.includes(u.hostname) && !u.username && !u.password;
}

export function seatReopenMode(appName: string, proxyUrl: string, env: NodeJS.ProcessEnv = process.env): SeatReopenMode {
  if (masDistribution()) return "window";
  if (appName !== DEV_APP_NAME) return "window";
  if (env[DEV_INMEMORY_SECRETS_ENV] !== "1") return "window";
  return loopbackService(proxyUrl) ? "same-process" : "blocked";
}

/** The two workspace calls the same-process move needs (vscode.workspace in the host). */
export interface WorkspaceFolderEdit {
  folders(): readonly string[];
  /** vscode.workspace.updateWorkspaceFolders: false when VS Code refuses the change. */
  update(start: number, deleteCount: number, add?: string): boolean;
}

/**
 * Replaces every workspace folder with `folder`; an empty name leaves the window without a folder.
 * VS Code then restarts the extension host in the same window. Throws when VS Code refuses,
 * so the caller's failure path (restore the issuer, show the open failure) runs.
 */
export function reopenInProcess(ws: WorkspaceFolderEdit, folder: string): void {
  const count = ws.folders().length;
  if (!folder && count === 0) return;
  const accepted = folder ? ws.update(0, count, folder) : ws.update(0, count);
  if (!accepted) throw new Error("workspace folder change refused");
}

/**
 * #5463 — the Chalk tabs the same-process move would leave behind. The extension host restart does not close the
 * webview tabs of the old host (VS Code keeps their WebviewInput), so after the move the old "HypeProof Chalk" tab
 * stays with no host behind it and Chalk opens a second one. A window reload drops such a tab, because Chalk registers
 * no webview serializer. The same-process move closes the Chalk tabs first, so the window ends as a reload leaves it.
 * chalk#324: Studio's own "AI와 작업" tab (the start page panel, viewType hypeproof.start, no serializer either) is left behind
 * the same way and the next rehearsal adds one more, so it is closed too. Every other webview tab is left as it is.
 */
export const CHALK_VIEW_TYPE_PREFIX = "hypeproof.chalk.";
/** chalk#324 — the start page panel that becomes the "AI와 작업" editor chat (startPage.ts createWebviewPanel). */
export const STUDIO_START_VIEW_TYPE = "hypeproof.start";
// The tab API reports a webview panel's viewType with the main thread prefix.
const MAIN_THREAD_WEBVIEW_PREFIX = "mainThreadWebview-";

export function isChalkWebviewTab(viewType: string): boolean {
  const external = viewType.startsWith(MAIN_THREAD_WEBVIEW_PREFIX) ? viewType.slice(MAIN_THREAD_WEBVIEW_PREFIX.length) : viewType;
  return external.startsWith(CHALK_VIEW_TYPE_PREFIX);
}

/** The tabs the same-process move closes: Chalk's, and Studio's start / "AI와 작업" panel (exactly that viewType). */
export function isLeftBehindWebviewTab(viewType: string): boolean {
  const external = viewType.startsWith(MAIN_THREAD_WEBVIEW_PREFIX) ? viewType.slice(MAIN_THREAD_WEBVIEW_PREFIX.length) : viewType;
  return isChalkWebviewTab(viewType) || external === STUDIO_START_VIEW_TYPE;
}

/** The webview editor tabs of the window (vscode.window.tabGroups in the host). */
export interface WebviewTabs<T> {
  webviewTabs(): readonly { tab: T; viewType: string }[];
  close(tabs: T[]): PromiseLike<unknown>;
}

/** The same-process move: close the tabs a reload would drop (Chalk's, Studio's start), then change the folders. */
export async function moveInProcess<T>(ws: WorkspaceFolderEdit, tabs: WebviewTabs<T>, folder: string): Promise<void> {
  const left = tabs.webviewTabs().filter(t => isLeftBehindWebviewTab(t.viewType)).map(t => t.tab);
  if (left.length) await tabs.close(left);
  reopenInProcess(ws, folder);
}
