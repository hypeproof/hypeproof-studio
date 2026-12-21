import { copyPng, downloadPng } from "./clipboard.ts";
import { compositeEditor } from "./compositor.ts";
import {
  cancelNote,
  confirmNote,
  createEditor,
  deleteSelected,
  editAt,
  editSelected,
  pointerDown,
  pointerMove,
  pointerUp,
  redo,
  restoreEditor,
  setTool,
  undo,
} from "./editor.ts";
import type { AnnotationDocument } from "./types.ts";
import { exportAnnotations } from "./export.ts";
import { fromPx } from "./geometry.ts";
import type { EditorState, ExportBundle, Tool } from "./types.ts";

export interface AnnotatorOptions {
  imageSrc: string;
  document?: AnnotationDocument;
  confirmLabel?: string;
  skipLabel?: string;
  onConfirm: (bundle: ExportBundle) => void;
  onSkip?: () => void;
  onCancel: () => void;
}

export interface AnnotatorHandle {
  destroy(): void;
}

const TOOLS: { id: Tool; label: string }[] = [
  { id: "select", label: "선택" },
  { id: "callout", label: "말풍선" },
  { id: "box", label: "영역" },
  { id: "arrow", label: "화살표" },
];

/** Mount a self-contained annotator. No Studio imports. */
export function mountAnnotator(root: HTMLElement, options: AnnotatorOptions): AnnotatorHandle {
  const image = new Image();
  let state: EditorState | null = null;
  let destroyed = false;
  const wrap = document.createElement("div");
  wrap.className = "hps-callout-annotator";
  wrap.setAttribute("role", "dialog");
  wrap.setAttribute("aria-label", "스크린샷에 표시하기");
  wrap.tabIndex = -1;
  root.append(wrap);

  const style = document.createElement("style");
  style.textContent = CSS;
  wrap.append(style);

  const toolbar = document.createElement("div");
  toolbar.className = "hps-callout-tools";
  toolbar.setAttribute("role", "toolbar");
  wrap.append(toolbar);

  const stage = document.createElement("div");
  stage.className = "hps-callout-stage";
  wrap.append(stage);

  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-label", "표시할 스크린샷");
  stage.append(canvas);

  const note = document.createElement("input");
  note.type = "text";
  note.className = "hps-callout-note";
  note.placeholder = "여기를 이렇게 바꿔줘";
  note.setAttribute("aria-label", "수정 요청");
  note.hidden = true;
  wrap.append(note);

  const actions = document.createElement("div");
  actions.className = "hps-callout-actions";
  wrap.append(actions);

  const paint = () => {
    if (!state) return;
    compositeEditor(canvas, image, state);
    for (const button of toolbar.querySelectorAll("button[data-tool]")) {
      button.setAttribute("aria-pressed", button.getAttribute("data-tool") === state.tool ? "true" : "false");
    }
    note.hidden = !state.editingId;
    editBtn.disabled = !state.selectedId;
    delBtn.disabled = !state.selectedId;
    undoBtn.disabled = !state.past.length;
    redoBtn.disabled = !state.future.length;
    if (state.editingId && document.activeElement !== note) {
      const item = state.document.items.find((entry) => entry.id === state!.editingId);
      note.value = item?.text ?? "";
      note.focus();
    }
  };

  const apply = (next: EditorState) => {
    state = next;
    paint();
  };

  for (const tool of TOOLS) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.tool = tool.id;
    button.textContent = tool.label;
    button.addEventListener("click", () => state && apply(setTool(state, tool.id)));
    toolbar.append(button);
  }
  const undoBtn = button("실행 취소", () => state && apply(undo(state)));
  const redoBtn = button("다시 실행", () => state && apply(redo(state)));
  const editBtn = button("수정", () => state && apply(editSelected(state)));
  const delBtn = button("지우기", () => state && apply(deleteSelected(state)));
  toolbar.append(undoBtn, redoBtn, editBtn, delBtn);
  const hint = document.createElement("p");
  hint.className = "hps-callout-hint";
  hint.textContent = "드래그 이동 · 더블클릭 수정 · Delete 삭제";
  wrap.append(hint);

  const skip = button(options.skipLabel ?? "그냥 첨부", () => options.onSkip?.());
  const copy = button("복사", () => {
    if (!state) return;
    void copyPng(compositeEditor(canvas, image, state));
  });
  const download = button("PNG 저장", () => {
    if (!state) return;
    downloadPng(compositeEditor(canvas, image, state));
  });
  const confirm = button(options.confirmLabel ?? "채팅에 넣기", () => {
    if (!state) return;
    options.onConfirm(exportAnnotations(canvas, image, state.document));
  });
  const cancel = button("닫기", () => options.onCancel());
  if (options.onSkip) actions.append(skip);
  actions.append(copy, download, cancel, confirm);

  const local = (event: { clientX: number; clientY: number }) => {
    const box = canvas.getBoundingClientRect();
    return fromPx(event.clientX - box.left, event.clientY - box.top, box.width, box.height);
  };
  canvas.addEventListener("pointerdown", (event) => {
    if (!state || event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    apply(pointerDown(state, local(event)));
  });
  canvas.addEventListener("pointermove", (event) => {
    if (!state?.draft) return;
    apply(pointerMove(state, local(event)));
  });
  canvas.addEventListener("pointerup", (event) => {
    if (!state) return;
    apply(pointerUp(state, local(event)));
  });
  canvas.addEventListener("dblclick", (event) => {
    if (!state) return;
    apply(editAt(state, local(event)));
  });

  const onKey = (event: KeyboardEvent) => {
    if (!state || event.isComposing) return;
    const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
    const mod = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
    if (mod && (event.key.toLowerCase() === "z" || event.code === "KeyZ")) {
      event.preventDefault();
      apply(event.shiftKey ? redo(state) : undo(state));
      return;
    }
    if (mod && event.key === "Enter") {
      event.preventDefault();
      confirm.click();
      return;
    }
    if (event.key === "Enter" && state.editingId) {
      event.preventDefault();
      apply(confirmNote(state, note.value));
      return;
    }
    if (event.key === "Enter" && state.selectedId && !state.editingId) {
      event.preventDefault();
      apply(editSelected(state));
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      if (state.editingId) apply(cancelNote(state));
      else options.onCancel();
      return;
    }
    if ((event.key === "Delete" || event.key === "Backspace") && !state.editingId) {
      event.preventDefault();
      apply(deleteSelected(state));
    }
  };
  wrap.addEventListener("keydown", onKey);
  note.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      if (state) apply(confirmNote(state, note.value));
    }
  });

  image.onload = () => {
    if (destroyed) return;
    state = options.document ? restoreEditor(options.document) : createEditor(image.naturalWidth, image.naturalHeight);
    paint();
    wrap.focus();
  };
  image.src = options.imageSrc;

  return {
    destroy() {
      destroyed = true;
      wrap.remove();
    },
  };
}

function button(label: string, onClick: () => void): HTMLButtonElement {
  const el = document.createElement("button");
  el.type = "button";
  el.textContent = label;
  el.addEventListener("click", onClick);
  return el;
}

const CSS = `
.hps-callout-annotator{display:flex;flex-direction:column;gap:8px;padding:12px;background:Canvas;color:CanvasText;font:14px/1.4 sans-serif;max-width:100%}
.hps-callout-tools,.hps-callout-actions{display:flex;flex-wrap:wrap;gap:6px}
.hps-callout-annotator button{min-height:44px;min-width:44px;padding:0 12px;border:1px solid ButtonBorder;background:ButtonFace;color:ButtonText;border-radius:8px}
.hps-callout-annotator button[aria-pressed="true"]{outline:2px solid Highlight;font-weight:700}
.hps-callout-annotator button:disabled{opacity:1;color:GrayText;border-color:GrayText;background:Canvas}
.hps-callout-hint{margin:0;font-size:12px;opacity:.85}
.hps-callout-stage{overflow:auto;max-height:70vh;background:#111}
.hps-callout-stage canvas{display:block;max-width:100%;height:auto;touch-action:none;cursor:crosshair}
.hps-callout-note{min-height:44px;padding:8px;font:inherit}
@media (forced-colors: active){
  .hps-callout-annotator button[aria-pressed="true"]{outline:3px solid Highlight}
}
`;
