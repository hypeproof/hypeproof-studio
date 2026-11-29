import type { TrackView } from '../../src/trackState';
import type { StartRequest } from '../../src/startPageProtocol';

/**
 * REQ-STUDIO-TRACK-START / REQ-STUDIO-TRACK-BUILD — the builder track next to the question card. Drawn only
 * while the Service returns a track. Each button only runs its command; the command asks the maker first.
 */
export function TrackBlock({track, post}: {track: TrackView; post: (message: StartRequest) => void}) {
  return <section className="studio-question" aria-label="게임 만들기" data-testid="track-block">
    <p className="studio-eyebrow">{track.title} · {track.stageName ?? `단계 ${track.stage}`}</p>
    {track.chosen.map(c => <div key={c.slot}><strong>{c.question}</strong><p>{c.name}</p></div>)}
    {!track.complete && <p className="studio-card-description" data-testid="track-picks-first">시작 화면의 질문에 먼저 답해 주세요. 다 고르면 게임을 만들 수 있어요.</p>}
    <div className="studio-question-choices">
      <button className="studio-primary" disabled={!track.complete} onClick={() => post({type: 'trackStart'})}>게임 만들기 시작</button>
      <button disabled={!track.complete} onClick={() => post({type: 'trackBuild'})}>Foundry로 검증하기</button>
    </div>
  </section>;
}
