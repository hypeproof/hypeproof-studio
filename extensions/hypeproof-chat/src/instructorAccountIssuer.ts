// #117 — "강사 모드 열기": the app asks the Lab for a one-day instructor issuer with the account it is signed in with,
// and stores it in the existing issuer slot (ISSUER_TOKEN_KEY). The token lives only in SecretStorage. It never reaches a
// webview message, a chat or transcript record, a tool result, an output channel, an error record or a notification.
// This module imports no vscode API: the host passes the secrets, the account token, the Lab origin and the notice sink.
import { storeIssuerUnlessHeld, type SeatSecrets } from "./rehearsalSeat.ts";

export const INSTRUCTOR_ISSUER_PATH = "/api/studio-account/instructor-issuer";
/** The silent renewal runs when less than this is left on the stored issuer (decision D6). */
export const RENEW_MIN_LEFT_MS = 60 * 60 * 1000;
/** At most one Lab request per this window, client side (decision D6). */
export const REQUEST_GAP_MS = 10 * 60 * 1000;

/** The expiry of the issuer this flow stored. Present only when this flow stored it; holds no token. */
export const ACCOUNT_ISSUER_EXP_KEY = "hypeproofChat.instructorAccountIssuer.exp.v1";
/** Time of the last Lab request, success or not. Shared across windows through SecretStorage. */
export const ACCOUNT_ISSUER_ATTEMPT_KEY = "hypeproofChat.instructorAccountIssuer.attemptAt.v1";

export const OPEN_SIGNED_OUT_SENTENCE = "먼저 Google 계정으로 로그인해 주세요.";
export const OPEN_SESSION_ENDED_SENTENCE = "이 기기의 로그인이 끝났어요. Google로 다시 로그인해 주세요.";
export const OPEN_REFUSED_SENTENCE = "이 계정으로는 강사 모드를 열 수 없어요. Lab에 쓰는 Google 계정과 같은 계정으로 로그인했는지 확인해 주세요.";
// Lab refusal codes. The three refusal sentences are fixed by chalk-po (2026-12-17).
export const OPEN_DUPLICATE_SENTENCE = "이 메일로 등록된 회원 정보가 둘 이상이라 강사 모드를 열 수 없어요. 운영자에게 알려 주세요.";
export const OPEN_TOO_MANY_SENTENCE = "수업 템플릿이 너무 많아 강사 권한을 만들 수 없어요. 운영자에게 알려 주세요.";
export const OPEN_UNAVAILABLE_SENTENCE = "강사 모드를 열지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.";
export const OPEN_LIMITED_SENTENCE = "방금 강사 모드를 열려고 했어요. 10분 뒤에 다시 시도해 주세요.";
export const OPEN_DONE_SENTENCE = "강사 모드를 열었어요.";

export type InstructorIssuerFetch = typeof fetch;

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
}

export type InstructorIssuerOutcome =
  | { kind: "issued"; expiresAt: number }
  | { kind: "held" }
  | { kind: "signedOut"; sentence: string }
  | { kind: "refused"; sentence: string }
  | { kind: "failed"; sentence: string }
  | { kind: "limited"; sentence: string };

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

/** Forget the account-flow record. Called wherever the issuer slot is cleared or replaced by a typed token. */
export async function clearAccountIssuerRecord(secrets: SeatSecrets): Promise<void> {
  await secrets.delete(ACCOUNT_ISSUER_EXP_KEY);
}

/**
 * Ask the Lab once for a one-day issuer with the account token, then store it unless a rehearsal return is held.
 * The client limit (one request per REQUEST_GAP_MS) is checked first and counted before the request, so a failed
 * request also counts.
 */
export async function requestInstructorIssuer(deps: InstructorIssuerDeps): Promise<InstructorIssuerOutcome> {
  const now = (deps.now ?? Date.now)();
  const last = await readNumber(deps.secrets, ACCOUNT_ISSUER_ATTEMPT_KEY);
  if (last !== undefined && now - last < REQUEST_GAP_MS) return { kind: "limited", sentence: OPEN_LIMITED_SENTENCE };

  const token = await deps.accountToken();
  if (!token) return { kind: "signedOut", sentence: OPEN_SIGNED_OUT_SENTENCE };

  await deps.secrets.store(ACCOUNT_ISSUER_ATTEMPT_KEY, String(now));
  const fetchImpl = deps.fetch ?? globalThis.fetch;
  let res: Response;
  try {
    res = await fetchImpl(`${deps.labSite.replace(/\/+$/, "")}${INSTRUCTOR_ISSUER_PATH}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, accept: "application/json", "cache-control": "no-store" },
    });
  } catch {
    return { kind: "failed", sentence: OPEN_UNAVAILABLE_SENTENCE };
  }
  // A refusal is final: the sentence is shown once and the Lab is not asked again inside the window.
  type LabBody = { token?: unknown; exp?: unknown; error?: unknown; reason?: unknown } | null;
  let body: LabBody = null;
  try { body = (await res.json()) as LabBody; } catch { body = null; }
  // The Lab's refusal body is {error: "<Korean sentence>", reason: "<code>"}. Only `reason` is a code; `error` is never read as one.
  // The code branches run before the status rule, so a 422 too_many_templates is refused the same way as a 403.
  const code = typeof body?.reason === "string" ? body.reason : "";
  if (code === "duplicate_member") return { kind: "refused", sentence: OPEN_DUPLICATE_SENTENCE };
  if (code === "too_many_templates") return { kind: "refused", sentence: OPEN_TOO_MANY_SENTENCE };
  if (res.status === 401) return { kind: "signedOut", sentence: OPEN_SESSION_ENDED_SENTENCE };
  if (res.status === 403) return { kind: "refused", sentence: OPEN_REFUSED_SENTENCE };
  if (!res.ok) return { kind: "failed", sentence: OPEN_UNAVAILABLE_SENTENCE };

  if (!body || typeof body.token !== "string" || body.token === "" || typeof body.exp !== "number" || !Number.isFinite(body.exp)) {
    return { kind: "failed", sentence: OPEN_UNAVAILABLE_SENTENCE };
  }

  const stored = await storeIssuerUnlessHeld(deps.secrets, body.token, deps.notify);
  if (!stored) return { kind: "held" };
  const expiresAt = expiryMs(body.exp);
  await deps.secrets.store(ACCOUNT_ISSUER_EXP_KEY, String(expiresAt));
  return { kind: "issued", expiresAt };
}

/**
 * The silent renewal. It acts only on an issuer this flow stored, and only when whoami rejected it or less than an hour
 * is left. Returns "skipped" when nothing is due or the issuer is not this flow's, "renewed" when a new one is stored,
 * and "not_renewed" when the Lab was not asked (client limit or no account) or refused it. The caller then falls back.
 */
export async function renewInstructorIssuerIfDue(
  deps: InstructorIssuerDeps,
  whoamiRejected: boolean,
): Promise<"skipped" | "renewed" | "not_renewed"> {
  const expiresAt = await readNumber(deps.secrets, ACCOUNT_ISSUER_EXP_KEY);
  if (expiresAt === undefined) return "skipped";
  const now = (deps.now ?? Date.now)();
  if (!whoamiRejected && expiresAt - now >= RENEW_MIN_LEFT_MS) return "skipped";
  const outcome = await requestInstructorIssuer({ ...deps, notify: () => undefined });
  return outcome.kind === "issued" ? "renewed" : "not_renewed";
}
