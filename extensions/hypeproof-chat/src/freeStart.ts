/**
 * Free start (SPEC iteration 4 §2; TUX-SP-14/15/16, US-19). Pure: no VS Code API, no DOM.
 *
 * A newcomer opens Studio and starts right away: one age question, then one unauthenticated
 * `POST /v1/free/claim` with a per-install id, then the ordinary entry path (`connectCourse` →
 * `beginCourse`) with the participant token the Service issued. The host owns every secret: the
 * install id and the issued token never reach a webview, a log line or a funnel event.
 *
 * Inert unless the Service advertises it (`freeStartAdvertised` in trialOffer.ts). The local
 * kill switch `hypeproofChat.freeStart: "off"` forces today's start page.
 */
import { FREE_CLAIM_PATH } from "./trialOffer.ts";
import { FREE_EXPIRED_SERVICE, FREE_REFILL_ENDED, freeRefillPending } from "./passPurchase.ts";

/** SecretStorage key for the install id (globalState fallback under the same key). */
export const INSTALL_ID_KEY = "hypeproofChat.installId.v1";
/** globalState key for the age answer. Never sent anywhere except as `age_ok` on the claim. */
export const AGE_KEY = "hypeproofChat.freeStart.age.v1";
/** globalState key for "the person paying is 19 or older" on a free seat (§2.5). */

export type AgeAnswer = "14+" | "under14";
export const isAgeAnswer = (v: unknown): v is AgeAnswer => v === "14+" || v === "under14";

/** Learner-facing copy (합니다체, the start page's register). Never 체험, never 수업. */
export const FREE_START_COPY = {
  ageQuestion: "만 14세 이상인가요?",
  ageYes: "네, 만 14세 이상입니다",
  ageNo: "아니요, 만 14세 미만입니다",
  readyTitle: "바로 시작할 수 있습니다",
  readyBody: "로그인 없이 바로 시작합니다.",
  footer: "만든 파일과 대화는 이 컴퓨터에 남습니다.",
  start: "바로 시작하기",
  preparing: "작업 공간을 준비하고 있습니다.",
  codeLink: "참여 코드가 있어요",
  codeLabel: "참여 코드",
  codeFooter: "강사나 운영자에게 받은 코드를 붙여 넣으세요.",
  network: "연결하지 못했습니다. 인터넷 연결을 확인한 뒤 다시 눌러 주세요.",
  update: "업데이트 확인",
  dailyCapStart: "오늘 준비한 무료 사용량이 모두 소진되었습니다. 밤 12시(한국 시간) 이후에 다시 시작할 수 있습니다.",
  dailyCapTitle: "밤 12시 이후에 시작할 수 있습니다",
  // CONV-FIRST10-R-004 — an operator pause has no known end, so the title names no time and the
  // body says the install stays and when to come back (reopening Studio reads the offer again).
  pausedTitle: "나중에 시작할 수 있습니다",
  pausedStart: "지금은 무료 사용을 잠시 멈췄습니다. Studio는 그대로 두고, 나중에 다시 열면 바로 시작할 수 있습니다.",
  under14Title: "보호자와 함께 시작해 주세요",
  under14Body: "만 14세 미만은 보호자의 동의가 있어야 사용할 수 있습니다. 지금은 앱에서 보호자 동의를 받을 수 없어 여기서 시작할 수 없습니다.",
  under14Class: "수업에서 왔나요? 수업 코드를 넣어 주세요.",
  under14NoCode: "코드가 없으면 여기로 데려온 어른에게 물어보세요.",
  under14Again: "나이를 잘못 눌렀어요",
  // REQ-STUDIO-STROKE-ICONS: the "opens elsewhere" arrow is the start page's external icon, not a ↗ in the copy.
  guardianLink: "보호자 안내 보기",
  // REQ-STUDIO-MAS-FREE-START — the store build asks for the folder first (App Sandbox).
  pickFolder: "시작하면 작업을 저장할 폴더를 먼저 골라요.",
  pickFolderLabel: "이 폴더에서 시작",
  endedTitle: "무료 사용이 끝났습니다",
  endedExpired: "무료 사용 시간이 끝났습니다. 만든 파일은 작업 폴더에 그대로 있습니다.",
} as const;

/** Refusal sentences the Service sends (SPEC §1.2). Used only when its answer carries no readable sentence. */
export const FREE_CLAIM_REFUSALS: Record<string, string> = {
  invalid_body: "요청을 처리하지 못했습니다. Studio를 다시 열어 주세요.",
  under_14: "만 14세 미만은 보호자의 동의가 있어야 사용할 수 있습니다. 지금은 앱에서 보호자 동의를 받을 수 없어 여기서 시작할 수 없습니다. 보호자와 함께 안내 페이지를 확인해 주세요.",
  allowance_revoked: "이 컴퓨터의 무료 사용량은 더 이상 쓸 수 없습니다. 이어서 쓰려면 참여 코드나 내 계정을 확인해 주세요.",
  app_too_old: "이 Studio는 바로 시작하기를 지원하지 않는 버전입니다. 최신 Studio로 업데이트한 뒤 다시 열어 주세요.",
  network_limit: "이 네트워크에서 오늘 시작할 수 있는 횟수를 모두 사용했습니다. 내일 다시 시도하거나, 참여 코드나 내 계정으로 시작해 주세요.",
  rate_limited: "요청이 많아 잠시 기다려야 합니다. 1분 뒤 다시 시도해 주세요.",
  claim_busy: "이전 요청을 마무리하고 있습니다. 잠시 뒤 다시 시도해 주세요.",
  daily_cap_reached: "오늘 준비한 무료 사용량이 모두 소진되었습니다. 밤 12시(한국 시간) 이후에 다시 시작할 수 있습니다. 참여 코드가 있거나 내 계정에 받은 이용 권한이 있다면 지금 바로 시작할 수 있습니다.",
  paused: "지금은 무료 사용을 잠시 멈췄습니다. 잠시 뒤 다시 시도해 주세요.",
  free_start_unavailable: "지금은 바로 시작하기를 쓸 수 없습니다. 잠시 뒤 다시 시도해 주세요.",
};
const UNKNOWN_REFUSAL = FREE_CLAIM_REFUSALS.free_start_unavailable!;

/**
 * REQ-STUDIO-MAS-FREE-START — the store build takes no code, pass or invitation, so a refusal there
 * never sends the person to one. Every other refusal keeps the Service's sentence.
 */
const MAS_CLAIM_REFUSALS: Record<string, string> = {
  daily_cap_reached: FREE_START_COPY.dailyCapStart,
  allowance_revoked: "이 컴퓨터의 무료 사용량은 더 이상 쓸 수 없습니다.",
  network_limit: "이 네트워크에서 오늘 시작할 수 있는 횟수를 모두 사용했습니다. 내일 다시 시도해 주세요.",
  invite_required: "지금은 새로 시작할 수 없습니다. 앱은 그대로 두고, 나중에 다시 열어 주세요.",
};
export const masClaimRefusal = (code: string, message: string): string =>
  Object.prototype.hasOwnProperty.call(MAS_CLAIM_REFUSALS, code) ? MAS_CLAIM_REFUSALS[code]! : message;

/**
 * TUX-SP-16 — the calm notice the first-run card draws instead of the age question or the Primary,
 * or null when the card is not in a calm state. A drained day comes from the offer
 * (`unavailable: "daily_cap"`) or a claim refusal (`daily_cap_reached`, the Service sentence as given).
 * An operator pause (`unavailable: "paused"` or refusal `paused`) always uses the local sentence: the
 * Service's claim sentence asks for a retry, and the paused card's promise (the install stays, come
 * back later) is Studio's to make. A calm refusal outranks the offer.
 */
export interface FreeCalmNotice { kind: "daily_cap" | "paused"; title: string; body: string }
export function freeCalmNotice(free: { unavailable?: "daily_cap" | "paused"; refusal?: { code: string; message: string } } | undefined): FreeCalmNotice | null {
  if (!free) return null;
  const code = free.refusal?.code;
  if (code === "paused") return { kind: "paused", title: FREE_START_COPY.pausedTitle, body: FREE_START_COPY.pausedStart };
  if (code === "daily_cap_reached") return { kind: "daily_cap", title: FREE_START_COPY.dailyCapTitle, body: free.refusal!.message };
  if (free.unavailable === "daily_cap") return { kind: "daily_cap", title: FREE_START_COPY.dailyCapTitle, body: FREE_START_COPY.dailyCapStart };
  if (free.unavailable === "paused") return { kind: "paused", title: FREE_START_COPY.pausedTitle, body: FREE_START_COPY.pausedStart };
  return null;
}

/** What the start page shows for a refusal. `code` steers layout only; `message` is shown as given. */
export interface FreeClaimRefusal { code: string; message: string; resumesAt?: string }
/**
 * `refilled` and `refillsAt` (REQ-STUDIO-FREE-DAILY-REFILL) are additive: a Service before the daily
 * refill sends neither. `refilled` marks a new KST day's seat for an install that already had one.
 */
export type FreeClaimResult =
  | { ok: true; outcome: "granted" | "reused"; code: string; profile: string; expiresAt?: number; refilled?: boolean; refillsAt?: number }
  | ({ ok: false; status: number } & FreeClaimRefusal);

const INSTALL_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const isInstallId = (v: unknown): v is string => typeof v === "string" && INSTALL_ID_RE.test(v);
/** Same bound as the Service (`APP_VERSION_RE` in lib/free-start.ts). Releases are calendar versions (`2026.1017.0`). */
const VERSION_RE = /^(\d{1,4})\.(\d{1,4})\.(\d{1,5})(?:-([0-9A-Za-z.]{1,16}))?$/;

/** Semver order for `x.y.z[-pre]`: a prerelease sorts before its release. `null` when either is malformed. */
export function compareVersions(a: string, b: string): number | null {
  const x = VERSION_RE.exec(a), y = VERSION_RE.exec(b);
  if (!x || !y) return null;
  for (let i = 1; i <= 3; i++) { const d = Number(x[i]) - Number(y[i]); if (d) return Math.sign(d); }
  if (x[4] === y[4]) return 0;
  if (!x[4]) return 1;
  if (!y[4]) return -1;
  return x[4] < y[4] ? -1 : 1;
}

/** This build is below the Service's floor (known before any claim is made). */
export function belowFloor(appVersion: string, floor: string | undefined): boolean {
  if (!floor) return false;
  const c = compareVersions(appVersion, floor);
  return c !== null && c < 0;
}

/** The claim URL from the configured Service base (`…/v1`), like `trialEventsUrl`. */
export function freeClaimUrl(proxyUrl: string): string {
  return proxyUrl.replace(/\/+$/, "").replace(/\/v1$/, "") + FREE_CLAIM_PATH;
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** A sentence a person can read: Korean, bounded. Anything else is replaced by the local copy. */
const readable = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 400 && /[가-힣]/.test(v);

export function parseClaimRefusal(status: number, body: unknown): FreeClaimRefusal {
  const err = isRecord(body) && isRecord(body.error) ? body.error : null;
  const code = typeof err?.code === "string" && /^[a-z0-9_]{1,40}$/.test(err.code) ? err.code : status === 404 ? "free_start_unavailable" : "unknown";
  const message = readable(err?.message) ? err!.message as string : FREE_CLAIM_REFUSALS[code] ?? UNKNOWN_REFUSAL;
  const resumes = err?.resumes_at;
  return { code, message, ...(typeof resumes === "string" && !Number.isNaN(Date.parse(resumes)) ? { resumesAt: resumes } : {}) };
}

export function parseClaimSuccess(body: unknown): Extract<FreeClaimResult, { ok: true }> | null {
  if (!isRecord(body) || (body.outcome !== "granted" && body.outcome !== "reused")) return null;
  if (typeof body.code !== "string" || body.code.length < 20 || body.code.length > 4096) return null;
  if (typeof body.profile !== "string" || !body.profile) return null;
  const expiresAt = typeof body.expires_at === "number" && Number.isFinite(body.expires_at) ? body.expires_at : undefined;
  const refillsAt = typeof body.refills_at === "number" && Number.isFinite(body.refills_at) ? body.refills_at : undefined;
  return { ok: true, outcome: body.outcome, code: body.code, profile: body.profile, ...(expiresAt ? { expiresAt } : {}), ...(body.refilled === true ? { refilled: true } : {}), ...(refillsAt ? { refillsAt } : {}) };
}

/**
 * One claim. Never throws. A network failure is `{status: 0, code: "network"}` with the network
 * sentence; a malformed 200 is treated as `free_start_unavailable` (no token is invented).
 */
export async function claimFreeStart(args: { proxyUrl: string; installId: string; appVersion: string; ageOk: boolean; fetchImpl?: typeof fetch; timeoutMs?: number }): Promise<FreeClaimResult> {
  const f = args.fetchImpl ?? fetch;
  try {
    const r = await f(freeClaimUrl(args.proxyUrl), {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ install_id: args.installId, app_version: args.appVersion, age_ok: args.ageOk }),
      redirect: "error",
      signal: AbortSignal.timeout(args.timeoutMs ?? 20_000),
    });
    const body = await r.json().catch(() => null);
    if (r.status === 200) {
      const ok = parseClaimSuccess(body);
      return ok ?? { ok: false, status: 200, code: "free_start_unavailable", message: UNKNOWN_REFUSAL };
    }
    return { ok: false, status: r.status, ...parseClaimRefusal(r.status, body) };
  } catch {
    return { ok: false, status: 0, code: "network", message: FREE_START_COPY.network };
  }
}

/** The Lab guardian section the under-14 block links to. */
export const guardianUrl = (siteBase: string) => `${siteBase.replace(/\/+$/, "")}/studio#guardian`;

/**
 * The saved free seat ended and the Service refused its profile: 403 `trial_expired` carrying the
 * free sentence (Service free-seat-copy, SPEC iteration 4 §1.3). A code-issued trial's sentence and
 * a pass's sentence do not match, so their start pages are unchanged. A Service that serves the
 * ended profile (trial.state "expired") never reaches this: the profile card draws the end.
 */
export function freeSeatEnding(failure: { code?: string; serviceMessage?: string } | null | undefined): "expired" | undefined {
  return failure?.code === "trial_expired" && !!failure.serviceMessage && FREE_EXPIRED_SERVICE.test(failure.serviceMessage) ? "expired" : undefined;
}

/** The ended free card's body: the refill time while it is ahead, else the expiry sentence as before. */
export function freeEndedBody(refillsAt: unknown, now = Date.now()): string {
  return freeRefillPending(refillsAt, now) ? FREE_REFILL_ENDED : FREE_START_COPY.endedExpired;
}

/**
 * REQ-STUDIO-FREE-DAILY-REFILL (Jay 2026-10-29) — the free allowance is per install and refills at
 * 00:00 KST. Whether the saved free seat should claim again, from what the Service said about it:
 *
 * - `seat`: the served free seat's `trial` block (the caller has checked it is a free seat).
 * - `failure`: the profile was refused instead (403 `trial_expired` with the free sentence).
 *
 * "due" — the seat is spent or expired and `refills_at` is now or past: claim again (the Service
 * answers a new day's seat; a same-day claim is `reused`, so a wrong guess costs nothing).
 * "waiting" — spent or expired and `refills_at` is ahead: the end card says when.
 * null — still in use, or no `refills_at` (a Service before the daily refill): today's behaviour,
 * which never claims again. A bare `trial_expired` without `refills_at` is that older Service; claiming
 * on it would only return the same expired seat (`reused`).
 */
export type FreeRefill = { state: "due" | "waiting"; refillsAt: number };
export function freeSeatRefill(input: { seat?: unknown; failure?: { code?: string; serviceMessage?: string; refillsAt?: number } | null }, now = Date.now()): FreeRefill | null {
  const at = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
  const decide = (refillsAt: number): FreeRefill => ({ state: refillsAt <= now ? "due" : "waiting", refillsAt });
  if (isRecord(input.seat)) {
    const t = input.seat;
    const refillsAt = at(t.refills_at);
    if (refillsAt === null) return null;
    const limit = t.request_limit, used = t.requests_used;
    const end = typeof t.ends_at === "string" ? Date.parse(t.ends_at) : NaN;
    const ended = t.state === "exhausted" || t.state === "expired"
      || (!Number.isNaN(end) && end <= now)
      || (typeof limit === "number" && typeof used === "number" && limit > 0 && used >= limit);
    return ended ? decide(refillsAt) : null;
  }
  const refillsAt = at(input.failure?.refillsAt);
  return refillsAt !== null && freeSeatEnding(input.failure) ? decide(refillsAt) : null;
}
