// Recording API for the account-memory journey, including attempted webview persistence.
globalThis.__posted = [];
globalThis.__memoryPersisted = [];
globalThis.window = globalThis.window ?? {};
globalThis.window.acquireVsCodeApi = () => ({
  postMessage: message => globalThis.__posted.push(message),
  getState: () => undefined,
  setState: state => globalThis.__memoryPersisted.push(structuredClone(state)),
});
