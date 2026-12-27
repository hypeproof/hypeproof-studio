// #306 — pure policy for the minor cohort's hardened native-browser session (spec §5).
//
// The core patch (`hps-safe-session.patch`) opens the integrated browser in the
// `persist:hp-safe` Electron session; this module is the vscode-free decision
// logic that session must follow, so it can be unit-tested without Electron.

import { hostAllowed, resolveBrowserSafety, type BrowserSafetyProfileLike } from "./browserSafetyHelpers.ts";

export const SAFE_PARTITION = "persist:hp-safe";
/** The adult cohort keeps the browser's default session. */
export const DEFAULT_SESSION = "default";

export interface SafeSessionPolicy {
  partition: typeof SAFE_PARTITION;
  /** Every permission request (camera, microphone, geolocation, notifications, anything else) is denied. */
  permission(name: string): "deny";
  downloadsBlocked: true;
  popupsBlocked: true;
  devtools: "off";
}

export function minorSafePolicy(): SafeSessionPolicy {
  return { partition: SAFE_PARTITION, permission: () => "deny", downloadsBlocked: true, popupsBlocked: true, devtools: "off" };
}

/**
 * May a minor open this URL? Only http(s) URLs whose host is an allowlist host or its subdomain.
 * Anything unparseable, any other scheme, or a malformed allowlist entry admits nothing.
 */
export function minorUrlAllowed(raw: unknown, allowlist: unknown): boolean {
  if (typeof raw !== "string" || !Array.isArray(allowlist)) return false;
  let url: URL;
  try { url = new URL(raw); } catch { return false; }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname) return false;
  const hosts: string[] = [];
  for (const e of allowlist) {
    if (typeof e !== "string") continue;
    const entry = e.trim().toLowerCase();
    // Bare host entries only; `example.edu.` is the same host as `example.edu`.
    if (!entry || entry.includes("://")) continue;
    hosts.push(entry.replace(/\.+$/, ""));
  }
  return hostAllowed(url, hosts);
}

/** Which session a cohort browses in. `adult` is the only value that gets the default; unknown fails closed. */
export function sessionForCohort(cohort: unknown): string {
  return cohort === "adult" ? DEFAULT_SESSION : SAFE_PARTITION;
}

/** The cohort a loaded profile serves: `minor` for a safe session, `adult` otherwise, unknown (undefined) without a profile. */
export function cohortOfProfile(profile: BrowserSafetyProfileLike | null | undefined): "minor" | "adult" | undefined {
  if (!profile) return undefined;
  return resolveBrowserSafety(profile).safeSession ? "minor" : "adult";
}
