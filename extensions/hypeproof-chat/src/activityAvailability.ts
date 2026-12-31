/** REQ-KNOW-68: display only causes supported by transport or access evidence. */
export type ActivityCause = 'auth' | 'expired' | 'ended' | 'class_over' | 'class_closed' | 'paused' | 'exhausted' | 'forbidden' | 'not_started' | 'outage' | 'limited' | 'unknown' | 'revoked';
/** CGP-KNOW-R-035: the local takeaway is offered only when the class itself has ended; never for outage, limit, auth or other causes. */
export const TAKEAWAY_CAUSES: readonly ActivityCause[] = ['ended', 'class_over'];
/**
 * UX W4: the causes that name the learner's account or pass. Only these hold the composer behind the support card;
 * an outage, a temporary limit or an unknown cause keeps the composer and lets the learner send again.
 */
export const ACCOUNT_OR_PASS_CAUSES: readonly ActivityCause[] = ['auth', 'expired', 'ended', 'class_over', 'class_closed', 'paused', 'exhausted', 'forbidden', 'not_started', 'revoked'];
/** A class seat outside its class: over by the clock, or no class open now (not begun, or closed by the instructor; only a class with a set start tells which). An ordinary state, not a fault. */
export const CLASS_CLOSED_CAUSES: readonly ActivityCause[] = ['class_over', 'class_closed'];
/** The way on when no class is open: the same class can open again, and this seat then goes on without a new code. */
export const CLASS_REOPENS_COPY = "수업이 다시 열리면 '상태 다시 확인'을 눌러 주세요.";
/** The same for a class that has not begun, when the Service said when it starts. */
export function classWayOn(startsAt: string | undefined, now?: number): string {
  const when = classStartWords(startsAt, now);
  return when ? `수업은 ${when}에 시작해요. 그때 '상태 다시 확인'을 눌러 주세요.` : CLASS_REOPENS_COPY;
}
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
/** A class seat that sees "수업이 끝났어요" or "지금은 수업이 열려 있지 않아요": only the Service's yes gives the message box back. */
export function classClosedScreen(status: ActivityUnavailable | null | undefined): status is ActivityUnavailable {
  return status?.audience === 'classroom' && CLASS_CLOSED_CAUSES.includes(status.cause);
}
/** The line beside '상태 다시 확인': the time stays true when the chat is opened again later. */
export function checkedWords(checked: { at: number; reached: boolean }, timeZone?: string): string {
  const time = new Intl.DateTimeFormat('ko-KR', { hour: 'numeric', minute: '2-digit', hour12: true, ...(timeZone ? { timeZone } : {}) }).format(checked.at);
  return checked.reached ? `${time}에 확인했어요.` : `${time}에 확인하지 못했어요. 잠시 뒤 다시 눌러 주세요.`;
}
export const CHECKING_COPY = '확인하고 있어요.';
/**
 * `reopens` — set only when the host knows when this seat opens again: a free seat at midnight (#2442), or an account
 * seat (`account`, invited or super) at midnight or on the 1st (#3302). `reopensAt` (epoch ms) is that moment for an
 * account seat, whose next credential already carries the new amount: the screen gives the message box back then.
 */
export interface ActivityUnavailable { cause: ActivityCause; audience: 'solo' | 'classroom'; reopens?: 'midnight' | 'next_month'; account?: true; reopensAt?: number; /** ISO start of a class that has not begun. */ startsAt?: string; /** The work folder holds files: only then the screen says that they are still here. */ files?: true; /** The answer to '상태 다시 확인' on a class that is not open: when it came (epoch ms), and whether the Service could be asked. */ checked?: { at: number; reached: boolean } }
export interface FailureEvidence { status?: number; code?: string; type?: string; kind?: string; /** ISO time, only when the Service named the start of a class. */ startsAt?: string }
export function responseEvidence(status: number, body: string): FailureEvidence {
  let error: unknown;
  try { error = JSON.parse(body)?.error; } catch { /* no unverified reason */ }
  const e = error && typeof error === 'object' ? error as Record<string, unknown> : {};
  const safe = (v: unknown) => typeof v === 'string' && /^[a-z_]{1,64}$/.test(v) ? v : undefined;
  const startsAt = typeof e.starts_at === 'string' && Number.isFinite(Date.parse(e.starts_at)) ? e.starts_at : undefined;
  return { status, code: safe(e.code), type: safe(e.type), ...(startsAt ? { startsAt } : {}) };
}
export function activityFailure(e: FailureEvidence, audience: ActivityUnavailable['audience']): ActivityUnavailable | null {
  const codes = [e.code, e.type, e.kind];
  const has = (...values: string[]) => codes.some(c => c !== undefined && values.includes(c));
  let cause: ActivityCause | undefined;
  if (has('trial_revoked_or_reissued')) cause = 'revoked';
  else if (has('expired', 'token_expired', 'trial_expired')) cause = 'expired';
  // The Service sends `session_window` for a class that has not begun too; only the code says which (REQ-B6).
  else if (has('opening_not_started')) {
    if (audience === 'classroom') return { cause: 'class_closed', audience, ...(e.startsAt ? { startsAt: e.startsAt } : {}) };
    cause = 'not_started';
  }
  // Only these codes of the Service say that a class is over or not open, never a refusal without a code.
  else if (has('session_window', 'class_ended')) cause = audience === 'classroom' ? 'class_over' : 'ended';
  else if (has('cohort_paused', 'class_paused', 'paused')) cause = 'paused';
  else if (has('budget_exhausted', 'trial_exhausted', 'trial_cost_exhausted', 'exhausted', 'open_trial_daily_cap')) cause = 'exhausted';
  else if (has('session_inactive')) cause = audience === 'classroom' ? 'class_closed' : 'not_started';
  else if (e.status === 401 || has('missing', 'wrong_role')) cause = 'auth';
  else if (e.status === 403 || has('not_in_roster', 'other')) cause = 'forbidden';
  else if (e.status === 429) cause = 'limited';
  else if (e.status !== undefined && e.status >= 500 && e.status <= 599) cause = 'outage';
  return cause ? { cause, audience } : null;
}
/**
 * REQ-STUDIO-CLEAR-CLASS-COMPUTER: is the class of this seat open? Read from the answer of `GET /activity`, where the Service
 * asks for the open session first: a pause, a lesson that cannot be read and a missing name on the list are said only
 * while it is open. A class that has not begun is not open. Anything else (offline, an expired code, an outage) is unknown.
 */
export type ClassSession = 'open' | 'closed' | 'unknown';
export function classSession(e: FailureEvidence): ClassSession {
  const has = (...values: string[]) => [e.code, e.type].some(c => c !== undefined && values.includes(c));
  if (has('session_inactive', 'session_window', 'opening_not_started', 'opening_expired')) return 'closed';
  return has('class_paused', 'cohort_paused', 'not_in_roster', 'lesson_binding', 'lesson_unavailable', 'lesson_runtime_unavailable') ? 'open' : 'unknown';
}
export function accessFailure(state: string | undefined, audience: ActivityUnavailable['audience']): ActivityUnavailable | null {
  if (state === 'ended' || state === 'paused' || state === 'exhausted') return { cause: state, audience };
  return null;
}
export const ACTIVITY_CAUSE_COPY: Record<ActivityCause, string> = {
  revoked: '이 참여 코드는 취소되었거나 다시 발급되어 더 이상 AI를 실행할 수 없습니다.',
  unknown: 'AI 실행을 완료하지 못했습니다. 원인이 확인되지 않아 담당자의 확인이 필요합니다.',
  auth: '참여 인증을 확인하지 못해 AI를 실행할 수 없습니다. 참여 코드를 확인해 주세요.',
  expired: '참여 인증의 이용 기간이 끝나 AI를 실행할 수 없습니다.',
  ended: '이 활동의 이용 시간이 끝나 AI를 실행할 수 없습니다.',
  class_over: '만든 것은 이 컴퓨터에 그대로 있어요.',
  class_closed: '만든 것은 이 컴퓨터에 그대로 있어요.',
  paused: '활동이 일시정지되어 새 AI 실행을 할 수 없습니다.',
  exhausted: '이 활동에 배정된 AI 자원을 모두 사용했습니다.',
  forbidden: '현재 참여·수업·이용 정책에서 AI 실행을 허용하지 않습니다. 담당자의 확인이 필요합니다.',
  not_started: '현재 열린 수업이 없어 AI를 실행할 수 없습니다. 강사에게 수업 시작을 확인해 주세요.',
  outage: '서비스에 연결하지 못해 AI를 실행할 수 없습니다. 잠시 후 연결을 다시 확인해 주세요.',
  limited: 'AI 요청이 일시적으로 제한되었습니다. 잠시 후 다시 시도해 주세요. 자원 소진 여부는 확인되지 않았습니다.',
};
/**
 * CGP-KNOW-D-036: the one-line cause headline of the status screen. Each stays at most 20 characters so it
 * holds one line in a 740px panel; the full evidenced sentence follows in ACTIVITY_CAUSE_COPY.
 */
export const ACTIVITY_CAUSE_HEADLINE: Record<ActivityCause, string> = {
  revoked: '참여 코드가 취소되었습니다',
  unknown: '원인을 확인하지 못했습니다',
  auth: '참여 인증을 확인하지 못했습니다',
  expired: '이용 기간이 끝났습니다',
  ended: '활동 시간이 끝났습니다',
  class_over: '수업이 끝났어요',
  class_closed: '지금은 수업이 열려 있지 않아요',
  paused: '활동이 일시정지되었습니다',
  exhausted: 'AI 사용량을 모두 썼습니다',
  forbidden: '이용 정책이 AI 실행을 막았습니다',
  not_started: '아직 수업이 열리지 않았습니다',
  outage: '서비스에 연결하지 못했습니다',
  limited: 'AI 요청이 잠시 제한되었습니다',
};
/** #3302: a used-up amount that comes back by itself says when, and names no support. Personal seats only. */
/** The box comes back a little after the reset, so that a computer clock running ahead does not ask for the old amount. */
export const REOPEN_GRACE_MS = 60_000;
export interface ReopensCopy { headline: string; body: string; again: string }
const KEPT = '만든 파일과 대화는 그대로 있어요.';
const AFTER_MIDNIGHT = '밤 12시가 지난 뒤 Studio를 다시 열어 주세요.';
export const REOPENS_COPY: Record<'free' | 'day' | 'month', ReopensCopy> = {
  free: { headline: '오늘 무료 사용량을 다 썼어요', body: `밤 12시(한국 시간)에 다시 채워져요. ${KEPT}`, again: AFTER_MIDNIGHT },
  day: { headline: '오늘 사용량을 다 썼어요', body: `밤 12시(한국 시간)부터 다시 쓸 수 있어요. ${KEPT}`, again: AFTER_MIDNIGHT },
  month: { headline: '이번 달 사용량을 다 썼어요', body: `다음 달 1일 0시(한국 시간)부터 다시 쓸 수 있어요. ${KEPT}`, again: '다음 달 1일에 Studio를 다시 열어 주세요.' },
};
export function reopensCopy(status: ActivityUnavailable): ReopensCopy | null {
  if (status.audience !== 'solo' || !status.reopens) return null;
  return status.reopens === 'next_month' ? REOPENS_COPY.month : status.account ? REOPENS_COPY.day : REOPENS_COPY.free;
}
