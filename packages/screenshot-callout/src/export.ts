import { promptSummary, structuredExport } from "./document.ts";
import { compositeDocument, type CanvasLike, type ImageLike } from "./compositor.ts";
import type { AnnotationDocument, ExportBundle } from "./types.ts";

export function exportAnnotations(
  canvas: CanvasLike,
  image: CanvasImageSource & ImageLike,
  doc: AnnotationDocument,
): ExportBundle {
  return {
    composite: compositeDocument(canvas, image, doc),
    document: doc,
    payload: structuredExport(doc),
    prompt: promptSummary(doc),
  };
}
