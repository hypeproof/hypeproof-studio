// Pure helpers for the auto-update flow (#72). No `vscode` import — testable
// from plain Node. The orchestration that touches the VS Code API + file
// system + child processes lives in updateChecker.ts.

import { profileAudience, seatAudience } from "./seatVocabulary.ts";

/**
 * Compare two HypeProof Studio versions. Returns:
 *   > 0  if a > b
 *   < 0  if a < b
 *   = 0  if equal or unparseable
 *
 * Accepts shapes: "0.1.2", "v0.1.2", "0.1.2-beta.1", "0.1.2+1". Anything we
 * can't parse → 0 (treat as equal so we don't bounce-update on garbage).
 */
export function isUpdateVersion(value: unknown): value is string {
  return typeof value === "string" && /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(value) &&
    value.replace(/^v/, "").split(/[+-]/)[0]!.split(".").every(n => Number.isSafeInteger(Number(n)));
}

export function compareVersions(a: string, b: string): number {
  const parsed = (s: string) => {
    if (!isUpdateVersion(s)) return null;
    const trimmed = s.replace(/^v/, "").split(/[+-]/)[0]!;
    const parts = trimmed.split(".").map((x) => parseInt(x, 10));
    if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
    return parts as [number, number, number];
  };
  const pa = parsed(a);
  const pb = parsed(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i++) {
    if (pa[i]! !== pb[i]!) return pa[i]! - pb[i]!;
  }
  return 0;
}

export interface GhRelease {
  tag_name: string;
  name?: string;
  body?: string;
  html_url: string;
  prerelease?: boolean;
  draft?: boolean;
  assets: Array<{ name: string; browser_download_url: string; url?: string; size: number; digest?: string }>;
}

export interface UpdateInfo {
  available: boolean;
  version: string;            // "0.1.2" (no v prefix)
  /**
   * Authenticated download endpoint. For release assets this is the REST API URL
   * (`…/releases/assets/<numeric id>`, #1585), so its last path segment is NOT a file name.
   * Never derive a file name from it: use `assetName`.
   */
  downloadUrl: string;
  /** The release asset's real file name (`asset.name`), carried through for naming the staged file. */
  assetName?: string;
  releaseUrl: string;
  notes: string;              // raw markdown
  sizeBytes: number;
  digest?: string;
  /** Where the release was read: the member mirror or the public release (D19). */
  source?: "member" | "public";
  /** CGP-SHELL-R-003: the release notes carry SECURITY_CRITICAL_MARKER, so a cohort freeze does not hold it. */
  securityCritical?: boolean;
}

export type ReleaseAsset = GhRelease["assets"][number];

/** Picks the update asset for the running platform out of a release's assets. */
export type AssetPicker = (assets: ReleaseAsset[]) => ReleaseAsset | undefined;

/**
 * macOS: the single darwin-arm64 zip. Its name is a fixed suffix (the build
 * stamps a stable asset name), so an `endsWith` match is enough.
 */
export function pickDarwinAsset(assets: ReleaseAsset[]): ReleaseAsset | undefined {
  return assets.find((a) => a.name.endsWith("darwin-arm64.zip"));
}

/**
 * Windows: the Inno Setup installer .exe. Prefer the per-user installer
 * (`install-win.ps1`'s first choice — no admin needed), fall back to the
 * system installer. Unlike the darwin asset, the Windows asset name carries a
 * VS Code *engine* version suffix (e.g. `…Setup-x64-1.116.04919.exe`), not the
 * HPS release version, so we match by SHAPE with a regex rather than a fixed
 * suffix. Mirrors the asset selection in `install-win.ps1`.
 */
export function pickWindowsInstaller(assets: ReleaseAsset[]): ReleaseAsset | undefined {
  return (
    assets.find((a) => /UserSetup.*x64.*\.exe$/i.test(a.name)) ??
    assets.find((a) => /Setup.*x64.*\.exe$/i.test(a.name))
  );
}

/**
 * A release asset name that is safe to use as the staged Windows installer's file name:
 * a plain `*.exe` file name, with no path part, control, bidi or Windows-reserved
 * characters, no trailing dot/space, and not a reserved device name. Returns "" otherwise.
 */
export function safeInstallerFileName(name: unknown): string {
  if (typeof name !== "string" || name.length === 0 || name.length > 128) return "";
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff\\/:*?"<>|]/.test(name)) return "";
  if (!/\.exe$/i.test(name) || /^\.exe$/i.test(name)) return "";
  if (/[. ]$/.test(name) || /^[. ]/.test(name) || name.includes("..")) return "";
  if (/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i.test(name)) return "";
  return name;
}

/**
 * The file name the Windows installer is staged under: the release asset's own name when it
 * is safe, otherwise `HypeProofStudioSetup-<version>.exe`. The name must come from
 * `UpdateInfo.assetName`, never from `downloadUrl` (a REST asset URL ends in a numeric id,
 * which staged the installer as an extensionless file the PowerShell wrapper could not run).
 */
export function windowsInstallerFileName(info: { assetName?: string; version: string }): string {
  return safeInstallerFileName(info.assetName)
    || `HypeProofStudioSetup-${String(info.version).replace(/[^A-Za-z0-9._-]/g, "_")}.exe`;
}

export interface WindowsUpdateWrapperInput {
  // App executable base name WITHOUT ".exe" (Get-Process -Name form), e.g.
  // "HypeProof Studio". The wrapper waits for every process of this name to exit.
  appProcessName: string;
  // Absolute path to the downloaded Inno installer .exe.
  installerPath: string;
  // Args passed through to the installer (e.g. /silent /mergetasks=runcode /LOG=…).
  installerArgs: string[];
  // How long to wait for the app to exit before cancelling safely.
  maxWaitMs?: number;
  // Absolute path of the installed app executable. When the installer cannot be started
  // (or exits non-zero) after the app has quit, the wrapper starts this so Studio is not
  // left closed and un-updated silently.
  appExePath?: string;
  // File the wrapper appends failure and relaunch records to.
  failureLogPath?: string;
  // #5430: the download folder (hps-update-*) to remove after Setup exits 0. Kept when the install fails.
  cleanupDir?: string;
}

/**
 * Render the PowerShell wrapper that runs the Windows updater installer AFTER
 * the app has fully exited.
 *
 * Why a wrapper: the extension host process dies together with the app when we
 * quit it, so we can't quit-then-install inline. Instead we spawn this detached
 * wrapper first, THEN quit. The wrapper polls until no `appProcessName` process
 * remains (so the old single-instance lock is released), then launches the
 * installer. Without this, the installer's post-install relaunch
 * (`/mergetasks=runcode`) can fire while the quitting old instance still holds
 * the single-instance lock — the new process then hands off to the dying old
 * one and exits, leaving nothing running (the "updated but didn't relaunch"
 * bug). Mirrors the macOS installer's pgrep-wait discipline.
 *
 * ENCODING (한글 경로 결함) — the returned string STARTS WITH A UTF-8 BOM, and
 * the caller must write it verbatim (`fs.writeFileSync(p, render(...))`, default
 * utf8). This is not cosmetic. Windows PowerShell 5.1 — what `powershell.exe`
 * resolves to on every venue machine — decodes a BOM-less `-File` script as the
 * **ANSI codepage** (CP949 in Korea), not UTF-8. The installer path we bake in
 * lives under `%TEMP%` = `C:\Users\<계정명>\AppData\Local\Temp\…`, so on a
 * Korean-username machine (the common case for our cohorts) the path turned to
 * mojibake, `Start-Process` found nothing, and — because runUpdateWindows quits
 * the app right after spawning this wrapper — Studio shut down and never came
 * back updated. Measured on Windows 11 / PS 5.1.26100 with `C:\Users\신제형`:
 *
 *   BOM-less  → Test-Path 'C:\Users\신제형\…\Setup.exe'  = False
 *   UTF-8 BOM → Test-Path 'C:\Users\신제형\…\Setup.exe'  = True
 *
 * PS 5.1 and PS 7 both honor a UTF-8 BOM, so this is safe on either.
 */
export const WINDOWS_UPDATE_WRAPPER_BOM = "\uFEFF";

/**
 * #3210 — variables the extension host sets for itself that must not reach the relaunched app.
 * With `ELECTRON_RUN_AS_NODE=1` the Studio binary starts as plain Node and exits about 3 s later
 * with no window (Jay 2026-10-29, 2026.1020.2 → 2026.1029.0); the `VSCODE_*` IPC and entry-point
 * variables belong to the old process too. The installer is spawned without them and the scripts
 * clear them again before relaunching, so either guard alone is enough.
 */
export const INHERITED_HOST_ENV = /^(ELECTRON_|VSCODE_)/i;

/** A copy of `env` without the extension host's own variables (spawn env for the installers). */
export function installerEnv(env: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) if (value !== undefined && !INHERITED_HOST_ENV.test(key)) out[key] = value;
  return out;
}

export function renderWindowsUpdateWrapper(input: WindowsUpdateWrapperInput): string {
  const { appProcessName, installerPath, installerArgs, maxWaitMs = 60000, appExePath, failureLogPath, cleanupDir } = input;
  // PowerShell single-quote escaping: double any embedded single quote.
  const ps = (s: string): string => "'" + String(s).replace(/'/g, "''") + "'";
  const argList = installerArgs.map(ps).join(", ");
  return [
    WINDOWS_UPDATE_WRAPPER_BOM +
      "# Auto-generated by HypeProof Studio win32 updater (#447). Do not hand-edit.",
    "# Waits for the app to fully exit, THEN runs the installer, so the",
    "# post-install relaunch does not race the old single-instance lock.",
    "$ErrorActionPreference = 'Stop'",
    "# #3210: the relaunched app must not inherit the extension host's ELECTRON_*/VSCODE_* variables.",
    "Get-ChildItem Env: | Where-Object { $_.Name -match '^(ELECTRON_|VSCODE_)' } | ForEach-Object { Remove-Item -LiteralPath (\"Env:\" + $_.Name) }",
    `$name = ${ps(appProcessName)}`,
    `$deadline = (Get-Date).AddMilliseconds(${Math.max(0, Math.floor(maxWaitMs))})`,
    "while ((Get-Process -Name $name -ErrorAction SilentlyContinue) -and ((Get-Date) -lt $deadline)) { Start-Sleep -Milliseconds 400 }",
    "if (Get-Process -Name $name -ErrorAction SilentlyContinue) { throw 'Studio is still running; update cancelled without installing.' }",
    "# Grace for the OS to release the single-instance lock after the last exit.",
    "Start-Sleep -Milliseconds 1200",
    "# The app has quit by now. If Setup cannot be started (missing file, wrong extension,",
    "# launch error) or exits non-zero, record why and bring the existing app back instead of",
    "# leaving Studio closed and un-updated without a trace.",
    "# Hold the handoff lease until Setup itself exits. Not -Wait: that also waits for",
    "# descendants, and Setup relaunches Studio after an explicit restart, so the wrapper",
    "# would stay alive for the whole relaunched session and block the next update.",
    `$installer = ${ps(installerPath)}`,
    `$appExe = ${ps(appExePath ?? "")}`,
    `$failLog = ${ps(failureLogPath ?? "")}`,
    "function Write-UpdateLog([string]$line) {",
    "  if (-not $failLog) { return }",
    "  try { Add-Content -LiteralPath $failLog -Value ((Get-Date -Format o) + ' ' + $line) -Encoding UTF8 } catch { }",
    "}",
    "try {",
    "  if ($installer -notmatch '\\.exe$') { throw \"installer path does not end in .exe: $installer\" }",
    "  if (-not (Test-Path -LiteralPath $installer -PathType Leaf)) { throw \"installer file is missing: $installer\" }",
    `  $setup = Start-Process -PassThru -FilePath ${ps(installerPath)} -ArgumentList ${argList}`,
    "  $setup.WaitForExit()",
    "  if ($null -ne $setup.ExitCode -and $setup.ExitCode -ne 0) { throw \"installer exited with code $($setup.ExitCode)\" }",
    "} catch {",
    "  Write-UpdateLog ('update failed, installer not completed: ' + $_.Exception.Message)",
    "  if ($appExe -and (Test-Path -LiteralPath $appExe -PathType Leaf)) {",
    "    try { Start-Process -FilePath $appExe; Write-UpdateLog ('relaunched existing app: ' + $appExe) }",
    "    catch { Write-UpdateLog ('relaunch failed: ' + $_.Exception.Message) }",
    "  } else { Write-UpdateLog 'no app executable known; not relaunched' }",
    "  exit 1",
    "}",
    "# #5430: Setup succeeded; the download is no longer needed (about 0.6 GB). %TEMP% is never cleaned.",
    `$cleanup = ${ps(cleanupDir ?? "")}`,
    "if ($cleanup -and ((Split-Path -Leaf $cleanup) -like 'hps-update-*') -and (Test-Path -LiteralPath $cleanup -PathType Container)) {",
    "  try { Remove-Item -LiteralPath $cleanup -Recurse -Force } catch { Write-UpdateLog ('download folder not removed: ' + $_.Exception.Message) }",
    "}",
    "",
  ].join("\r\n");
}

/**
 * Parse a GitHub Releases API response into update info relative to the
 * currently-bundled version. Returns `available: false` when:
 *   - response is malformed
 *   - latest tag <= current
 *   - latest is draft / prerelease
 *   - no asset for this platform (per `pickAsset`) is found
 *
 * Callers must do the `compareVersions` check via this function; raw tag
 * comparisons elsewhere are a hazard. `pickAsset` selects the platform's
 * download (defaults to macOS); `checkForUpdates` passes the win32 picker off
 * macOS.
 */
export function parseLatestRelease(
  release: GhRelease | null | undefined,
  currentVersion: string,
  pickAsset: AssetPicker = pickDarwinAsset,
): UpdateInfo {
  const empty: UpdateInfo = {
    available: false,
    version: "",
    downloadUrl: "",
    releaseUrl: "",
    notes: "",
    sizeBytes: 0,
  };
  if (!release || typeof release !== "object") return empty;
  if (release.draft || release.prerelease) return empty;
  const tag = typeof release.tag_name === "string" ? release.tag_name : "";
  const version = tag.replace(/^v/, "");
  if (!version) return empty;
  if (compareVersions(version, currentVersion) <= 0) return empty;
  if (!Array.isArray(release.assets)) return empty;
  const asset = pickAsset(release.assets.filter(a => a && typeof a.name === "string"));
  if (!asset) return empty;
  return {
    available: true,
    version,
    downloadUrl: asset.url ?? "",
    assetName: asset.name,
    releaseUrl: release.html_url,
    notes: releaseNotesText(release.body),
    sizeBytes: typeof asset.size === "number" ? asset.size : 0,
    digest: asset.digest,
    ...(isSecurityCriticalRelease(release.body) ? { securityCritical: true } : {}),
  };
}

/**
 * CGP-SHELL-R-003 — a release whose notes carry this line on its own is security-critical: a cohort's update
 * freeze does not hold it, and Chalk labels it (chalk/src/lib/latest-release.ts reads the same line). An HTML
 * comment, so GitHub does not render it; the mirror workflow copies it into the member mirror's notes.
 * Agent choice (decisions/CGP-SHELL-R-003.md CGP-SHELL-R-003, "Confirmed by Jay: no").
 */
export const SECURITY_CRITICAL_MARKER = "<!-- hps-update: security-critical -->";
export function isSecurityCriticalRelease(body: unknown): boolean {
  return typeof body === "string" && body.split(/\r?\n/).some(line => line.trim() === SECURITY_CRITICAL_MARKER);
}
/** The notes a learner may see: the body without the marker line. */
function releaseNotesText(body: unknown): string {
  if (typeof body !== "string") return "";
  return isSecurityCriticalRelease(body) ? body.split(/\r?\n/).filter(line => line.trim() !== SECURITY_CRITICAL_MARKER).join("\n").trim() : body;
}

/**
 * Given the Electron exec path, return the **top-level** .app bundle root, or
 * null if the running process is not inside an .app bundle (e.g., dev build,
 * F5 in Extension Development Host). The updater bails in the null case — we
 * don't want to silently overwrite the wrong target.
 *
 * IMPORTANT (#206): in the VS Code extension host, `process.execPath` is NOT
 * the top-level Electron binary — it's the utility/plugin **helper** executable
 * nested inside the app's Contents/Frameworks:
 *
 *   /Applications/HypeProof Studio.app/Contents/Frameworks/
 *     HypeProof Studio Helper (Plugin).app/Contents/MacOS/HypeProof Studio Helper (Plugin)
 *
 * Slicing at the *first* /Contents/MacOS/ returns the **helper** sub-bundle,
 * which the installer then `mv`'d the new app into — burying it one level
 * deeper each update (matryoshka). So we resolve the **outermost** .app
 * segment instead, which is always /Applications/<App>.app.
 *
 * Examples:
 *   /Applications/HypeProof Studio.app/Contents/MacOS/Electron
 *     → /Applications/HypeProof Studio.app
 *   /Applications/HypeProof Studio.app/Contents/Frameworks/…Helper (Plugin).app/Contents/MacOS/…
 *     → /Applications/HypeProof Studio.app   (NOT the nested helper)
 *   /Users/jay/.../vscode/Contents/MacOS/Electron     (dev path, no .app)
 *     → null
 *   /usr/local/bin/code                               (CLI, no .app)
 *     → null
 */
export function detectAppBundle(execPath: string): string | null {
  if (typeof execPath !== "string" || !execPath) return null;
  // Must be an executable living inside a bundle (…/Contents/MacOS/<bin>).
  // A bare .app path or a CLI binary is not an update target.
  if (!execPath.includes("/Contents/MacOS/")) return null;
  // Take the OUTERMOST .app segment, not the nearest enclosing one. `.*?` is
  // non-greedy so it stops at the first ".app" boundary from the left.
  const outer = execPath.match(/^(.*?\.app)(?:\/|$)/);
  return outer ? outer[1]! : null;
}

export interface InstallerScriptInput {
  // Where the unpacked NEW .app lives right now (inside a tmp dir).
  newAppPath: string;
  // Where the OLD .app currently lives (currently running).
  oldAppPath: string;
  // The bundle id we expect to see — used as a sanity guard in the installer
  // so a malformed download can't wipe an unrelated /Applications/<x>.app.
  expectedBundleId: string;
  // Version string for log + backup naming.
  newVersion: string;
  oldVersion: string;
  // Where to write the per-run log (full path).
  logPath: string;
  /**
   * Natural quit must not reopen the app. Explicit restart keeps the default.
   * "background" (#3411 idle restart) reopens without bringing Studio to the front
   * (`open -g`), so an automatic update never takes focus from another app.
   */
  relaunch?: boolean | "background";
  /** #5430: the download folder (hps-update-*) to remove once the new app is installed. Kept when the install fails. */
  cleanupDir?: string;
}

// Release-owner verified Apple team (#3811). This trust anchor ships in the app;
// a download, environment variable or the old local-signing identity cannot replace it.
export const MAC_UPDATE_TEAM_ID = "RZBNT9ZB67";
export const MAC_UPDATE_BUNDLE_ID = "ai.hypeproof.studio";

/** Used before offering a restart AND on the final staged copy before any swap. */
export function renderMacUpdateVerification(): string {
  // Apple TN3127 Developer ID Application requirement, also used by #620 signing.
  // Check the outer identifier separately: nested helpers have their own identifiers.
  const requirement = `identifier "${MAC_UPDATE_BUNDLE_ID}" and anchor apple generic ` +
    `and certificate 1[field.1.2.840.113635.100.6.2.6] exists ` +
    `and certificate leaf[field.1.2.840.113635.100.6.1.13] exists ` +
    `and certificate leaf[subject.OU] = "${MAC_UPDATE_TEAM_ID}"`;
  return `verify_signed_update() {
  local app="$1" bid assessment
  bid=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Contents/Info.plist") || return 1
  [[ "$bid" == ${shJsonString(MAC_UPDATE_BUNDLE_ID)} ]] || return 1
  /usr/bin/codesign --verify --deep --strict --all-architectures "$app" || return 1
  /usr/bin/codesign --verify --strict --all-architectures ${shJsonString("-R=" + requirement)} "$app" || return 1
  assessment=$(LC_ALL=C /usr/sbin/spctl --assess --type execute --verbose=4 "$app" 2>&1) || { printf '%s\\n' "$assessment"; return 1; }
  # Require the single authority result; an extra source line in a file name is not proof.
  [[ "$(printf '%s\\n' "$assessment" | /usr/bin/sed -n 's/^source=//p')" == 'Notarized Developer ID' ]] || return 1
}
`;
}

/**
 * Render the installer.sh contents. Pure string assembly so unit tests can
 * snapshot it. The script is intentionally bash-only + relies on macOS-native
 * tools (codesign, spctl, pgrep, mv, open, /usr/libexec/PlistBuddy).
 *
 * Safety properties:
 *   - Refuses to run if the new bundle's CFBundleIdentifier doesn't match
 *     `expectedBundleId` (defense against zip swaps / man-in-the-middle).
 *   - Refuses to run if NEW or OLD path doesn't end in ".app".
 *   - Stages and backs up beside OLD so each rename is on the same volume.
 *   - Never deletes OLD if backup fails; restores it if installation fails.
 *   - Verifies the final copy's Apple signature, pinned team/bundle and notarization
 *     before touching OLD. Preserves quarantine and the existing rollback.
 *   - Refuses to replace an app that is still running (including cancelled quit), or that was opened again
 *     while the new app was copied and checked.
 *   - Logs everything to `logPath`; exit code is non-zero on any abort.
 */
export function renderInstallerScript(input: InstallerScriptInput): string {
  const {
    newAppPath,
    oldAppPath,
    expectedBundleId,
    newVersion,
    oldVersion,
    logPath,
  } = input;

  // bash escape via $'...' — pass shell strings as positional args via env vars
  // instead of inline so paths containing spaces or quotes can't break the
  // script. Each variable is wrapped in "${VAR}" inside the script body.
  return `#!/usr/bin/env bash
# Auto-generated by HypeProof Studio (issue #72). Do not hand-edit.
# Performs an in-place .app swap from <old> → <new>, preserving Gatekeeper trust.

set -uo pipefail

# #3210: drop the extension host's own variables before anything relaunches the app.
# With ELECTRON_RUN_AS_NODE=1 inherited through \`open\`, Studio starts as plain Node and exits.
for __hps_var in $(compgen -e); do
  case "$__hps_var" in ELECTRON_*|VSCODE_*) unset "$__hps_var" ;; esac
done
unset __hps_var

NEW_APP=${shJsonString(newAppPath)}
OLD_APP=${shJsonString(oldAppPath)}
EXPECTED_BUNDLE_ID=${shJsonString(expectedBundleId)}
NEW_VERSION=${shJsonString(newVersion)}
OLD_VERSION=${shJsonString(oldVersion)}
LOG=${shJsonString(logPath)}
CLEANUP_DIR=${shJsonString(input.cleanupDir ?? "")}
PROCESS_PATTERN=${shJsonString("^" + oldAppPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "/Contents/MacOS/")}

mkdir -p "$(dirname "$LOG")"
exec >>"$LOG" 2>&1
echo
echo "===================================================================="
echo "[$(date '+%Y-%m-%d %H:%M:%S')] HypeProof Studio update \${OLD_VERSION} → \${NEW_VERSION}"
echo "  new:  $NEW_APP"
echo "  old:  $OLD_APP"
echo "  bid:  $EXPECTED_BUNDLE_ID"

abort() { echo "[ABORT] $*"; exit 1; }

${renderMacUpdateVerification()}

[[ "$NEW_APP" == *.app ]] || abort "new app path doesn't end in .app: $NEW_APP"
[[ "$OLD_APP" == *.app ]] || abort "old app path doesn't end in .app: $OLD_APP"
[[ -d "$NEW_APP" ]]       || abort "new .app not found: $NEW_APP"
[[ -d "$OLD_APP" ]]       || abort "old .app not found: $OLD_APP"

# Guard (#206): OLD_APP must be the TOP-LEVEL app, never a helper sub-bundle
# nested inside Contents/Frameworks. A regression in app-root detection
# installed the new bundle *inside* the running one, burying it a level deeper
# every update (matryoshka). Refuse rather than nest.
case "$OLD_APP" in
  */Contents/Frameworks/*) abort "refusing to install into a nested sub-bundle: $OLD_APP" ;;
esac

# Verify new bundle id matches expected (prevents a malicious or corrupt zip
# from being mv'd over /Applications/HypeProof Studio.app).
NEW_BID=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$NEW_APP/Contents/Info.plist" 2>/dev/null || echo "")
[[ "$NEW_BID" == "$EXPECTED_BUNDLE_ID" ]] || abort "new bundle id mismatch: got '$NEW_BID', expected '$EXPECTED_BUNDLE_ID'"
echo "[ok] new bundle id verified"

# Guard (#206): OLD_APP's own bundle id must also match — a second signal that
# the resolved target is the real app and not some unrelated .app the path
# happened to land on.
OLD_BID=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$OLD_APP/Contents/Info.plist" 2>/dev/null || echo "")
[[ "$OLD_BID" == "$EXPECTED_BUNDLE_ID" ]] || abort "old bundle id mismatch: got '$OLD_BID', expected '$EXPECTED_BUNDLE_ID'"
echo "[ok] old app is top-level + bundle id verified"

# The extension requests a normal quit, preserving the unsaved-work prompt.
# Cancelling that prompt must cancel installation, not overwrite a running app.
for i in {1..30}; do
  if ! pgrep -f "$PROCESS_PATTERN" >/dev/null 2>&1; then
    echo "[ok] old app no longer running"
    break
  fi
  sleep 1
done
pgrep -f "$PROCESS_PATTERN" >/dev/null 2>&1 && abort "Studio is still running; update cancelled"

STAGE=$(mktemp -d "$(dirname "$OLD_APP")/.hps-update.XXXXXX") || abort "cannot stage beside app; check folder permissions"
BACKUP_PATH="$STAGE/previous.app"
restore_on_exit() {
  status=$?
  if [[ $status -ne 0 && -d "$BACKUP_PATH" && ! -e "$OLD_APP" ]]; then
    mv "$BACKUP_PATH" "$OLD_APP" || { echo "[RECOVERY] previous app retained at $BACKUP_PATH"; exit 1; }
    ${input.relaunch === false ? ": # stay closed after a user quit" : `open ${input.relaunch === "background" ? "-g " : ""}"$OLD_APP" || true`}
  fi
  # Preserve any backup for manual recovery, including a failed relaunch.
  if [[ ! -d "$BACKUP_PATH" ]]; then rm -rf "$STAGE"; fi
}
trap restore_on_exit EXIT
ditto "$NEW_APP" "$STAGE/next.app" || abort "could not stage new app; old app unchanged"
verify_signed_update "$STAGE/next.app" || abort "new app signature or notarization rejected; old app unchanged"
# Copying and checking took seconds: somebody may have opened Studio again meanwhile. Replacing it under a running
# Studio breaks that window (its parts no longer match). The next check fetches the update again.
pgrep -f "$PROCESS_PATTERN" >/dev/null 2>&1 && abort "Studio was opened again; old app unchanged"
mv "$OLD_APP" "$BACKUP_PATH" || abort "could not back up old app; refusing to delete it"
echo "[ok] backed up old → $BACKUP_PATH"
mv "$STAGE/next.app" "$OLD_APP" || abort "could not install new app; restoring previous app"
echo "[ok] installed new app"
# #5430: the download (zip + unzipped app, about 0.6 GB) is no longer needed once the app is replaced.
if [[ -n "$CLEANUP_DIR" && "$(basename "$CLEANUP_DIR")" == hps-update-* && -d "$CLEANUP_DIR" && ! -L "$CLEANUP_DIR" ]]; then
  rm -rf "$CLEANUP_DIR" && echo "[ok] removed download folder"
fi

# Reopen
${input.relaunch === false ? ": # next launch is user initiated" : `open ${input.relaunch === "background" ? "-g " : ""}"$OLD_APP" || abort "could not launch updated app; previous app retained at $BACKUP_PATH"`}
echo "[ok] ${input.relaunch === false ? 'ready for next launch' : 'launched updated app'}"
echo "[$(date '+%Y-%m-%d %H:%M:%S')] update complete"
exit 0
`;
}

/**
 * JSON-style quoting that's safe in bash assignments: wraps in double quotes
 * and escapes `"`, `\`, and `$` inside. For paths/version strings only —
 * not a general bash-escape utility.
 */
function shJsonString(s: string): string {
  if (typeof s !== "string") return '""';
  const esc = s
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\$/g, "\\$")
    .replace(/`/g, "\\`");
  return `"${esc}"`;
}

/**
 * Dismissal state for "Later" clicks — store per-version with a TTL so we
 * don't badger the user every activation but eventually re-prompt if they
 * forget. globalState shape: { [version]: dismissedAt(unix sec) }.
 */
export function shouldShowBanner(
  available: UpdateInfo,
  dismissals: Record<string, number>,
  nowSeconds: number,
  rePromptAfterSeconds: number = 7 * 24 * 3600,
): boolean {
  if (!available.available) return false;
  const dismissedAt = dismissals[available.version];
  if (!dismissedAt) return true;
  return nowSeconds - dismissedAt > rePromptAfterSeconds;
}

/**
 * Minimum free disk required before kicking off an update download. The full
 * .app + extracted contents takes several hundred MB; 1 GB gives headroom.
 */
export const MIN_FREE_DISK_BYTES = 1024 * 1024 * 1024;

/**
 * Pure predicate: do we have at least `threshold` bytes free?
 *
 * Defensive against NaN/negative/non-finite inputs — those collapse to
 * "no free disk" so we never proceed on a bad reading.
 */
export function hasFreeDisk(freeBytes: number, threshold: number = MIN_FREE_DISK_BYTES): boolean {
  if (typeof freeBytes !== "number" || !Number.isFinite(freeBytes) || freeBytes < 0) return false;
  if (typeof threshold !== "number" || !Number.isFinite(threshold) || threshold < 0) return false;
  return freeBytes >= threshold;
}

/**
 * Idempotency guard for runUpdate: same-version concurrent calls share one
 * factory invocation. Pulled out so the orchestration can use it AND a unit
 * test can verify it without spinning up child processes.
 *
 * The factory runs synchronously on the first call; subsequent calls with
 * the same key return the same Promise until it settles.
 */
export function pickInflight<T>(
  map: Map<string, Promise<T>>,
  key: string,
  factory: () => Promise<T>,
): Promise<T> {
  const existing = map.get(key);
  if (existing) return existing;
  const p = factory().finally(() => map.delete(key));
  map.set(key, p);
  return p;
}

// ---------------------------------------------------------------------------
// Release access (REQ-I14). The release mirror is private: only members with a
// GitHub login can read it. Everyone else — including no-code trial users —
// gets new builds from the homepage download page, so the copy says exactly
// that instead of a developer instruction or a "try again later" promise that
// can never come true.

/**
 * CGP-SHELL-R-001: no update install while a class seat is active. A restart mid-lesson costs
 * the learner the lesson, so a classroom activity holds the install until the class seat is no
 * longer the active one; the banner only says when it can be installed. The client does not yet
 * receive the class window's end time (DEC-25), so the whole class seat counts as the window.
 */
export function classUpdateHold(
  profile: { activity_kind?: string | null; pass?: unknown } | null | undefined,
  activity?: { kind?: string | null; pass?: unknown } | null,
): boolean {
  // Fail closed with the seat-vocabulary rule: a missing kind is a class (older Service). With no
  // profile (fetch failed, other Service) the saved activity decides; with no seat at all nothing
  // is held.
  if (profile) return profileAudience(profile) === "classroom";
  if (activity) return seatAudience(activity) === "classroom";
  return false;
}
export const CLASS_UPDATE_HOLD_COPY = "수업 중에는 업데이트를 설치하지 않아요. 수업이 끝나면 설치할 수 있어요.";

/**
 * CGP-SHELL-R-003 (REQ-SHELL-03) — the cohort's update freeze, served by the Service on /v1/profile as
 * `update_freeze {from, until, starts_at, ends_at}` (Korea calendar days; `ends_at` is exclusive). Active only on
 * a classroom seat, inside [starts_at, ends_at) by this computer's clock. A personal, trial or pass seat, a missing,
 * malformed, future or past range is no freeze. Returns the last frozen day (`until`) for the copy.
 */
export function updateFreeze(
  profile: { activity_kind?: string | null; pass?: unknown; update_freeze?: unknown } | null | undefined,
  now: number = Date.now(),
): { until: string } | null {
  if (!profile || profileAudience(profile) !== "classroom") return null;
  const f = profile.update_freeze as { until?: unknown; starts_at?: unknown; ends_at?: unknown } | null | undefined;
  if (!f || typeof f !== "object" || typeof f.until !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(f.until)) return null;
  const start = typeof f.starts_at === "string" ? Date.parse(f.starts_at) : NaN;
  const end = typeof f.ends_at === "string" ? Date.parse(f.ends_at) : NaN;
  if (!Number.isFinite(start) || !Number.isFinite(end) || !(now >= start && now < end)) return null;
  return { until: f.until };
}
/** A freeze holds an update unless the release is security-critical. */
export function freezeHoldsUpdate(freeze: { until: string } | null, info: { securityCritical?: boolean } | null | undefined): boolean {
  return freeze !== null && info?.securityCritical !== true;
}
/**
 * The update offer the chat config sends: none inside a cohort freeze (unless security-critical), otherwise the
 * offer with the class hold (CGP-SHELL-R-001) computed as always. A security release overrides the freeze only:
 * it is still held for class and still needs the learner's restart approval.
 */
export function chatUpdateOffer<T extends { securityCritical?: boolean }>(
  offer: T | null | undefined,
  profile: Parameters<typeof updateFreeze>[0],
  activity?: { kind?: string | null; pass?: unknown } | null,
  now: number = Date.now(),
): (T & { heldForClass: boolean }) | undefined {
  if (!offer || freezeHoldsUpdate(updateFreeze(profile, now), offer)) return undefined;
  return { ...offer, heldForClass: classUpdateHold(profile, activity) };
}
export const UPDATE_FREEZE_COPY = "선생님이 업데이트 시점을 정했어요.";
/** "선생님이 업데이트 시점을 정했어요. 10월 31일까지 지금 버전을 써요." */
export function updateFreezeCopy(freeze: { until: string }): string {
  const [, m, d] = freeze.until.split("-").map(Number);
  return `${UPDATE_FREEZE_COPY} ${m}월 ${d}일까지 지금 버전을 써요.`;
}

export const UPDATE_DOWNLOAD_URL = "https://hypeproof-ai.xyz/download";
export const UPDATE_ACCESS_NOTICE_KEY = "hypeproofChat.updateAccessNotice";

/** Student-facing copy (Korean is the product; see CLAUDE.md §Language). */
export const UPDATE_ACCESS_MANUAL_COPY =
  "이 Studio에서는 앱 안에서 새 버전을 확인할 수 없어요. 새 버전은 홈페이지에서 받을 수 있어요.";
export const UPDATE_ACCESS_PASSIVE_COPY = "새 버전은 홈페이지에서 받을 수 있어요.";
export const UPDATE_OPEN_HOMEPAGE_LABEL = "홈페이지 열기";

/**
 * Manual check while the anonymous public check is rate limited (D19). Calm and
 * true: the anonymous budget refills within the hour. Not a warning, no error banner.
 */
export const UPDATE_DEFERRED_MANUAL_COPY =
  "지금은 새 버전을 확인할 수 없어요. 한 시간쯤 뒤에 다시 확인해 주세요.";

/** Show the passive homepage line at most once per installed app version. */
export function shouldShowAccessNotice(lastNoticedVersion: unknown, currentVersion: string): boolean {
  return lastNoticedVersion !== currentVersion;
}
