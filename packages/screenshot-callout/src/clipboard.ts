import type { CompositeResult } from "./types.ts";

export async function copyPng(composite: CompositeResult): Promise<void> {
  const blob = pngBlob(composite);
  if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
    throw new Error("clipboard write is not available");
  }
  await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
}

export function downloadPng(composite: CompositeResult, filename = "screenshot-callout.png"): void {
  const blob = pngBlob(composite);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function pngBlob(composite: CompositeResult): Blob {
  const bytes = composite.pngBytes;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy.buffer], { type: "image/png" });
}
