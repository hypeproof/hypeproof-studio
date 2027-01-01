// REQ-STUDIO-SEAT-EXTENSIONS — on a minors' seat the editor takes no further extensions. Pure: no vscode.
//
// The editor asks one place, its own list `extensions.allowed`, before every install (shop, link, .vsix, command) and before
// it runs an installed extension; built-in ones are not asked. Studio closes that list on such a seat and puts the
// person's own value back on any other. The marker in globalState remembers that value, so a restart does not lose it.

export const EXTENSIONS_LOCK_KEY = "hypeproofChat.extensionsLock";
/** Nothing is allowed. The core patch hps-seat-extensions.patch says so in one sentence for exactly this value. */
export const EXTENSIONS_CLOSED: Readonly<Record<string, boolean>> = { "*": false };

/** `before`: the person's own value, absent when there was none. `opening`: being put back; no longer held. */
export interface ExtensionsLock { before?: unknown; opening?: true }

export function isExtensionsClosed(value: unknown): boolean {
  return !!value && typeof value === "object" && Object.keys(value).length === 1 && (value as Record<string, unknown>)["*"] === false;
}

/** `minor`: the seat's answer; undefined (no profile yet) changes nothing and only holds what was closed. */
export function extensionsLockStep(minor: boolean | undefined, current: unknown, lock: ExtensionsLock | undefined): "close" | "hold" | "open" | null {
  if (minor === false) return lock ? "open" : null;
  if (minor === true && (!lock || lock.opening)) return "close";
  return lock && !lock.opening && !isExtensionsClosed(current) ? "hold" : null;
}
