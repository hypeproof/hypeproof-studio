// One calm line and one button (pageAsk.ts). The button writes into the message field; it never sends.
import type { PageAsk } from "../../src/pageAsk";

export function PageAskNotice({ ask, onWrite }: { ask: PageAsk; onWrite: () => void }) {
  return (
    <div className="hps-preview-recovery" role="status" aria-live="polite" data-testid="page-ask">
      <p className="hps-preview-recovery-text">{ask.line}</p>
      <button type="button" className="hps-preview-recovery-action" onClick={onWrite}>{ask.action}</button>
    </div>
  );
}
