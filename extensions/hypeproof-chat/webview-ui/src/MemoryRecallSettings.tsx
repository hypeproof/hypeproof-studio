// REQ-0721..0727 — 'Studio가 기억하는 나' in the chat settings dialog: see what Studio remembers (the person's own
// words apart from Studio's interpretation), delete one item or all of it, and pause remembering.
// - The webview asks the host (`memory`) and draws only what the host answers (`memoryRecallState`); on a seat without an
//   account the host says so and nothing is drawn.
// - One request is out at a time. An answer counts only for the request it answers, and an item leaves the list only
//   on a success answer for its own delete. Failures show an error and change nothing.
// - Nothing is kept here beyond component state: no storage, no logging, no words in any message sent to the host.
import { useEffect, useRef, useState } from 'react';
import { onHostMessage, postToHost } from './vscode';
import { MEMORY_COPY as COPY, type MemoryAction, type MemoryItem } from '../../src/memoryClient';
// No stylesheet of its own: the layout reuses the memory list's settings classes (chatDetails.css).

interface Data { items: MemoryItem[]; enabled: boolean }

let requestSeq = 0;
const nextRequestId = () => `memory-${Date.now().toString(36)}-${(++requestSeq).toString(36)}`;

export function MemoryRecallSettings() {
  // undefined: not answered yet; null: no account on this seat (nothing is drawn).
  const [data, setData] = useState<Data | null | undefined>(undefined);
  const [opened, setOpened] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [loadFailed, setLoadFailed] = useState(false);
  const pending = useRef<{ id: string; action: MemoryAction; itemId?: string } | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  const send = (action: MemoryAction, itemId?: string) => {
    if (pending.current) return;
    const id = nextRequestId();
    pending.current = { id, action, ...(itemId ? { itemId } : {}) };
    setBusy(true); setError(''); setNotice('');
    postToHost({ type: 'memory', requestId: id, action, ...(itemId ? { itemId } : {}) });
  };

  useEffect(() => {
    const off = onHostMessage(message => {
      if (message.type !== 'memoryRecallState') return;
      const own = pending.current;
      if (!own || message.requestId !== own.id) return;
      pending.current = null; setBusy(false);
      const reply = message.reply;
      if (reply.state === 'unavailable') { setData(null); return; }
      setConfirming(false);
      if (reply.state === 'error') { setError(reply.message); if (own.action === 'load') setLoadFailed(true); return; }
      setLoadFailed(false);
      switch (reply.state) {
        case 'ready': setData({ items: reply.items, enabled: reply.enabled }); return;
        case 'deleted': setData(previous => previous && ({ ...previous, items: previous.items.filter(item => item.id !== own.itemId) })); setNotice(COPY.deleted); return;
        case 'erased': setData(previous => ({ items: [], enabled: previous?.enabled ?? true })); setNotice(COPY.erased); return;
        case 'paused': setData(previous => previous && ({ ...previous, enabled: false })); setNotice(COPY.paused); return;
        case 'resumed': setData(previous => previous && ({ ...previous, enabled: true })); setNotice(COPY.resumed); return;
      }
    });
    send('load');
    return off;
  }, []);

  // The confirm opens with 취소 focused: erasing everything needs a second, deliberate press.
  useEffect(() => { if (confirming) cancelRef.current?.focus(); }, [confirming]);

  if (data === null || (data === undefined && !loadFailed)) return null;
  const entry = <button type="button" id="hps-mem-entry" className="hps-all-settings hps-mem-entry" aria-expanded={opened} onClick={() => setOpened(!opened)}>{COPY.entry}</button>;
  if (!data) return <section className="hps-mem-recall hps-memory-settings" aria-labelledby="hps-mem-entry">
    {entry}
    {opened && <div className="hps-mem-body hps-memory-settings">
      {error && <p role="alert" className="hps-mem-error hps-memory-settings-note">{error}</p>}
      <button type="button" className="hps-mem-retry" disabled={busy} onClick={() => send('load')}>{COPY.retry}</button>
    </div>}
  </section>;
  return <section className="hps-mem-recall hps-memory-settings" aria-labelledby="hps-mem-entry">
    {entry}
    {opened && <div className="hps-mem-body hps-memory-settings">
      {data.items.length === 0 ? <p className="hps-mem-empty hps-memory-settings-empty">{COPY.empty}</p>
        : <ul className="hps-mem-list hps-memory-settings-list" aria-label={COPY.entry}>{data.items.map(item => <li key={item.id} className="hps-memory-settings-meta">
          <span className="hps-mem-label">{COPY.original}</span>
          <q className="hps-mem-original">{item.original}</q>
          <span className="hps-mem-label">{COPY.interpretation}</span>
          <span className="hps-mem-interpretation">{item.interpretation}</span>
          <button type="button" className="hps-mem-erase-one hps-memory-settings-danger" disabled={busy} onClick={() => send('deleteItem', item.id)}>{COPY.eraseOne}</button>
        </li>)}</ul>}
      <button type="button" role="switch" className="hps-mem-pause" aria-checked={!data.enabled} disabled={busy}
        onClick={() => send(data.enabled ? 'pause' : 'resume')}>{COPY.pause}</button>
      {error && <p role="alert" className="hps-mem-error hps-memory-settings-note">{error}</p>}
      <p role="status" className="hps-mem-note hps-memory-settings-note">{notice}</p>
      {!confirming && <button type="button" className="hps-mem-erase-all" disabled={busy} onClick={() => setConfirming(true)}>{COPY.eraseAll}</button>}
      {confirming && <div className="hps-mem-confirm" role="group" aria-labelledby="hps-mem-confirm-text">
        <p id="hps-mem-confirm-text" className="hps-memory-settings-note">{COPY.eraseConfirm}</p>
        <div className="hps-mem-actions hps-memory-settings-actions">
          <button type="button" ref={cancelRef} disabled={busy} onClick={() => setConfirming(false)}>{COPY.cancel}</button>
          <button type="button" className="hps-mem-erase hps-memory-settings-danger" disabled={busy} onClick={() => send('deleteAll')}>{COPY.erase}</button>
        </div>
      </div>}
    </div>}
  </section>;
}
