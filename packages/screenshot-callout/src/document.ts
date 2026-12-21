import { clampRect, dist, distToSegment, point, rectFromPoints, translatePoint, translateRect } from "./geometry.ts";
import { calloutBBox, placeBubble } from "./layout.ts";
import {
  ITEM_LIMIT,
  NOTE_MAX,
  type AnnotationDocument,
  type AnnotationItem,
  type ArrowItem,
  type BoxItem,
  type CalloutItem,
  type Point,
  type Rect,
  type StructuredExport,
  type StructuredItem,
} from "./types.ts";

export function emptyDocument(imageWidth: number, imageHeight: number): AnnotationDocument {
  return { version: 1, imageWidth, imageHeight, items: [] };
}

export function nextNumber(doc: AnnotationDocument): number {
  return doc.items.reduce((max, item) => Math.max(max, item.number), 0) + 1;
}

export function neutralizeNote(raw: string): string {
  return raw.replace(/[\u0000-\u001f\u007f]/g, "").slice(0, NOTE_MAX);
}

export function addCallout(doc: AnnotationDocument, anchor: Point, text = ""): AnnotationDocument {
  if (doc.items.length >= ITEM_LIMIT) return doc;
  const item: CalloutItem = {
    kind: "callout",
    id: newId(),
    number: nextNumber(doc),
    anchor: point(anchor.x, anchor.y),
    bubble: placeBubble(anchor, doc.items.map(itemBBox)),
    text: neutralizeNote(text),
  };
  return { ...doc, items: [...doc.items, item] };
}

export function addBox(doc: AnnotationDocument, rect: Rect, text = ""): AnnotationDocument {
  if (doc.items.length >= ITEM_LIMIT) return doc;
  const box = clampRect(rect);
  if (box.w < 0.01 || box.h < 0.01) return doc;
  const item: BoxItem = {
    kind: "box",
    id: newId(),
    number: nextNumber(doc),
    rect: box,
    text: neutralizeNote(text),
  };
  return { ...doc, items: [...doc.items, item] };
}

export function addArrow(doc: AnnotationDocument, from: Point, to: Point, text = ""): AnnotationDocument {
  if (doc.items.length >= ITEM_LIMIT) return doc;
  if (dist(from, to) < 0.01) return doc;
  const item: ArrowItem = {
    kind: "arrow",
    id: newId(),
    number: nextNumber(doc),
    from: point(from.x, from.y),
    to: point(to.x, to.y),
    text: neutralizeNote(text),
  };
  return { ...doc, items: [...doc.items, item] };
}

export function setText(doc: AnnotationDocument, id: string, text: string): AnnotationDocument {
  return mapItem(doc, id, (item) => ({ ...item, text: neutralizeNote(text) }));
}

export function moveItem(doc: AnnotationDocument, id: string, dx: number, dy: number): AnnotationDocument {
  return mapItem(doc, id, (item) => {
    switch (item.kind) {
      case "callout":
        return { ...item, anchor: translatePoint(item.anchor, dx, dy), bubble: translateRect(item.bubble, dx, dy) };
      case "box":
        return { ...item, rect: translateRect(item.rect, dx, dy) };
      case "arrow":
        return { ...item, from: translatePoint(item.from, dx, dy), to: translatePoint(item.to, dx, dy) };
      default: {
        const _exhaustive: never = item;
        return _exhaustive;
      }
    }
  });
}

export function removeItem(doc: AnnotationDocument, id: string): AnnotationDocument {
  const items = doc.items.filter((item) => item.id !== id);
  return items.length === doc.items.length ? doc : { ...doc, items };
}

export function hitTest(doc: AnnotationDocument, p: Point): AnnotationItem | null {
  for (let i = doc.items.length - 1; i >= 0; i--) {
    const item = doc.items[i]!;
    if (hits(item, p)) return item;
  }
  return null;
}

export function itemBBox(item: AnnotationItem): Rect {
  switch (item.kind) {
    case "callout":
      return calloutBBox(item);
    case "box":
      return item.rect;
    case "arrow":
      return rectFromPoints(item.from, item.to);
    default: {
      const _exhaustive: never = item;
      return _exhaustive;
    }
  }
}

export function itemAnchor(item: AnnotationItem): Point {
  switch (item.kind) {
    case "callout":
      return item.anchor;
    case "box":
      return point(item.rect.x + item.rect.w / 2, item.rect.y + item.rect.h / 2);
    case "arrow":
      return item.to;
    default: {
      const _exhaustive: never = item;
      return _exhaustive;
    }
  }
}

export function structuredExport(doc: AnnotationDocument): StructuredExport {
  return {
    version: 1,
    imageWidth: doc.imageWidth,
    imageHeight: doc.imageHeight,
    items: doc.items.map(toStructured),
  };
}

export function promptSummary(doc: AnnotationDocument): string {
  if (!doc.items.length) return "";
  const lines = doc.items.map((item) => {
    const note = item.text.trim() || "(설명 없음)";
    const box = itemBBox(item);
    const region = `${fmt(box.x)},${fmt(box.y)} ${fmt(box.w)}x${fmt(box.h)}`;
    const kind = item.kind === "callout" ? "말풍선" : item.kind === "box" ? "영역" : "화살표";
    return `${item.number}. [${kind} ${region}] ${note}`;
  });
  return [
    "[화면 수정 요청]",
    "첨부한 스크린샷에 번호 표시가 있습니다. 각 번호의 위치와 요청을 보고 화면과 코드를 고쳐 주세요.",
    ...lines,
  ].join("\n");
}

function toStructured(item: AnnotationItem): StructuredItem {
  return { number: item.number, kind: item.kind, text: item.text, bbox: itemBBox(item), anchor: itemAnchor(item) };
}

function hits(item: AnnotationItem, p: Point): boolean {
  switch (item.kind) {
    case "callout":
      return dist(p, item.anchor) <= 0.03 || containsPad(item.bubble, p);
    case "box":
      return containsPad(item.rect, p, 0.01);
    case "arrow":
      return distToSegment(p, item.from, item.to) <= 0.02;
    default: {
      const _exhaustive: never = item;
      return _exhaustive;
    }
  }
}

function containsPad(r: Rect, p: Point, pad = 0): boolean {
  return p.x >= r.x - pad && p.x <= r.x + r.w + pad && p.y >= r.y - pad && p.y <= r.y + r.h + pad;
}

function mapItem(doc: AnnotationDocument, id: string, fn: (item: AnnotationItem) => AnnotationItem): AnnotationDocument {
  let changed = false;
  const items = doc.items.map((item) => {
    if (item.id !== id) return item;
    changed = true;
    return fn(item);
  });
  return changed ? { ...doc, items } : doc;
}

function newId(): string {
  return `a${Math.random().toString(36).slice(2, 10)}`;
}

function fmt(n: number): string {
  return n.toFixed(2);
}
