import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { MarkdownText } from './MarkdownText';
import { CodeBlockScope } from './CodeBlock';
import { imeComposing } from './imeGuard';
import type { ReplyChoices as Choices } from './replyChoiceParser';

/** One click (or Enter) on an option sends it. The pencil prepares it in the composer for editing instead. */
export function ReplyChoices({ question, onPick, onWrite, onSubmit, typing = false }: {
  question: Choices; onPick: (answer: string) => void; onWrite: () => void;
  onSubmit?: (answer: string) => boolean; typing?: boolean;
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
  const answer = (index: number) => `${question.options[index].number}. ${question.options[index].label}`;
  const edit = (index: number) => {
    if (sent.current) return;
    setCursor(index); setNotice(false); onPick(answer(index)); onWrite();
  };
  const send = (index: number) => {
    if (sent.current || composing.current || !onSubmit) return;
    setCursor(index); setNotice(false);
    // Latch before invoking the parent: two synchronous events cannot send twice. A refused send unlatches.
    sent.current = true;
    if (!onSubmit(answer(index))) sent.current = false;
  };
  const key = (event: KeyboardEvent<HTMLDivElement>) => {
    if (imeComposing(event, composing.current)) { event.preventDefault(); event.stopPropagation(); return; }
    // Prose links and explicit controls retain their own keyboard behavior.
    const focused = options.current.indexOf(event.target as HTMLButtonElement);
    if (event.target !== card.current && focused < 0) return;
    if (['ArrowDown','ArrowRight','ArrowUp','ArrowLeft'].includes(event.key)) {
      event.preventDefault(); event.stopPropagation();
      const next = (cursor + (event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1) + question.options.length) % question.options.length;
      setCursor(next); options.current[next]?.focus();
    } else if (/^[1-9]$/.test(event.key)) {
      // A digit only moves focus; sending stays a deliberate click, Enter or Space.
      const target = Number(event.key) - 1;
      if (target >= question.options.length) return;
      event.preventDefault(); event.stopPropagation();
      setCursor(target); options.current[target]?.focus();
    } else if (focused >= 0 && (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar')) {
      event.preventDefault(); event.stopPropagation(); if (!event.repeat) send(focused);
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
        <button type="button" className="hps-choice-edit" aria-label={`${option.number}번 답변을 고쳐서 보내기`} title="입력창에서 고치기" onClick={() => edit(index)}>✎</button>
      </div>)}
    </div>
    <div className="hps-choice-help" data-quote-skip=""><span>누르면 바로 보내집니다. ✎를 누르면 입력창에서 고칠 수 있어요.</span>
      <button type="button" onClick={onWrite}>직접 입력</button>
    </div>
    {question.after && <CodeBlockScope id="q-after"><MarkdownText text={question.after} /></CodeBlockScope>}
  </div>;
}
