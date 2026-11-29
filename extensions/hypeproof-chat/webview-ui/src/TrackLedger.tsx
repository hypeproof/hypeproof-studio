import { useEffect, useState, type CSSProperties } from 'react';
import {
  FEE_FIELD, entryFor, fieldsFor, formatAmount, formValues, recentWeeks, referencesFor, trend, trendMetric,
  type LedgerEntry, type LedgerModelId, type LedgerState, type LedgerUnit, type LedgerView,
} from '../../src/trackLedger';
import type { StartRequest } from '../../src/startPageProtocol';
import { objectParticle } from '../../src/trackState';
import './trackLedger.css';

const toRaw = (values: Record<string, number> | undefined): Record<string, string> =>
  Object.fromEntries(Object.entries(values ?? {}).map(([k, n]) => [k, n.toLocaleString('ko-KR', { maximumFractionDigits: 2 })]));
const labelOf = (l: LedgerView, id: string) => l.fields.find(f => f.id === id)?.label ?? l.derived.find(d => d.id === id)?.label ?? id;
const unitOf = (l: LedgerView, id: string): LedgerUnit => l.fields.find(f => f.id === id)?.unit ?? l.derived.find(d => d.id === id)?.unit ?? '원';
/** 남는 돈 and 남는 비율 first, then the model's other derived numbers the Service computed (null = not computable). */
function derivedLines(l: LedgerView, entry: LedgerEntry) {
  const order = ['net', 'net_ratio_pct', ...l.derived.map(d => d.id).filter(id => id !== 'net' && id !== 'net_ratio_pct')];
  return order.filter(id => l.derived.some(d => d.id === id) && typeof entry.derived[id] === 'number').map(id => ({ id, label: labelOf(l, id), value: formatAmount(entry.derived[id] as number, unitOf(l, id)) }));
}

/**
 * REQ-STUDIO-TRACK-LEDGER — 숫자 장부: one week's numbers for the chosen model, the Service's derived numbers
 * and the questions its rules raised, the last eight weeks of the track's main number (남는 돈 for the game, else
 * its first derived number), and public reference numbers. Generic over the four tracks' ledgers.
 * Nothing is sent before 저장; the host checks the week, model and values again.
 */
export function TrackLedger({state, post}: {state: LedgerState; post: (message: StartRequest) => void}) {
  const l = state.ledger;
  const [week, setWeek] = useState(l.currentWeek);
  // One model (the homepage and agent tracks) is chosen for the maker; two wait for a choice.
  const [model, setModel] = useState<LedgerModelId | null>(entryFor(l, l.currentWeek)?.model ?? l.model ?? (l.models.length === 1 ? l.models[0]!.id : null));
  const [raw, setRaw] = useState<Record<string, string>>(() => toRaw(entryFor(l, l.currentWeek)?.values));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const chooseWeek = (w: string) => { const e = entryFor(l, w); setWeek(w); setRaw(toRaw(e?.values)); if (e) setModel(e.model); setErrors({}); };
  // A week whose saved numbers change (a save, a delete, another window) shows what the Service now holds.
  const stored = JSON.stringify(entryFor(l, week) ?? null);
  useEffect(() => { const e = entryFor(l, week); if (e) { setRaw(toRaw(e.values)); setModel(e.model); } }, [stored]);
  const fields = model ? fieldsFor(l, model) : [];
  const chosen = l.models.find(m => m.id === model);
  const problems = state.problems ?? [];
  const fieldProblem = (id: string) => problems.filter(p => p.field === id).map(p => p.message);
  const general = problems.filter(p => p.field === null || !fields.some(f => f.id === p.field));
  const save = () => {
    if (!model || state.busy) return;
    const r = formValues(fields, raw);
    setErrors(r.errors);
    if (!Object.keys(r.errors).length) post({type: 'ledgerSave', week, model, values: r.values});
  };
  const metric = trendMetric(l), bars = metric ? trend(l.entries, 8, metric) : [], metricUnit = metric ? unitOf(l, metric) : '원', metricLabel = metric ? labelOf(l, metric) : '';
  // Sales models carry a fee rate (the game); the other tracks' models are ways of running the thing.
  const choiceWord = l.models.some(m => m.feeRate !== null) ? '판매 방식' : '운영 방식';
  const refs = model ? referencesFor(l, model) : [];
  const saved = state.saved;
  return <details className="studio-ledger" data-testid="track-ledger">
    <summary>숫자 장부</summary>
    <p className="studio-card-description">출시 뒤 한 주의 숫자를 적으면 {metricLabel ? `${metricLabel}${objectParticle(metricLabel)}` : '결과를'} 계산해 드려요. 저장을 누르기 전에는 아무것도 보내지 않아요.</p>
    <p className="studio-ledger-heading">{choiceWord}</p>
    <div className="studio-question-choices" role="group" aria-label={choiceWord}>
      {l.models.map(m => <button key={m.id} aria-pressed={model === m.id} disabled={state.busy} onClick={() => { setModel(m.id); setErrors({}); }}>{m.name}</button>)}
    </div>
    {chosen?.feeNote && !fields.some(f => f.id === FEE_FIELD) && <p className="studio-help" data-testid="ledger-fee-note">{chosen.feeRate !== null ? `수수료 ${Math.round(chosen.feeRate * 100)}% · ` : ''}{chosen.feeNote}</p>}
    {!model && <p className="studio-card-description" data-testid="ledger-choose-model">{choiceWord}{objectParticle(choiceWord)} 먼저 골라 주세요. 고르면 적을 숫자가 나와요.</p>}
    {model && <div className="studio-ledger-form" data-testid="ledger-form">
      <label className="studio-ledger-field">주
        <select value={week} disabled={state.busy} onChange={e => chooseWeek(e.target.value)}>
          {recentWeeks(l.currentWeek, 8).map(w => <option key={w} value={w}>{w}{w === l.currentWeek ? ' (이번 주)' : ''}{entryFor(l, w) ? ' · 저장됨' : ''}</option>)}
        </select>
      </label>
      {general.map((p, i) => <p key={i} className="studio-field-error" role="alert" data-testid="ledger-problem">{p.message}</p>)}
      {fields.map(f => {
        const messages = [...(errors[f.id] ? [errors[f.id]] : []), ...fieldProblem(f.id)], help = f.id === FEE_FIELD ? chosen?.feeNote : null;
        return <div key={f.id} className="studio-ledger-field" data-field={f.id}>
          <label htmlFor={`ledger-${f.id}`}>{f.label}{f.required && <span className="studio-ledger-required" data-testid="ledger-required"> 필수</span>}</label>
          <span className="studio-ledger-input">
            <input id={`ledger-${f.id}`} inputMode="decimal" autoComplete="off" value={raw[f.id] ?? ''} disabled={state.busy} aria-required={f.required}
              aria-invalid={messages.length > 0} aria-describedby={messages.length ? `ledger-${f.id}-error` : undefined}
              onChange={e => { const value = e.target.value; setRaw(r => ({...r, [f.id]: value})); }} />
            <span className="studio-ledger-unit">{f.unit}</span>
          </span>
          {help && <p className="studio-help">{help}</p>}
          {messages.length > 0 && <p id={`ledger-${f.id}-error`} className="studio-field-error" data-testid="ledger-field-error">{messages.join(' ')}</p>}
        </div>;
      })}
      <div className="studio-question-choices">
        <button className="studio-primary" disabled={state.busy} onClick={save}>{state.busy ? '저장하는 중…' : '저장'}</button>
        {entryFor(l, week) && <button className="studio-text-button" disabled={state.busy} onClick={() => post({type: 'ledgerDelete', week})}>이 주 숫자 지우기</button>}
      </div>
    </div>}
    {state.message && <p role="status">{state.message}</p>}
    {saved && <div className="studio-ledger-result" data-testid="ledger-result" role="status">
      <p className="studio-ledger-heading">{saved.week} 계산 결과</p>
      <dl>{derivedLines(l, saved).map(d => <div key={d.id}><dt>{d.label}</dt><dd>{d.value}</dd></div>)}</dl>
      <p className="studio-ledger-heading">이번 주에 걸린 것</p>
      {saved.signals.length ? <ul>{saved.signals.map(s => <li key={s.rule}>{s.question}</li>)}</ul> : <p>이번 주에 걸린 것은 없어요.</p>}
      {saved.signals.length > 0 && <p className="studio-help">걸린 것은 시작 화면의 질문 카드로도 와요.</p>}
    </div>}
    {bars.length > 0 && <div className="studio-ledger-trend-wrap">
      <p className="studio-ledger-heading">최근 {metricLabel}</p>
      <ol className="studio-ledger-trend" data-testid="ledger-trend" aria-label={`최근 ${metricLabel}`}>
        {bars.map(b => <li key={b.week} data-sign={b.sign}>
          <span className="studio-ledger-half studio-ledger-up">{b.sign === 'positive' && <span className="studio-ledger-bar" style={{'--ledger-bar': b.pct} as CSSProperties} />}</span>
          <span className="studio-ledger-half studio-ledger-down">{b.sign === 'negative' && <span className="studio-ledger-bar" style={{'--ledger-bar': b.pct} as CSSProperties} />}</span>
          <span className="studio-ledger-week">{b.label}</span>
          <span className="studio-ledger-amount">{b.net === null ? '계산 안 됨' : formatAmount(b.net, metricUnit)}</span>
        </li>)}
      </ol>
    </div>}
    {refs.length > 0 && <div className="studio-ledger-refs" data-testid="ledger-references">
      <p className="studio-ledger-heading">참고값 (다른 1인 개발자의 공개 숫자, 목표가 아니에요)</p>
      <ul>{refs.map((r, i) => <li key={i}>{labelOf(l, r.metric)}: {typeof r.value === 'number' ? formatAmount(r.value, unitOf(l, r.metric)) : r.value} · {r.url
        ? <button className="studio-text-button" onClick={() => post({type: 'ledgerLink', url: r.url!})}>{r.source}</button> : r.source}</li>)}</ul>
    </div>}
  </details>;
}
