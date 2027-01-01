// Orchestrates the auto-update flow (#72). Pure helpers live in
// updateCheckerHelpers.ts so they can be unit-tested without a vscode host;
// this file handles network, fs, child processes, and the VS Code UI.
//
// Flow:
//   1. checkForUpdates() — hits GitHub Releases API, returns UpdateInfo.
//   2. If banner is appropriate (not dismissed for this version), push to
//      webview via ChatPanelProvider.setAvailableUpdate().
//   3. On user "Install Now" (from banner → openInstallUpdate webview msg),
//      runUpdate() downloads → unzips → verifies Apple signing/notarization → writes
//      installer.sh → spawns detached → tells extension host to quit.
//   4. installer.sh handles the actual .app swap + re-launch (defined in
//      renderInstallerScript()).

import * as vscode from "vscode";
import { noteAppProblem } from "./problemReportHost";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import * as cp from "child_process";
import { createHash, randomUUID } from "crypto";
import { createUpdateDownloadDir, isUpdateDownloadDir, removeUpdateDownloadDir, sweepUpdateDownloads } from "./updateDownloads";
import { StagedUpdate } from "./stagedUpdate";
import { MAS_REFUSAL, masDistribution } from "./distribution.ts";
import {
  AUTO_UPDATE_CHECK_INTERVAL_MS,
  AUTO_UPDATE_NOTICE_KEY,
  AUTO_UPDATE_RELEASE_LABEL,
  AUTO_UPDATE_SETTING,
  IDLE_POLL_MS,
  WindowPresence,
  autoUpdateAppliedCopy,
  autoUpdateNoticeAction,
  idleApplyBlocker,
  shouldStageInBackground,
  type AutoUpdateNotice,
  type IdleApplySnapshot,
} from "./autoUpdate";
import {
  downloadVerifiedUpdate,
  fetchLatestUpdateRelease,
  releaseWithdrawn,
  isUpdateAccessError,
  isUpdateDeferredError,
  mirrorRefusalStore,
  trustedUpdateUrl,
  type ReleaseFetchOptions,
} from "./updateTransport";

export { mirrorRefusalStore };
import {
  compareVersions,
  isUpdateVersion,
  parseLatestRelease,
  detectAppBundle,
  installerEnv,
  renderInstallerScript,
  renderMacUpdateVerification,
  MAC_UPDATE_BUNDLE_ID,
  shouldShowBanner,
  hasFreeDisk,
  pickInflight,
  pickDarwinAsset,
  pickWindowsInstaller,
  renderWindowsUpdateWrapper,
  windowsInstallerFileName,
  shouldShowAccessNotice,
  MIN_FREE_DISK_BYTES,
  UPDATE_ACCESS_MANUAL_COPY,
  UPDATE_ACCESS_NOTICE_KEY,
  UPDATE_ACCESS_PASSIVE_COPY,
  UPDATE_DEFERRED_MANUAL_COPY,
  UPDATE_DOWNLOAD_URL,
  UPDATE_OPEN_HOMEPAGE_LABEL,
  type AssetPicker,
  type GhRelease,
  type UpdateInfo,
} from "./updateCheckerHelpers";

// #3411: every 4 hours (was 24 h), so a release reaches a running Studio the same day.
const CHECK_INTERVAL_MS = AUTO_UPDATE_CHECK_INTERVAL_MS;
const INITIAL_DELAY_MS = 30 * 1000;
// A transient failure (offline at login, a GitHub hiccup) used to wait a full day for the next try,
// so an app started just before a release could show nothing all day (Jay 2026-10-29). Retry a
// few times within the day; access and rate-limit answers keep their own handling and never retry here.
const RETRY_AFTER_FAILURE_MS = 15 * 60 * 1000;
const MAX_RETRIES_PER_CYCLE = 3;
const DISMISSAL_KEY = "hypeproofChat.updateDismissals";

// D19: a Studio without member access reads the public release the Lab download
// serves. On when the machine setting `hypeproofChat.publicUpdates` is true, or when
// a registered signal (the Service's free-start offer) says so. Off by default.
const PUBLIC_UPDATES_SETTING = "publicUpdates";
let publicUpdateSignal: (() => boolean) | null = null;

/** Register the free-start signal that turns public updates on (null clears it). */
export function registerPublicUpdateSignal(signal: (() => boolean) | null): void {
  publicUpdateSignal = signal;
}

/** Whether non-member update checks read the public release. Read at each check. */
export function publicUpdatesEnabled(): boolean {
  try {
    if (publicUpdateSignal?.() === true) return true;
  } catch { /* a failing signal means "not advertised" */ }
  try {
    return vscode.workspace?.getConfiguration?.("hypeproofChat")?.get<boolean>(PUBLIC_UPDATES_SETTING, false) === true;
  } catch { return false; }
}

/**
 * Read the private organization release API using the member’s GitHub login.
 * The 24h cadence + 1 strructor per user means we're nowhere near the limit.
 * Without member access and with public updates on, read the public release
 * anonymously instead (D19); the cadence is unchanged.
 */
export async function checkForUpdates(
  currentVersion: string,
  options: ReleaseFetchOptions = { publicUpdates: publicUpdatesEnabled() },
): Promise<UpdateInfo> {
  // REQ-STUDIO-MAS-DISTRIBUTION — a Mac App Store build never reads the release feed.
  if (masDistribution()) throw new Error(MAS_REFUSAL.update);
  // The updater ships per-platform paths (#447): macOS swaps the .app bundle
  // via a bash installer; Windows runs the Inno Setup .exe. Each platform
  // selects its own release asset. Any other platform (Linux) has no updater
  // yet, so skip the check entirely — no banner, no wrong-platform download
  // (the pre-#447 bug offered the 162 MB macOS zip as a "downgrade", #425/#438).
  const pickAsset = assetPickerForPlatform();
  if (!pickAsset) throw new Error("이 플랫폼은 앱 내 업데이트를 지원하지 않습니다.");
  if (!isUpdateVersion(currentVersion)) throw new Error("현재 앱 버전을 확인할 수 없습니다.");
  const { release: fetched, source } = await fetchLatestUpdateRelease(options);
  const release = fetched as GhRelease;
  if (!release || !isUpdateVersion(release.tag_name) || !Array.isArray(release.assets)) {
    throw new Error("업데이트 서버의 응답을 확인할 수 없습니다.");
  }
  const info = parseLatestRelease(release, currentVersion, pickAsset);
  if (compareVersions(release.tag_name, currentVersion) > 0 && !info.available && !release.prerelease && !release.draft) {
    throw new Error("이 플랫폼의 새 설치 파일이 아직 준비되지 않았습니다.");
  }
  // The asset must belong to the repository the release was read from: a public
  // release never points the download at the private mirror, and vice versa.
  if (info.available && (!trustedUpdateUrl(info.downloadUrl, source) || !/^sha256:[a-f0-9]{64}$/i.test(info.digest ?? ""))) {
    throw new Error("새 설치 파일의 출처 또는 검증 정보를 확인할 수 없습니다.");
  }
  return { ...info, source };
}

/** The release-asset picker for the running OS, or null if we have no updater. */
function assetPickerForPlatform(): AssetPicker | null {
  if (process.platform === "darwin" && process.arch === "arm64") return pickDarwinAsset;
  if (process.platform === "win32" && process.arch === "x64") return pickWindowsInstaller;
  return null;
}

export interface UpdateRunnerDeps {
  context: vscode.ExtensionContext;
  /**
   * Hook so the provider can clear its banner after a successful kick-off
   * (the modal is still up; the .app will quit shortly).
   */
  onUpdateScheduled?: () => void;
  /** Re-read after download and modal; a new turn/class must hold installation. */
  canInstall?: () => boolean;
}

/**
 * Full update orchestration. Idempotent against double-clicks via a Map
 * keyed on target version.
 */
const inflight = new Map<string, Promise<void>>();

/** This app's identity: its staged-update record folder name and the owner mark of its downloads. */
function appIdentity(): string {
  const app = detectAppBundle(process.execPath) ?? process.execPath;
  return createHash("sha256").update(app).digest("hex");
}

function stagedUpdate(context: vscode.ExtensionContext): StagedUpdate {
  return new StagedUpdate(path.join(context.globalStorageUri.fsPath, "updates", appIdentity()));
}

/** #3411: this window's entry in the per-app registry of open Studio windows. */
export function windowPresence(context: vscode.ExtensionContext): WindowPresence {
  const app = detectAppBundle(process.execPath) ?? process.execPath;
  const identity = createHash("sha256").update(app).digest("hex");
  return new WindowPresence(path.join(context.globalStorageUri.fsPath, "updates", identity, "windows"), `${process.pid}-${randomUUID()}`);
}

/** Learner copy for an explicit restart that did not start the installer. */
export function refusedRestartNotice(result: "busy" | "held" | "gone"): string {
  if (result === "gone") return "준비한 업데이트가 그사이 바뀌어서 지금은 재시작하지 않았어요. 새 버전이 있으면 다시 알려 드릴게요.";
  return result === "busy"
    ? "다른 업데이트를 설치하는 중이라 지금은 재시작하지 않았어요. 그 설치가 끝난 뒤 Studio를 끝내면 준비한 업데이트를 설치해요."
    : "대답이나 수업이 진행 중이라 지금은 재시작하지 않았어요. 끝난 뒤 Studio를 끝내면 준비한 업데이트를 설치해요.";
}

async function launchStagedInstaller(platform: "darwin" | "win32", script: string): Promise<number> {
  if (platform !== process.platform) throw new Error("Staged update platform mismatch");
  const child = platform === "darwin"
    ? cp.spawn("/bin/bash", [script], { detached: true, stdio: "ignore", env: installerEnv(process.env) })
    : cp.spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", script], { detached: true, stdio: "ignore", env: installerEnv(process.env) });
  await waitForSpawn(child);
  child.unref();
  return child.pid!;
}

function stagedIsNewer(version: string): boolean {
  return isUpdateVersion(currentBundleVersion()) && compareVersions(version, currentBundleVersion()) > 0;
}

/** Removes the temporary folder of a download that will not be installed. */
function removeUpdateDownload(script: string): void {
  removeUpdateDownloadDir(path.dirname(script), os.tmpdir());
}

/**
 * #5430: at start, remove download folders nothing will install: this app's own older downloads
 * whose staged record was replaced or lost, and unfinished downloads of older builds. The folder of
 * the waiting update is kept. Best effort; returns the removed folder names.
 */
export function sweepOrphanUpdateDownloads(context: vscode.ExtensionContext, now = Date.now()): string[] {
  const script = stagedUpdate(context).stagedScript();
  return sweepUpdateDownloads({ tmp: os.tmpdir(), keep: script ? path.dirname(script) : null, owner: appIdentity(), now });
}

/** #5430: the folder an installer may delete after success, only when it passes the download guard. */
function cleanupDirFor(workDir: string): string | undefined {
  return isUpdateDownloadDir(workDir, os.tmpdir()) ? workDir : undefined;
}

/**
 * REQ-I23: a version that waits for the next quit can be taken back meanwhile. Asked only when the newest release is
 * another one; dropped only on a clear answer about this very version. An installer that has already started keeps it.
 */
export async function dropWithdrawnUpdate(context: vscode.ExtensionContext, newest: Pick<UpdateInfo, "version" | "source">): Promise<boolean> {
  const update = stagedUpdate(context), waiting = update.waiting();
  if (!waiting || !newest.source || waiting.version === newest.version) return false;
  if (!(await releaseWithdrawn(waiting.version, newest.source)) || !update.clear(waiting.id)) return false;
  removeUpdateDownload(waiting.script);
  console.warn(`[hypeproof-chat/update] ${waiting.version} was taken back; the waiting download is removed`);
  return true;
}

/**
 * REQ-STUDIO-CLEAR-CLASS-COMPUTER: start a program that needs Studio closed and no installer beside it. The waiting
 * update is dropped only when the program really started; it is offered again at the next check.
 */
export async function startInsteadOfUpdate(context: vscode.ExtensionContext, start: () => Promise<number | undefined>): Promise<number | undefined | "busy"> {
  const update = stagedUpdate(context);
  let pid: number | undefined;
  const result = await update.handoff(async () => {
    pid = await start();
    if (pid !== undefined) { const script = update.drop(); if (script) removeUpdateDownload(script); }
    return pid;
  });
  return result === "busy" ? "busy" : pid;
}

export async function installStagedUpdate(context: vscode.ExtensionContext, allowed: () => boolean): Promise<boolean> {
  // REQ-STUDIO-MAS-DISTRIBUTION — the App Store updates a Mac App Store build; it never installs itself.
  if (masDistribution()) return false;
  // REQ-I24: with automatic updates off, only a version a person asked for is installed at quit.
  return stagedUpdate(context).install(allowed, stagedIsNewer, launchStagedInstaller, { automatic: autoUpdateEnabled });
}

/**
 * #3411 idle restart: launch the staged relaunching installer and quit Studio. `allowed`
 * is re-read inside the lease right before the launch, so a turn that starts meanwhile
 * keeps the update staged and Studio running.
 */
export async function applyStagedUpdateNow(context: vscode.ExtensionContext, allowed: () => boolean): Promise<boolean> {
  if (masDistribution()) return false;
  const started = await stagedUpdate(context).install(allowed, stagedIsNewer, launchStagedInstaller, { relaunch: true, automatic: autoUpdateEnabled });
  if (started) setTimeout(() => { void vscode.commands.executeCommand("workbench.action.quit"); }, 400);
  return started;
}

/** The staged version when it is newer than the running app, else null. */
export function stagedUpdateVersion(context: vscode.ExtensionContext): string | null {
  const version = stagedUpdate(context).stagedVersion();
  return version && isUpdateVersion(version) && stagedIsNewer(version) ? version : null;
}

/** Whether `hypeproofChat.autoUpdate` is on (default true). */
export function autoUpdateEnabled(): boolean {
  if (masDistribution()) return false;
  try {
    return vscode.workspace?.getConfiguration?.("hypeproofChat")?.get<boolean>(AUTO_UPDATE_SETTING, true) !== false;
  } catch { return true; }
}

const backgroundInflight = new Map<string, Promise<boolean>>();

/**
 * #3411: download, verify and stage a found update with no UI. Returns false when this
 * install cannot self-update (dev host, low disk); throws on a failed download or
 * verification. The prepared update is applied by the quit hook or an idle restart.
 */
export function stageUpdateInBackground(info: UpdateInfo, context: vscode.ExtensionContext): Promise<boolean> {
  if (masDistribution()) return Promise.resolve(false);
  if (!info.available || !assetPickerForPlatform()) return Promise.resolve(false);
  return pickInflight(backgroundInflight, info.version, async () => {
    const free = freeDiskBytes();
    if (free !== null && !hasFreeDisk(free, MIN_FREE_DISK_BYTES)) return false;
    const silent = () => {};
    // A newer release replaces an older staged one; remove the older download afterwards
    // (Windows never cleans %TEMP%, and each download is over 100 MB).
    const previous = stagedUpdate(context).stagedScript();
    if (process.platform === "darwin") {
      const appPath = detectAppBundle(process.execPath);
      if (!appPath) return false;
      await prepareMacUpdate(info, context, appPath, silent);
    } else {
      await prepareWindowsUpdate(info, context, silent);
    }
    if (previous && stagedUpdate(context).stagedScript() !== previous) removeUpdateDownload(previous);
    const notice: AutoUpdateNotice = { version: info.version, releaseUrl: info.releaseUrl };
    await context.globalState.update(AUTO_UPDATE_NOTICE_KEY, notice);
    return true;
  });
}

/**
 * #3411: after an automatic update, say once which version is running, with the release
 * link. Kept while the staged version has not started yet.
 */
export async function announceAutoUpdate(context: vscode.ExtensionContext, currentVersion: string): Promise<void> {
  const stored = context.globalState.get<unknown>(AUTO_UPDATE_NOTICE_KEY);
  const action = autoUpdateNoticeAction(stored, currentVersion, compareVersions);
  if (action === "none" || action === "keep") return;
  await context.globalState.update(AUTO_UPDATE_NOTICE_KEY, undefined);
  if (action === "drop") return;
  const notice = stored as AutoUpdateNotice;
  const choice = await vscode.window.showInformationMessage(autoUpdateAppliedCopy(currentVersion), AUTO_UPDATE_RELEASE_LABEL);
  if (choice === AUTO_UPDATE_RELEASE_LABEL) await vscode.env.openExternal(vscode.Uri.parse(notice.releaseUrl));
}

export interface IdleApplyDeps {
  context: vscode.ExtensionContext;
  autoUpdate: () => boolean;
  /** provider.autoUpdateActivity() */
  activity: () => Omit<IdleApplySnapshot, "autoUpdate" | "staged" | "otherWindows" | "windowFocused" | "unfocusedMs">;
  windowFocused: () => boolean;
  /** Fires on every focus change, so a short visit resets the background timer. */
  onFocusChange?: (listener: (focused: boolean) => void) => vscode.Disposable;
  presence: WindowPresence;
  stagedNewer?: () => boolean;
  apply?: (allowed: () => boolean) => Promise<boolean>;
  now?: () => number;
}

/**
 * #3411: restart into a staged update only when nothing can be interrupted
 * (idleApplyBlocker). Ticks every minute; the same check runs again inside the install
 * lease right before the installer starts. Never during a turn.
 */
export function scheduleIdleApply(deps: IdleApplyDeps): vscode.Disposable & { tick(): Promise<boolean> } {
  const now = deps.now ?? Date.now;
  let unfocusedSince: number | null = deps.windowFocused() ? null : now();
  let applying = false;
  let disposed = false;
  const focus = deps.onFocusChange?.(focused => { unfocusedSince = focused ? null : (unfocusedSince ?? now()); });
  const snapshot = (staged: boolean): IdleApplySnapshot => {
    const focused = deps.windowFocused();
    if (focused) unfocusedSince = null; else unfocusedSince ??= now();
    return {
      ...deps.activity(),
      autoUpdate: deps.autoUpdate(),
      staged,
      otherWindows: deps.presence.others(now()),
      windowFocused: focused,
      unfocusedMs: unfocusedSince === null ? 0 : now() - unfocusedSince,
    };
  };
  const tick = async (): Promise<boolean> => {
    if (disposed || applying) return false;
    deps.presence.beat(now());
    if (deps.windowFocused()) unfocusedSince = null; else unfocusedSince ??= now();
    if (!deps.autoUpdate()) return false;
    let staged = false;
    try { staged = (deps.stagedNewer ?? (() => stagedUpdateVersion(deps.context) !== null))(); } catch { staged = false; }
    if (!staged || idleApplyBlocker(snapshot(staged)) !== null) return false;
    applying = true;
    try {
      return await (deps.apply ?? (allowed => applyStagedUpdateNow(deps.context, allowed)))(() => !disposed && idleApplyBlocker(snapshot(true)) === null);
    } catch (error) {
      console.warn(`[hypeproof-chat/update] idle apply failed: ${(error as Error).message}`);
      return false;
    } finally { applying = false; }
  };
  deps.presence.beat(now());
  const timer = setInterval(() => { void tick(); }, IDLE_POLL_MS);
  return {
    tick,
    dispose() {
      disposed = true;
      clearInterval(timer);
      focus?.dispose();
      deps.presence.dispose();
    },
  };
}

export function runUpdate(info: UpdateInfo, deps: UpdateRunnerDeps): Promise<void> {
  if (masDistribution()) return Promise.reject(new Error(MAS_REFUSAL.update));
  if (!info.available) return Promise.resolve();
  if (!assetPickerForPlatform()) return Promise.reject(new Error("Unsupported update platform"));
  const impl = process.platform === "win32" ? runUpdateWindows : runUpdateMac;
  return pickInflight(inflight, info.version, () => impl(info, deps));
}

interface PreparedMac { stageId: string; installerPath: string; logPath: string; currentVersion: string }

/** Free disk in the temp volume, or null when it cannot be read. */
function freeDiskBytes(): number | null {
  try {
    const stat = fs.statfsSync(os.tmpdir());
    return (stat.bavail as unknown as number) * (stat.bsize as unknown as number);
  } catch { return null; } /* statfsSync not available pre-node-20? best-effort skip */
}

/**
 * Download, verify, unzip and stage a macOS update. Writes three installers: the explicit
 * restart one (foreground relaunch), the quit one (stays closed) and the idle one (#3411,
 * background relaunch). No UI: the explicit path wraps this in a progress notification.
 */
async function prepareMacUpdate(info: UpdateInfo, context: vscode.ExtensionContext, appPath: string, report: (message: string) => void, requested = false): Promise<PreparedMac> {
  const workDir = createUpdateDownloadDir(os.tmpdir(), info.version, appIdentity());
  try {
    return await prepareMacUpdateIn(workDir, info, context, appPath, report, requested);
  } catch (error) {
    // #5430: a failed download, unzip or signature check leaves nothing behind.
    removeUpdateDownloadDir(workDir, os.tmpdir());
    throw error;
  }
}

async function prepareMacUpdateIn(workDir: string, info: UpdateInfo, context: vscode.ExtensionContext, appPath: string, report: (message: string) => void, requested: boolean): Promise<PreparedMac> {
  const zipPath = path.join(workDir, "update.zip");

  report("다운로드 중…");
  await downloadVerifiedUpdate(info, zipPath);

  report("압축 풀기…");
  cp.execSync(`unzip -q ${shellQuote(zipPath)} -d ${shellQuote(workDir)}`);

  // The zip contains a top-level "HypeProof Studio.app" — find it.
  const candidates = fs.readdirSync(workDir).map((n) => path.join(workDir, n));
  const newAppPath = candidates.find((c) => c.endsWith(".app") && fs.statSync(c).isDirectory());
  if (!newAppPath) {
    throw new Error("zip 안에서 .app 번들을 찾지 못했어요.");
  }

  report("앱 서명과 보안 확인 중…");
  try {
    // Use OS tools at fixed paths. The candidate cannot choose its team or a
    // verification executable. Do not require Xcode/CLT on a learner's Mac.
    cp.execFileSync("/bin/bash", ["-c", `${renderMacUpdateVerification()}\nverify_signed_update "$1"`, "hps-update-verification", newAppPath], {
      timeout: 60_000, encoding: "utf8", env: installerEnv(process.env),
    });
  } catch {
    throw new Error("새 앱의 서명 또는 Apple 보안 확인에 실패했어요. 현재 앱은 그대로 유지됩니다.");
  }

  report("설치 스크립트 준비…");

  // Write installer.sh + log path
  const supportDir = path.join(os.homedir(), "Library", "Application Support", "HypeProof-Studio");
  fs.mkdirSync(supportDir, { recursive: true });
  const installerPath = path.join(supportDir, `installer-${info.version}.sh`);
  const logDir = path.join(os.homedir(), "Library", "Logs", "HypeProofStudio");
  fs.mkdirSync(logDir, { recursive: true });
  const logPath = path.join(logDir, `update-${info.version}.log`);

  const currentVersion = currentBundleVersion(appPath);
  const scriptInput = { newAppPath, oldAppPath: appPath, expectedBundleId: MAC_UPDATE_BUNDLE_ID,
    newVersion: info.version, oldVersion: currentVersion, logPath, cleanupDir: cleanupDirFor(workDir) };
  fs.writeFileSync(installerPath, renderInstallerScript(scriptInput), { mode: 0o755 });
  const quitInstaller = path.join(workDir, "install-on-quit.sh");
  fs.writeFileSync(quitInstaller, renderInstallerScript({ ...scriptInput, relaunch: false }), { mode: 0o700 });
  const idleInstaller = path.join(workDir, "install-when-idle.sh");
  fs.writeFileSync(idleInstaller, renderInstallerScript({ ...scriptInput, relaunch: "background" }), { mode: 0o700 });
  const stageId = stagedUpdate(context).stage("darwin", quitInstaller, [newAppPath], info.version, idleInstaller, requested);
  return { stageId, installerPath, logPath, currentVersion };
}

async function runUpdateMac(info: UpdateInfo, deps: UpdateRunnerDeps): Promise<void> {
  // 1. Locate the running .app. If we're in dev (Extension Development Host),
  // there's no /Applications path to replace; bail with a friendly toast.
  const appPath = detectAppBundle(process.execPath);
  if (!appPath) {
    vscode.window.showInformationMessage(
      "현재 실행 중인 앱이 .app 번들이 아니에요. 개발 환경이라면 자동 업데이트는 동작하지 않습니다.",
    );
    return;
  }

  // 2. Disk space check (pure predicate in updateCheckerHelpers.hasFreeDisk)
  const free = freeDiskBytes();
  if (free !== null && !hasFreeDisk(free, MIN_FREE_DISK_BYTES)) {
    vscode.window.showWarningMessage(
      `업데이트하려면 1 GB 이상 여유공간이 필요해요. 현재 ${(free / 1e9).toFixed(1)} GB 남음.`,
    );
    return;
  }

  // 3. Download + extract with progress notification
  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: `HypeProof Studio v${info.version} 다운로드 중…`,
      cancellable: false,
    },
    async (progress) => {
      const { stageId, installerPath, logPath, currentVersion } =
        await prepareMacUpdate(info, deps.context, appPath, message => progress.report({ message }), true);

      // 5. Confirmation modal — give the user a clear "this will restart Studio"
      // moment so the auto-quit isn't surprising.
      const choice = await vscode.window.showInformationMessage(
        `v${info.version} 설치 준비 완료. 지금 재시작하면 업데이트가 적용됩니다.`,
        { modal: true, detail: `현재 ${currentVersion} → 새 버전 ${info.version}\n작업 중인 내용이 있다면 먼저 저장해주세요.` },
        "재시작하고 업데이트",
        "나중에",
      );
      if (choice !== "재시작하고 업데이트" || deps.canInstall?.() === false) {
        vscode.window.showInformationMessage(
          "업데이트를 준비했어요. 대답이나 수업이 진행 중이 아닐 때 Studio를 끝내면 설치해요.",
        );
        return;
      }

      // 6. Spawn the installer detached + tell Studio to quit. Using
      // `setsid bash -c` would be ideal but macOS bash doesn't have setsid;
      // `nohup ... & disown` inside a wrapper achieves the same.
      //
      // The wrapper sleeps 2s to give Studio time to fully exit (otherwise
      // the installer's pgrep loop falls back to its own 10s wait, but
      // shaving that here makes the user experience tighter).
      //
      // spawn(detached:true, stdio:'ignore', unref) is the canonical Node
      // pattern for "survive my exit". exec() doesn't support detached;
      // child must inherit nothing from our process to safely outlive us.
      const wrapper = `(sleep 2; bash ${shellQuote(installerPath)}) >${shellQuote(logPath + ".detach")} 2>&1`;
      let gone = false;
      const scheduled = await stagedUpdate(deps.context).handoff(async () => {
        if (deps.canInstall?.() === false) return undefined;
        // REQ-I23: taken back or replaced while the question was open. Its files may be gone, so Studio must not quit.
        if (!stagedUpdate(deps.context).clear(stageId)) { gone = true; return undefined; }
        const child = cp.spawn("/bin/bash", ["-c", wrapper], {
          detached: true,
          stdio: "ignore",
          // #3210: never hand the extension host's ELECTRON_RUN_AS_NODE/VSCODE_* to the relaunch.
          env: installerEnv(process.env),
        });
        await waitForSpawn(child);
        child.unref();
        return child.pid!;
      });
      if (scheduled !== "started") {
        // Refused: no installer was launched, so Studio must not quit. The prepared
        // update stays staged for the next eligible quit.
        vscode.window.showInformationMessage(refusedRestartNotice(gone ? "gone" : scheduled));
        return;
      }
      deps.onUpdateScheduled?.();

      // 7. Quit Studio so the installer can replace the .app
      // 700ms delay so the toast renders + the user sees the modal close
      setTimeout(() => {
        vscode.commands.executeCommand("workbench.action.quit");
      }, 700);
    },
  );
}

/**
 * The app's main executable base name (Get-Process -Name form, no ".exe"), used
 * by the update wrapper to wait for the app to fully exit. On an installed
 * build the app root folder is named after the product (VSCodium/VS Code
 * convention), and the main exe shares that name — so
 * `<root>\HypeProof Studio.exe` → process name "HypeProof Studio". __dirname is
 * `<root>\resources\app\extensions\hypeproof-chat\dist`, i.e. five levels deep.
 */
function windowsAppProcessName(): string {
  try {
    const root = path.resolve(__dirname, "..", "..", "..", "..", "..");
    const base = path.basename(root);
    const lower = base.toLowerCase();
    if (base && lower !== "resources" && lower !== "app" && lower !== "dist") {
      return base;
    }
  } catch { /* fall through to the product default */ }
  return "HypeProof Studio";
}

/**
 * The installed app's main executable, for the wrapper's "installer could not start" recovery.
 * The running host's own exe when it is the app (the extension host is a child of it), otherwise
 * `<install root>/<product>.exe`. The wrapper checks the path exists before using it.
 */
function windowsAppExePath(): string {
  const name = windowsAppProcessName();
  if (path.basename(process.execPath).toLowerCase() === `${name}.exe`.toLowerCase()) return process.execPath;
  return path.join(path.resolve(__dirname, "..", "..", "..", "..", ".."), `${name}.exe`);
}

/** Where wrappers append "update failed" / "relaunched" records (kept across staged folders). */
function windowsUpdateFailureLog(): string {
  return path.join(os.tmpdir(), "hps-update-failure.log");
}

/**
 * Windows update path (#447). Unlike macOS — where we unzip a .app and swap it
 * ourselves — Windows delegates the swap to the Inno Setup installer .exe that
 * `checkForUpdates` already matched. This mirrors VS Code's own win32 updater:
 * run it `/silent /mergetasks=runcode`.
 *
 * Sequencing (relaunch-race fix): we quit BEFORE the installer runs. The
 * extension host dies with the app, so we can't quit-then-install inline —
 * instead we spawn a detached PowerShell wrapper that waits for the app to
 * fully exit, THEN runs the installer, THEN lets `/mergetasks=runcode` relaunch
 * cleanly. Running the installer while the old instance is still releasing its
 * single-instance lock made the relaunched process hand off to the dying old
 * one and exit (updated, but didn't relaunch).
 */
/**
 * Download, verify and stage a Windows update: the quit wrapper (Setup without relaunch)
 * and the idle wrapper (#3411, Setup relaunches Studio). No UI.
 */
async function prepareWindowsUpdate(info: UpdateInfo, context: vscode.ExtensionContext, report: (message: string) => void, requested = false): Promise<{ stageId: string; workDir: string; exePath: string }> {
  const workDir = createUpdateDownloadDir(os.tmpdir(), info.version, appIdentity());
  try {
    return await prepareWindowsUpdateIn(workDir, info, context, report, requested);
  } catch (error) {
    // #5430: a failed download or write leaves nothing behind.
    removeUpdateDownloadDir(workDir, os.tmpdir());
    throw error;
  }
}

async function prepareWindowsUpdateIn(workDir: string, info: UpdateInfo, context: vscode.ExtensionContext, report: (message: string) => void, requested: boolean): Promise<{ stageId: string; workDir: string; exePath: string }> {
  // Preserve the installer's own name (…UserSetup-x64-<ver>.exe) so it's recognizable if the
  // user runs it manually. It comes from the release asset's name: downloadUrl is the REST
  // asset URL (…/assets/<id>), whose basename is a number and has no ".exe" (v2026.1109.0+).
  const installerName = windowsInstallerFileName(info);
  const exePath = path.join(workDir, installerName);

  report("다운로드 중…");
  await downloadVerifiedUpdate(info, exePath);

  const quitInstaller = path.join(workDir, "install-on-quit.ps1");
  fs.writeFileSync(quitInstaller, renderWindowsUpdateWrapper({
    appProcessName: windowsAppProcessName(), installerPath: exePath,
    appExePath: windowsAppExePath(), failureLogPath: windowsUpdateFailureLog(),
    installerArgs: ["/silent", "/norestart", "/mergetasks=!runcode", `/LOG="${path.join(workDir, "update.log")}"`],
    cleanupDir: cleanupDirFor(workDir),
  }), "utf8");
  const idleInstaller = path.join(workDir, "install-when-idle.ps1");
  fs.writeFileSync(idleInstaller, renderWindowsUpdateWrapper({
    appProcessName: windowsAppProcessName(), installerPath: exePath,
    appExePath: windowsAppExePath(), failureLogPath: windowsUpdateFailureLog(),
    installerArgs: ["/silent", "/mergetasks=runcode", `/LOG="${path.join(workDir, "update-idle.log")}"`],
    cleanupDir: cleanupDirFor(workDir),
  }), "utf8");
  const stageId = stagedUpdate(context).stage("win32", quitInstaller, [exePath], info.version, idleInstaller, requested);
  return { stageId, workDir, exePath };
}

async function runUpdateWindows(info: UpdateInfo, deps: UpdateRunnerDeps): Promise<void> {
  // 1. Disk space check (same predicate as macOS).
  const free = freeDiskBytes();
  if (free !== null && !hasFreeDisk(free, MIN_FREE_DISK_BYTES)) {
    vscode.window.showWarningMessage(
      `업데이트하려면 1 GB 이상 여유공간이 필요해요. 현재 ${(free / 1e9).toFixed(1)} GB 남음.`,
    );
    return;
  }

  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: `HypeProof Studio v${info.version} 다운로드 중…`,
      cancellable: false,
    },
    async (progress) => {
      const { stageId, workDir, exePath } = await prepareWindowsUpdate(info, deps.context, message => progress.report({ message }), true);
      // 2. Confirmation modal — the installer will close Studio, so warn first.
      const currentVersion = currentBundleVersion();
      const choice = await vscode.window.showInformationMessage(
        `v${info.version} 설치 준비 완료. 지금 재시작하면 업데이트가 적용됩니다.`,
        {
          modal: true,
          detail: `현재 ${currentVersion} → 새 버전 ${info.version}\n설치 관리자가 실행되며 Studio가 잠시 종료됩니다. 작업 중인 내용이 있다면 먼저 저장해주세요.`,
        },
        "재시작하고 업데이트",
        "나중에",
      );
      if (choice !== "재시작하고 업데이트" || deps.canInstall?.() === false) {
        vscode.window.showInformationMessage(
          "업데이트를 준비했어요. 대답이나 수업이 진행 중이 아닐 때 Studio를 끝내면 설치해요.",
        );
        return;
      }

      // 3. Write a detached wrapper that waits for THIS app to fully exit, then
      // runs the installer. Installer flags mirror VS Code's win32 updater:
      // `/silent` = progress bar only (no wizard), `/mergetasks=runcode` =
      // relaunch after install, `/LOG` = a trace for failed-update reports.
      // Quitting before the install (rather than racing it) is what makes the
      // post-install relaunch reliable — see the function-level comment.
      const logPath = path.join(os.tmpdir(), `hps-update-${info.version}.log`);
      const wrapperPath = path.join(workDir, "run-installer.ps1");
      let gone = false;
      const scheduled = await stagedUpdate(deps.context).handoff(async () => {
        if (deps.canInstall?.() === false) return undefined;
        // REQ-I23: taken back or replaced while the question was open. Its folder may be gone, so nothing is written there.
        if (stagedUpdate(deps.context).waiting()?.id !== stageId) { gone = true; return undefined; }
        // utf8 verbatim — renderWindowsUpdateWrapper already prefixes the UTF-8
        // BOM that Windows PowerShell 5.1 needs to read the baked-in installer
        // path as UTF-8 instead of CP949. Without it every Korean-username
        // machine (%TEMP% = C:\Users\<한글>\…) got a mojibake path, the installer
        // never ran, and the quit below left Studio closed and un-updated.
        // Do not re-encode or strip the leading \uFEFF here.
        fs.writeFileSync(
          wrapperPath,
          renderWindowsUpdateWrapper({
            appProcessName: windowsAppProcessName(),
            installerPath: exePath,
            appExePath: windowsAppExePath(),
            failureLogPath: windowsUpdateFailureLog(),
            installerArgs: ["/silent", "/mergetasks=runcode", `/LOG="${logPath}"`],
            cleanupDir: cleanupDirFor(workDir),
          }),
          "utf8",
        );
        if (!stagedUpdate(deps.context).clear(stageId)) { gone = true; return undefined; }
        const child = cp.spawn(
          "powershell.exe",
          ["-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", wrapperPath],
          { detached: true, stdio: "ignore", env: installerEnv(process.env) },
        );
        await waitForSpawn(child);
        child.unref();
        return child.pid!;
      });
      if (scheduled !== "started") {
        // Refused: no installer was launched, so Studio must not quit. The prepared
        // update stays staged for the next eligible quit.
        vscode.window.showInformationMessage(refusedRestartNotice(gone ? "gone" : scheduled));
        return;
      }
      deps.onUpdateScheduled?.();

      // 4. Quit Studio. The wrapper is already waiting for this exit; once the
      // app is gone it runs the installer (400ms so the modal closes first).
      setTimeout(() => {
        vscode.commands.executeCommand("workbench.action.quit");
      }, 400);
    },
  );
}

/**
 * Read the bundled extension's version (== Studio's effective version for our
 * purposes; we cut Studio + extension in lockstep).
 */
export function currentBundleVersion(appPath?: string): string {
  // When no explicit path is given, resolve the running .app bundle so the
  // update *check* reads the same stamped on-disk package.json as the install
  // path (runUpdate already passes detectAppBundle(process.execPath)). Without
  // this, the no-arg callers (checkForUpdates / installUpdate /
  // scheduleUpdateChecks in extension.ts) fall through to the esbuild-inlined
  // require("../package.json") below — frozen at build time to the un-stamped
  // source version (e.g. 0.1.5) — so the updater perpetually offers the
  // version that is already installed and loops forever (#249; residual of
  // #213 Gap #3 / #206).
  const resolved = appPath ?? detectAppBundle(process.execPath) ?? undefined;
  // Prefer the bundled extension's package.json — it's part of the .app
  // we're trying to replace, so it's authoritative for "what's running".
  try {
    const candidate = resolved
      ? path.join(resolved, "Contents", "Resources", "app", "extensions", "hypeproof-chat", "package.json")
      : null;
    if (candidate && fs.existsSync(candidate)) {
      const pkg = JSON.parse(fs.readFileSync(candidate, "utf8")) as { version?: string };
      if (typeof pkg.version === "string") return pkg.version;
    }
  } catch { /* fallthrough */ }
  // Windows/Linux (no .app bundle): read the extension's OWN on-disk
  // package.json relative to the running dist/extension.js. `__dirname` is
  // <installRoot>/resources/app/extensions/hypeproof-chat/dist, so
  // `../package.json` is the BUILD-STAMPED manifest — the authoritative running
  // version. This must precede the require() fallback below: esbuild inlines
  // `require("../package.json")` at build time to the un-stamped SOURCE version
  // (e.g. 0.1.5), which on Windows made the updater compare against the wrong
  // version and misfire (#447 / same class as #249). Reading via fs at runtime
  // gets the real stamped value.
  try {
    const onDisk = path.join(__dirname, "..", "package.json");
    if (fs.existsSync(onDisk)) {
      const pkg = JSON.parse(fs.readFileSync(onDisk, "utf8")) as { version?: string };
      if (typeof pkg.version === "string") return pkg.version;
    }
  } catch { /* fallthrough */ }
  // Dev/Extension Development Host fallback (esbuild-inlined source version).
  try {
    const ourPkg = require("../package.json") as { version?: string };
    if (typeof ourPkg.version === "string") return ourPkg.version;
  } catch { /* ignore */ }
  return "0.0.0";
}

function waitForSpawn(child: cp.ChildProcess): Promise<void> {
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("spawn", resolve);
  });
}

function shellQuote(s: string): string {
  return `'${s.replace(/'/g, "'\\''")}'`;
}

// ---------------------------------------------------------------------------
// Scheduler — wires checkForUpdates into the extension lifecycle.

export interface SchedulerDeps {
  context: vscode.ExtensionContext;
  /** Push update info to the webview (so it can render a banner). null clears it. */
  pushUpdateBanner: (info: UpdateInfo | null) => void;
  currentVersion: string;
  /** #3411: stage found updates silently. Absent or false keeps the banner flow. */
  autoUpdate?: () => boolean;
  /** CGP-SHELL-R-001: a class seat downloads nothing; the banner shows the held line. CGP-SHELL-R-003: gets the found release, so a cohort freeze can hold it unless it is security-critical. */
  classHeld?: (info?: UpdateInfo) => boolean;
  /** Test seams; default to the real staging. */
  stagedVersion?: () => string | null;
  stage?: (info: UpdateInfo) => Promise<boolean>;
}

export function scheduleUpdateChecks(deps: SchedulerDeps): vscode.Disposable {
  let timer: NodeJS.Timeout | null = null;
  let retry: NodeJS.Timeout | null = null;
  let retries = 0;
  let disposed = false;

  const run = async () => {
    if (disposed) return;
    let info: UpdateInfo;
    try {
      info = await checkForUpdates(deps.currentVersion, {
        publicUpdates: publicUpdatesEnabled(),
        refusal: mirrorRefusalStore(deps.context.globalState),
      });
    } catch (error) {
      console.warn(`[hypeproof-chat/update] check failed: ${(error as Error).message}`);
      // No release access is permanent, not transient: say once per app
      // version where new builds come from instead of failing silently
      // (REQ-I14). Transient failures stay silent (REQ-I11), and so does a
      // rate-limited anonymous public check (D19): the next 24h check retries.
      // In a class it waits: the popup lay over the line a child was writing in. The version is not marked as told.
      if (!disposed && isUpdateAccessError(error)) { if (deps.classHeld?.() !== true) await noticeHomepageUpdateOnce(deps); }
      else if (!disposed && !retry && !isUpdateDeferredError(error) && retries < MAX_RETRIES_PER_CYCLE) {
        retries++;
        retry = setTimeout(() => { retry = null; void run(); }, RETRY_AFTER_FAILURE_MS);
      }
      return; // A failed check must not erase a previously confirmed update.
    }
    retries = 0;
    if (disposed) return;
    try { await dropWithdrawnUpdate(deps.context, info); } catch (error) { console.warn(`[hypeproof-chat/update] waiting update not checked: ${(error as Error).message}`); }
    if (disposed) return;
    if (!info.available) {
      deps.pushUpdateBanner(null);
      return;
    }
    // #3411: with auto-update on, a found release is downloaded and staged with no prompt;
    // the banner stays the fallback (auto off, class seat, or a failed/impossible staging).
    if (deps.autoUpdate?.() === true) {
      const classHeld = deps.classHeld?.(info) === true;
      let stagedVersion: string | null = null;
      try { stagedVersion = (deps.stagedVersion ?? (() => stagedUpdate(deps.context).stagedVersion()))(); } catch { stagedVersion = null; }
      if (stagedVersion === info.version && !classHeld) { deps.pushUpdateBanner(null); return; }
      if (shouldStageInBackground({ autoUpdate: true, classHeld, available: info.available, version: info.version, stagedVersion })) {
        try {
          if (await (deps.stage ?? (i => stageUpdateInBackground(i, deps.context)))(info)) {
            if (!disposed) deps.pushUpdateBanner(null);
            return;
          }
        } catch (error) {
          console.warn(`[hypeproof-chat/update] background staging failed: ${(error as Error).message}`);
        }
        if (disposed) return;
      }
    }
    const dismissals = deps.context.globalState.get<Record<string, number>>(DISMISSAL_KEY, {});
    const now = Math.floor(Date.now() / 1000);
    if (shouldShowBanner(info, dismissals, now)) {
      deps.pushUpdateBanner(info);
    } else {
      deps.pushUpdateBanner(null);
    }
  };

  // Fire once after a short delay so activation isn't blocked on a network round-trip.
  timer = setTimeout(() => {
    void run();
    // Then repeat every 4 h (#3411).
    timer = setInterval(() => { retries = 0; void run(); }, CHECK_INTERVAL_MS);
  }, INITIAL_DELAY_MS);

  return {
    dispose() {
      disposed = true;
      if (timer) clearTimeout(timer);
      if (retry) clearTimeout(retry);
      timer = null; retry = null;
    },
  };
}

async function noticeHomepageUpdateOnce(deps: SchedulerDeps): Promise<void> {
  const last = deps.context.globalState.get<string>(UPDATE_ACCESS_NOTICE_KEY);
  if (!shouldShowAccessNotice(last, deps.currentVersion)) return;
  await deps.context.globalState.update(UPDATE_ACCESS_NOTICE_KEY, deps.currentVersion);
  // Non-modal and not awaited: a passive line, never a blocking dialog.
  void offerHomepage(UPDATE_ACCESS_PASSIVE_COPY);
}

async function offerHomepage(text: string): Promise<void> {
  const choice = await vscode.window.showInformationMessage(text, UPDATE_OPEN_HOMEPAGE_LABEL);
  if (choice === UPDATE_OPEN_HOMEPAGE_LABEL) {
    await vscode.env.openExternal(vscode.Uri.parse(UPDATE_DOWNLOAD_URL));
  }
}

/**
 * Copy for a failed manual check (command palette). Without release access the
 * answer is the homepage download — no developer instruction and no "try again
 * later" (REQ-I14). Other failures keep the retry copy.
 */
export async function reportManualUpdateCheckFailure(error: unknown): Promise<void> {
  if (isUpdateAccessError(error)) {
    await offerHomepage(UPDATE_ACCESS_MANUAL_COPY);
    return;
  }
  // D19: the anonymous public check is rate limited. Calm info line, no warning.
  if (isUpdateDeferredError(error)) {
    await vscode.window.showInformationMessage(UPDATE_DEFERRED_MANUAL_COPY);
    return;
  }
  await vscode.window.showWarningMessage(
    `업데이트를 확인하지 못했습니다. 잠시 후 다시 시도해주세요. ${(error as Error)?.message ?? ""}`,
  );
}

/**
 * Copy for a failed install (banner button). A re-check without release access, or a
 * rate-limited anonymous re-check, gets the same calm copy as a manual check instead
 * of an error that appends the internal English detail. Other failures keep the
 * error line: the update did not complete and the app keeps running.
 */
export async function reportInstallUpdateFailure(error: unknown): Promise<void> {
  if (isUpdateAccessError(error) || isUpdateDeferredError(error)) {
    await reportManualUpdateCheckFailure(error);
    return;
  }
  noteAppProblem({ step: 'update', code: 'update_install_failed' });
  await vscode.window.showErrorMessage(
    `업데이트를 완료하지 못했습니다. 현재 앱은 종료하지 않습니다. ${(error as Error)?.message ?? ""}`,
  );
}

export async function dismissVersion(
  context: vscode.ExtensionContext,
  version: string,
): Promise<void> {
  const dismissals = context.globalState.get<Record<string, number>>(DISMISSAL_KEY, {});
  dismissals[version] = Math.floor(Date.now() / 1000);
  await context.globalState.update(DISMISSAL_KEY, dismissals);
}

// Re-export for callers that just want to read state
export { compareVersions } from "./updateCheckerHelpers";
