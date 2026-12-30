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
