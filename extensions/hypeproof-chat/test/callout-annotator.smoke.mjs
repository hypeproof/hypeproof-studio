import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { mkdirSync, writeFileSync } from "node:fs";
import { THEMES } from "./lib/vscode-default-themes.mjs";
import { chatPanelProps, chatConfig } from "./sx-screen-fixtures.mjs";
import { findChromium, launch } from "./lib/headless-chromium.mjs";

const bin = findChromium();
if (!bin) throw new Error("Chromium required");
const dir = fileURLToPath(new URL("../webview-ui/", import.meta.url));
const app = await build({ entryPoints: [dir + "src/main.tsx"], bundle: true, platform: "browser", format: "esm", outdir: "callout-assets", write: false, loader: { ".svg": "dataurl" }, logLevel: "silent" });
const css = app.outputFiles.find(f => f.path.endsWith(".css")).text;
const script = await build({
  stdin: {
    contents: `import React from 'react';import {createRoot} from 'react-dom/client';import {ChatPanel} from './src/ChatPanel';const root=createRoot(document.getElementById('root'));window.paint=(props=window.__props)=>root.render(<ChatPanel {...props} onAttachFile={()=>{}} onSend={(text,images)=>{window.__sent={text,images};return true}}/>);paint();`,
    resolveDir: dir,
    loader: "tsx",
  },
  bundle: true, write: false, platform: "browser", format: "iife", loader: { ".css": "empty", ".svg": "dataurl" }, logLevel: "silent",
});

const b = await launch(bin);
const evidence = process.env.CALLOUT_EVIDENCE;
if (evidence) mkdirSync(evidence, { recursive: true });
const settle = () => new Promise(r => setTimeout(r, 80));

try {
  for (const dark of [true, false]) {
    const vars = Object.entries(THEMES[dark ? "Dark+" : "Light+"]).filter(([k, v]) => typeof v === "string" && !["kind", "file"].includes(k)).map(([k, v]) => `--vscode-${k.replaceAll(".", "-")}:${v}`).join(";");
    const config = chatConfig(3, { activity: { ...chatConfig().activity, kind: "personal" }, profile: { ...chatConfig().profile, lesson: null, input: { image_paste: true } }, taskWorkspace: { scope: "callout", revision: 1, activeTaskId: "task", tasks: [], sourceSelection: null } });
    const props = chatPanelProps({ config, messages: [] });
    await b.load(`<html style="${vars}"><style>${css}</style><body class="${dark ? "vscode-dark" : "vscode-light"}"><div class="tw-workspace" style="height:900px"><div id="root"></div></div><script>window.__props=${JSON.stringify(props).replaceAll("<", "\\u003c")};window.__posted=[];window.__sent=null;window.acquireVsCodeApi=()=>({postMessage:m=>__posted.push(m),getState:()=>undefined,setState:()=>{}});</script><script>${script.outputFiles[0].text}</script></body></html>`, { width: 800, height: 1000, dark });
    await settle();
    await b.evaluate(`document.querySelector('.hps-tool-trigger').click()`);
    await settle();
    assert.equal(await b.evaluate(`[...document.querySelectorAll('[role=menuitem]')].some(b=>b.textContent.includes('화면 찍어서 고치기'))`), true);
    await b.evaluate(`[...document.querySelectorAll('[role=menuitem]')].find(b=>b.textContent.includes('화면 찍어서 고치기')).click()`);
    await settle();
    const req = await b.evaluate(`__posted.filter(m=>m.type==='captureAnnotatorShot').at(-1)`);
    assert.ok(req?.requestId);
    const shotUrl = await b.evaluate(`(()=>{const c=document.createElement('canvas');c.width=360;c.height=200;const x=c.getContext('2d');x.fillStyle='#f4efe4';x.fillRect(0,0,360,200);x.fillStyle='#1f4e79';x.fillRect(24,24,140,36);x.fillStyle='#ffffff';x.font='20px sans-serif';x.fillText('우리 반',36,50);x.fillStyle='#c62828';x.fillRect(220,120,100,44);x.fillStyle='#fff';x.fillText('시작',248,148);return c.toDataURL('image/png')})()`);
    await b.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:{type:'annotatorShot',requestId:${JSON.stringify(req.requestId)},dataUrl:${JSON.stringify(shotUrl)}}}))`);
    await settle();
    await new Promise(r => setTimeout(r, 200));
    assert.equal(await b.evaluate(`!!document.querySelector('[data-testid=callout-annotator]')`), true);
    const box = await b.evaluate(`(()=>{const c=document.querySelector('[data-testid=callout-annotator] canvas');const r=c.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}})()`);
    await b.send("Input.dispatchMouseEvent", { type: "mousePressed", x: box.x + box.w * 0.4, y: box.y + box.h * 0.4, button: "left", buttons: 1, clickCount: 1 });
    await b.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: box.x + box.w * 0.4, y: box.y + box.h * 0.4, button: "left", buttons: 0, clickCount: 1 });
    await settle();
    await b.evaluate(`document.querySelector('[aria-label="수정 요청"]').focus()`);
    await b.send("Input.insertText", { text: "버튼을 더 크게" });
    await settle();
    if (evidence && dark) {
      const shot = await b.send("Page.captureScreenshot", { format: "png" });
      writeFileSync(`${evidence}/annotator-dark.png`, Buffer.from(shot.data, "base64"));
    }
    await b.evaluate(`[...document.querySelectorAll('[data-testid=callout-annotator] button')].find(b=>b.textContent==='채팅에 넣기').click()`);
    await settle();
    await new Promise(r => setTimeout(r, 200));
    assert.equal(await b.evaluate(`!!document.querySelector('[data-testid=callout-annotator]')`), false);
    assert.equal(await b.evaluate(`document.querySelectorAll('.hps-attachment img').length`), 1);
    const draft = await b.evaluate(`document.querySelector('.hps-input textarea')?.value ?? ''`);
    assert.match(draft, /화면 수정 요청/);
    assert.match(draft, /버튼을 더 크게/);
    const attached = await b.evaluate(`document.querySelector('.hps-attachment img').getAttribute('src')`);
    assert.match(attached, /^data:image\/(png|jpeg)/);
    if (evidence && !dark) {
      writeFileSync(`${evidence}/composited-attached.png`, Buffer.from(attached.split(",")[1], "base64"));
      const shot = await b.send("Page.captureScreenshot", { format: "png" });
      writeFileSync(`${evidence}/chat-attached-light.png`, Buffer.from(shot.data, "base64"));
    }
  }
  console.log("PASS ChatPanel callout flow: capture reply opens annotator, confirm attaches PNG and prefills numbered prompt");
} finally {
  await b.close();
}
