export interface ErrorBannerPresentation {
  icon: string;
  title: string;
  /**
   * "notice" — an expected, scheduled state rather than a fault: rendered calm (status, not
   * alert), without the problem-report action, retry or request id. Absent means a fault.
   */
  tone?: "notice";
}

/**
 * An ended or spent personal trial: the Service's `trial_expired` / `trial_exhausted`
 * sentences and the host's expiry copy. Only sentences that state the ending count;
 * "busy or exhausted" copy cannot prove the trial ended and is left alone.
 */
const TRIAL_END = /체험[^.]*?(시간이 끝났|기간이 끝났|한도에 도달|횟수를 모두 썼|요청을 모두 썼)/;

const FAULT_ICON = "⚠️";
const LINK_ICON = "🔌";
const BUSY =/\b529\b|overloaded|서버가 (?:많이 )?바빠|과부하/i;
/** turnDelay.ts TURN_DELAY_END_TEXT. */
const REFUSED = /지금 답하지 못하고 있어요/;
const TIMEOUT = /timed? ?out|타임아웃|(?:요청|응답) 시간이 초과/i;
// The host's stall watchdog copy (coachIdentity stallNotice): "<name> 응답이 너무 오래 걸려요".
const STALLED = /stalled|응답이 (?:중간에 )?멈|응답이 너무 오래 걸려요/i;
const STEP_LIMIT = /max[ _-]?turns|단계 한도|최대 단계/i;

/** Keep account-state notices distinct from generic authentication failures. */
export function errorBannerPresentation(message: string): ErrorBannerPresentation {
  const isAuth = /참여 코드|토큰|세션|강사|만료|등록|인가/.test(message);
  const isConn = /연결|네트워크|시간|타임아웃|중단|stream|interrupt|abort|timed? ?out/i.test(message);
  // REQ-L12 — a spent, refunded or ended pass is an account state, not a fault.
  // Mentioning a pass as a troubleshooting step does not prove it has ended.
  const isPass = /환불|이용권(?:의 AI 요청(?:을| 횟수를) 모두 썼| 기간이 끝|을 더 쓸 수 없)/.test(message);
  const isRateLimited = /\b429\b|요청이 제한/.test(message);
  // Free start (SPEC iteration 4 §2.4) — the free seat's own sentences come first: today's drained
  // budget says "시간" and would otherwise read as a lost connection. Whole phrases only.
  // Free start D4 (TUX-SP-16) — the drained daily cap is a calm notice, never a problem to report.
  if (/오늘 준비한 무료 사용량이 모두 소진되었습니다/.test(message)) return { icon: "🌙", title: "오늘 무료 사용량이 모두 소진됐어요", tone: "notice" };
  if (/무료로 쓸 수 있는 AI 요청을 모두 썼(?:어요|습니다)/.test(message)) return { icon: "⏳", title: "무료 사용량을 모두 썼어요" };
  if (/무료 사용 시간이 끝났(?:어요|습니다)/.test(message)) return { icon: "⏳", title: "무료 사용 시간이 끝났어요" };
  // REQ-L12 (13) — a free trial that ran out is checked first: its copy says "시간", but it is
  // neither a network drop nor a spent pass.
  // REQ-0015 — this is the copy the chat actually shows, so it is a calm notice with no retry too.
  if (/체험에서 쓸 수 있는 AI 요청을 모두 썼어요|체험 시간이 끝났어요/.test(message)) return { icon: "⏳", title: "체험이 끝났어요", tone: "notice" };
  // An ended trial is also account state. Checked before the connection frame because
  // "체험 시간이 끝났습니다" contains "시간" and used to read as a lost connection.
  const isTrialEnd = !isPass && TRIAL_END.test(message);
  // REQ-M45 — the app lacks the Agent SDK binary: an install step, not a lock or a fault.
  const isInstall = /설치 도구/.test(message);
  // REQ-0015 — an ended personal trial is a calm notice: no retry invitation.
  if (isTrialEnd) return { icon: "⏳", title: "체험이 끝났어요", tone: "notice" };
  // UX W5 — a passing failure is named by its cause, never as a lost service or a call for support.
  // Account, pass, install and rate-limit sentences above keep their own frames.
  if (!isPass && !isInstall && !isRateLimited && !isAuth) {
    if (BUSY.test(message)) return { icon: FAULT_ICON, title: "서버가 많이 바빠요" };
    if (REFUSED.test(message)) return { icon: FAULT_ICON, title: "답을 받지 못했어요" };
    if (STALLED.test(message)) return { icon: LINK_ICON, title: "응답이 중간에 멈췄어요. 잠시 뒤 다시 보내 주세요" };
    if (STEP_LIMIT.test(message)) return { icon: FAULT_ICON, title: "한 번에 할 수 있는 단계를 다 썼어요. \"계속해줘\"라고 보내 주세요" };
    if (TIMEOUT.test(message)) return { icon: FAULT_ICON, title: "응답이 너무 오래 걸렸어요. 다시 보내 주세요" };
  }
  return {
    icon: isPass ? "🎟️" : isInstall ? "🧰" : !isRateLimited && isAuth ? "🔒" : !isRateLimited && isConn ? LINK_ICON : FAULT_ICON,
    title: isPass
      ? "이용권을 더 쓸 수 없어요"
      : isInstall
        ? "설치를 마무리해야 해요"
        : isRateLimited
          ? "AI 요청이 제한됐어요"
          : isAuth
            ? "잠시 멈춰요"
            : isConn
              ? "연결이 끊겼어요"
              : "문제가 생겼어요",
  };
}
