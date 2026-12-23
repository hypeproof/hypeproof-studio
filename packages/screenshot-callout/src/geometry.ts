import type { Point, Rect, Unit } from "./types.ts";

export function clamp01(n: number): Unit {
  if (!Number.isFinite(n)) return 0;
  if (n < 0) return 0;
  if (n > 1) return 1;
  return n;
}

export function point(x: number, y: number): Point {
  return { x: clamp01(x), y: clamp01(y) };
}

export function rectFromPoints(a: Point, b: Point): Rect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
}

export function clampRect(r: Rect): Rect {
  const w = clamp01(r.w);
  const h = clamp01(r.h);
  return { x: clamp01(Math.min(r.x, 1 - w)), y: clamp01(Math.min(r.y, 1 - h)), w, h };
}

export function contains(r: Rect, p: Point, pad = 0): boolean {
  return p.x >= r.x - pad && p.x <= r.x + r.w + pad && p.y >= r.y - pad && p.y <= r.y + r.h + pad;
}

export function dist(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function distToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return dist(p, a);
  const t = clamp01(((p.x - a.x) * dx + (p.y - a.y) * dy) / len2);
  return dist(p, { x: a.x + t * dx, y: a.y + t * dy });
}

export function translatePoint(p: Point, dx: number, dy: number): Point {
  return point(p.x + dx, p.y + dy);
}

export function translateRect(r: Rect, dx: number, dy: number): Rect {
  return clampRect({ x: r.x + dx, y: r.y + dy, w: r.w, h: r.h });
}

export function toPx(p: Point, width: number, height: number): { x: number; y: number } {
  return { x: p.x * width, y: p.y * height };
}

export function rectToPx(r: Rect, width: number, height: number): { x: number; y: number; w: number; h: number } {
  return { x: r.x * width, y: r.y * height, w: r.w * width, h: r.h * height };
}

export function fromPx(x: number, y: number, width: number, height: number): Point {
  return point(width <= 0 ? 0 : x / width, height <= 0 ? 0 : y / height);
}
