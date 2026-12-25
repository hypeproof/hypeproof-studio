// A recording webview bridge for a test that is not listed in run-tsx-tests.mjs: import it after mini-dom.mjs and
// before the component, so vscode.ts finds acquireVsCodeApi when it loads. Every postMessage lands in globalThis.__posted.
globalThis.__posted = [];
globalThis.window = globalThis.window ?? {};
globalThis.window.acquireVsCodeApi = () => ({ postMessage: (m) => globalThis.__posted.push(m), getState() {}, setState() {} });
