import { Fragment, useEffect, useRef } from "react";
import type { SafetyHelpLine, SafetyNoticeView } from "../../src/safetyNotice";

/**
 * REQ-CGP-LEARN-13 / DES-CGP-LEARN-13 — a moderation block, drawn in the chat column instead of the red
 * error card. Calm on purpose: a polite status (never an alert), the panel's own surface colours, no
 * icon, no motion, no retry and no sound. The help-line numbers are plain, selectable text: a desktop
 * has no phone to dial, and a link would leave the safe session.
 */
export function SafetyNotice({ view, onDismiss }: { view: SafetyNoticeView; onDismiss: () => void }) {
  // In a low window it would arrive below the edge of the conversation. No motion: it is simply there.
  const notice = useRef<HTMLElement>(null);
  useEffect(() => {
    const show = () => notice.current?.scrollIntoView?.({ block: "nearest", behavior: "instant" });
    show();
    const settled = setTimeout(show, 400); // after the conversation's own scroll to its end
    return () => clearTimeout(settled);
  }, []);
  return (
    <section ref={notice} className="hps-safety-notice" role="status" aria-live="polite" aria-labelledby="hps-safety-title">
      <p id="hps-safety-title" className="hps-safety-title">{view.title}</p>
      <SafetyNoticeBody view={view} />
      <button type="button" className="hps-safety-dismiss" onClick={onDismiss}>닫기</button>
    </section>
  );
}

/** The words below the title; the same at the stop and at the message later. */
export function SafetyNoticeBody({ view }: { view: SafetyNoticeView }) {
  return (
    <>
      <p className="hps-safety-msg">{view.message}</p>
      {view.help && (
        <div className="hps-safety-help">
          <p className="hps-safety-intro">{view.help.intro}</p>
          <SafetyHelpLines lines={view.help.lines} />
        </div>
      )}
    </>
  );
}

function SafetyHelpLines({ lines }: { lines: readonly SafetyHelpLine[] }) {
  return (
    <ul className="hps-safety-lines" aria-label="상담 전화">
      {lines.map((line) => (
        <li key={line.number}>
          <span className="hps-safety-line-label">{line.label}</span>{" "}
          <span className="hps-safety-number">{line.number}</span>
          {line.notes?.map((note, i, all) => (
            <Fragment key={note}>{" "}<span className="hps-safety-note">{`${i === 0 ? "(" : ""}${note}${i === all.length - 1 ? ")" : ","}`}</span></Fragment>
          ))}
        </li>
      ))}
    </ul>
  );
}

/** The two numbers below "수업이 끝났어요": that screen covers the chat, and with it the notice at the stopped message. */
export function ClassClosedHelpLines({ lines }: { lines: readonly SafetyHelpLine[] }) {
  return <div className="hps-safety-class-closed" data-testid="class-closed-help"><SafetyHelpLines lines={lines} /></div>;
}
