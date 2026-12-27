import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { MarkdownText } from './MarkdownText';
import { CodeBlockScope } from './CodeBlock';
import { imeComposing } from './imeGuard';
import type { ReplyChoices as Choices } from './replyChoiceParser';

/** A click on an option sends its text once; the pencil only puts it in the composer for editing. */
export function ReplyChoices({ question, onSend, onEdit, onWrite, typing = false }: {
  question: Choices;
  /** Returns false (or rejects) when the send did not go out, so the learner can try again. */
  onSend: (text: string) => boolean | void | Promise<boolean | void>;
  onEdit: (text: string) => void; onWrite: () => void; typing?: boolean;
}) {
  const card = useRef<HTMLDivElement>(null);
  const options = useRef<(HTMLButtonElement | null)[]>([]);
  const [cursor, setCursor] = useState(0);
  const [notice, setNotice] = useState(false);
  const sent = useRef(false);
  const composing = useRef(false);
  // ChatMessage keys the card to the exact completed turn/content, never the latest turn.
  useEffect(() => {
    const active = document.activeElement as HTMLElement | null;
    const editing = active?.isContentEditable || (active?.matches?.('input, textarea') && !!(active as HTMLInputElement).value);
    if (typing || editing) { setNotice(true); return; }
    card.current?.focus({ preventScroll: true });
  }, []);
  const send = (index: number) => {
    if (sent.current || composing.current) return;
    setCursor(index); setNotice(false);
    // Latch before invoking the parent: two synchronous clicks cannot send twice.
    sent.current = true;
    const release = () => { sent.current = false; };
    try {
      const result = onSend(question.options[index].label);
      if (result && typeof (result as Promise<unknown>).then === 'function') (result as Promise<boolean | void>).then(ok => { if (ok === false) release(); }, release);
      else if (result === false) release();
    } catch (error) { release(); throw error; }
  };
  const edit = (index: number) => { setNotice(false); onEdit(question.options[index].label); };
  const key = (event: KeyboardEvent<HTMLDivElement>) => {
    if (imeComposing(event, composing.current)) { event.preventDefault(); event.stopPropagation(); return; }
    // Prose links and explicit controls retain their own keyboard behavior.
    if (event.target !== card.current && !options.current.includes(event.target as HTMLButtonElement)) return;
    if (['ArrowDown','ArrowRight','ArrowUp','ArrowLeft'].includes(event.key)) {
      event.preventDefault(); event.stopPropagation();
      const next = (cursor + (event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1) + question.options.length) % question.options.length;
      setCursor(next); options.current[next]?.focus();
    } else if (/^[1-9]$/.test(event.key)) {
      // Digits only move focus; sending stays a deliberate click or Enter.
      const index = Number(event.key) - 1;
      if (index < question.options.length) { event.preventDefault(); event.stopPropagation(); setCursor(index); options.current[index]?.focus(); }
    } else if (event.key === 'Enter' && event.target !== card.current) {
      event.preventDefault(); event.stopPropagation();
      if (!event.repeat) send(options.current.indexOf(event.target as HTMLButtonElement));
    }
  };
  return <div ref={card} className="hps-reply-question" tabIndex={-1} role="group" aria-label="AI의 질문"
    onKeyDown={key} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}>
    <CodeBlockScope id="q-before"><MarkdownText text={question.before} /></CodeBlockScope>
    {notice && <div className="hps-question-arrived" role="status" data-quote-skip="">질문이 왔어요</div>}
    <div className="hps-reply-choices" role="group" aria-label="답변 선택" data-quote-skip="">
      {question.options.map((option, index) => <div className="hps-choice-row" key={option.number}>
        <button type="button" className="hps-choice-option" ref={element => { options.current[index] = element; }}
          tabIndex={cursor === index ? 0 : -1} onFocus={() => setCursor(index)} onClick={() => send(index)}>
          <span className="hps-choice-number" aria-hidden="true">{option.number}</span><span>{option.label}</span>
          {option.recommended && <span className="hps-choice-recommended">추천</span>}
        </button>
        <button type="button" className="hps-choice-edit" aria-label={`${option.label} 입력창에서 고쳐 쓰기`} data-hp-tooltip="입력창에서 고쳐 쓰기" onClick={() => edit(index)}>✎</button>
      </div>)}
    </div>
    <div className="hps-choice-help" data-quote-skip=""><span>고르면 바로 보내져요. ✎를 누르면 입력창에서 고쳐 쓸 수 있어요.</span>
      <button type="button" onClick={() => { setNotice(false); onWrite(); }}>직접 입력</button>
    </div>
    {question.after &&<CodeBlockScope id="q-after"><MarkdownText text={question.after} /></CodeBlockScope>}
  </div>;
}
