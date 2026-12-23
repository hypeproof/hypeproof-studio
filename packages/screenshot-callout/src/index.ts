export type {
  AnnotationDocument,
  AnnotationItem,
  ArrowItem,
  BoxItem,
  CalloutItem,
  CompositeResult,
  Draft,
  EditorState,
  ExportBundle,
  ItemKind,
  Point,
  Rect,
  StructuredExport,
  StructuredItem,
  Tool,
  Unit,
} from "./types.ts";
export { ITEM_LIMIT, NOTE_MAX } from "./types.ts";
export { clamp01, fromPx, point, rectFromPoints, toPx } from "./geometry.ts";
export { placeBubble } from "./layout.ts";
export {
  addArrow,
  addBox,
  addCallout,
  emptyDocument,
  hitTest,
  moveItem,
  nextNumber,
  promptSummary,
  removeItem,
  setText,
  structuredExport,
} from "./document.ts";
export {
  beginEdit,
  cancelNote,
  confirmNote,
  createEditor,
  deleteSelected,
  editAt,
  editSelected,
  pointerDown,
  pointerMove,
  pointerUp,
  previewDocument,
  redo,
  restoreEditor,
  setTool,
  undo,
} from "./editor.ts";
export { compositeDocument, compositeEditor, pngMagic } from "./compositor.ts";
export { exportAnnotations } from "./export.ts";
export { copyPng, downloadPng, pngBlob } from "./clipboard.ts";
export { mountAnnotator, type AnnotatorHandle, type AnnotatorOptions } from "./ui.ts";
