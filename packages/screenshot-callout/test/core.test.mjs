import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addCallout,
  cancelNote,
  confirmNote,
  createEditor,
  deleteSelected,
  editAt,
  editSelected,
  emptyDocument,
  fromPx,
  placeBubble,
  pointerDown,
  pointerMove,
  pointerUp,
  promptSummary,
  redo,
  restoreEditor,
  setTool,
  structuredExport,
  undo,
} from "../src/index.ts";

test("normalized coordinates stay in 0..1 across resize", () => {
  const a = fromPx(80, 40, 160, 80);
  const b = fromPx(160, 80, 320, 160);
  assert.deepEqual(a, { x: 0.5, y: 0.5 });
  assert.deepEqual(b, { x: 0.5, y: 0.5 });
  assert.deepEqual(fromPx(-10, 999, 100, 100), { x: 0, y: 1 });
});

test("callout bubbles stay inside the image near every edge", () => {
  for (const anchor of [{ x: 0.02, y: 0.02 }, { x: 0.98, y: 0.02 }, { x: 0.02, y: 0.98 }, { x: 0.98, y: 0.98 }]) {
    const bubble = placeBubble(anchor);
    assert.ok(bubble.x >= 0 && bubble.y >= 0);
    assert.ok(bubble.x + bubble.w <= 1.0001 && bubble.y + bubble.h <= 1.0001);
  }
});

test("numbered callouts increment and export a structured prompt", () => {
  let doc = emptyDocument(200, 100);
  doc = addCallout(doc, { x: 0.2, y: 0.3 }, "버튼을 크게");
  doc = addCallout(doc, { x: 0.7, y: 0.6 }, "제목을 바꿔");
  assert.equal(doc.items[0].number, 1);
  assert.equal(doc.items[1].number, 2);
  const payload = structuredExport(doc);
  assert.equal(payload.items.length, 2);
  assert.equal(payload.items[0].kind, "callout");
  assert.ok(payload.items[0].bbox.w > 0);
  const prompt = promptSummary(doc);
  assert.equal(prompt, "첨부한 스크린샷의 번호 표시대로 수정해 주세요:\n1. 버튼을 크게\n2. 제목을 바꿔");
  assert.doesNotMatch(prompt, /0\.\d+/);
  assert.ok(payload.items[0].bbox.x >= 0);
});

test("undo and redo restore document snapshots", () => {
  let state = createEditor(100, 100);
  state = pointerDown(state, { x: 0.4, y: 0.4 });
  assert.equal(state.document.items.length, 1);
  assert.equal(state.editingId, state.document.items[0].id);
  state = confirmNote(state, "여기");
  assert.equal(state.document.items[0].text, "여기");
  assert.equal(state.tool, "callout");
  state = undo(state);
  assert.equal(state.document.items[0].text, "");
  state = undo(state);
  assert.equal(state.document.items.length, 0);
  state = redo(state);
  assert.equal(state.document.items.length, 1);
});

test("escape on an empty new callout removes it", () => {
  let state = createEditor(100, 100);
  state = pointerDown(state, { x: 0.5, y: 0.5 });
  assert.equal(state.document.items.length, 1);
  state = cancelNote(state);
  assert.equal(state.document.items.length, 0);
});

test("box and arrow tools commit on pointer up, delete removes the selection", () => {
  let state = createEditor(100, 100);
  state = setTool(state, "box");
  state = pointerDown(state, { x: 0.1, y: 0.1 });
  state = pointerMove(state, { x: 0.4, y: 0.5 });
  state = pointerUp(state, { x: 0.4, y: 0.5 });
  assert.equal(state.document.items[0].kind, "box");
  state = confirmNote(state, "이 영역");
  state = setTool(state, "arrow");
  state = pointerDown(state, { x: 0.2, y: 0.8 });
  state = pointerUp(state, { x: 0.8, y: 0.2 });
  assert.equal(state.document.items[1].kind, "arrow");
  state = confirmNote(state, "여기로");
  state = setTool(state, "select");
  state = pointerDown(state, { x: 0.25, y: 0.3 });
  state = pointerUp(state, { x: 0.25, y: 0.3 });
  state = deleteSelected(state);
  assert.equal(state.document.items.length, 1);
  assert.equal(state.document.items[0].kind, "arrow");
});

test("double-click or Enter path reopens an existing mark for editing", () => {
  let state = createEditor(100, 100);
  state = pointerDown(state, { x: 0.4, y: 0.4 });
  state = confirmNote(state, "처음 문구");
  const id = state.document.items[0].id;
  state = editAt(state, { x: 0.4, y: 0.4 });
  assert.equal(state.editingId, id);
  state = confirmNote(state, "고친 문구");
  assert.equal(state.document.items[0].text, "고친 문구");
  state = { ...state, selectedId: id };
  state = editSelected(state);
  assert.equal(state.editingId, id);
  const restored = restoreEditor(state.document);
  assert.equal(restored.document.items[0].text, "고친 문구");
});
