import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import {
  cancelNote,
  compositeEditor,
  confirmNote,
  copyPng,
  createEditor,
  deleteSelected,
  downloadPng,
  editAt,
  editSelected,
  exportAnnotations,
  fromPx,
  pointerDown,
  pointerMove,
  pointerUp,
  redo,
  restoreEditor,
  setText as writeCalloutText,
  setTool,
  undo,
  type AnnotationDocument,
  type EditorState,
  type ExportBundle,
  type Tool,
} from '../../../../packages/screenshot-callout/src/index.ts';
import { useDialogFocus } from './dialogFocus';
import { imeComposing } from './imeGuard';
import './modalSurface.css';

const TOOLS: { id: Tool; label: string }[] = [
  { id: 'select', label: '선택' },
  { id: 'callout', label: '말풍선' },
  { id: 'box', label: '영역' },
  { id: 'arrow', label: '화살표' },
];

const isMac = () => /Mac|iPhone|iPad/.test(globalThis.navigator?.platform || globalThis.navigator?.userAgent || '');

export function isAnnotatorUndoShortcut(e: Pick<KeyboardEvent, 'key' | 'code' | 'altKey' | 'shiftKey' | 'ctrlKey' | 'metaKey' | 'isComposing'>, mac = isMac()) {
  if ((e.key.toLowerCase() !== 'z' && e.code !== 'KeyZ') || e.altKey || e.isComposing) return false;
  return mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
}

/** Studio chat adapter over the standalone screenshot-callout core. */
export function CalloutAnnotatorDialog({ imageSrc, document: initialDocument, allowSkip, onSkip, onConfirm, onClose }: {
  imageSrc: string;
  document?: AnnotationDocument;
  allowSkip: boolean;
  onSkip: () => void;
  onConfirm: (bundle: ExportBundle) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null), canvas = useRef<HTMLCanvasElement>(null), image = useRef<HTMLImageElement | null>(null);
  const title = useId(), noteId = useId();
  const [state, setState] = useState<EditorState | null>(null);
  const [note, setNote] = useState('');
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => { const element = dialog.current!; element.showModal(); return () => element.close(); }, []);
  useDialogFocus(dialog, { open: true, kind: 'modal', keepFocusOnDismiss: true, onDismiss: onClose });

  useEffect(() => {
    const img = new Image();
    img.onload = () => {
      image.current = img;
      setState(initialDocument ? restoreEditor(initialDocument) : createEditor(img.naturalWidth, img.naturalHeight));
      setReady(true);
    };
    img.src = imageSrc;
  }, [imageSrc, initialDocument]);

  useLayoutEffect(() => {
    if (!state || !image.current || !canvas.current) return;
    const preview = state.editingId ? { ...state, document: writeCalloutText(state.document, state.editingId, note) } : state;
    compositeEditor(canvas.current, image.current, preview);
  }, [state, note]);
  useLayoutEffect(() => {
    // layout-loop-ok: copies the selected mark's saved text into the note field when editing starts.
    if (!state?.editingId) return;
    const item = state.document.items.find(entry => entry.id === state.editingId);
    setNote(item?.text ?? '');
  }, [state?.editingId]);

  const local = (event: { clientX: number; clientY: number }) => {
    const box = canvas.current!.getBoundingClientRect();
    return fromPx(event.clientX - box.left, event.clientY - box.top, box.width, box.height);
  };

  const confirm = () => {
    if (!state || !image.current || !canvas.current) return;
    const typed = (document.getElementById(noteId) as HTMLInputElement | null)?.value ?? note;
    const finished = state.editingId ? confirmNote(state, typed) : state;
    onConfirm(exportAnnotations(canvas.current, image.current, finished.document));
  };

  return <dialog ref={dialog} className="hp-modal hps-callout" aria-labelledby={title} data-testid="callout-annotator"
    onKeyDown={event => {
      if (imeComposing(event)) { if (event.key === 'Escape') event.preventDefault(); return; }
      if (!state) return;
      if (isAnnotatorUndoShortcut(event.nativeEvent)) {
        event.preventDefault(); event.stopPropagation();
        setState(event.shiftKey ? redo(state) : undo(state));
        return;
      }
      const mac = isMac();
      const mod = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      if (mod && event.key === 'Enter') { event.preventDefault(); confirm(); return; }
      if (event.key === 'Enter' && state.editingId) { event.preventDefault(); setState(confirmNote(state, note)); return; }
      if (event.key === 'Enter' && state.selectedId && !state.editingId) { event.preventDefault(); setState(editSelected(state)); return; }
      if (event.key === 'Escape') {
        event.preventDefault();
        if (state.editingId) setState(cancelNote(state));
        else onClose();
        return;
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && !state.editingId && (event.target as HTMLElement).tagName !== 'INPUT') {
        event.preventDefault();
        setState(deleteSelected(state));
      }
    }}
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <h2 id={title}>스크린샷에 표시하기</h2>
    <p className="hps-callout-lead">누르거나 끌어서 번호 표시를 넣고, 어디를 어떻게 바꿀지 적어 주세요.</p>
    <div className="hps-callout-tools" role="toolbar" aria-label="표시 도구">
      {TOOLS.map(tool => <button key={tool.id} type="button" aria-pressed={state?.tool === tool.id} disabled={!ready}
        onClick={() => state && setState(setTool(state, tool.id))}>{tool.label}</button>)}
      <button type="button" disabled={!state?.past.length} onClick={() => state && setState(undo(state))}>실행 취소</button>
      <button type="button" disabled={!state?.future.length} onClick={() => state && setState(redo(state))}>다시 실행</button>
      <button type="button" disabled={!state?.selectedId} onClick={() => state && setState(editSelected(state))}>수정</button>
      <button type="button" disabled={!state?.selectedId} onClick={() => state && setState(deleteSelected(state))}>지우기</button>
    </div>
    <p className="hps-callout-hint">드래그 이동 · 더블클릭 수정 · Delete 삭제</p>
    <canvas ref={canvas} className="hps-callout-canvas" tabIndex={0} aria-label="표시할 스크린샷"
      onPointerDown={event => { if (!state || event.button !== 0) return; event.currentTarget.setPointerCapture(event.pointerId); setState(pointerDown(state, local(event))); }}
      onPointerMove={event => { if (!state?.draft) return; setState(pointerMove(state, local(event))); }}
      onPointerUp={event => { if (!state) return; setState(pointerUp(state, local(event))); }}
      onDoubleClick={event => { if (!state) return; setState(editAt(state, local(event))); }} />
    {state?.editingId && <label className="hps-callout-note" htmlFor={noteId}>수정 요청
      <input id={noteId} value={note} maxLength={200} placeholder="여기를 이렇게 바꿔줘" aria-label="수정 요청"
        onChange={event => setNote(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter' && !imeComposing(event)) { event.preventDefault(); setState(confirmNote(state, note)); } }} />
    </label>}
    <div className="hps-callout-tools">
      {allowSkip && <button type="button" onClick={onSkip}>그냥 첨부</button>}
      <button type="button" disabled={!ready} onClick={() => { if (state && canvas.current && image.current) void copyPng(compositeEditor(canvas.current, image.current, state)); }}>복사</button>
      <button type="button" disabled={!ready} onClick={() => { if (state && canvas.current && image.current) downloadPng(compositeEditor(canvas.current, image.current, state)); }}>PNG 저장</button>
      <button type="button" onClick={onClose}>닫기</button>
      <button type="button" disabled={!ready} onClick={confirm}>채팅에 넣기</button>
    </div>
  </dialog>;
}
