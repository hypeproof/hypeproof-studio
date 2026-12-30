// #5430: temporary update downloads (hps-update-*) in the OS temp folder. Each holds the
// verified package and the unpacked app or Setup, about 0.6 GB. They are removed after a
// successful install, after a failed prepare, and at start when nothing points to them.
import * as fs from "fs";
import * as path from "path";

export const UPDATE_DOWNLOAD_PREFIX = "hps-update-";
/** Written into each download folder at creation: the identity of the app that prepared it. */
export const UPDATE_OWNER_FILE = ".hps-owner";
/** A folder younger than this may still be in preparation by another window; never sweep it. */
export const ORPHAN_MIN_AGE_MS = 24 * 3600 * 1000;
const INSTALLER = /^install-(on-quit|when-idle)\.(sh|ps1)$/;

/** The one guard for deleting a download folder: an hps-update-* folder directly under `tmp`. */
export function isUpdateDownloadDir(dir: string, tmp: string): boolean {
  const resolved = path.resolve(dir);
  return path.dirname(resolved) === path.resolve(tmp) && path.basename(resolved).startsWith(UPDATE_DOWNLOAD_PREFIX);
}

/** Create a download folder and mark it with its owner. */
export function createUpdateDownloadDir(tmp: string, version: string, owner: string): string {
  const dir = fs.mkdtempSync(path.join(tmp, `${UPDATE_DOWNLOAD_PREFIX}${version}-`));
  fs.writeFileSync(path.join(dir, UPDATE_OWNER_FILE), owner, { mode: 0o600 });
  return dir;
}

/** Remove a download folder; a path that fails the guard is left alone. Best effort. */
export function removeUpdateDownloadDir(dir: string, tmp: string): boolean {
  if (!isUpdateDownloadDir(dir, tmp)) return false;
  try {
    if (fs.lstatSync(dir).isSymbolicLink()) return false;
    fs.rmSync(dir, { recursive: true, force: true });
    return true;
  } catch { return false; }
}

export interface SweepInput {
  tmp: string;
  /** The folder of this app's staged update (waiting to install); never removed. */
  keep: string | null;
  /** This app's identity, as written in UPDATE_OWNER_FILE. */
  owner: string;
  now: number;
  minAgeMs?: number;
}

/**
 * Remove download folders nothing will install. A folder is removed only when it is older than
 * `minAgeMs`, is not `keep`, and either carries this app's owner mark, or carries no mark and no
 * installer script (an interrupted or failed prepare from an older build). A folder marked by
 * another app, or an unmarked folder with an installer, may be another install's waiting update
 * and is kept. Returns the removed folder names.
 */
export function sweepUpdateDownloads(input: SweepInput): string[] {
  const { tmp, keep, owner, now, minAgeMs = ORPHAN_MIN_AGE_MS } = input;
  const removed: string[] = [];
  let names: string[];
  try { names = fs.readdirSync(tmp); } catch { return removed; }
  for (const name of names) {
    if (!name.startsWith(UPDATE_DOWNLOAD_PREFIX)) continue;
    const dir = path.join(tmp, name);
    if (keep && path.resolve(dir) === path.resolve(keep)) continue;
    try {
      const stat = fs.lstatSync(dir);
      if (!stat.isDirectory() || now - stat.mtimeMs < minAgeMs) continue;
      let mark: string | null = null;
      try { mark = fs.readFileSync(path.join(dir, UPDATE_OWNER_FILE), "utf8").trim(); } catch { /* unmarked */ }
      if (mark !== null ? mark !== owner : fs.readdirSync(dir).some(n => INSTALLER.test(n))) continue;
      if (removeUpdateDownloadDir(dir, tmp)) removed.push(name);
    } catch { /* unreadable: keep */ }
  }
  return removed;
}
