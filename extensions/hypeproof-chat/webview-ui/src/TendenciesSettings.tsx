// REQ-0647..0650 — 'Studio가 배운 나의 대화 방식' in the chat settings dialog: see, correct, pause and erase what
// Studio learned about how the person talks (response tendencies).
// - The webview asks the host (`tendencies`) and draws only what the host answers (`tendenciesState`); on a seat
//   without an account the host says so and nothing is drawn.
// - It handles codes and numbers only: the items shown are the known keys with host-made labels, and no message
//   from here carries or logs a person's words.
// - One request is out at a time. An answer counts only for the request it answers, so a late or repeated answer
//   changes nothing, and 모두 지우기 empties the list only on a success answer.
import { useEffect, useRef, useState } from 'react';
import { onHostMessage, postToHost } from './vscode';
import { LENGTH_CODES, TENDENCIES_COPY as COPY, TENDENCY_LABELS, TONE_CODES, type TendenciesAction, type TendencyItem } from '../../src/tendenciesClient';
// No stylesheet of its own: the layout reuses the sibling memory list's settings classes (chatDetails.css), so
// shared chat styles and the stylesheet bundle stay exactly as they are.

type Patch = { length?: string; tone?: string; learning?: 'on' | 'off' };
interface Data { items: TendencyItem[]; learning: 'on' | 'off' }

let requestSeq = 0;
const nextRequestId = () => `tendencies-${Date.now().toString(36)}-${(++requestSeq).toString(36)}`;
const KNOWN = new Set<string>(Object.keys(TENDENCY_LABELS));

export function TendenciesSettings() {
  // undefined: not answered yet; null: no account on this seat (nothing is drawn).
  const [data, setData] = useState<Data | null | undefined>(undefined);
  const [opened, setOpened] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  // The first read failed (network, Service): the entry stays, with the error and 다시 시도, until a read succeeds.
  const [loadFailed, setLoadFailed] = useState(false);
  const pending = useRef<{ id: string; action: TendenciesAction; patch?: Patch } | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  const send = (action: TendenciesAction, patch?: Patch) => {
    if (pending.current) return;
    const id = nextRequestId();
    pending.current = { id, action, ...(patch ? { patch } : {}) };
    setBusy(true); setError(''); setNotice('');
    postToHost({ type: 'tendencies', requestId: id, action, ...(patch ? { patch } : {}) });
  };

  useEffect(() => {
    const off = onHostMessage(message => {
      if (message.type !== 'tendenciesState') return;
      const own = pending.current;
      if (!own || message.requestId !== own.id) return;
      pending.current = null; setBusy(false);
      const reply = message.reply;
      if (reply.state === 'unavailable') { setData(null); return; }
      setConfirming(false);
      if (reply.state === 'error') { setError(reply.message); if (own.action === 'load') setLoadFailed(true); return; }
      setLoadFailed(false);
      if (reply.state === 'empty') { setData(previous => ({ items: [], learning: previous?.learning ?? 'on' })); return; }
      if (reply.state === 'deleted') { setData(previous => ({ items: [], learning: previous?.learning ?? 'on' })); setNotice(COPY.erased); return; }
      const learning = reply.view.learning ?? own.patch?.learning ?? 'on';
      setData({ items: reply.view.items.filter(item => KNOWN.has(item.key)), learning });
      if (own.action === 'patch' && own.patch?.learning) setNotice(own.patch.learning === 'off' ? COPY.paused : COPY.resumed);
    });
    send('load');
    return off;
  }, []);

  // The confirm opens with 취소 focused: erasing needs a second, deliberate press.
  useEffect(() => { if (confirming) cancelRef.current?.focus(); }, [confirming]);

  if (data === null || (data === undefined && !loadFailed)) return null;
  const entry = <button type="button" id="hps-tend-entry" className="hps-all-settings hps-tend-entry" aria-expanded={opened} onClick={() => setOpened(!opened)}>{COPY.entry}</button>;
  if (!data) return <section className="hps-tend hps-memory-settings" aria-labelledby="hps-tend-entry">
    {entry}
    {opened && <div className="hps-tend-body hps-memory-settings">
      {error && <p role="alert" className="hps-tend-error hps-memory-settings-note">{error}</p>}
      <button type="button" className="hps-tend-retry" disabled={busy} onClick={() => send('load')}>{COPY.retry}</button>
    </div>}
  </section>;
  const options = (table: Record<string, string>, key: 'length' | 'tone', current: string) => <div className="hps-tend-choices hps-memory-settings-meta" role="group" aria-label={`${TENDENCY_LABELS[key]} ${COPY.correct}`}>
    {Object.entries(table).map(([code, label]) => <button key={code} type="button" aria-pressed={label === current} disabled={busy}
      onClick={() => send('patch', { [key]: code })}>{label}</button>)}
  </div>;
  return <section className="hps-tend hps-memory-settings" aria-labelledby="hps-tend-entry">
    {entry}
    {opened && <div className="hps-tend-body hps-memory-settings">
      {data.items.length === 0 ? <p className="hps-tend-empty hps-memory-settings-empty">{COPY.empty}</p>
        : <ul className="hps-tend-list hps-memory-settings-list" aria-label={COPY.entry}>{data.items.map(item => <li key={item.key} className="hps-memory-settings-meta">
          <span className="hps-tend-label">{TENDENCY_LABELS[item.key as keyof typeof TENDENCY_LABELS]}</span>
          <span className="hps-tend-value">{item.value}</span>
          {item.key === 'length' && options(LENGTH_CODES, 'length', item.value)}
          {item.key === 'tone' && options(TONE_CODES, 'tone', item.value)}
        </li>)}</ul>}
      <button type="button" role="switch" className="hps-tend-pause" aria-checked={data.learning === 'off'} disabled={busy}
        onClick={() => send('patch', { learning: data.learning === 'off' ? 'on' : 'off' })}>{COPY.pause}</button>
      {error && <p role="alert" className="hps-tend-error hps-memory-settings-note">{error}</p>}
      <p role="status" className="hps-tend-note hps-memory-settings-note">{notice}</p>
      {!confirming && <button type="button" className="hps-tend-erase-all" disabled={busy} onClick={() => setConfirming(true)}>{COPY.eraseAll}</button>}
      {confirming && <div className="hps-tend-confirm" role="group" aria-labelledby="hps-tend-confirm-text">
        <p id="hps-tend-confirm-text" className="hps-memory-settings-note">{COPY.eraseConfirm}</p>
        <div className="hps-tend-actions hps-memory-settings-actions">
          <button type="button" ref={cancelRef} disabled={busy} onClick={() => setConfirming(false)}>{COPY.cancel}</button>
          <button type="button" className="hps-tend-erase hps-memory-settings-danger" disabled={busy} onClick={() => send('delete')}>{COPY.erase}</button>
        </div>
      </div>}
    </div>}
  </section>;
}
