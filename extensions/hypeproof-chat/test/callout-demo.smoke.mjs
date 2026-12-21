import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { findChromium, launch } from "./lib/headless-chromium.mjs";

const server = spawn(process.execPath, ["../../../packages/screenshot-callout/demo/serve.mjs"], {
  cwd: new URL(".", import.meta.url),
  stdio: ["ignore", "pipe", "pipe"],
});
const ready = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error("demo server did not start")), 15000);
  server.stdout.on("data", (chunk) => {
    if (String(chunk).includes("4177")) { clearTimeout(timer); resolve(true); }
  });
  server.on("exit", (code) => reject(new Error(`demo server exited ${code}`)));
});
assert.equal(ready, true);

const bin = findChromium();
if (!bin) throw new Error("Chromium required");
const browser = await launch(bin);
try {
  const html = await (await fetch("http://127.0.0.1:4177/demo/index.html")).text();
  assert.match(html, /demo\.js/);
  const js = await (await fetch("http://127.0.0.1:4177/demo/demo.js")).text();
  assert.doesNotMatch(js, /from "\.\.\/src\/index\.ts"/);
  assert.match(js, /mountAnnotator/);
  await browser.load(html.replace('src="./demo.js"', 'src="http://127.0.0.1:4177/demo/demo.js"'), { width: 800, height: 800 });
  const title = await browser.evaluate("document.querySelector('h1')?.textContent");
  assert.equal(title, "스크린샷 말풍선 표시");
  const bundled = await readFile(new URL("../../../packages/screenshot-callout/demo/demo.js", import.meta.url), "utf8");
  assert.ok(bundled.length > 100);
  console.log("PASS standalone demo serves browser-runnable JS");
} finally {
  await browser.close();
  server.kill();
}
