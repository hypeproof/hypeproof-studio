import { looksLikeIssuerTokenUnverified } from './chatPanelHelpers';
import type { ActivityRecord } from './activityConnections';
import type { resumeDecision } from './studioNavigation';

/** A saved instructor credential never overrides a validated learner resume. */
export function resolveActivateBranch(storedIssuer: string | undefined, resume: boolean): 'resume' | 'skip' | 'show' {
  if (resume) return 'resume';
  if (storedIssuer && looksLikeIssuerTokenUnverified(storedIssuer)) return 'skip';
  return 'show';
}

/**
 * Initial host surface only: no folder transition or AI turn. It mutates no credential itself; the seat decision on the
 * skip branch is the same decision a chat view runs (a rejected issuer is removed there, as on that path).
 */
export async function restoreInitialSurface(host: {
  getStoredIssuer(): PromiseLike<string | undefined>;
  decision: ReturnType<typeof resumeDecision>;
  connections(): { current: ActivityRecord | undefined; matchesService: boolean } | undefined;
  notifyExpired(message: string): unknown;
  notifyMismatch(message: string): unknown;
  showStart(options?: { deferProfileUntilEntry: true }): PromiseLike<unknown>;
  ensureProfile(): PromiseLike<unknown>;
  openChat(): PromiseLike<unknown>;
  /**
   * chalk#193 — the seat decision with no chat view, for the 'skip' branch only (a stored issuer and no learner resume).
   * It opens the Chalk panel only when the decision is the instructor seat; a learner start never calls it.
   * `false`: no instructor seat and nothing else on screen. The start page is shown then, never an empty window.
   */
  decideInstructorSeat?(): PromiseLike<boolean>;
}): Promise<void> {
  const storedIssuer = await host.getStoredIssuer();
  const decision = host.decision;
  const record = host.connections()?.current;
  if (decision === 'expired') void host.notifyExpired('폴더 전환 확인 시간이 지났습니다. 저장된 활동에서 이어가세요. 작업 파일과 연결은 보존됩니다.');
  if (decision === 'mismatch') void host.notifyMismatch('폴더 전환 정보가 현재 활동·서버·폴더와 일치하지 않습니다. 저장된 활동을 확인해 주세요.');
  const bound = record && host.connections()?.matchesService;
  // #1727 — after a failed folder change the saved activity is not activated before the person enters it.
  const startOptions = decision === 'expired' || decision === 'mismatch' ? { deferProfileUntilEntry: true } as const : undefined;
  const branch = resolveActivateBranch(storedIssuer, decision === 'valid' || (decision === 'absent' && !!bound));
  if (branch === 'resume') {
    await host.showStart();
    // Revalidate the saved credential before resuming. This never dispatches an AI turn.
    if (await host.ensureProfile()) await host.openChat();
  } else if (branch === 'skip') {
    // chalk#193 — a stored issuer is decided at start. It can stay stored on a learner seat (a typed instructor token
    // after 학생 모드로 돌아가기), be refused, or get no answer: then the start page is shown, as at a learner start.
    const seated = host.decideInstructorSeat ? await Promise.resolve(host.decideInstructorSeat()).catch(() => false) : true;
    if (!seated) await host.showStart(startOptions);
  } else {
    await host.showStart(startOptions);
  }
}

/**
 * The seat decision at start. While the account state is not known the decision uses no issuer, so it is no answer yet:
 * wait for the account (at most `waitMs`) and decide again. A surface that opened meanwhile is left alone.
 */
export async function instructorSeatAtStart(deps: {
  decide(): Promise<boolean>;
  accountKnown(): boolean;
  surfaceOpen(): boolean;
  waitMs?: number;
}): Promise<boolean> {
  // Read before the decision: the account can answer while a decision that did not know it still runs.
  const known = deps.accountKnown();
  let seated = await deps.decide();
  if (!seated && !known) {
    for (const end = Date.now() + (deps.waitMs ?? 10_000); !deps.accountKnown() && Date.now() < end;) await new Promise(r => setTimeout(r, 100));
    if (deps.accountKnown()) seated = await deps.decide();
  }
  return seated || deps.surfaceOpen();
}
