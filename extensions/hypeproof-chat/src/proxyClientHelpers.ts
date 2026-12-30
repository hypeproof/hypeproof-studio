import { responseEvidence } from "./activityAvailability.ts";
import { OBSERVATION_FORMAT_V2, CAPABILITY_MODEL_HEADER } from "./nativeObservationContract.ts";
import type { PassStatus } from "./protocol.ts";
import { distributionHeader } from "./distribution.ts";
import { FREE_EXPIRED_FRIENDLY, FREE_EXPIRED_SERVICE, TRIAL_EXPIRED_FRIENDLY } from "./passPurchase.ts";
// Pure helpers for proxyClient.ts. Kept vscode-free + fetch-free so they can
// be unit-tested under plain Node — mirrors mintStudentTokenHelpers.ts.

/**
 * Student-friendly copy for a dead/absent workshop token (REQ-B5). Single
 * source of truth: the proxy path (proxyClient.classifyError on 401) and the
 * agent-sdk fast-fail path (sdkCoach on a 401/400 api_retry event, #320) must
 * surface the SAME sentences — never fork or reword one side.
 */
export const TOKEN_EXPIRED_FRIENDLY =
  "참여 코드가 만료되었습니다. 코드 발급 담당자에게 새 코드를 요청해 주세요.";
export const TOKEN_MISSING_FRIENDLY =
  "참여 코드가 필요합니다. 코드 발급 담당자에게 받은 코드를 입력해 주세요.";

/**
 * agent-sdk 경로 전용 (#320 수정). 프록시 경로는 게이트웨이가 준 `error.code`
 * 로 만료 여부를 **읽을 수 있지만**, SDK 경로는 `api_retry` 이벤트의 상태코드
 * 밖에 못 본다 — 401 이 만료인지, 자격증명이 잘못 실렸는지, roster 문제인지
 * 구분할 근거가 없다.
 *
 * 그런데도 여기서 "만료됐어요" 를 띄우면 두 가지가 동시에 망가진다: 원인이
 * 만료로 오인돼 추적이 막히고(2026-07-28 실측: 원인은 ambient OAuth 자격증명
 * 이었다 — sdkConfigDirFor 참조), `kind: "expired"` 가 **멀쩡한 토큰을 지운다**.
 * 그래서 SDK 경로는 단정하지 않는 문장을 쓰고 kind 도 파괴적이지 않은 쪽을 쓴다.
 */
export const GATEWAY_AUTH_FAILED_FRIENDLY =
  "참여 코드를 확인하지 못했습니다. 다시 입력해 보고, 문제가 계속되면 코드 발급 담당자에게 문의해 주세요.";

/** 400 은 인증 문제가 아니다 — 토큰 얘기를 꺼내면 안 된다. */
export const GATEWAY_BAD_REQUEST_FRIENDLY =
  "요청을 처리하지 못했습니다. 다시 시도해 보고, 문제가 계속되면 운영 담당자에게 문의해 주세요.";

/**
 * #358 — student-friendly copy for a 413 (payload too large), which in this
 * app means an oversized pasted screenshot pushed the request past the
 * region-pinned Anthropic proxy's body limit. Without this the webview showed
 * the generic error card and the cause was invisible.
 */
export const IMAGE_TOO_LARGE_FRIENDLY =
  "붙여넣은 이미지가 너무 커요. 더 작은 화면을 캡처하거나 이미지 크기를 줄여서 다시 보내주세요. 🖼️";

/** The same 413 for a message with no picture: the text itself is over the limit. */
export const TEXT_TOO_LONG_FRIENDLY =
  "한 번에 보낸 내용이 너무 길어요. 나눠서 보내거나 짧게 줄여서 다시 보내 주세요.";

/** The seconds a Retry-After header names (a count or an HTTP date), or undefined when it names none. */
export function namedRetrySeconds(retryAfter: string | null | undefined, now: number): number | undefined {
  const value = retryAfter?.trim() ?? "";
  let seconds = NaN;
  if (/^\d+$/.test(value)) seconds = Number(value);
  else if (/^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(value)) {
    const date = Date.parse(value);
    if (Number.isFinite(date) && new Date(date).toUTCString() === value) seconds = Math.ceil((date - now) / 1000);
  }
  return Number.isSafeInteger(seconds) && seconds > 0 && seconds <= 7 * 24 * 60 * 60 ? seconds : undefined;
}

/**
 * Map a non-auth upstream status to a specific, kid-friendly message, or null
 * when there's nothing better than the generic card. Kept pure for unit tests;
 * auth statuses (401/403) are handled separately in classifyError.
 */
export function friendlyTransportMessage(status: number, retryAfter?: string | null, now = Date.now(), withImage = true): string | null {
  if (status === 413) return withImage ? IMAGE_TOO_LARGE_FRIENDLY : TEXT_TOO_LONG_FRIENDLY;
  if (status === 429) {
    // Never echo upstream text or invent a delay for malformed/expired headers.
    const seconds = namedRetrySeconds(retryAfter, now);
    const wait = seconds !== undefined
      ? `약 ${seconds < 60 ? `${seconds}초` : `${Math.ceil(seconds / 60)}분`} 후`
      : "잠시 후";
    return `요청이 잠시 제한되었습니다. ${wait} 다시 시도해 주세요.`;
  }
  return null;
}

// ─── Profile-fetch failure classification (#381) ─────────────────────────────
//
// GET /v1/profile is the first call the app makes after a token is pasted, and
// for a brand-new participant it is the ONLY thing standing between them and
// the first turn. fetchProfile() used to collapse every failure into `null`,
// so the toast could only say "확인이 안 돼요" — expired token, instructor
// token, unknown cohort, wrong proxy URL and a dead network were one message.
// A participant could not act on it; the only recovery was an instructor.
//
// These helpers are pure so the copy is locked by unit tests instead of by a
// lecture-day paste (same discipline as sanitizeWorkshopToken/#427).

export type ProfileFailureReason =
  | "expired"        // 401 code=expired — the token aged out
  | "forbidden"      // 403: permission or session gate
  | "issuer_token"   // 401 code=wrong_role — instructor token in the student box
  | "rejected"       // 401 anything else — server refused; cause NOT asserted
  | "unknown_cohort" // 400 code=unknown_profile — token points at no known 회차
  | "server"         // 5xx / other status — server-side, retry later
  | "network";       // fetch threw — bad URL, offline, DNS, TLS

export interface ProfileFailure {
  /** Validated Service cause, retained for the activity status on reload. */
  type?: string;
  reason: ProfileFailureReason;
  /** Participant-facing sentence. Names the cause AND the next action. */
  friendly: string;
  /** The sentence for the code field when it differs: a submitted code is emptied there, so "press again" is not enough. */
  atCode?: string;
  /** HTTP status when there was a response at all. */
  status?: number;
  /** #49 — server request_id, when the response carried one. */
  requestId?: string;
  /** Authenticated Service error code. Kept so callers do not infer a cause from HTTP status. */
  code?: string;
  /** Short Service-owned copy, when present. Never raw JSON and capped before storage. */
  serviceMessage?: string;
  /** REQ-STUDIO-FREE-DAILY-REFILL — a free seat's next daily allowance (epoch ms), when the Service sent one. */
  refillsAt?: number;
}

export const PROFILE_ISSUER_TOKEN_FRIENDLY =
  "강사용 코드입니다. 코드 발급 담당자에게 참가자용 코드를 요청해 주세요.";
/**
 * 401 that is not `expired`. Deliberately does NOT say "만료됐어요" — the same
 * mistake the SDK path made (see GATEWAY_AUTH_FAILED_FRIENDLY): a 401 can be a
 * revoked token, a truncated paste, or a server key rotation, and asserting
 * expiry sends everyone down the wrong road.
 */
export const PROFILE_REJECTED_FRIENDLY =
  "참여 코드를 확인할 수 없습니다. 코드 전체를 붙여넣었는지 확인하고, 문제가 계속되면 코드 발급 담당자에게 문의해 주세요.";
/** A trial or pass code that was refunded or replaced, when the Service sent no sentence of its own. */
export const NATIVE_SEAT_ENDED_FRIENDLY =
  "환불했거나 새 코드로 바뀐 코드라 더 쓸 수 없습니다. 만든 파일과 대화는 그대로 남아 있습니다.";
export const PAID_PASS_REVOKED_FRIENDLY =
  "환불했거나 새 코드로 바뀐 이용권이라 더 쓸 수 없어요. 만든 파일과 대화는 그대로 있어요.";
export const PAID_PASS_EXPIRED_FRIENDLY =
  "이용권 기간이 끝났어요. 만든 파일과 대화는 그대로 있어요.";
export const PROFILE_UNKNOWN_COHORT_FRIENDLY =
  "참여 코드에 연결된 수업을 찾을 수 없습니다. 코드 발급 담당자에게 수업 정보를 확인해 주세요.";
/** #5295 — GET /v1/profile 409 `lesson_unavailable`, in the web learner page's words (chalk/src/ui/learn.html). */
export const PROFILE_LESSON_UNAVAILABLE_FRIENDLY = "지정한 강의 버전을 열 수 없습니다. 강사에게 확인하세요.";
export const PROFILE_SERVER_FRIENDLY =
  "서버가 응답하지 않습니다. 잠시 후 다시 시도하고, 문제가 계속되면 운영 담당자에게 문의해 주세요.";
export const PROFILE_NETWORK_FRIENDLY =
  "서버에 연결하지 못했어요. 인터넷 연결을 확인해주세요. 🌐";

/**
 * Why the Service turns a valid class code away right now, one plain sentence each: who enters early is not without rights.
 * Keyed by the Service's `code`, then its `type`. A class with a lesson sends one type, `session_window`, for "not yet" and
 * "over" (worker cohortRejectionError); only the code tells them apart, so the code is read first.
 */
const PROFILE_FORBIDDEN_FRIENDLY: Record<string, string | undefined> = {
  session_inactive: "지금은 수업이 열려 있지 않아요. 강사가 수업을 열면 다시 눌러 주세요.",
  session_window: "수업 시간이 끝났어요. 다음 시간에 다시 만나요.",
  class_ended: "수업이 끝났어요. 다음 시간에 다시 만나요.",
  not_in_roster: "참가자 명단에 아직 없어요. 강사에게 알려 주세요.",
};

/** The same cause under the code field, which is empty again after every try. */
const SESSION_INACTIVE_AT_CODE = "지금은 수업이 열려 있지 않아요. 강사가 수업을 열면 코드를 다시 넣어 주세요.";

/** "오전 10시" on the day itself, "1월 24일 오전 10시" before it; Korean time, and it says so on a computer set to another zone. */
export function classStartWords(startsAt: unknown, now = Date.now(), zone = Intl.DateTimeFormat().resolvedOptions().timeZone): string | null {
  const at = typeof startsAt === "string" ? Date.parse(startsAt) : NaN;
  if (!Number.isFinite(at)) return null;
  const parts = (time: number, timeZone: string) => {
    const p = new Intl.DateTimeFormat("ko-KR", { timeZone, month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", hour12: true }).formatToParts(time);
    const of = (type: string) => p.find((part) => part.type === type)?.value ?? "";
    return { day: `${of("month")}월 ${of("day")}일`, hour: `${of("dayPeriod")} ${of("hour")}시${Number(of("minute")) ? ` ${Number(of("minute"))}분` : ""}` };
  };
  const korea = parts(at, "Asia/Seoul"), here = parts(at, zone);
  const abroad = korea.day !== here.day || korea.hour !== here.hour;
  return `${korea.day === parts(now, "Asia/Seoul").day ? "" : `${korea.day} `}${korea.hour}${abroad ? "(한국 시간)" : ""}`;
}

/** Too early for a class whose start the Service knows. The code field is emptied after every try, so it asks for the code. */
function classNotStarted(startsAt: unknown, now?: number): Pick<ProfileFailure, "friendly" | "atCode"> {
  const when = classStartWords(startsAt, now);
  const lead = `아직 수업 시작 전이에요. ${when ? `${when}에 시작해요. 그때` : "수업이 시작되면"}`;
  return { friendly: `${lead} 다시 눌러 주세요.`, atCode: `${lead} 코드를 다시 넣어 주세요.` };
}

/** fetch() threw — we never reached the server, so the token is not the suspect. */
export function profileNetworkFailure(): ProfileFailure {
  return { reason: "network", friendly: PROFILE_NETWORK_FRIENDLY };
}

/**
 * Map a non-OK GET /v1/profile response to a cause the participant can act on.
 * `bodyText` is the raw body; a non-JSON body is fine (older worker, HTML error
 * page from a proxy) and simply degrades to status-based classification.
 */
export function classifyProfileFailure(status: number, bodyText: string, now?: number): ProfileFailure {
  type ErrorBody = { error?: { code?: string; type?: string; request_id?: string; message?: string; refills_at?: unknown; starts_at?: unknown } };
  let parsed: ErrorBody | null = null;
  try {
    parsed = JSON.parse(bodyText) as ErrorBody;
  } catch {
    parsed = null;
  }
  const {code, type} = responseEvidence(status, bodyText);
  const requestId = parsed?.error?.request_id;
  const serviceLine = typeof parsed?.error?.message === "string" && parsed.error.message.length <= 200 ? parsed.error.message : null;
  const base = {
    status,
    ...(requestId ? { requestId } : {}),
    ...(code ? { code } : {}),
    ...(type ? { type } : {}),
    ...(serviceLine ? { serviceMessage: serviceLine } : {}),
    ...(typeof parsed?.error?.refills_at === "number" && Number.isFinite(parsed.error.refills_at) ? { refillsAt: parsed.error.refills_at } : {}),
  };

  // A native seat that ended (refunded, replaced, or past its window): the Service words it for a
  // trial or a bought pass, so its sentence is shown as is (2026-10-14: a refunded pass read
  // "참여 코드를 확인할 수 없습니다 … 코드 발급 담당자에게 문의").
  if (status === 401 && code === "trial_revoked_or_reissued")
    return { ...base, reason: "rejected", friendly: serviceLine ?? NATIVE_SEAT_ENDED_FRIENDLY };
  if (status === 401) {
    if (code === "expired") return { ...base, reason: "expired", friendly: TOKEN_EXPIRED_FRIENDLY };
    if (code === "wrong_role") {
      return { ...base, reason: "issuer_token", friendly: PROFILE_ISSUER_TOKEN_FRIENDLY };
    }
    return { ...base, reason: "rejected", friendly: PROFILE_REJECTED_FRIENDLY };
  }
  if (status === 403) {
    // A free trial's end no longer points to a code issuer (REQ-L12 (13)), and names no pass to buy
    // (no pass is sold and the app has no purchase view, 2026-11-13).
    // Free start (SPEC iteration 4 §1.3): a free grant's sentence gets the free copy, never 체험.
    if (code === "trial_expired") return { ...base, reason: "expired", friendly: serviceLine && /이용권/.test(serviceLine) ? serviceLine : serviceLine && FREE_EXPIRED_SERVICE.test(serviceLine) ? FREE_EXPIRED_FRIENDLY : TRIAL_EXPIRED_FRIENDLY };
    if (code === "opening_not_started") return { ...base, reason: "forbidden", ...classNotStarted(parsed?.error?.starts_at, now) };
    const known = [code, type].find((key) => key !== undefined && Object.hasOwn(PROFILE_FORBIDDEN_FRIENDLY, key));
    if (known) return { ...base, reason: "forbidden", friendly: PROFILE_FORBIDDEN_FRIENDLY[known]!, ...(known === "session_inactive" ? { atCode: SESSION_INACTIVE_AT_CODE } : {}) };
    return { ...base, reason: "forbidden", friendly: "이 수업에 참여할 권한이나 진행 중인 세션이 없습니다. 강사에게 참여 등록과 수업 상태를 확인해주세요." };
  }
  if (status === 400) {
    return { ...base, reason: "unknown_cohort", friendly: PROFILE_UNKNOWN_COHORT_FRIENDLY };
  }
  // #5295 — the code names a lesson version the Service cannot open. Retrying does not help and the server is up, so it
  // says what the web learner page said. The reason stays `server`: the code is kept and the next read asks again.
  if (status === 409 && code === "lesson_unavailable") return { ...base, reason: "server", friendly: PROFILE_LESSON_UNAVAILABLE_FRIENDLY };
  return { ...base, reason: "server", friendly: PROFILE_SERVER_FRIENDLY };
}

/**
 * A bare Agent SDK 401 proves only that the CLI request was rejected. A second,
 * authenticated profile read can prove why. We show paid-pass copy only when
 * both facts are present: the profile that started this turn was a bought pass,
 * and the Service now reports the exact native-seat ending code.
 */
export function paidPassEndNotice(
  pass: PassStatus | undefined,
  failure: ProfileFailure,
): string | null {
  if (!pass) return null;
  if (failure.status === 401 && failure.code === "trial_revoked_or_reissued") {
    return failure.serviceMessage && /이용권/.test(failure.serviceMessage)
      ? failure.serviceMessage
      : PAID_PASS_REVOKED_FRIENDLY;
  }
  if (failure.status === 403 && failure.code === "trial_expired") {
    return failure.serviceMessage && /이용권/.test(failure.serviceMessage)
      ? failure.serviceMessage
      : PAID_PASS_EXPIRED_FRIENDLY;
  }
  return null;
}

interface BuildHeadersArgs {
  token?: string;
  coachName?: string;
  coachPersonality?: string;
  /**
   * #507 — 지금 떠 있는 라이브 서버 주소. 워커가 `x-hps-preview-url` 로 받아
   * 시스템 블록에 넣는다(문구는 워커가 소유 — 클라이언트는 주소만 보낸다).
   * 서버가 안 떠 있으면 보내지 않는다: 없는 주소를 지어내는 것보다 침묵이 낫다.
   */
  previewUrl?: string;
}

/**
 * Build the request headers for POST /v1/chat/completions.
 *
 * HTTP header values must be byte-safe (RFC 7230). Korean (and any non-ASCII)
 * coach names + personalities get URL-encoded; the Worker decodes on receipt.
 *
 * A naive `headers["x-hps-coach-name"] = coachName` would throw
 * `TypeError: invalid character in header content` the moment a Korean coach
 * name is set — silent failure for half our user base.
 */
export function buildProxyHeaders(args: BuildHeadersArgs): Record<string, string> {
  const { token, coachName, coachPersonality } = args;
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "text/event-stream",
    ...distributionHeader(),
  };
  if (token) {
    headers.authorization = `Bearer ${token}`;
  }
  if (coachName && coachName.trim()) {
    headers["x-hps-coach-name"] = encodeURIComponent(coachName.trim());
  }
  if (coachPersonality && coachPersonality.trim()) {
    headers["x-hps-coach-personality"] = encodeURIComponent(coachPersonality.trim());
  }
  if (args.previewUrl && args.previewUrl.trim()) {
    headers["x-hps-preview-url"] = encodeURIComponent(args.previewUrl.trim());
  }
  return headers;
}

/**
 * #751 U3 — the lesson binding a request runs under (`x-hps-lesson-binding`), or nothing when the
 * key is absent or not a binding key. The same check the coach proxy path applies (proxyClient.ts).
 */
export function lessonBindingHeader(key: string | undefined): Record<string, string> {
  return key && /^(token:[a-f0-9]{16}|[a-f0-9]{32})$/.test(key) ? { "x-hps-lesson-binding": key } : {};
}

/**
 * REQ-STUDIO-TURN-ID — the per-user-message join key (`x-hps-turn-id`). The host mints one
 * UUID per user message (chatPanelProvider `streamId`) and every request of that message
 * carries it on both runtimes: each tool step, every automatic retry and the CLI's side calls.
 * The Service keys request settings, lesson-turn admission, budget jobs and (behind its own
 * flag) the open-trial turn allowance on it. The grammar is the Service's `validTurnId`; a
 * value outside it is dropped rather than sent, because the Service refuses it as
 * `invalid_turn_id` instead of ignoring it.
 */
export { CLIENT_TURN_ID_HEADER, validClientTurnId, clientTurnIdHeader } from "./clientTurnId.ts";

// ── #580 — 스트림 청크의 토큰 usage 파싱 ────────────────────────────────────

/** 요청 1건의 토큰 4종 — 스풀 usage 레코드로 가는 캐논 형태. */
export interface ProxyStreamUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens: number;
  cacheCreationInputTokens: number;
}

function chunkNumber(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0;
}

/**
 * SSE 청크 하나에서 usage 를 뽑는다. 두 형태를 받는다:
 * - `hps_usage` — 워커가 스트림 끝에 싣는 4종 전량 (Anthropic 업스트림 포함,
 *   #580 worker additive 변경). 캐시 필드가 있는 유일한 소스라 우선한다.
 * - `usage` — OpenAI 형식 (`prompt_tokens`/`completion_tokens`). Gemini/OpenAI
 *   업스트림의 verbatim 최종 청크가 이 형태다. 캐시 정보 없음 → 0.
 *
 * usage 는 누적치가 아니라 최종치다 — 호출자는 스트림에서 **마지막으로 본
 * 값 하나만** 기록해야 한다 (둘 다 오면 이중 계상 위험, proxyChat 참고).
 */
export function usageFromStreamChunk(chunk: unknown): ProxyStreamUsage | null {
  const c = chunk as Record<string, unknown> | null;
  if (!c || typeof c !== "object" || Array.isArray(c)) return null;
  // 배열·원시값 usage 를 통과시키면 전 필드 0 인 "지어낸" 레코드가 된다 —
  // plain object 만 받는다 (sdkCoachHelpers.extractSdkUsage 와 같은 가드).
  const hps = c.hps_usage;
  if (hps && typeof hps === "object" && !Array.isArray(hps)) {
    const h = hps as Record<string, unknown>;
    return {
      inputTokens: chunkNumber(h.input_tokens),
      outputTokens: chunkNumber(h.output_tokens),
      cacheReadInputTokens: chunkNumber(h.cache_read_input_tokens),
      cacheCreationInputTokens: chunkNumber(h.cache_creation_input_tokens),
    };
  }
  const usage = c.usage;
  if (!usage || typeof usage !== "object" || Array.isArray(usage)) return null;
  const u = usage as Record<string, unknown>;
  if (u.prompt_tokens === undefined && u.completion_tokens === undefined) return null;
  return {
    inputTokens: chunkNumber(u.prompt_tokens),
    outputTokens: chunkNumber(u.completion_tokens),
    cacheReadInputTokens: 0,
    cacheCreationInputTokens: 0,
  };
}


/**
 * Headers for **every** request that touches an observation-aware route.
 *
 * This exists because splitting the concern was not enough. The repair for the
 * "P1 screens never render" bug made `/v1/profile` and `/observations/context`
 * negotiate through one shared function and asserted "same function, so the two
 * answers cannot drift" — which was wrong. They drifted anyway, because the two
 * CALLERS sent different headers: `fetchProfile` declared
 * `x-hps-observation-format: /2` and `prepareObservation` sent only
 * `authorization`. The Service dutifully served /2 to one and /1 to the other,
 * the recorder was built from the /1 answer, and the drawer stayed dead.
 *
 * A shared negotiator on the server is worthless if the client asks two
 * different questions. So the client asks with one voice, from here.
 */
export function observationHeaders(token: string | undefined): Record<string, string> {
  // `token` is widened to `| undefined` on purpose: one caller (the assess path)
  // already had a possibly-undefined token and built `'Bearer '+token` by hand.
  // Narrowing here would have changed that site's behaviour as a side effect of
  // a header refactor, which is not what this change is for. The route answers
  // 401 either way; this helper's job is the FORMAT header, not auth policy.
  return {
    authorization: `Bearer ${token}`,
    "x-hps-observation-format": OBSERVATION_FORMAT_V2,
    // This build's `validateFindings` can read the candidate capability model.
    // A build that cannot says nothing, and the worker keeps serving it the seven
    // Assets — the same ceiling-not-an-order rule as the format header above.
    [CAPABILITY_MODEL_HEADER]: "candidate-capability-v1",
  };
}
