// CGP-CHAT-R-005 (REQ-STUDIO-ANSWER-VERDICT) — "맞아요 / 고쳐야 해요" under a finished answer, and the
// reasons under "고쳐야 해요". Which answers get them and what is stored live in src/answerVerdict.ts;
// this file only draws them. No score, count or colour-only state: every state is a pressed text button.

import { useEffect, useId, useRef, useState } from "react";
import { ChatIcon } from "./ChatDetails";
import {
  REASON_LABELS, VERDICT_LABELS, VERDICT_NOTE_MAX, VERDICT_REASONS,
  type AnswerVerdict, type VerdictReason, type VerdictState,
} from "../../src/answerVerdict";

export const REASONS_LABEL = "고쳐야 할 점";
export const NOTE_LABEL = `더 적을 말 (${VERDICT_NOTE_MAX}자까지, 안 적어도 돼요)`;
export const DIFFERS_LABEL = "내 상황과 달라요";
export const VERDICT_PRIVACY = "이 선택은 AI에게 보내지 않아요.";

/** The two verdict buttons, placed in the answer's action row. Pressing the pressed one removes it. */
export function VerdictButtons({ state, onChange, question }: { state?: VerdictState; onChange: (next: VerdictState | null) => void; question?: boolean }) {
  const press = (verdict: AnswerVerdict) => onChange(state?.verdict === verdict ? null : { verdict });
  // Under a question the two verdicts look like answers but answer nothing: one button instead.
  if (question) return <button
    type="button"
    className="hps-answer-action hps-verdict hps-verdict-differs"
    aria-pressed={!!state}
    data-hp-tooltip={VERDICT_PRIVACY}
    onClick={() => onChange(state ? null : { verdict: "fix", reason: "not_wanted" })}
  >
    <ChatIcon kind={state ? "check" : "pencil"} size={16} />{DIFFERS_LABEL}
  </button>;
  return <>
    {(["right", "fix"] as const).map((verdict) => <button
      key={verdict}
      type="button"
      className={`hps-answer-action hps-verdict hps-verdict-${verdict}`}
      aria-pressed={state?.verdict === verdict}
      data-hp-tooltip={VERDICT_PRIVACY}
      onClick={() => press(verdict)}
    >
      <ChatIcon kind={state?.verdict === verdict ? "check" : verdict === "right" ? "square" : "pencil"} size={16} />{VERDICT_LABELS[verdict]}
    </button>)}
  </>;
}

/**
 * Shown only while the answer's verdict is "고쳐야 해요": one optional reason, and under a reason an
 * optional note (saved with 저장, never sent to the model). Pressing the chosen reason clears it.
 */
export function VerdictReasons({ state, onChange }: { state: VerdictState; onChange: (next: VerdictState) => void }) {
  const [note, setNote] = useState(state.note ?? "");
  const [editingReason, setEditingReason] = useState(false);
  const expanded = !state.reason || editingReason;
  const reasonId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const reasonRow = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<VerdictReason | null>(null);
  useEffect(() => {
    setEditingReason(false);
    if (returnFocus.current === state.reason && (document.activeElement === document.body || reasonRow.current?.contains(document.activeElement))) toggle.current?.focus();
    returnFocus.current = null;
  }, [state.reason]);
  useEffect(() => { setNote(state.note ?? ""); }, [state.note, state.reason]);
  // A different reason keeps the saved note; clearing the reason clears it (a note belongs under a reason).
  const pick = (reason: VerdictReason) => {
    returnFocus.current = state.reason !== reason && reasonRow.current?.contains(document.activeElement) ? reason : null;
    onChange(state.reason === reason ? { verdict: "fix" } : { verdict: "fix", reason, ...(state.note ? { note: state.note } : {}) });
    setEditingReason(false);
  };
  const trimmed = note.trim();
  const save = () => { if (state.reason) onChange({ verdict: "fix", reason: state.reason, ...(trimmed ? { note: trimmed } : {}) }); };
  return <div className="hps-verdict-reasons" role="group" aria-label={REASONS_LABEL}>
    {state.reason && <button ref={toggle} type="button" className="hps-verdict-reason-toggle" aria-expanded={expanded} aria-controls={reasonId} onClick={() => setEditingReason(!expanded)}>
      <ChatIcon kind={expanded ? "minus" : "pencil"} size={16} />선택한 이유: {REASON_LABELS[state.reason]} · {expanded ? "접기" : "바꾸기"}
    </button>}
    <div id={reasonId} className="hps-verdict-reason-disclosure" data-expanded={expanded} aria-hidden={!expanded} {...(!expanded ? { inert: "" } : {})}>
    <div className="hps-verdict-reason-clip">
    <div ref={reasonRow} className="hps-verdict-reason-row">
      {VERDICT_REASONS.map((reason) => <button
        key={reason}
        type="button"
        className="hps-verdict-reason"
        aria-pressed={state.reason === reason}
        onClick={() => pick(reason)}
      >
        {state.reason === reason && <ChatIcon kind="check" size={16} />}{REASON_LABELS[reason]}
      </button>)}
    </div>
    </div></div>
    {state.reason && <div className="hps-verdict-note">
      <textarea
        value={note}
        maxLength={VERDICT_NOTE_MAX}
        aria-label={NOTE_LABEL}
        placeholder={NOTE_LABEL}
        onChange={(e) => setNote(e.target.value.slice(0, VERDICT_NOTE_MAX))}
      />
      <div className="hps-verdict-note-actions">
        <span>{note.length}/{VERDICT_NOTE_MAX}</span>
        <button type="button" disabled={trimmed === (state.note ?? "")} onClick={save}>저장</button>
      </div>
    </div>}
    <p className="hps-verdict-privacy">{VERDICT_PRIVACY}</p>
  </div>;
}
