import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { AskAdult, useReportInstead } from './reportInstead';
import { CHECKING_COPY, checkedWords, classClosedScreen, CLASS_CLOSED_CAUSES, classWayOn, ACTIVITY_CAUSE_COPY, ACTIVITY_CAUSE_HEADLINE, TAKEAWAY_CAUSES, reopensCopy, REOPEN_GRACE_MS, type ActivityUnavailable } from '../../src/activityAvailability';
/**
 * REQ-KNOW-68 / CGP-KNOW-D-036: the activity status screen. ChatPanel draws it in the composer area
 * (the input card is hidden, the draft is kept) instead of a banner in the message list: a one-line
 * cause headline, the evidenced sentence, "아직 할 수 있는 것" with one button per local action, and a
 * "다시 쓰려면" contact line. A used-up amount that comes back by itself says when instead (#3302). Nothing here buys anything; the solo trial card arrives as children.
 */
export function ActivityStatus({ status, onOpen, onExport, onRecover, onSupport, onToken, onTakeaway, request, children }: {
  status: ActivityUnavailable; onOpen: () => void; onExport: () => void; onRecover: () => void; onSupport: () => void; onToken?: () => void; onTakeaway?: () => void;
  /** CGP-SHELL-R-030 — the request-more card, for any seat, drawn right under the cause when the allowance ran out. */
  request?: ReactNode; children?: ReactNode;
}) {
  const headingId = useId();
  const reportInstead = useReportInstead();
  const reopens = reopensCopy(status);
  const headline = reopens?.headline ?? ACTIVITY_CAUSE_HEADLINE[status.cause] ?? ACTIVITY_CAUSE_HEADLINE.unknown;
  // #3302: once the new amount is there, the message box comes back without a press. A short interval, because a
  // sleeping computer holds a long timer back.
  const recover = useRef(onRecover);
  recover.current = onRecover;
  const reopensAt = reopens ? status.reopensAt : undefined;
  useEffect(() => {
    if (reopensAt === undefined) return;
    let done = false;
    const look = () => { if (!done && Date.now() >= reopensAt + REOPEN_GRACE_MS) { done = true; clearInterval(timer); recover.current(); } };
    const timer = setInterval(look, 15_000);
    look();
    return () => clearInterval(timer);
  }, [reopensAt]);
  // No class now: the made things and the way to them, nothing about a cause to be cleared up. True as well when the class opens again.
  const over = CLASS_CLOSED_CAUSES.includes(status.cause);
  const copy = over && !status.files ? '' : ACTIVITY_CAUSE_COPY[status.cause] ?? ACTIVITY_CAUSE_COPY.unknown;
  // A class over by the clock does not open again, so only "no class is open" names the way on.
  const wayOn = status.cause === 'class_closed' ? classWayOn(status.startsAt) : '';
  const spoken = over ? [`${headline}.`, copy, wayOn].filter(Boolean).join(' ') : `지금은 AI를 사용할 수 없습니다. ${headline}`;
  // The live region exists empty first and is filled after mount, so assistive technology announces the
  // screen when it appears (a region inserted together with its text is often read silently).
  const [announced, setAnnounced] = useState('');
  useEffect(() => {
    setAnnounced('');
    const timer = setTimeout(() => setAnnounced(spoken), 100);
    return () => clearTimeout(timer);
  }, [spoken]);
  // The composer card is hidden while this screen shows; if focus was in it (or nowhere), move it to the headline.
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const active = typeof document === 'undefined' ? null : document.activeElement as HTMLElement | null;
    if (!active || active === document.body || active.closest?.('.hps-input[hidden]')) headingRef.current?.focus?.({ preventScroll: true });
  }, []);
  // '상태 다시 확인' on a class that is not open: the screen stays, so the press is answered beside the button.
  const asks = classClosedScreen(status);
  const [asking, setAsking] = useState(false);
  useEffect(() => { setAsking(false); }, [status.cause, status.checked?.at]);
  useEffect(() => {
    if (!asking) return;
    const timer = setTimeout(() => setAsking(false), 20_000);
    return () => clearTimeout(timer);
  }, [asking]);
  const checked = asking ? CHECKING_COPY : status.checked ? checkedWords(status.checked) : '';
  const takeaway = onTakeaway && TAKEAWAY_CAUSES.includes(status.cause);
  const token = (status.cause === 'auth' || status.cause === 'expired') && onToken;
  return <section className="hps-activity-status" aria-label="AI 이용 상태" aria-describedby={headingId} data-testid="activity-status">
    <p className="hps-sr-only" role="status" aria-live="polite" data-testid="activity-status-announcer">{announced}</p>
    <h3 id={headingId} ref={headingRef} tabIndex={-1} className="hps-activity-status-headline">{headline}</h3>
    {reopens ? <p>{reopens.body}</p> : copy && <p>{copy}{over ? '' : ' 새 AI 요청은 실행되지 않습니다.'}</p>}
    {status.cause === 'exhausted' && request}
    {!over && <h4 className="hps-activity-status-subhead">아직 할 수 있는 것</h4>}
    <ul className="hps-activity-status-can">
      <li><span>{over ? '파일을 열어 볼 수 있어요.' : '이 컴퓨터에 저장된 내 파일을 열고 편집·저장할 수 있습니다.'}</span><button type="button" onClick={onOpen}>내 파일 열기</button></li>
      <li><span>{over ? '파일을 다른 곳에 하나 더 저장할 수 있어요.' : '내 파일을 새 이름으로 다른 곳에 저장할 수 있습니다.'}</span><button type="button" onClick={onExport}>내 파일 내보내기</button></li>
      {takeaway && <li><span>{over ? '만든 것을 한 번에 가져갈 수 있어요.' : '이 활동에서 만든 작업을 내 컴퓨터로 가져갈 수 있습니다.'}</span><button type="button" onClick={onTakeaway}>내 작업 가져가기</button></li>}
      {token && <li><span>참여 코드를 다시 확인할 수 있습니다.</span><button type="button" onClick={onToken}>참여 코드 확인</button></li>}
    </ul>
    {!over && <p className="hps-activity-status-contact"><strong>다시 쓰려면</strong> {reopens ? reopens.again : status.audience === 'classroom' ? '강사에게 활동 상태와 참여 코드를 확인해 주세요. 서비스 장애는 HypeProof 지원팀에 문의해 주세요.' : 'HypeProof 지원팀에 이용 상태를 문의해 주세요.'}</p>}
    {wayOn && <p className="hps-activity-status-way-on">{wayOn}</p>}
    <div className="hps-activity-status-actions">
      <button type="button" onClick={() => { if (asks) setAsking(true); onRecover(); }}>상태 다시 확인</button>
      {asks && <span role="status" className="hps-activity-status-checked" data-testid="activity-status-checked">{checked}</span>}
      {!over && (reportInstead ? <AskAdult text={reportInstead} /> : <button type="button" onClick={onSupport}>HypeProof 지원 문의</button>)}
    </div>
    {status.audience === 'solo' && children}
  </section>;
}
