import { previewDocument } from "./editor.ts";
import { rectToPx, toPx } from "./geometry.ts";
import type { AnnotationDocument, AnnotationItem, CompositeResult, EditorState } from "./types.ts";

export interface CanvasLike {
  width: number;
  height: number;
  getContext(type: "2d"): CanvasRenderingContext2D | null;
  toDataURL(type?: string): string;
}

export interface ImageLike {
  width: number;
  height: number;
}

const PIN = "#E53935";
const PIN_TEXT = "#FFFFFF";
const BOX = "#1565C0";
const ARROW = "#EF6C00";
const BUBBLE = "#FFF8E1";
const BUBBLE_STROKE = "#5D4037";
const BUBBLE_TEXT = "#212121";

/** Draw the original screenshot plus annotations at the image's native pixel size. */
export function compositeDocument(
  canvas: CanvasLike,
  image: CanvasImageSource & ImageLike,
  doc: AnnotationDocument,
): CompositeResult {
  const width = Math.max(1, Math.round(doc.imageWidth || image.width));
  const height = Math.max(1, Math.round(doc.imageHeight || image.height));
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d canvas is required");
  ctx.drawImage(image, 0, 0, width, height);
  for (const item of doc.items) drawItem(ctx, item, width, height);
  const pngDataUrl = canvas.toDataURL("image/png");
  return { pngBytes: dataUrlBytes(pngDataUrl), pngDataUrl, width, height };
}

export function compositeEditor(
  canvas: CanvasLike,
  image: CanvasImageSource & ImageLike,
  state: EditorState,
): CompositeResult {
  return compositeDocument(canvas, image, previewDocument(state));
}

function drawItem(ctx: CanvasRenderingContext2D, item: AnnotationItem, width: number, height: number): void {
  const scale = Math.max(1, Math.min(width, height) / 480);
  switch (item.kind) {
    case "box": {
      const r = rectToPx(item.rect, width, height);
      ctx.save();
      ctx.strokeStyle = BOX;
      ctx.lineWidth = 3 * scale;
      ctx.setLineDash([8 * scale, 5 * scale]);
      ctx.strokeRect(r.x, r.y, r.w, r.h);
      ctx.restore();
      drawPin(ctx, r.x, r.y, item.number, scale);
      if (item.text) drawLabel(ctx, item.text, r.x, r.y + r.h + 6 * scale, width, scale);
      return;
    }
    case "arrow": {
      const from = toPx(item.from, width, height);
      const to = toPx(item.to, width, height);
      drawArrow(ctx, from, to, scale);
      drawPin(ctx, to.x, to.y, item.number, scale);
      if (item.text) drawLabel(ctx, item.text, to.x + 14 * scale, to.y + 14 * scale, width, scale);
      return;
    }
    case "callout": {
      const anchor = toPx(item.anchor, width, height);
      const bubble = rectToPx(item.bubble, width, height);
      drawBubble(ctx, bubble, anchor, item.text, scale, width, height);
      drawPin(ctx, anchor.x, anchor.y, item.number, scale);
      return;
    }
    default: {
      const _exhaustive: never = item;
      return _exhaustive;
    }
  }
}

function drawPin(ctx: CanvasRenderingContext2D, x: number, y: number, n: number, scale: number): void {
  const r = 12 * scale;
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = PIN;
  ctx.fill();
  ctx.lineWidth = 2 * scale;
  ctx.strokeStyle = "#FFFFFF";
  ctx.stroke();
  ctx.fillStyle = PIN_TEXT;
  ctx.font = `bold ${Math.round(13 * scale)}px sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(n), x, y + 0.5);
  ctx.restore();
}

function drawBubble(
  ctx: CanvasRenderingContext2D,
  bubble: { x: number; y: number; w: number; h: number },
  anchor: { x: number; y: number },
  text: string,
  scale: number,
  width: number,
  height: number,
): void {
  const x = clamp(bubble.x, 4, width - bubble.w - 4);
  const y = clamp(bubble.y, 4, height - bubble.h - 4);
  const r = 10 * scale;
  ctx.save();
  ctx.beginPath();
  roundRect(ctx, x, y, bubble.w, bubble.h, r);
  ctx.fillStyle = BUBBLE;
  ctx.fill();
  ctx.lineWidth = 2 * scale;
  ctx.strokeStyle = BUBBLE_STROKE;
  ctx.stroke();
  const tailX = clamp(anchor.x, x + 12, x + bubble.w - 12);
  const tailY = anchor.y < y ? y : y + bubble.h;
  ctx.beginPath();
  ctx.moveTo(tailX - 8 * scale, tailY);
  ctx.lineTo(anchor.x, anchor.y);
  ctx.lineTo(tailX + 8 * scale, tailY);
  ctx.closePath();
  ctx.fillStyle = BUBBLE;
  ctx.fill();
  ctx.strokeStyle = BUBBLE_STROKE;
  ctx.stroke();
  ctx.fillStyle = BUBBLE_TEXT;
  ctx.font = `${Math.round(13 * scale)}px "Apple SD Gothic Neo", "Noto Sans KR", sans-serif`;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  wrapText(ctx, text || "여기를 이렇게 바꿔줘", x + 10 * scale, y + 10 * scale, bubble.w - 20 * scale, 16 * scale);
  ctx.restore();
}

function drawArrow(
  ctx: CanvasRenderingContext2D,
  from: { x: number; y: number },
  to: { x: number; y: number },
  scale: number,
): void {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const head = 14 * scale;
  ctx.save();
  ctx.strokeStyle = ARROW;
  ctx.fillStyle = ARROW;
  ctx.lineWidth = 3 * scale;
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(to.x, to.y);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(to.x, to.y);
  ctx.lineTo(to.x - head * Math.cos(angle - 0.4), to.y - head * Math.sin(angle - 0.4));
  ctx.lineTo(to.x - head * Math.cos(angle + 0.4), to.y - head * Math.sin(angle + 0.4));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawLabel(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, width: number, scale: number): void {
  ctx.save();
  ctx.font = `${Math.round(12 * scale)}px "Apple SD Gothic Neo", "Noto Sans KR", sans-serif`;
  const w = Math.min(width - 8, ctx.measureText(text).width + 12 * scale);
  const left = clamp(x, 4, width - w - 4);
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  ctx.fillRect(left, y, w, 18 * scale);
  ctx.fillStyle = BUBBLE_TEXT;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(text, left + 6 * scale, y + 9 * scale, w - 12 * scale);
  ctx.restore();
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, lineH: number): void {
  const chars = [...text];
  let line = "";
  let cy = y;
  for (const ch of chars) {
    const next = line + ch;
    if (ctx.measureText(next).width > maxW && line) {
      ctx.fillText(line, x, cy);
      line = ch;
      cy += lineH;
    } else line = next;
  }
  if (line) ctx.fillText(line, x, cy);
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

export function dataUrlBytes(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(",");
  const b64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  if (typeof Buffer !== "undefined") return Uint8Array.from(Buffer.from(b64, "base64"));
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function pngMagic(bytes: Uint8Array): boolean {
  return bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
}
