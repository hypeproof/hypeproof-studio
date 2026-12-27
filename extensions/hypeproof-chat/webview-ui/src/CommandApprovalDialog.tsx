import {useEffect,useRef,type CSSProperties} from 'react';
import {commandApprovalPurposeText,describeCommand,compactDestructiveNote,COMPACT_DESTRUCTIVE_TITLE,type CommandApprovalPrompt,type CommandApprovalChoice} from '../../src/commandApprovalPrompt';
import {TASK_COMMAND_ALLOW_LABEL} from '../../src/taskCommandAllow';
import {normalizeTextSize} from '../../src/textSize';
import {useDialogFocus} from './dialogFocus';
import {imeComposing} from './imeGuard';
import {finishModal} from './modalMotion';
import './modalSurface.css';
import './writeApprovalDialog.css';
const visible = (value:string) => value.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/g,ch=>`\\u${ch.charCodeAt(0).toString(16).padStart(4,'0')}`);
export function CommandApprovalDialog({prompt,onAnswer,textSize,compact=false}:{prompt:CommandApprovalPrompt;onAnswer:(id:string,choice:CommandApprovalChoice)=>void;textSize?:unknown;/** ux.coach_layout compact: calmer wording only. */compact?:boolean}) {
  const dialog=useRef<HTMLDialogElement>(null),answered=useRef(false),composing=useRef(false);
  const initial='[data-command-deny]';
  const reason=typeof prompt.reason==='string'&&prompt.reason.replace(/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]+/g,' ').trim()||'왜 필요한지 알려주지 않았어요';
  const finish=(choice:CommandApprovalChoice)=>{if(answered.current)return;answered.current=true;finishModal(dialog.current,()=>onAnswer(prompt.id,choice));};
  useDialogFocus(dialog,{open:true,kind:'modal',initialFocus:initial});
  useEffect(()=>{const node=dialog.current;node?.showModal();node?.querySelector<HTMLButtonElement>(initial)?.focus();return()=>node?.close();},[]);
  return <dialog ref={dialog} className="hps-write-approval hps-command-approval hp-modal" data-destructive={prompt.destructive} aria-labelledby="command-approval-purpose" style={{'--hp-font-caption':`calc(14px + ${{base:0,large:2,xlarge:4}[normalizeTextSize(textSize)]}px)`,'--hp-font-body':`calc(16px + ${{base:0,large:2,xlarge:4}[normalizeTextSize(textSize)]}px)`} as CSSProperties}
    onCancel={e=>{e.preventDefault();if(!composing.current)finish('deny');}} onCompositionStart={()=>{composing.current=true;}} onCompositionEnd={()=>{composing.current=false;}}
    onKeyDownCapture={e=>{if(imeComposing(e,composing.current)){e.stopPropagation();return;}if(e.key==='Escape'){e.preventDefault();e.stopPropagation();finish('deny');}}}>
    <h2 id="command-approval-purpose">{compact&&prompt.purpose==='destructive'?COMPACT_DESTRUCTIVE_TITLE:commandApprovalPurposeText(prompt.purpose)}</h2>
    <p className="hps-command-reason" data-command-reason>{reason}</p>
    <details className="hps-command-details"><summary>명령 자세히 보기</summary>
      <pre className="hps-command-code" tabIndex={0} aria-label="실행할 명령"><code>{'$ '+visible(prompt.command)}</code></pre></details>
    <p className="hps-command-describes" data-command-describes>{describeCommand(prompt.command)}</p>
    {prompt.outward && <p className="hps-command-destination" data-command-destination>{prompt.outward.destinations.length ? `보내는 곳: ${prompt.outward.destinations.slice(0,5).map(visible).join(', ')}${prompt.outward.destinations.length>5?` 외 ${prompt.outward.destinations.length-5}곳`:''}` : '보내는 곳을 알 수 없어요'}</p>}
    {prompt.outward && <p className="hps-command-destination-note">{prompt.outward.remembers ? '허락하면 이 작업 폴더에서는 같은 곳으로 보낼 때 다시 묻지 않아요' : '보내는 곳을 알 수 없어서 다음에도 다시 물어요'}</p>}
    {prompt.destructive && (compact ? <p className="hps-command-warning hps-command-warning-compact">{compactDestructiveNote(prompt.command)}</p> : <p className="hps-command-warning">되돌릴 수 없어요</p>)}
    <p className="hps-command-refusal" data-command-refusal>거절하면 여기서 멈추고 다시 물어요</p>
    <div className="hps-write-actions"><button type="button" data-command-deny data-weight="primary" onClick={()=>finish('deny')}>거절</button><button type="button" data-command-allow data-weight="quiet" onClick={()=>finish('allow')}>허락</button>
      {!prompt.destructive && prompt.rememberAllowed && <button type="button" data-weight="quiet" onClick={()=>finish('remember')}>{TASK_COMMAND_ALLOW_LABEL}</button>}</div>
  </dialog>;
}
