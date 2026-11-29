import type { TrackView } from '../../src/trackState';
import type { StartRequest } from '../../src/startPageProtocol';
import type { LedgerState } from '../../src/trackLedger';
import { TrackLedger } from './TrackLedger';

/**
 * REQ-STUDIO-TRACK-START / -BUILD / -RESET / -PACKAGE — the builder track next to the question card. Drawn only
 * while the Service returns a track. Each button only runs its command; the command asks the maker first.
 * 데모 패키지 만들기 appears only when the newest build passed.
 */
export function TrackBlock({track, ledger, post}: {track: TrackView; ledger?: LedgerState | null; post: (message: StartRequest) => void}) {
  // REQ-STUDIO-TRACK-LEDGER: after release starts (the newest build passed, or a week was already entered).
  const released = track.latestBuild?.status === 'passed' || (ledger?.ledger.entries.length ?? 0) > 0;
  return <section className="studio-question" aria-label="게임 만들기" data-testid="track-block">
    <p className="studio-eyebrow">{track.title} · {track.stageName ?? `단계 ${track.stage}`}</p>
    {track.chosen.map(c => <div key={c.slot}><strong>{c.question}</strong><p>{c.name}</p></div>)}
    {!track.complete && <p className="studio-card-description" data-testid="track-picks-first">시작 화면의 질문에 먼저 답해 주세요. 다 고르면 게임을 만들 수 있어요.</p>}
    <div className="studio-question-choices">
      <button className="studio-primary" disabled={!track.complete} onClick={() => post({type: 'trackStart'})}>게임 만들기 시작</button>
      <button disabled={!track.complete} onClick={() => post({type: 'trackBuild'})}>Foundry로 검증하기</button>
      {track.latestBuild?.status === 'passed' && <button onClick={() => post({type: 'trackPackage'})}>데모 패키지 만들기</button>}
      <button className="studio-text-button" onClick={() => post({type: 'trackReset'})}>다시 고르기</button>
    </div>
    {ledger && released && <TrackLedger state={ledger} post={post} />}
  </section>;
}
