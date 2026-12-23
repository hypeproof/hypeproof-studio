import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { findChromium, launch } from "./lib/headless-chromium.mjs";

const bin = findChromium();
if (!bin) throw new Error("Chromium required");
const pkg = fileURLToPath(new URL("../../../packages/screenshot-callout/src/index.ts", import.meta.url));
const bundled = await build({
  stdin: {
    contents: `
      import { addCallout, emptyDocument, exportAnnotations, pngMagic } from ${JSON.stringify(pkg)};
      const canvas = document.createElement("canvas");
      const image = document.createElement("canvas");
      image.width = 240; image.height = 120;
      const ictx = image.getContext("2d");
      ictx.fillStyle = "#2244aa"; ictx.fillRect(0, 0, 240, 120);
      ictx.fillStyle = "#ffffff"; ictx.fillRect(20, 20, 60, 30);
      let doc = emptyDocument(240, 120);
      doc = addCallout(doc, { x: 0.2, y: 0.3 }, "버튼을 크게");
      const bundle = exportAnnotations(canvas, image, doc);
      window.__bundle = {
        prompt: bundle.prompt,
        payload: bundle.payload,
        png: bundle.composite.pngDataUrl,
        width: bundle.composite.width,
        height: bundle.composite.height,
        magic: pngMagic(bundle.composite.pngBytes),
        bytes: bundle.composite.pngBytes.length,
      };
    `,
    resolveDir: fileURLToPath(new URL(".", import.meta.url)),
    loader: "ts",
  },
  bundle: true,
  write: false,
  format: "iife",
  platform: "browser",
  logLevel: "silent",
});

const browser = await launch(bin);
const evidence = process.env.CALLOUT_EVIDENCE;
if (evidence) mkdirSync(evidence, { recursive: true });
try {
  await browser.load(`<html><body><script>${bundled.outputFiles[0].text}</script></body></html>`, { width: 400, height: 300 });
  const bundle = await browser.evaluate("window.__bundle");
  assert.equal(bundle.magic, true);
  assert.equal(bundle.width, 240);
  assert.equal(bundle.height, 120);
  assert.match(bundle.png, /^data:image\/png;base64,/);
  assert.ok(bundle.bytes > 100);
  assert.equal(bundle.payload.items[0].number, 1);
  assert.equal(bundle.prompt, "첨부한 스크린샷의 번호 표시대로 수정해 주세요:\n1. 버튼을 크게");
  assert.doesNotMatch(bundle.prompt, /0\.\d+/);
  if (evidence) writeFileSync(`${evidence}/composited-callout.png`, Buffer.from(bundle.png.split(",")[1], "base64"));
  console.log("PASS compositor: native-size PNG, numbered payload, Korean prompt");
} finally {
  await browser.close();
}
