// #4092 — without the rehearsal signal, the whole ChatPanel render is byte-identical to main's. The expected digest was
// recorded from origin/main with RECORD=1 (same fixture, same normalisation, TZ=UTC). A rehearsal band that moves back to
// a sibling of the main render shifts React's useId values and changes this digest; that is the planted defect.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import vm from "node:vm";
import { build } from "esbuild";
import { chatPanelProps } from "./sx-screen-fixtures.mjs";

const RECORD = process.env.RECORD === "1";
process.env.TZ = "UTC";

// Expected for origin/main (recorded with RECORD=1 in a worktree of origin/main, 2026-11-14).
// Re-recorded for CGP-SHELL-R-019 (#4086): the fixture's lesson step has a hint, so its tip row now also draws the
// 팁 그만 보기 button. A line-by-line diff of the render against origin/main 7e8e1fafb shows exactly that one added
// element and no other change (no useId shift, no moved band), so the rehearsal-band guard still holds.
// Re-recorded for CGP-SHELL-R-026: ChatPanel lost the blocked-link banner's two state hooks, so React's useId values
// (:R…:) shift; with ids normalized the render is byte-identical to origin/main (the same check as orchestrator-panel's).
// Re-recorded for REQ-STUDIO-CLASS-CHAT-VISIBLE: useId values shift again; with ids normalized the render is byte-identical.
// Re-recorded for SX-03 (#5216): the lesson header lost the button 나의 변화 기록, the only change against main 4d46a2092.
// Re-recorded for the removed instructor view (#5155): useId values shift; with ids normalized the render is byte-identical.
// Re-recorded for REQ-STUDIO-CLASS-CHAT-VISIBLE (2026-12-27): a step with a work block gets data-class-chat="work", the box around its
// rail (hps-class-work) and the closed "대화 설정" row, the only changes against main 270b5415f (the same screen as ChatPanel/kids in orchestrator-panel).
// Re-recorded for one press per step (#5335): the list of step names carries data-one-press and each of its items data-name. With exactly
// those two attributes removed the render gives the digest from before (the same screen as ChatPanel/kids in orchestrator-panel).
// Re-recorded for REQ-STUDIO-HELP-LIGHT: useId values shift; with ids normalized the render is byte-identical to main 1296bc029.
const EXPECTED = "c1f70049f1414e7ef4a4cdfcb6a6b72e583d613a7ed5007bf0956787cdf53eed";

const sha = (s) => createHash("sha256").update(String(s)).digest("hex");
const webviewDir = new URL("../webview-ui/", import.meta.url);
const webviewRequire = createRequire(new URL("package.json", webviewDir));
const nodeRequire = createRequire(import.meta.url);

async function renderChatPanel(props) {
  const entry = [
    `import { createElement } from "react";`,
    `import { renderToStaticMarkup } from "react-dom/server";`,
    `import { ChatPanel } from "./src/ChatPanel.tsx";`,
    `export function render(props) { return renderToStaticMarkup(createElement(ChatPanel, props)); }`,
  ].join("\n");
  for (const id of ["react", "react-dom/server"]) webviewRequire.resolve(id);
  const bundle = await build({
    stdin: { contents: entry, resolveDir: webviewDir.pathname, loader: "tsx", sourcefile: "chatpanel-identity-entry.tsx" },
    bundle: true, platform: "node", format: "cjs", jsx: "automatic",
    loader: { ".css": "text", ".svg": "text", ".png": "dataurl" },
    define: { "process.env.NODE_ENV": '"production"' }, write: false, logLevel: "silent",
  });
  const windowStub = { addEventListener() {}, removeEventListener() {}, postMessage() {} };
  const module = { exports: {} };
  vm.runInNewContext(bundle.outputFiles[0].text, {
    module, exports: module.exports, require: nodeRequire, console, process, Buffer,
    setTimeout, clearTimeout, setInterval, clearInterval, setImmediate, queueMicrotask,
    TextEncoder, TextDecoder, URL, window: windowStub, self: windowStub,
  });
  return module.exports.render(props);
}

// The same normalisation the orchestrator gate applies to attachment and undo live regions.
const withoutEmptyRecovery = (html) => html
  .replaceAll('<div class="hps-attachment-failures" aria-label="다시 확인할 첨부 파일"></div>', "")
  .replace('<p class="hps-attachment-error-summary" role="status" aria-live="polite" aria-atomic="true" data-testid="attachment-error-summary"></p>', "")
  .replace('<div class="hps-undo-toast" role="status" aria-live="polite" aria-atomic="true" data-testid="undo-toast" data-shown="false"></div>', "");

// No rehearsal signal: the fixture has no `rehearsalSeat` key at all, as the host sends it on a normal student seat.
const props = chatPanelProps();
assert.equal("rehearsalSeat" in (props.config ?? {}), false, "the fixture carries no rehearsal signal");
const digest = sha(withoutEmptyRecovery(await renderChatPanel(props)));

if (RECORD) {
  console.log(`RECORDED ${digest}`);
  process.exit(0);
}
assert.equal(digest, EXPECTED, "ChatPanel without the rehearsal signal renders differently from main");
console.log("✓ ChatPanel without the rehearsal signal is byte-identical to main");
