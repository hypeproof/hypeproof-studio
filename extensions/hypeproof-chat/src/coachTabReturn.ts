/**
 * REQ-STUDIO-COACH-TAB-RETURN: closing the tab "AI와 작업" must not strand anyone. The shell hides menus and bars, so an
 * empty window showed only the logo, with no way back to the conversation, also after opening the app again.
 * When the person closed the conversation and no tab is left, it opens again. While another tab is open nothing happens;
 * the check runs again when that one closes. No VS Code API here: the host passes what it needs.
 */
export interface CoachTabHost {
  /** Open tabs in every group of the window. */
  tabs(): number;
  /** A conversation is on screen already (editor tab or side view). */
  coachOpen(): boolean;
  reopen(): PromiseLike<unknown>;
  /** Lets the window finish closing the tab before it is counted. */
  later?(run: () => void): void;
}

export class CoachTabReturn {
  private closed = false;
  private readonly host: CoachTabHost;
  constructor(host: CoachTabHost) { this.host = host; }

  /** The conversation's editor tab was closed. */
  coachClosed(): void { this.closed = true; this.check(); }

  /** Any tab opened or closed. */
  tabsChanged(): void { if (this.closed) this.check(); }

  private check(): void {
    (this.host.later ?? (run => { setTimeout(run, 150); }))(() => {
      if (!this.closed) return;
      if (this.host.coachOpen()) { this.closed = false; return; }
      if (this.host.tabs() > 0) return;
      this.closed = false; // once per closing: a reopen that fails must not repeat itself
      void Promise.resolve(this.host.reopen()).then(undefined, () => undefined);
    });
  }
}
