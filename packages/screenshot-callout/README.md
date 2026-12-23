# Screenshot callout annotator

Standalone library for marking a screenshot with numbered speech bubbles, highlight boxes, and arrows. Coordinates are normalized to 0..1 so marks stay aligned when the viewport, DPR, or window size changes.

The package has no HypeProof Studio dependency. Studio imports it from the chat webview.

## Use

```ts
import {
  createEditor,
  pointerDown,
  confirmNote,
  exportAnnotations,
  mountAnnotator,
} from "./src/index.ts";

const editor = createEditor(image.naturalWidth, image.naturalHeight);
const marked = confirmNote(pointerDown(editor, { x: 0.42, y: 0.31 }), "버튼을 더 크게");
const bundle = exportAnnotations(canvas, image, marked.document);
// bundle.composite.pngDataUrl, bundle.payload, bundle.prompt
```

`mountAnnotator(root, { imageSrc, onConfirm, onSkip, onCancel })` draws the tools, handles undo (`Cmd/Ctrl+Z`), redo (`Cmd/Ctrl+Shift+Z`), `Enter` to confirm a note, and `Esc` to cancel.

Copy and download helpers: `copyPng`, `downloadPng`.

## Demo

```bash
node packages/screenshot-callout/demo/serve.mjs
```

The server bundles `demo/demo.mjs` to browser JavaScript, then prints the URL. Open it, drop a screenshot, mark it, then copy or download the PNG.

## Test

```bash
node --experimental-strip-types --test packages/screenshot-callout/test/core.test.mjs
node --experimental-strip-types extensions/hypeproof-chat/test/callout-compositor.smoke.mjs
```
