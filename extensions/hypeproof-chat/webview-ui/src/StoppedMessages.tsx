import type { StoppedMessage } from "../../src/stoppedMessages";
import { SafetyNoticeBody } from "./SafetyNotice";

/**
 * REQ-CGP-LEARN-13 — messages that were stopped, each at its own place in the chat. The notice has the same words as at the
 * stop but is not announced again. `live`: its notice is on screen below, so only the message is drawn. `closed`: the person
 * pressed 닫기; one line stays, which opens it again.
 */
export function StoppedMessages({ messages, personal, live, closed }: { messages?: readonly StoppedMessage[]; personal: boolean; live?: string; closed: readonly string[] }) {
  return <>{messages?.map(message => <div key={message.id} className="hps-stopped" data-stopped-message="">
    <div className="hps-msg hps-msg-user">
      <div className={personal ? "hps-msg-role hps-sr-only" : "hps-msg-role"}><span>나</span></div>
      <div className="hps-msg-body">{message.text || "사진"}</div>
    </div>
    {message.id !== live && <details key={closed.includes(message.id) ? "closed" : "open"} className="hps-safety-notice hps-safety-kept" open={!closed.includes(message.id)}>
      <summary className="hps-safety-title">{message.notice.title}</summary>
      <SafetyNoticeBody view={message.notice} />
    </details>}
  </div>)}</>;
}
