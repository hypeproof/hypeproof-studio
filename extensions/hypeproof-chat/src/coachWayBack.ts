import type * as vscode from "vscode";
import { randomBytes } from "node:crypto";

/**
 * REQ-STUDIO-COACH-WAY-BACK (#5072): closing the tab "AI와 작업" left only a logo, or a running page and nothing else.
 *
 * VS Code gives an extension no button in an empty window, no place on a browser tab's toolbar, and HP Studio hides the
 * status bar (#725). What a person always sees is the tab row. So while the conversation is closed, one quiet tab
 * "AI와 작업 열기" stands there. In an empty window VS Code shows its page, which is one large button. Beside an open page
 * it waits in the row, behind that page, and takes no focus. Nothing here opens the conversation without a press.
 *
 * The tab is a read-only custom editor because only an editor can be opened in the background; a webview panel always
 * covers what is in front.
 */
export const WAY_BACK_VIEW = "hypeproof.coachWayBack";
export const WAY_BACK_COMMAND = "hypeproof-chat.openCoach";
export const WAY_BACK_LABEL = "AI와 작업 열기";
const WAY_BACK_SCHEME = "hypeproof-way-back";
/** VS Code removes the emptied editor group first; the tab then goes to the group that is left. */
const SETTLE_MS = 150;

export interface CoachWayBackDeps {
  /** The conversation (editor tab or side view) or the start page is open: both lead to the coach already. */
  coachOpen(): boolean;
  /** The coach may be offered in this window. */
  allowed(): Promise<boolean>;
  /** This window is connected to an activity, so there is a conversation to come back to. */
  connected(): boolean;
  /** The person pressed the button. `makeRoom` is to be called right before a new tab opens in the first column. */
  open(makeRoom: () => Promise<void>): PromiseLike<unknown>;
  /** The window's first surface is restored; nothing is shown before. */
  ready: PromiseLike<unknown>;
}

type Api = Pick<typeof vscode, "window" | "commands" | "Uri" | "StatusBarAlignment" | "ThemeColor" | "ViewColumn">;

export interface CoachWayBack extends vscode.Disposable { changed(): void }

export function registerCoachWayBack(api: Api, deps: CoachWayBackDeps): CoachWayBack {
  const uri = api.Uri.from({ scheme: WAY_BACK_SCHEME, path: WAY_BACK_LABEL });
  const isOurs = (tab: vscode.Tab) => (tab.input as { viewType?: string } | undefined)?.viewType === WAY_BACK_VIEW;
  const tabs = () => api.window.tabGroups.all.flatMap(group => group.tabs);
  const status = api.window.createStatusBarItem(api.StatusBarAlignment.Left, 1000);
  status.text = `$(comment-discussion) ${WAY_BACK_LABEL}`;
  status.accessibilityInformation = { label: WAY_BACK_LABEL, role: "button" };
  status.command = WAY_BACK_COMMAND;

  let ready = false, disposed = false, running = false, again = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let opening: Promise<void> | undefined;

  const sync = async () => {
    if (!ready || disposed || opening) return;
    if (running) { again = true; return; }
    running = true;
    try {
      const needed = !deps.coachOpen() && await deps.allowed();
      if (disposed || opening) return;
      // Read again after the wait: the conversation may have opened meanwhile.
      const show = needed && !deps.coachOpen();
      if (show) status.show(); else status.hide();
      const ours = tabs().filter(isOurs);
      if (show && !ours.length)
        await api.commands.executeCommand("vscode.openWith", uri, WAY_BACK_VIEW, { viewColumn: api.ViewColumn.One, preserveFocus: true, preview: false, background: true });
      else if (!show && ours.length) await api.window.tabGroups.close(ours, true);
    } catch (error) {
      console.warn("[coach-way-back]", error instanceof Error ? error.message : error);
    } finally {
      running = false;
      if (again) { again = false; changed(); }
    }
  };
  const changed = () => {
    if (disposed) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = undefined; void sync(); }, SETTLE_MS);
  };

  // The conversation always opens in the first column. A page that stands there stays visible: the conversation gets a
  // column of its own on its left. "Left" counts from the focused column, so the first one is focused before.
  const makeRoom = async () => {
    const first = api.window.tabGroups.all.find(group => group.viewColumn === api.ViewColumn.One);
    if (!first?.tabs.some(tab => !isOurs(tab))) return;
    await api.commands.executeCommand("workbench.action.focusFirstEditorGroup");
    await api.commands.executeCommand("workbench.action.newGroupLeft");
  };

  const open = (): Promise<void> => opening ??= (async () => {
    try {
      if (!deps.coachOpen() && !await deps.allowed()) return;
      await deps.open(makeRoom);
    } finally { opening = undefined; changed(); }
  })();

  const disposables: vscode.Disposable[] = [
    status,
    api.commands.registerCommand(WAY_BACK_COMMAND, open),
    api.window.registerCustomEditorProvider(WAY_BACK_VIEW, {
      openCustomDocument: (documentUri: vscode.Uri) => ({ uri: documentUri, dispose() {} }),
      resolveCustomEditor: (_document: vscode.CustomDocument, panel: vscode.WebviewPanel) => {
        panel.webview.options = { enableScripts: true, localResourceRoots: [] };
        panel.webview.onDidReceiveMessage(message => {
          if (message?.type !== "openCoach") return;
          void open().then(undefined, () => undefined).then(() => panel.webview.postMessage({ type: "settled" })).then(undefined, () => undefined);
        });
        panel.webview.html = wayBackHtml(deps.connected());
      },
    }),
    // Behind a page the tab's name is grey like any other; the link colour says that it can be pressed.
    api.window.registerFileDecorationProvider({
      provideFileDecoration: (target: vscode.Uri) => target.scheme === WAY_BACK_SCHEME ? { color: new api.ThemeColor("textLink.foreground") } : undefined,
    }),
    api.window.tabGroups.onDidChangeTabs(changed),
  ];
  void Promise.resolve(deps.ready).then(undefined, () => undefined).then(() => { ready = true; changed(); });
  return { changed, dispose() { disposed = true; if (timer) clearTimeout(timer); for (const d of disposables) d.dispose(); } };
}

export function wayBackHtml(connected: boolean, nonce = randomBytes(16).toString("base64")): string {
  return /* html */ `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'" />
<title>${WAY_BACK_LABEL}</title>
<style nonce="${nonce}">
  html, body { margin: 0; height: 100%; }
  body { display: flex; align-items: center; justify-content: center; box-sizing: border-box; padding: 24px;
    background: var(--vscode-editor-background); color: var(--vscode-foreground); font-family: var(--vscode-font-family, sans-serif); }
  main { display: flex; flex-direction: column; align-items: center; gap: 16px; text-align: center; }
  button { min-height: 72px; min-width: min(320px, 80vw); padding: 16px 32px; font: inherit; font-size: 24px; font-weight: 600;
    color: var(--vscode-button-foreground); background: var(--vscode-button-background);
    border: 1px solid var(--vscode-button-border, transparent); border-radius: 8px; cursor: pointer; }
  button:hover { background: var(--vscode-button-hoverBackground); }
  button:focus-visible { outline: 3px solid var(--vscode-focusBorder); outline-offset: 4px; }
  button[aria-disabled="true"] { cursor: default; }
  p { margin: 0; font-size: 16px; line-height: 24px; }
  @media (forced-colors: active) { button { color: ButtonText; background: ButtonFace; border-color: ButtonText; } }
</style>
</head>
<body>
<main>
  <button id="open" type="button"${connected ? ' aria-describedby="note"' : ""}>${WAY_BACK_LABEL}</button>
  ${connected ? '<p id="note">하던 대화는 그대로 있어요.</p>' : ""}
  <p id="state" role="status"></p>
</main>
<script nonce="${nonce}">
  const host = acquireVsCodeApi(), button = document.getElementById("open"), state = document.getElementById("state");
  let busy = false;
  const set = on => { busy = on; button.setAttribute("aria-disabled", String(on)); state.textContent = on ? "여는 중이에요…" : ""; };
  button.addEventListener("click", () => { if (busy) return; set(true); host.postMessage({ type: "openCoach" }); });
  addEventListener("message", event => { if (event.data && event.data.type === "settled") set(false); });
  // Only when the person moves into this page (Tab, a click, a shortcut) does the button take the focus: Enter then opens.
  addEventListener("focus", () => { if (document.activeElement === document.body) button.focus(); });
</script>
</body>
</html>`;
}
