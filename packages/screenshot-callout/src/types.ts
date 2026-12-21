/** Normalized 0..1 coordinates. Independent of viewport, DPR, and resize. */
export type Unit = number;

export interface Point {
  readonly x: Unit;
  readonly y: Unit;
}

export interface Rect {
  readonly x: Unit;
  readonly y: Unit;
  readonly w: Unit;
  readonly h: Unit;
}

export type Tool = "select" | "callout" | "box" | "arrow";

export type ItemKind = "callout" | "box" | "arrow";

interface ItemBase {
  readonly id: string;
  readonly number: number;
  readonly text: string;
}

export interface CalloutItem extends ItemBase {
  readonly kind: "callout";
  readonly anchor: Point;
  readonly bubble: Rect;
}

export interface BoxItem extends ItemBase {
  readonly kind: "box";
  readonly rect: Rect;
}

export interface ArrowItem extends ItemBase {
  readonly kind: "arrow";
  readonly from: Point;
  readonly to: Point;
}

export type AnnotationItem = CalloutItem | BoxItem | ArrowItem;

export interface AnnotationDocument {
  readonly version: 1;
  readonly imageWidth: number;
  readonly imageHeight: number;
  readonly items: readonly AnnotationItem[];
}

export type Draft =
  | { readonly kind: "callout"; readonly anchor: Point }
  | { readonly kind: "box"; readonly start: Point; readonly current: Point }
  | { readonly kind: "arrow"; readonly from: Point; readonly current: Point }
  | { readonly kind: "move"; readonly id: string; readonly origin: Point; readonly current: Point; readonly before: AnnotationDocument };

export interface EditorState {
  readonly document: AnnotationDocument;
  readonly tool: Tool;
  readonly selectedId: string | null;
  readonly draft: Draft | null;
  readonly editingId: string | null;
  readonly past: readonly AnnotationDocument[];
  readonly future: readonly AnnotationDocument[];
}

export interface StructuredItem {
  readonly number: number;
  readonly kind: ItemKind;
  readonly text: string;
  readonly bbox: Rect;
  readonly anchor: Point;
}

export interface StructuredExport {
  readonly version: 1;
  readonly imageWidth: number;
  readonly imageHeight: number;
  readonly items: readonly StructuredItem[];
}

export interface CompositeResult {
  readonly pngBytes: Uint8Array;
  readonly pngDataUrl: string;
  readonly width: number;
  readonly height: number;
}

export interface ExportBundle {
  readonly composite: CompositeResult;
  readonly document: AnnotationDocument;
  readonly payload: StructuredExport;
  readonly prompt: string;
}

export const NOTE_MAX = 200;
export const ITEM_LIMIT = 12;
