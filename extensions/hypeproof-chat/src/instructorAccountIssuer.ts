// #117 — "강사 모드 열기": the app asks the Lab for a one-day instructor issuer with the account it is signed in with,
// and stores it in the existing issuer slot (ISSUER_TOKEN_KEY). The token lives only in SecretStorage. It never reaches a
// webview message, a chat or transcript record, a tool result, an output channel, an error record or a notification.
// The records kept beside it hold a hash and times, never the token. This module imports no vscode API: the host passes
// the secrets, the account token, the Lab origin and the notice sink.
import { createHash } from "node:crypto";
import { storeIssuerUnlessHeld, returnHeld, type SeatSecrets } from "./rehearsalSeat.ts";
import { ISSUER_TOKEN_KEY } from "./mintStudentTokenHelpers.ts";

export const INSTRUCTOR_ISSUER_PATH = "/api/studio-account/instructor-issuer";
/** The silent renewal runs when less than this is left on the stored issuer (decision D6). */
export const RENEW_MIN_LEFT_MS = 60 * 60 * 1000;
/** At most one Lab request per this window, per kind of request (manual press, background renewal). */
export const REQUEST_GAP_MS = 10 * 60 * 1000;

/** Records of the issuer this flow stored. They hold no token: an expiry, a SHA-256 of the stored token. */
export const ACCOUNT_ISSUER_EXP_KEY = "hypeproofChat.instructorAccountIssuer.exp.v1";
export const ACCOUNT_ISSUER_HASH_KEY = "hypeproofChat.instructorAccountIssuer.sha256.v1";
/** Time of the last manual press and of the last background renewal request. Separate keys, so one never limits the other. */
export const ACCOUNT_ISSUER_MANUAL_KEY = "hypeproofChat.instructorAccountIssuer.manualAt.v1";
export const ACCOUNT_ISSUER_BACKGROUND_KEY = "hypeproofChat.instructorAccountIssuer.backgroundAt.v1";
/** The account id (a plain id, never an email or a token) the stored issuer was issued to. */
/**
 * #4936 second round — the account state for the seat decisions, from local state only: unknown until the restore has
 * answered; signed in with an account id; or signed out for sure (no stored session, a refused session, or an expired one).
 */
export type SeatAccountStatus = { kind: "unknown" } | { kind: "signedIn"; accountId: string } | { kind: "signedOut" };
export function seatAccountStatus(input: { settled: boolean; signedIn: boolean; accountId: string | undefined }): SeatAccountStatus {
  if (!input.settled) return { kind: "unknown" };
  if (input.signedIn && input.accountId) return { kind: "signedIn", accountId: input.accountId };
  return { kind: "signedOut" };
}

export const ACCOUNT_ISSUER_ACCOUNT_KEY = "hypeproofChat.instructorAccountIssuer.accountId.v1";

export const OPEN_SIGNED_OUT_SENTENCE = "먼저 Google 계정으로 로그인해 주세요.";
export const OPEN_SESSION_ENDED_SENTENCE = "이 기기의 로그인이 끝났어요. Google로 다시 로그인해 주세요.";
// The three refusal sentences are fixed by chalk-po (2026-12-17).
export const OPEN_REFUSED_SENTENCE = "이 계정으로는 강사 모드를 열 수 없어요. Lab에 쓰는 Google 계정과 같은 계정으로 로그인했는지 확인해 주세요.";
export const OPEN_DUPLICATE_SENTENCE = "이 메일로 등록된 회원 정보가 둘 이상이라 강사 모드를 열 수 없어요. 운영자에게 알려 주세요.";
export const OPEN_TOO_MANY_SENTENCE = "수업 템플릿이 너무 많아 강사 권한을 만들 수 없어요. 운영자에게 알려 주세요.";
export const OPEN_UNAVAILABLE_SENTENCE = "강사 모드를 열지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.";
export const OPEN_LIMITED_SENTENCE = "방금 강사 모드를 열려고 했어요. 10분 뒤에 다시 시도해 주세요.";
export const OPEN_RATE_SENTENCE = "방금 강사 권한을 요청했어요. 잠시 뒤 다시 시도해 주세요.";
export const OPEN_DONE_SENTENCE = "강사 모드를 열었어요.";

export type InstructorIssuerFetch = typeof fetch;
export type RequestKind = "manual" | "background";

export interface InstructorIssuerDeps {
  secrets: SeatSecrets;
  /** The signed-in account's access token (accountSession.ts), or undefined when no account is signed in. */
  accountToken(): Promise<string | undefined>;
  /** The Lab origin: the same setting the account handoff uses (siteBase). */
  labSite: string;
  fetch?: InstructorIssuerFetch;
  now?: () => number;
  /** A one-sentence notice for the user. Never a token. */
  notify: (message: string) => void;
  /** The signed-in account id (view().account.id), recorded with the issuer. Undefined when no account is signed in. */
  accountId?(): string | undefined;
}

export type InstructorIssuerOutcome =
  | { kind: "issued"; expiresAt: number }
  | { kind: "held" }
  | { kind: "signedOut"; sentence: string }
  | { kind: "refused"; sentence: string }
  | { kind: "failed"; sentence: string }
  | { kind: "limited"; sentence: string }
  // #4936 review — the request was started before 학생 모드로 돌아가기: its result is dropped, nothing is stored.
  | { kind: "cancelled" };

/** Bumped by 학생 모드로 돌아가기. A request started earlier stores nothing when it finishes. */
let returnGeneration = 0;
export function cancelPendingAccountIssuer(): void {
  returnGeneration++;
}

/** SHA-256 hex of a token. Only this digest is ever stored beside the issuer. */
export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/** Seconds (the Service form) or milliseconds: an exp below 1e12 is read as seconds. */
export function expiryMs(exp: number): number {
  return exp < 1e12 ? exp * 1000 : exp;
}

async function readNumber(secrets: SeatSecrets, key: string): Promise<number | undefined> {
  const raw = await secrets.get(key);
  if (raw === undefined) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

/** Whether the issuer in the slot was stored by this flow. */
export async function accountIssuerStored(secrets: SeatSecrets): Promise<boolean> {
  return (await secrets.get(ACCOUNT_ISSUER_EXP_KEY)) !== undefined;
}

/** Drop the account-flow records (expiry and hash). The slot itself is not touched. Renewal then stops. */
export async function clearAccountIssuerRecord(secrets: SeatSecrets): Promise<void> {
  await secrets.delete(ACCOUNT_ISSUER_EXP_KEY);
  await secrets.delete(ACCOUNT_ISSUER_HASH_KEY);
  await secrets.delete(ACCOUNT_ISSUER_ACCOUNT_KEY);
}

/**
 * #4936 review — the account-stored issuer is used only by the account it was issued to. When the slot still holds the
 * stored issuer (hash match) but the signed-in account differs, or no account is signed in, or the record has no account
 * id (an older record), the issuer is removed before any whoami. An issuer typed by hand (hash mismatch) is left alone.
 * Returns whether an issuer was removed.
 */
export async function dropMismatchedAccountIssuer(secrets: SeatSecrets, status: SeatAccountStatus): Promise<boolean> {
  // Unknown (restore not finished, offline): nothing is decided, so nothing is removed.
  if (status.kind === "unknown") return false;
  const recordHash = await secrets.get(ACCOUNT_ISSUER_HASH_KEY);
  const slot = await secrets.get(ISSUER_TOKEN_KEY);
  if (!slot || !recordHash || sha256Hex(slot) !== recordHash) return false;
  if (status.kind === "signedIn") {
    const recordAccount = await secrets.get(ACCOUNT_ISSUER_ACCOUNT_KEY);
    if (recordAccount !== undefined && recordAccount === status.accountId) return false;
  }
  // Signed out for sure, another account, or an older record without an account id.
  await removeAccountIssuer(secrets);
  return true;
}

/**
 * #4934 "학생으로 돌아가기": the account-stored issuer leaves the slot (only when the slot still holds exactly that token),
 * and the records go, so the silent renewal cannot switch the instructor seat back on. A typed issuer is left alone.
 * Returns whether the slot was cleared.
 */
export async function removeAccountIssuer(secrets: SeatSecrets): Promise<boolean> {
  const recordHash = await secrets.get(ACCOUNT_ISSUER_HASH_KEY);
  const slot = await secrets.get(ISSUER_TOKEN_KEY);
  let removed = false;
  if (slot && recordHash && sha256Hex(slot) === recordHash) {
    await secrets.delete(ISSUER_TOKEN_KEY);
    removed = true;
  }
  await clearAccountIssuerRecord(secrets);
  return removed;
}

/**
 * #4936 (⑥ fix) — 학생 모드로 돌아가기 (ok path only): the account issuer leaves as before, and the manual open limit is
 * cleared, so the next 강사 모드 열기 asks the Lab at once. The background renewal key is kept, and the Lab answers are
 * unchanged. A refused return (rehearsal) never calls this.
 */
export async function leaveInstructorSeat(secrets: SeatSecrets): Promise<boolean> {
  const removed = await removeAccountIssuer(secrets);
  await secrets.delete(ACCOUNT_ISSUER_MANUAL_KEY);
  return removed;
}

// Single flight, keyed by request kind and by whether the call is a renewal of a rejected token: a manual press never
// receives a background result, and a rejected renewal never joins a plain timer request.
const flights = new Map<string, Promise<InstructorIssuerOutcome>>();

/**
 * Ask the Lab once for a one-day issuer with the account token, then store it unless a rehearsal return is held.
 * Concurrent calls of the same kind share one request. Each kind has its own 10-minute limit, counted before the request,
 * so a failed request (no answer, timeout, 5xx, unreadable answer) does not count (#4936, chalk-po): its time is cleared. `rejectedToken` is passed only by a renewal of a token the Service refused; the Lab
 * then gets the SHA-256 of that token, never the token itself.
 */
export function requestInstructorIssuer(
  deps: InstructorIssuerDeps,
  opts: { kind?: RequestKind; rejectedToken?: string } = {},
): Promise<InstructorIssuerOutcome> {
  const kind = opts.kind ?? "manual";
  const flightKey = `${kind}:${opts.rejectedToken !== undefined ? "rejected" : "plain"}`;
  const running = flights.get(flightKey);
  if (running) return running;
  const started = runRequest(deps, kind, opts.rejectedToken).finally(() => { flights.delete(flightKey); });
  flights.set(flightKey, started);
  return started;
}

async function runRequest(deps: InstructorIssuerDeps, kind: RequestKind, rejectedToken: string | undefined): Promise<InstructorIssuerOutcome> {
  const now = (deps.now ?? Date.now)();
  const generation = returnGeneration;
  const key = kind === "manual" ? ACCOUNT_ISSUER_MANUAL_KEY : ACCOUNT_ISSUER_BACKGROUND_KEY;
  // #4936 (chalk-po): a failed manual press (no answer, timeout, 5xx, unreadable answer) does not hold the 10-minute limit.
  // A failed background renewal keeps its 10 minutes (no Lab retry at each timer tick). A done, refused or 429 answer keeps the time.
  const failedAt = async (): Promise<InstructorIssuerOutcome> => { if (kind === "manual") await deps.secrets.delete(key); return { kind: "failed", sentence: OPEN_UNAVAILABLE_SENTENCE }; };
  const last = await readNumber(deps.secrets, key);
  if (last !== undefined && now - last < REQUEST_GAP_MS) return { kind: "limited", sentence: OPEN_LIMITED_SENTENCE };

  const token = await deps.accountToken();
  if (!token) return { kind: "signedOut", sentence: OPEN_SIGNED_OUT_SENTENCE };

  await deps.secrets.store(key, String(now));
  const fetchImpl = deps.fetch ?? globalThis.fetch;
  const body = rejectedToken !== undefined ? JSON.stringify({ rejected_sha256: sha256Hex(rejectedToken) }) : undefined;
  let res: Response;
  try {
    res = await fetchImpl(`${deps.labSite.replace(/\/+$/, "")}${INSTRUCTOR_ISSUER_PATH}`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/json",
        "cache-control": "no-store",
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body } : {}),
    });
  } catch {
    return failedAt();
  }

  type LabBody = { token?: unknown; exp?: unknown; error?: unknown; reason?: unknown } | null;
  let parsed: LabBody = null;
  try { parsed = (await res.json()) as LabBody; } catch { parsed = null; }
  // The Lab's refusal body is {error: "<Korean sentence>", reason: "<code>"}. Only `reason` is a code; `error` is never read as one.
  // A refusal ends the renewal: the records go, so no later timer or restart asks the Lab again.
  const code = typeof parsed?.reason === "string" ? parsed.reason : "";
  if (res.status === 429 || code === "rate_limited") return { kind: "limited", sentence: OPEN_RATE_SENTENCE };
  if (code === "duplicate_member") { await clearAccountIssuerRecord(deps.secrets); return { kind: "refused", sentence: OPEN_DUPLICATE_SENTENCE }; }
  if (code === "too_many_templates") { await clearAccountIssuerRecord(deps.secrets); return { kind: "refused", sentence: OPEN_TOO_MANY_SENTENCE }; }
  if (res.status === 401) { await clearAccountIssuerRecord(deps.secrets); return { kind: "signedOut", sentence: OPEN_SESSION_ENDED_SENTENCE }; }
  if (res.status === 403) { await clearAccountIssuerRecord(deps.secrets); return { kind: "refused", sentence: OPEN_REFUSED_SENTENCE }; }
  if (!res.ok) return failedAt();

  if (!parsed || typeof parsed.token !== "string" || parsed.token === "" || typeof parsed.exp !== "number" || !Number.isFinite(parsed.exp)) {
    return failedAt();
  }
  // A renewal of a rejected token that comes back unchanged is no renewal: nothing is stored, the records go, the renewal stops.
  // Any other request that gets the held token back (a manual press on a valid issuer) is a normal success.
  const current = await deps.secrets.get(ISSUER_TOKEN_KEY);
  if (rejectedToken !== undefined && current !== undefined && current === parsed.token) {
    await clearAccountIssuerRecord(deps.secrets);
    return failedAt();
  }

  if (generation !== returnGeneration) return { kind: "cancelled" };
  const stored = await storeIssuerUnlessHeld(deps.secrets, parsed.token, deps.notify);
  if (!stored) return { kind: "held" };
  const expiresAt = expiryMs(parsed.exp);
  await deps.secrets.store(ACCOUNT_ISSUER_EXP_KEY, String(expiresAt));
  await deps.secrets.store(ACCOUNT_ISSUER_HASH_KEY, sha256Hex(parsed.token));
  const accountId = deps.accountId?.();
  if (accountId !== undefined) await deps.secrets.store(ACCOUNT_ISSUER_ACCOUNT_KEY, accountId);
  return { kind: "issued", expiresAt };
}

/**
 * The silent renewal. It acts only on the issuer this flow stored: the slot's token must still match the stored hash.
 * It runs when whoami rejected that issuer or less than an hour is left, and never after expiry, never while a rehearsal
 * return is held. Returns "skipped" when nothing is due or nothing is this flow's, "renewed" when a new issuer is stored,
 * and "not_renewed" otherwise. A slot changed by any other path is left alone and its records are dropped.
 */
export async function renewInstructorIssuerIfDue(
  deps: InstructorIssuerDeps,
  whoamiRejected: boolean,
): Promise<"skipped" | "renewed" | "not_renewed"> {
  const expiresAt = await readNumber(deps.secrets, ACCOUNT_ISSUER_EXP_KEY);
  if (expiresAt === undefined) return "skipped";
  // A rehearsal holds the issuer aside (the slot is empty): the records stay, so the renewal works after the return.
  if (await returnHeld(deps.secrets)) return "skipped";
  const recordHash = await deps.secrets.get(ACCOUNT_ISSUER_HASH_KEY);
  const slot = await deps.secrets.get(ISSUER_TOKEN_KEY);
  if (!slot || !recordHash || sha256Hex(slot) !== recordHash) {
    await clearAccountIssuerRecord(deps.secrets);
    return "skipped";
  }
  const now = (deps.now ?? Date.now)();
  // The timer never asks the Lab for an expired issuer. It only skips, and keeps the records: a whoami rejection that
  // comes later (after a sleep, the first tick is at once) can still renew it once.
  if (!whoamiRejected) {
    if (expiresAt <= now) return "skipped";
    if (expiresAt - now >= RENEW_MIN_LEFT_MS) return "skipped";
  }

  const outcome = await requestInstructorIssuer(
    { ...deps, notify: () => undefined },
    { kind: "background", rejectedToken: whoamiRejected ? slot : undefined },
  );
  if (outcome.kind === "issued") return "renewed";
  // The records go only when a whoami-rejected renewal fails: a refusal, an unchanged token, a limit or a lost session.
  if (whoamiRejected) await clearAccountIssuerRecord(deps.secrets);
  return "not_renewed";
}
