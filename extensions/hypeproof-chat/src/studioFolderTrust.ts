import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * REQ-STUDIO-TRUST-OWN-FOLDERS - the record of folders Studio itself created. The core patch
 * (`hps-studio-folder-trust.patch`, `hpsStudioFolderRecordOf`) reads this key straight from the
 * extension's globalState. The record alone grants nothing: the core also reads the user-local setting
 * `hypeproofChat.trustStudioFolders` (default off) itself, checks the extension is enabled, honours the
 * learner's "Don't Trust", and requires the folder's creation time to match `birth` below.
 * A folder is listed only when this code made the leaf directory (non-recursive mkdir succeeded);
 * a folder that existed before, or one the learner opened, is never added. The key is the real path.
 */
export const STUDIO_FOLDERS_KEY = 'hypeproofChat.studioCreatedFolders';
const MAX_FOLDERS = 200;

export interface StudioFolder { path: string; birth: number; }
export interface StudioFolderRecord { v: 2; folders: StudioFolder[]; }

/** The saved record when well formed; anything else is an empty record. */
export function studioFolderRecordOf(saved: unknown): StudioFolderRecord {
  const r = (saved && typeof saved === 'object' ? saved : {}) as { v?: unknown; folders?: unknown };
  const folders = r.v === 2 && Array.isArray(r.folders)
    ? (r.folders as Partial<StudioFolder>[]).filter((f): f is StudioFolder => !!f && typeof f.path === 'string' && f.path.length > 0 && typeof f.birth === 'number' && f.birth > 0)
        .map(f => ({ path: f.path, birth: f.birth }))
    : [];
  return { v: 2, folders };
}

/** Add `created` (replacing an older entry for the same path). Returns a new record. */
export function withStudioFolder(saved: unknown, created: StudioFolder | undefined): StudioFolderRecord {
  const record = studioFolderRecordOf(saved);
  if (!created) return record;
  return { v: 2, folders: [...record.folders.filter(f => f.path !== created.path), created].slice(-MAX_FOLDERS) };
}

/**
 * Create the leaf folder `dir` itself, non-recursively, so success means Studio made it (no check-then-create
 * race). Parents are created as usual. Returns the real path and creation time only on that success; an
 * existing folder, a symlink or any failure returns undefined and the folder is never recorded.
 */
export function createStudioFolder(dir: string): StudioFolder | undefined {
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  try { fs.mkdirSync(dir); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return undefined;
    throw error;
  }
  try {
    const real = fs.realpathSync(dir);
    const stat = fs.lstatSync(real);
    if (!stat.isDirectory()) return undefined;
    return { path: real, birth: stat.birthtime.getTime() };
  } catch { return undefined; }
}

/**
 * Remove a folder this call just made when preparing it failed (for example a bad activity id). Non-recursive,
 * so it only goes if still empty, and only if it is still the same folder (creation time). Chosen over recording
 * it anyway: a failed open leaves nothing behind, and the retry creates and records a fresh folder.
 */
export function discardStudioFolder(created: StudioFolder | undefined): void {
  if (!created) return;
  try {
    if (fs.lstatSync(created.path).birthtime.getTime() === created.birth) fs.rmdirSync(created.path);
  } catch { /* leave it: it only ever means a normal prompt */ }
}

/**
 * Cleanup after a failed open. An error that says someone else holds the folder (`folderInUse`: busy lock,
 * FOLDER_TAKEN) means another window may be opening it right now, so the folder is left alone.
 */
export function discardStudioFolderAfterFailure(created: StudioFolder | undefined, error: unknown): void {
  if ((error as { folderInUse?: unknown } | null)?.folderInUse === true) return;
  discardStudioFolder(created);
}

export interface StudioFolderStore { get(key: string): unknown; update(key: string, value: unknown): PromiseLike<void> | void; }

/** Record `created` (only what `prepareStudioFolder` returned). Never throws (a failure only means the normal prompt). */
export async function syncStudioFolderRecord(store: StudioFolderStore, created?: StudioFolder): Promise<void> {
  if (!created) return;
  try { await store.update(STUDIO_FOLDERS_KEY, withStudioFolder(store.get(STUDIO_FOLDERS_KEY), created)); }
  catch { /* the folder simply keeps the normal trust prompt */ }
}

/**
 * The one switch for the rule above, for every laptop at once. The core believes only the person's own setting
 * (`hypeproofChat.trustStudioFolders`), and nobody turns that on by hand on a class laptop, so while this is `true`
 * the app writes it, once. Jay said yes on 2026-12-29; on only after a clean Mac and a
 * Windows laptop have shown it (REQ-STUDIO-TRUST-OWN-FOLDERS). `false` in a later release takes it back.
 */
export const TRUST_STUDIO_FOLDERS_BY_DEFAULT = true;
export const TRUST_SETTING = 'trustStudioFolders';
/** Set while the value in the person's settings is ours, so that a later release with the switch off takes it back. */
export const TRUST_SETTING_WRITTEN_KEY = 'hypeproofChat.trustStudioFoldersWritten';

export interface TrustSettingAccess {
  /** What stands in the person's own settings; undefined when nothing does. */
  own(): unknown;
  /** Writes the person's own setting; undefined removes it. */
  write(value: true | undefined): PromiseLike<void>;
}

/**
 * On: writes `true` where the person has no value of their own. A `false` they chose stays, and a value they removed
 * after we wrote it is not written again. Off: removes only what this wrote. Never throws: the normal question is the
 * worst that can happen.
 */
export async function applyStudioFolderTrustSwitch(on: boolean, setting: TrustSettingAccess, store: StudioFolderStore): Promise<void> {
  try {
    const written = store.get(TRUST_SETTING_WRITTEN_KEY) === true;
    if (on && !written && setting.own() === undefined) {
      await store.update(TRUST_SETTING_WRITTEN_KEY, true);
      try { await setting.write(true); } catch { await store.update(TRUST_SETTING_WRITTEN_KEY, undefined); }
    } else if (!on && written) {
      if (setting.own() === true) await setting.write(undefined);
      await store.update(TRUST_SETTING_WRITTEN_KEY, undefined);
    }
  } catch { /* the folder simply keeps the normal trust prompt */ }
}
