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
   */
  decideInstructorSeat?(): PromiseLike<unknown>;
}): Promise<void> {
  const storedIssuer = await host.getStoredIssuer();
  const decision = host.decision;
  const record = host.connections()?.current;
  if (decision === 'expired') void host.notifyExpired('폴더 전환 확인 시간이 지났습니다. 저장된 활동에서 이어가세요. 작업 파일과 연결은 보존됩니다.');
  if (decision === 'mismatch') void host.notifyMismatch('폴더 전환 정보가 현재 활동·서버·폴더와 일치하지 않습니다. 저장된 활동을 확인해 주세요.');
  const bound = record && host.connections()?.matchesService;
  const branch = resolveActivateBranch(storedIssuer, decision === 'valid' || (decision === 'absent' && !!bound));
  if (branch === 'resume') {
    await host.showStart();
    // Revalidate the saved credential before resuming. This never dispatches an AI turn.
    if (await host.ensureProfile()) await host.openChat();
  } else if (branch === 'skip') {
    // chalk#193 — the skip branch shows no surface, and the seat was decided only when a chat view resolved later.
    // A failed decision leaves the start as it was before (nothing shown); the background refresh still decides.
    try { await host.decideInstructorSeat?.(); } catch { /* the next refresh decides */ }
  } else {
    await host.showStart(decision === 'expired' || decision === 'mismatch' ? { deferProfileUntilEntry: true } : undefined);
  }
}
