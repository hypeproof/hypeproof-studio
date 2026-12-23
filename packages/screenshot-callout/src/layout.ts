import { clampRect, point } from "./geometry.ts";
import type { CalloutItem, Point, Rect } from "./types.ts";

const BUBBLE_W = 0.38;
const BUBBLE_H = 0.16;
const GAP = 0.03;

/** Place a speech bubble so it stays inside the image and prefers the open side of the pin. */
export function placeBubble(anchor: Point, occupied: readonly Rect[] = []): Rect {
  const candidates: Rect[] = [
    { x: anchor.x + GAP, y: anchor.y - BUBBLE_H - GAP, w: BUBBLE_W, h: BUBBLE_H },
    { x: anchor.x - BUBBLE_W - GAP, y: anchor.y - BUBBLE_H - GAP, w: BUBBLE_W, h: BUBBLE_H },
    { x: anchor.x + GAP, y: anchor.y + GAP, w: BUBBLE_W, h: BUBBLE_H },
    { x: anchor.x - BUBBLE_W - GAP, y: anchor.y + GAP, w: BUBBLE_W, h: BUBBLE_H },
  ];
  const fitted = candidates.map(clampRect);
  const scored = fitted.map((rect) => ({
    rect,
    score: occupied.reduce((sum, other) => sum + overlap(rect, other), 0) + edgePenalty(rect),
  }));
  scored.sort((a, b) => a.score - b.score);
  return scored[0]?.rect ?? clampRect(candidates[0]!);
}

export function calloutBBox(item: CalloutItem): Rect {
  const x = Math.min(item.anchor.x, item.bubble.x);
  const y = Math.min(item.anchor.y, item.bubble.y);
  const r = Math.max(item.anchor.x, item.bubble.x + item.bubble.w);
  const b = Math.max(item.anchor.y, item.bubble.y + item.bubble.h);
  return clampRect({ x, y, w: r - x, h: b - y });
}

function overlap(a: Rect, b: Rect): number {
  const w = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const h = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return w * h;
}

function edgePenalty(r: Rect): number {
  const overflow = (r.x < 0 ? -r.x : 0) + (r.y < 0 ? -r.y : 0)
    + (r.x + r.w > 1 ? r.x + r.w - 1 : 0) + (r.y + r.h > 1 ? r.y + r.h - 1 : 0);
  return overflow;
}

export function bubbleTail(item: CalloutItem): { from: Point; to: Point } {
  const cx = item.bubble.x + item.bubble.w / 2;
  const cy = item.bubble.y + item.bubble.h / 2;
  return { from: point(cx, cy), to: item.anchor };
}
