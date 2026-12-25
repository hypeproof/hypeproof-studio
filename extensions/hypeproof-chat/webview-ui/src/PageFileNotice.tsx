// The answer to "내가 만든 화면 파일로 저장" (pageFileView.ts): one line, a file name set apart, at most two buttons.
import { useEffect, useRef } from "react";
import type { PageFileAction, PageFileView } from "../../src/pageFileView";

export function PageFileNotice({ view, onPress }: { view: PageFileView; onPress: (id: string, action: PageFileAction) => void }) {
  const line = useRef<HTMLDivElement>(null);
  // In a low or narrow window the panel scrolls and the message box covers its lower edge. An answer that begins above the box
  // and ends under it hides its last words or its buttons, so a new one moves the panel up by what is covered.
  useEffect(() => {
    const panel = line.current?.closest?.(".hps-shell"), box = panel?.querySelector(".hps-input-area");
    const covered = box && line.current ? line.current.getBoundingClientRect().bottom - box.getBoundingClientRect().top : 0;
    if (panel && covered > 0) panel.scrollTop += Math.ceil(covered);
  }, [view.id]);
  return (
    <div ref={line} className="hps-preview-recovery" role="status" aria-live="polite" data-testid="page-file" data-kind={view.kind}>
      <p className="hps-preview-recovery-text">
        {view.text}{view.names ? <> <strong>{view.names}</strong></> : null}
        {view.note ? <span className="hps-preview-recovery-solo">{view.note}</span> : null}
      </p>
      {view.actions.map(({ action, label }) => <button key={action} type="button" className="hp-cta-quiet" onClick={() => onPress(view.id, action)}>{label}</button>)}
    </div>
  );
}
