import { useState } from 'react';
import type { ServerCardView } from '../../src/accountCards';

/** Studio's server question as its next message in the chat. Every word but the save-failure line is the server's. */
export function ConversationServerCard({view, post}: {view: ServerCardView; post: (message: any) => void}) {
  const card = view.card;
  // A card that comes back after the person left starts from the last value tried, never from an unsent edit.
  const [choice,setChoice] = useState<string | undefined>(view.value?.choice);
  const [text,setText] = useState(view.value?.text ?? card.text?.value ?? '');
  const act = (action: 'answer' | 'skip', selected = choice, selectedAction?: string) => {
    if (view.busy) return;
    post({type:'serverCardAct',binding:view.binding,key:card.key,action,...(action === 'answer' ? {answer:{...(selected ? {choice:selected} : {}),...(selectedAction ? {action:selectedAction} : {}),...(card.text ? {text} : {})}} : {})});
  };
  return <section className="hps-server-card" aria-label={card.title ?? card.prompt} data-testid="conversation-server-card" aria-busy={view.busy}>
    {card.title && <p className="hps-server-card-title">{card.title}</p>}
    {card.preface && <p>{card.preface}</p>}
    <p className="hps-server-card-prompt">{card.prompt}</p>
    {card.segments.map((s,i) => <div key={i}>{s.label && <strong>{s.label}</strong>}{s.kind === 'own_words' ? <blockquote>{s.text}</blockquote> : <p>{s.text}</p>}</div>)}
    <div className="hps-server-card-choices">{card.choices.map(c => <button key={c.id} type="button" disabled={view.busy} aria-pressed={choice === c.id} onClick={() => card.select === 'tap' ? act('answer',c.id) : setChoice(c.id)}>{c.label}</button>)}</div>
    {card.text && <label>{card.text.label}<textarea value={text} maxLength={card.text.max} placeholder={card.text.placeholder} disabled={view.busy} onChange={e => setText(e.target.value)} /></label>}
    <div className="hps-server-card-actions">
      {card.actions.map(a => <button key={a.id} type="button" disabled={view.busy || (a.needs_answer && !choice && !text.trim())} onClick={() => act('answer',choice,a.id)}>{a.label}</button>)}
      {card.skip !== null && <button type="button" disabled={view.busy} onClick={() => act('skip')}>{card.skip}</button>}
    </div>
    {view.error && <p role="alert">{view.error}</p>}
    {view.error && <button type="button" disabled={view.busy} onClick={() => view.tried === 'skip' ? act('skip') : act('answer',choice,view.value?.action)}>다시 시도</button>}
    {card.note && <p>{card.note}</p>}
  </section>;
}
