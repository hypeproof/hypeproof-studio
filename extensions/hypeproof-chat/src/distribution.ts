/**
 * REQ-STUDIO-MAS-DISTRIBUTION — which distribution of the App this is. Pure: no VS Code API.
 *
 * `direct` is the downloadable app (Developer ID, self-update, agent SDK). `mas` is the Mac App
 * Store build. A Mac App Store build is stamped by `scripts/apply-product-overrides.sh` with
 * `HPS_DISTRIBUTION=mas`, which writes `"hpsDistribution": "mas"` into product.json. Every other
 * build leaves the key out, so it reads as `direct`, and nothing in this module changes `direct`.
 *
 * MAS v1 scope (decided 2026-12-11): proxy runtime only (no local agent, no shell, no SDK binary),
 * no self-update, no local CLI runners, no purchases, no unlock codes and no publish. Each gate
 * that reads `masDistribution()` is listed in `MAS_GATES`, and `test/mas-distribution.test.mjs`
 * checks the list under both distributions.
 */
import type { ResolvedProfile } from "./protocol";

export type Distribution = "direct" | "mas";

/** The product.json key the build stamps. */
export const PRODUCT_DISTRIBUTION_KEY = "hpsDistribution";

/** Context key set to true at activation on `mas`, for later manifest gates. Never set on `direct`. */
export const MAS_CONTEXT_KEY = "hypeproof-chat.masDistribution";

/**
 * product.json → distribution. A missing key, `null` or `"direct"` is `direct`. Any other value
 * fails closed to `mas`: a misspelled store stamp must not reopen the agent runtime.
 */
export function parseDistribution(product: unknown): Distribution {
  if (!product || typeof product !== "object") return "direct";
  const value = (product as Record<string, unknown>)[PRODUCT_DISTRIBUTION_KEY];
  if (value === undefined || value === null || value === "direct") return "direct";
  return "mas";
}

/**
 * Read `<appRoot>/product.json`. No app root (a test host) or an unreadable file is `direct`:
 * a store build always ships its product.json, so only development hosts reach that branch.
 */
export function readDistribution(appRoot: string | undefined, readFile: (file: string) => string): Distribution {
  if (!appRoot) return "direct";
  let raw: string;
  try { raw = readFile(appRoot.replace(/[\\/]+$/, "") + "/product.json"); } catch { return "direct"; }
  try { return parseDistribution(JSON.parse(raw)); } catch { return "direct"; }
}

let current: Distribution = "direct";

/** The host sets this once, first thing in activate. Tests set it directly. */
export function configureDistribution(value: Distribution): void {
  current = value === "mas" ? "mas" : "direct";
}

export function distribution(): Distribution {
  return current;
}

export function masDistribution(): boolean {
  return current === "mas";
}

/** Surfaces a MAS build refuses when they are reached anyway (palette, executeCommand, webview message). */
export type MasSurface = "update" | "store" | "purchase" | "code" | "publish" | "accountSeat";

/** Learner-facing copy (해요체). */
export const MAS_REFUSAL: Readonly<Record<MasSurface, string>> = {
  update: "App Store에서 받은 앱은 App Store에서 업데이트해요.",
  store: "App Store 버전에서는 스킬 스토어를 쓸 수 없어요.",
  purchase: "App Store 버전에서는 이용권을 구매하거나 활성화할 수 없어요.",
  code: "App Store 버전에서는 코드 대신 계정으로 로그인해요.",
  publish: "App Store 버전에서는 인터넷에 올리기를 쓸 수 없어요.",
  accountSeat: "App Store 버전에서는 나의 질문과 iPhone 연결을 쓸 수 없어요.",
};

/**
 * REQ-STUDIO-MAS-FREE-START — the store build names itself on every coach request. The Service
 * answers a free seat on the chat route only with this header: the direct build runs that seat on
 * the agent SDK. It is a statement, not a credential; the seat's own limits apply either way.
 */
export function distributionHeader(d: Distribution = current): Record<string, string> {
  return d === "mas" ? { "x-hps-distribution": "mas" } : {};
}

/** The refusal for `surface`, or null where the surface keeps today's behaviour (`direct`). */
export function masRefusal(surface: MasSurface, d: Distribution = current): string | null {
  return d === "mas" ? MAS_REFUSAL[surface] : null;
}

/**
 * Start-page webview messages a MAS build refuses. `connectCourse` is refused only from the
 * webview (a typed code); the host's own calls after a free claim do not
 * pass through this filter. Cancelling or hiding a legacy order stays reachable.
 */
const START_MESSAGE_SURFACE: Readonly<Record<string, MasSurface>> = {
  connectCourse: "code",
  openSkillStore: "store",
  purchaseReopen: "purchase",
  purchaseRetry: "purchase",
  accountActivate: "purchase",
  startUpdateInstall: "update",
  githubSignIn: "publish",
  continueFromGithub: "publish",
  openPersonalReflection: "accountSeat",
};

export function masStartMessageRefusal(type: unknown, d: Distribution = current): string | null {
  if (d !== "mas" || typeof type !== "string") return null;
  const surface = Object.prototype.hasOwnProperty.call(START_MESSAGE_SURFACE, type) ? START_MESSAGE_SURFACE[type] : undefined;
  return surface ? MAS_REFUSAL[surface] : null;
}

/**
 * The MAS posture applied to a served profile. Returns the same object on `direct`. Never mutates
 * its input. On `mas`: the coach runs on the proxy (a lesson's frozen runtime too), no SDK seed is
 * offered, and site publishing is closed, which hides every publish surface that reads the profile.
 */
export function applyDistributionPosture<T extends ResolvedProfile>(profile: T, d: Distribution = current): T {
  if (d !== "mas" || !profile || typeof profile !== "object") return profile;
  const selection = profile.model_selection;
  const out: T = {
    ...profile,
    coach_runtime: "proxy",
    publishing: { ...(profile.publishing ?? { strategy: "" }), enabled: false },
    ...(selection && selection.runtime !== "proxy" ? { model_selection: { ...selection, runtime: "proxy" as const } } : {}),
  };
  delete (out as { sdk_seed?: unknown }).sdk_seed;
  return out;
}

/** Inventory of every MAS gate, for the test and the requirement row. */
export const MAS_GATES = [
  "chatPanelHelpers.resolveCoachRuntime → proxy",
  "proxyClient.fetchProfileResult → applyDistributionPosture",
  "sdkCoachHelpers.resolveSdkBinary → unavailable (setting, HPS_SDK_BINARY, seeded, node_modules)",
  "sdkSeedHelpers.sdkSeedOnDemandEnabled → false; sdkSeedFetch.fetchSdkSeed → refused",
  "localRuntime.localRuntimeConfig / instructorLocalRuntime / releaseCliRuntime → closed",
  "devIssuerSeed.devIssuerSeedAllowed → false (no Dev instructor token seed)",
  "chatPanelProvider.openPersonalClaude → not opened",
  "updateChecker: autoUpdateEnabled false; checkForUpdates, runUpdate, stageUpdateInBackground, installStagedUpdate, applyStagedUpdateNow → refused",
  "extension.activate: no update scheduling or announce; update and publish commands refuse",
  "chatPanelProvider / PublishSession: curriculum publish messages, reads and writes refuse on MAS",
  "skillStorePanel commands → refused",
  "startPage: no purchase, store, GitHub, update or code entry in the state; webview messages refused",
  "AccountSession.activate / resolvePass: no activation, renewal or cached pass credentials",
  "startPage / passPurchase: no automatic grant entry, saved-order polling, claim or reissue; saved orders retained",
  "workPower.nativePowerCommand → none (no caffeinate child)",
  "나의 질문 and iPhone 연결 (they need an account seat): no start page or status bar entry, hidden in the palette, commands refuse",
  "startPage: no code link on the free start card",
  "aiConsent: every AI route refuses until the person agrees to the named providers",
  "startPage: accountDelete and aiConsentReview are answered; the direct build ignores them",
  "proxyClientHelpers.buildProxyHeaders → x-hps-distribution: mas on every coach request",
  "startPage.freeStartClaim: the person picks the work folder; no folder is made in the app container",
  "sdkRequiredHelpers: no seat requires the SDK; no sentence points at an installer outside the App Store",
  "studioDoctorHost: the agent SDK is not checked",
] as const;
