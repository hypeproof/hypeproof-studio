// The help button of a child's class seat. Secondary, never the Primary (SX-04); it carries no text and asks nothing.
// The yellow card is named in every state in which nobody has seen the light yet: it is faster than the light.
import { ChatIcon } from "./ChatDetails";
import type { HelpLightMessage, HelpLightView } from "../../src/helpLight";

const FINE = "이제 괜찮아요";
const TEXT = {
  sending: "보내는 중이에요.",
  sent: "선생님께 알렸어요. 노란 카드도 세워 주세요.",
  coming: "선생님이 봤어요. 곧 갈게요.",
  long: "아직 기다리고 있나요? 손을 들고 가까운 어른을 불러 주세요.",
  failed: "보내지 못했어요. 노란 카드를 세우고 손을 들어 주세요.",
  clearFailed: "끄지 못했어요. 다시 눌러 주세요.",
};

export function HelpLight({ view, post, folded = false }: { view: HelpLightView | null; post: (msg: HelpLightMessage) => void; /** The guidance is one closed row: the button stands at its right end. */ folded?: boolean }) {
  if (!view) return null;
  const lit = view.phase !== "off";
  const text = view.phase === "off" ? "" : view.phase === "sending" || view.phase === "failed" ? TEXT[view.phase] : view.long ? TEXT.long : TEXT[view.phase];
  return (
    <div className="hps-help-light" data-help-light={view.phase} data-folded={folded && !lit ? "" : undefined}>
      <p role="status">{view.phase === "failed" && <span className="hps-help-light-warning"><ChatIcon kind="alert" size={16} /></span>}{text}{view.clearFailed ? ` ${TEXT.clearFailed}` : ""}</p>
      {!lit && <button type="button" className="hp-cta-quiet" data-help-press="" disabled={view.resting} onClick={() => post({ type: "helpLightPress" })}>선생님 조용히 부르기</button>}
      {view.phase === "failed" && <button type="button" className="hp-cta-quiet" data-help-press="" onClick={() => post({ type: "helpLightPress" })}>다시 보내기</button>}
      {lit && view.phase !== "sending" && <button type="button" className="hp-cta-quiet" data-help-clear="" onClick={() => post({ type: "helpLightClear" })}>{FINE}</button>}
    </div>
  );
}
