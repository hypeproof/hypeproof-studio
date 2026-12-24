import { useEffect, useRef, useState } from 'react';
import { MEMORY_COPY as COPY, type MemoryAction, type MemoryView } from '../../src/memoryClient';
import { onHostMessage, postToHost } from './vscode';

let sequence = 0;
const nextId = () => `memory-recall-${Date.now()}-${++sequence}`;
const WAIT_MS = 20_000;

/** Account memory is transient. The host owns the session binding; this component owns request lifetimes. */
export function MemoryRecallSettings() {
  const [visible, setVisible] = useState(true);
  const [opened, setOpened] = useState(false);
  const [data, setData] = useState<MemoryView>();
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const binding = useRef<string>();
  const pending = useRef<{ id: string; action: MemoryAction; timer: ReturnType<typeof setTimeout> }>();
  const cancelButton = useRef<HTMLButtonElement>(null);
  const abandon = () => {
    if (pending.current) clearTimeout(pending.current.timer);
    pending.current = undefined;
  };
  const send = (action: MemoryAction, itemId?: string) => {
    if (pending.current) return;
    const id = nextId();
    const timer = setTimeout(() => {
      if (pending.current?.id !== id) return;
      pending.current = undefined;
      setBusy(false); setConfirming(false); setNotice(''); setData(undefined); setError(COPY.unknown);
      // Keep the opaque binding only to abandon it on the next load. No mutation controls remain.
    }, WAIT_MS);
    pending.current = { id, action, timer };
    setBusy(true); setError(''); setNotice('');
    postToHost({ type: 'memoryRecall', requestId: id, action,
      ...(binding.current ? { binding: binding.current } : {}), ...(itemId === undefined ? {} : { id: itemId }) });
  };

  useEffect(() => {
    const off = onHostMessage(message => {
      if (message.type === 'memoryRecallReset') {
        abandon(); binding.current = undefined;
        setData(undefined); setConfirming(false); setBusy(false); setError(''); setNotice('');
        setVisible(message.signedIn);
        if (message.signedIn) send('load');
        return;
      }
      if (message.type !== 'memoryRecallState') return;
      const own = pending.current;
      if (!own || own.id !== message.requestId || own.action !== message.action) return;
      abandon(); setBusy(false); setConfirming(false);
      const reply = message.reply;
      if (reply.state === 'unavailable') {
        binding.current = undefined; setData(undefined); setVisible(false); return;
      }
      setVisible(true);
      if (reply.state === 'error') {
        setError(reply.message);
        if (reply.view) setData(reply.view);
        else if (own.action === 'load' || own.action === 'deleteAll') {
          setData(undefined); binding.current = undefined;
        }
        return;
      }
      if (own.action === 'load') binding.current = own.id;
      setData(reply.view); setError('');
      if (own.action === 'delete') setNotice(COPY.erased);
      if (own.action === 'deleteAll') setNotice(COPY.erasedAll);
      if (own.action === 'pause') setNotice(COPY.paused);
      if (own.action === 'resume') setNotice(COPY.resumed);
    });
    send('load');
    return () => { off(); abandon(); binding.current = undefined; };
  }, []);
  useEffect(() => { if (confirming) cancelButton.current?.focus(); }, [confirming]);

  if (!visible) return null;
  return <section className="hps-memory-recall hps-memory-settings" aria-labelledby="hps-memory-recall-entry">
    <button type="button" id="hps-memory-recall-entry" className="hps-all-settings" aria-expanded={opened} onClick={() => setOpened(!opened)}>{COPY.entry}</button>
    {opened && <div className="hps-memory-settings">
      <p className="hps-memory-settings-note">{COPY.scope}</p>
      {data && <>
        <p role="status">{data.off ? COPY.offState : data.paused ? COPY.pausedState : '계정 기억이 켜져 있어요'}</p>
        {data.items.length === 0 ? <p>{COPY.empty}</p> : <ul className="hps-memory-settings-list">{data.items.map(item => <li key={item.id}>
          {item.title && <h3>{item.title}</h3>}
          <dl>
            <dt>{COPY.ownWords}</dt><dd>{item.ownWords.map((words, index) => <p key={index}>{words}</p>)}</dd>
            <dt>{COPY.interpretation}</dt><dd>{item.interpretation}</dd>
          </dl>
          <button type="button" className="hps-memory-settings-delete" disabled={busy} onClick={() => send('delete', item.id)}>{COPY.erase}</button>
        </li>)}</ul>}
        {!data.off && <button type="button" className="hps-memory-settings-delete" disabled={busy} onClick={() => send(data.paused ? 'resume' : 'pause')}>{data.paused ? COPY.resume : COPY.pause}</button>}
        {!confirming && <button type="button" className="hps-memory-settings-delete" disabled={busy} onClick={() => setConfirming(true)}>{COPY.eraseAll}</button>}
        {confirming && <div role="group" aria-labelledby="hps-memory-recall-confirm">
          <p id="hps-memory-recall-confirm">{COPY.confirmText}</p>
          <div className="hps-memory-settings-actions">
            <button type="button" ref={cancelButton} disabled={busy} onClick={() => setConfirming(false)}>{COPY.cancel}</button>
            <button type="button" className="hps-memory-settings-danger" disabled={busy} onClick={() => send('deleteAll')}>{COPY.confirm}</button>
          </div>
        </div>}
      </>}
      {busy && !data && <p role="status">{COPY.loading}</p>}
      {error && <p role="alert">{error}</p>}
      {(error || !data) && <button type="button" className="hps-memory-settings-delete" disabled={busy} onClick={() => send('load')}>{COPY.retry}</button>}
      {notice && <p role="status">{notice}</p>}
    </div>}
  </section>;
}
