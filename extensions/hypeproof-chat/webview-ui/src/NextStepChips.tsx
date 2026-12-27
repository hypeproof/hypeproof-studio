import { useId } from 'react';
import { nextSteps, type NextSteps } from './nextStepsParser';

const SHOWN_STEPS = 3;

/**
 * `nextSteps`, except that a well-formed block with more arrow lines than the row shows is still a block:
 * the first three are the steps and the rest are dropped, so the long list never reads as prose.
 * Every dropped line must itself be a valid step; anything else leaves the text as it is.
 */
export function nextStepsCapped(text: string): NextSteps | null {
  const found = nextSteps(text);
  if (found || !text) return found;
  const lines = text.split('\n');
  let header = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (/^다음에 해볼 만한 것:?$/.test(lines[i].trim())) { header = i; break; }
  if (header < 0) return null;
  const arrows = lines.slice(header + 1).map(line => line.replace(/\r$/, '').trimEnd()).filter(line => line.trim());
  if (arrows.length <= SHOWN_STEPS || !arrows.every(line => line.startsWith('→ '))) return null;
  const head = lines.slice(0, header + 1);
  const shown = nextSteps([...head, ...arrows.slice(0, SHOWN_STEPS)].join('\n'));
  if (!shown || arrows.slice(SHOWN_STEPS).some(line => !nextSteps([...head, line].join('\n')))) return null;
  return shown;
}

/**
 * Compact coach layout (`ux.coach_layout`): the steps the coach itself offered in a trailing
 * "다음에 해볼 만한 것" block (nextStepsParser.ts), as a wrapping row of single-line pills under the
 * latest answer. A press hands the text to the same path as every other chip: it fills the composer
 * and never sends. Not ChipRack: that component and its `hps-chip*` classes stay as they are.
 */
export function NextStepChips({ steps, onPick }: { steps: string[]; onPick: (text: string) => void }) {
  const labelId = useId();
  return <div className="hps-next-steps" role="group" aria-labelledby={labelId}>
    <div id={labelId} className="hps-next-steps-label">다음에 해볼 만한 것</div>
    <div className="hps-next-steps-list">
      {steps.map((step, i) => <button key={i} type="button" className="hps-next-step" data-hp-tooltip="탭하면 입력창에 들어가요" onClick={() => onPick(step)}>
        {step}
      </button>)}
    </div>
  </div>;
}
