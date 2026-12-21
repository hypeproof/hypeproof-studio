import { addArrow, addBox, addCallout, emptyDocument, hitTest, moveItem, removeItem, setText } from "./document.ts";
import { point, rectFromPoints } from "./geometry.ts";
import type { AnnotationDocument, Draft, EditorState, Point, Tool } from "./types.ts";

export function createEditor(imageWidth: number, imageHeight: number): EditorState {
  return restoreEditor(emptyDocument(imageWidth, imageHeight));
}

export function restoreEditor(document: AnnotationDocument): EditorState {
  return {
    document,
    tool: "callout",
    selectedId: null,
    draft: null,
    editingId: null,
    past: [],
    future: [],
  };
}

export function setTool(state: EditorState, tool: Tool): EditorState {
  return { ...state, tool, draft: null, editingId: null };
}

export function pointerDown(state: EditorState, p: Point): EditorState {
  const at = point(p.x, p.y);
  if (state.editingId) return state;
  const hit = hitTest(state.document, at);
  if (hit) {
    return { ...state, selectedId: hit.id, draft: { kind: "move", id: hit.id, origin: at, current: at, before: state.document } };
  }
  if (state.tool === "select") return { ...state, selectedId: null };
  if (state.tool === "callout") {
    return commit(state, addCallout(state.document, at), (doc) => doc.items.at(-1)?.id ?? null, true);
  }
  if (state.tool === "box") return { ...state, draft: { kind: "box", start: at, current: at }, selectedId: null };
  return { ...state, draft: { kind: "arrow", from: at, current: at }, selectedId: null };
}

export function pointerMove(state: EditorState, p: Point): EditorState {
  if (!state.draft) return state;
  const at = point(p.x, p.y);
  if (state.draft.kind === "move") {
    const dx = at.x - state.draft.current.x;
    const dy = at.y - state.draft.current.y;
    return {
      ...state,
      document: moveItem(state.document, state.draft.id, dx, dy),
      draft: { ...state.draft, current: at },
    };
  }
  if (state.draft.kind === "box") return { ...state, draft: { ...state.draft, current: at } };
  if (state.draft.kind === "arrow") return { ...state, draft: { ...state.draft, current: at } };
  return state;
}

export function pointerUp(state: EditorState, p: Point): EditorState {
  const at = point(p.x, p.y);
  const draft = state.draft;
  if (!draft) return state;
  if (draft.kind === "move") {
    const moved = draft.origin.x !== draft.current.x || draft.origin.y !== draft.current.y;
    return moved ? commit({ ...state, document: draft.before }, state.document, () => draft.id, false) : { ...state, draft: null, document: draft.before };
  }
  if (draft.kind === "box") {
    const next = addBox(state.document, rectFromPoints(draft.start, at));
    if (next === state.document) return { ...state, draft: null };
    return commit(state, next, (doc) => doc.items.at(-1)?.id ?? null, true);
  }
  if (draft.kind === "arrow") {
    const next = addArrow(state.document, draft.from, at);
    if (next === state.document) return { ...state, draft: null };
    return commit(state, next, (doc) => doc.items.at(-1)?.id ?? null, true);
  }
  return { ...state, draft: null };
}

export function confirmNote(state: EditorState, text: string): EditorState {
  if (!state.editingId) return state;
  const next = setText(state.document, state.editingId, text);
  return { ...commit(state, next, () => state.editingId, false), editingId: null };
}

export function cancelNote(state: EditorState): EditorState {
  if (!state.editingId) return { ...state, draft: null };
  const id = state.editingId;
  const item = state.document.items.find((entry) => entry.id === id);
  const dropEmpty = item && !item.text;
  if (dropEmpty) return { ...undo(state), editingId: null };
  return { ...state, editingId: null, selectedId: id, draft: null };
}

export function editSelected(state: EditorState): EditorState {
  if (!state.selectedId) return state;
  return beginEdit(state, state.selectedId);
}

export function beginEdit(state: EditorState, id: string): EditorState {
  if (!state.document.items.some((item) => item.id === id)) return state;
  return { ...state, selectedId: id, editingId: id, draft: null };
}

export function editAt(state: EditorState, p: Point): EditorState {
  const hit = hitTest(state.document, point(p.x, p.y));
  return hit ? beginEdit(state, hit.id) : state;
}

export function deleteSelected(state: EditorState): EditorState {
  if (!state.selectedId || state.editingId) return state;
  return commit(state, removeItem(state.document, state.selectedId), () => null, false);
}

export function undo(state: EditorState): EditorState {
  const previous = state.past.at(-1);
  if (!previous) return state;
  return {
    ...state,
    document: previous,
    past: state.past.slice(0, -1),
    future: [state.document, ...state.future],
    selectedId: null,
    draft: null,
    editingId: null,
  };
}

export function redo(state: EditorState): EditorState {
  const next = state.future[0];
  if (!next) return state;
  return {
    ...state,
    document: next,
    past: [...state.past, state.document],
    future: state.future.slice(1),
    selectedId: null,
    draft: null,
    editingId: null,
  };
}

export function previewDocument(state: EditorState): AnnotationDocument {
  const draft = state.draft;
  if (!draft || draft.kind === "move" || draft.kind === "callout") return state.document;
  if (draft.kind === "box") {
    return addBox(state.document, rectFromPoints(draft.start, draft.current));
  }
  return addArrow(state.document, draft.from, draft.current);
}

function commit(
  state: EditorState,
  document: AnnotationDocument,
  selected: (doc: AnnotationDocument) => string | null,
  openNote: boolean,
): EditorState {
  if (document === state.document) return { ...state, draft: null };
  const selectedId = selected(document);
  return {
    ...state,
    document,
    past: [...state.past, state.document],
    future: [],
    selectedId,
    draft: null,
    editingId: openNote ? selectedId : null,
    tool: state.tool,
  };
}

export type { Draft };
