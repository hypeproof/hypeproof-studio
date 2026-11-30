import { loopValue, objectParticle, playable, type LoopStep, type TrackLoop, type TrackRetro, type TrackView } from '../../src/trackState';
import type { StartRequest } from '../../src/startPageProtocol';
import type { LedgerState } from '../../src/trackLedger';
import { TrackLedger } from './TrackLedger';
import './trackRetro.css';
import './trackLoop.css';

const LOOP_STEPS: { name: string; of: LoopStep }[] = [{ name: '플레이', of: 'play' }, { name: '소감', of: 'play' }, { name: '고칠 것', of: 'change' }, { name: '다시 검증', of: 'rebuild' }];
/**
 * REQ-STUDIO-TRACK-LOOP — where the maker is in the improvement loop, the change they meant to make last
 * round, and the gates' numbers before and after it. Numbers only: no judgement words, no good/bad colours.
 * The loop's questions themselves arrive as ordinary question cards.
 */
function TrackLoopStrip({loop}: {loop: TrackLoop}) {
  return <div className="studio-track-loop" data-testid="track-loop">
    <p className="studio-loop-heading">개선 루프 · {loop.round}회차</p>
    <ol className="studio-loop-steps" aria-label={`개선 루프 ${loop.round}회차 단계`}>{LOOP_STEPS.map((s, i) => {
      const now = s.of === loop.step;
      return <li key={s.name} className={now ? 'studio-loop-current' : undefined} data-current={now ? 'true' : undefined} aria-current={now ? 'step' : undefined}>
        {s.name}{now && <span className="studio-loop-now"> · 지금</span>}{i < LOOP_STEPS.length - 1 && <span aria-hidden="true">→</span>}
      </li>;
    })}</ol>
    {loop.previousChange && <p data-testid="loop-previous">지난번에 고치려던 것: {loop.previousChange}</p>}
    {loop.compare.length > 0 && <ul className="studio-loop-compare" data-testid="loop-compare">{loop.compare.map(c =>
      <li key={c.gate}>{c.label} {loopValue(c.gate, c.before)} → {loopValue(c.gate, c.after)}</li>)}</ul>}
  </div>;
}

/** REQ-STUDIO-TRACK-RETRO — the pack's own lessons, each ending in a question for the maker. Nothing is scored or sent. */
function TrackRetroSection({retro}: {retro: TrackRetro}) {
  return <details className="studio-track-retro" data-testid="track-retro">
    <summary>{retro.name}</summary>
    <p className="studio-card-description">{retro.intro}</p>
    <ol>{retro.lessons.map(l => <li key={l.id} data-lesson={l.id}>
      <strong>{l.title}</strong>
      <p>{l.saw}</p>
      <p className="studio-retro-ask" data-testid="retro-ask"><span className="studio-retro-ask-label">질문</span>{l.ask}</p>
    </li>)}</ol>
  </details>;
}

/**
 * REQ-STUDIO-TRACK-START / -BUILD / -RESET / -PACKAGE — the builder track next to the question card. Drawn only
 * while the Service returns a track. Each button only runs its command; the command asks the maker first.
 * Every word comes from the track's `labels`; the package button exists only where `labels.package` does
 * (the game track) and only when the newest build passed.
 */
export function TrackBlock({track, ledger, post}: {track: TrackView; ledger?: LedgerState | null; post: (message: StartRequest) => void}) {
  // REQ-STUDIO-TRACK-LEDGER: after release starts (the newest build passed, or a week was already entered).
  const released = track.latestBuild?.status === 'passed' || (ledger?.ledger.entries.length ?? 0) > 0;
  const thing = track.labels.thing;
  return <section className="studio-question" aria-label={`${thing} 만들기`} data-testid="track-block" data-kind={track.kind}>
    <p className="studio-eyebrow">{track.title} · {track.stageName ?? `단계 ${track.stage}`}</p>
    {track.chosen.map(c => <div key={c.slot}><strong>{c.question}</strong><p>{c.name}</p></div>)}
    {!track.complete && <p className="studio-card-description" data-testid="track-picks-first">시작 화면의 질문에 먼저 답해 주세요. 다 고르면 {thing}{objectParticle(thing)} 만들 수 있어요.</p>}
    <div className="studio-question-choices">
      <button className="studio-primary" disabled={!track.complete} onClick={() => post({type: 'trackStart'})}>{track.labels.start}</button>
      <button disabled={!track.complete} onClick={() => post({type: 'trackBuild'})}>{track.labels.build}</button>
      {track.labels.package && track.latestBuild?.status === 'passed' && <button onClick={() => post({type: 'trackPackage'})}>{track.labels.package}</button>}
      {playable(track) && <button onClick={() => post({type: 'trackPlay'})}>게임 실행</button>}
      <button className="studio-text-button" onClick={() => post({type: 'trackReset'})}>다시 고르기</button>
    </div>
    {track.loop && <TrackLoopStrip loop={track.loop} />}
    {ledger && released && <TrackLedger state={ledger} post={post} />}
    {track.retro && <TrackRetroSection retro={track.retro} />}
  </section>;
}
