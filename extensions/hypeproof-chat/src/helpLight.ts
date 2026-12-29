// The help light of a children's class, the seat's side: one press tells the class leader which seat needs help.
// Pure (no vscode import): test/help-light.smoke.mjs drives it with a fake clock and a fake Service.
//
// - No text leaves the seat. A press is a number; the Service adds the time and knows the seat from its token.
// - "Sent" is said only after the Service stored it. Everything else tells the child to put up the yellow card.
// - The Service's store may answer with an older state for a minute. So the light goes out here only when the Service
//   names this very press as done, never because one read did not find it.

export type HelpLightPhase = "off" | "sending" | "sent" | "coming" | "failed";
export interface HelpLightView {
  phase: HelpLightPhase;
  /** Nobody came for a while: the child is told to raise a hand. */
  long: boolean;
  /** The child pressed "I am fine" and it did not reach the Service. */
  clearFailed: boolean;
  /** A short pause after the light went out, against pressing again and again. */
  resting: boolean;
}
export type HelpLightMessage = { type: "helpLightPress" } | { type: "helpLightClear" } | { type: "helpLightRequest" };

export interface HelpLightDeps {
  /** One request to /v1/trace/help. Status 0: it never arrived. */
  call: (method: "GET" | "POST", body?: { on: boolean; id?: string }) => Promise<{ status: number; body: unknown }>;
  /** Null: draw nothing. */
  post: (view: HelpLightView | null) => void;
  newId: () => string;
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
}

export const LIT_POLL_MS = 20_000;
/** While this seat has no light to offer: the class may open later, or the Service may switch it on. */
export const HIDDEN_POLL_MS = 60_000;
export const LONG_WAIT_MS = 3 * 60_000;
export const REST_MS = 5_000;
/** A light the Service no longer knows (class over, expired) goes out after this long, well past the store's delay. */
export const UNKNOWN_AFTER_MS = 3 * 60_000;

type Answer = { state: "off" | "sent" | "coming"; id?: string; at?: string; done?: string; now?: string };
function parse(status: number, body: unknown): Answer | null {
  const b = body as Answer | null;
  return status === 200 && b && (b.state === "off" || ((b.state === "sent" || b.state === "coming") && typeof b.id === "string")) ? b : null;
}

export class HelpLightSeat {
  private readonly deps: HelpLightDeps;
  private seat: string | null = null;
  private shown = false;
  private phase: HelpLightPhase = "off";
  private id: string | null = null;
  /** When this phase began, on this computer's clock. */
  private since = 0;
  private lastKnown = 0;
  private restUntil = 0;
  private clearFailed = false;
  private timer: unknown;
  /** Counts presses, clears and seat changes: an answer from before the last one is dropped. */
  private turn = 0;

  constructor(deps: HelpLightDeps) { this.deps = deps; }

  /** The seat this window sits on, or null (no class, an adult, an instructor). Called on every profile read. */
  setSeat(seat: string | null): void {
    if (seat === this.seat) return;
    this.seat = seat;
    this.turn += 1;
    this.reset();
    this.shown = false;
    this.draw();
    if (seat) void this.poll(); else this.stopTimer();
  }

  dispose(): void { this.seat = null; this.turn += 1; this.stopTimer(); }

  /** The webview (re)opened and asks for the present state. */
  draw(): void {
    if (!this.seat || !this.shown) return this.deps.post(null);
    const now = this.deps.now();
    this.deps.post({
      phase: this.phase,
      long: (this.phase === "sent" || this.phase === "coming") && now - this.since >= LONG_WAIT_MS,
      clearFailed: this.clearFailed,
      resting: this.phase === "off" && now < this.restUntil,
    });
  }

  async press(): Promise<void> {
    if (!this.seat || !this.shown || (this.phase !== "off" && this.phase !== "failed") || this.deps.now() < this.restUntil) return;
    // "Send again" repeats the same press: if the first one did arrive, it keeps its place.
    const id = this.phase === "failed" && this.id ? this.id : this.deps.newId();
    const turn = ++this.turn;
    this.id = id;
    this.enter("sending");
    this.draw();
    const r = await this.call("POST", { on: true, id });
    if (turn !== this.turn) return;
    this.enter(parse(r.status, r.body)?.state === "sent" ? "sent" : "failed");
    this.lastKnown = this.deps.now();
    this.draw();
    this.plan();
  }

  async clear(): Promise<void> {
    if (!this.seat || (this.phase !== "sent" && this.phase !== "coming" && this.phase !== "failed")) return;
    const turn = ++this.turn;
    this.clearFailed = false;
    const r = await this.call("POST", { on: false });
    if (turn !== this.turn) return;
    if (parse(r.status, r.body)?.state === "off") this.goOut(); else { this.clearFailed = true; this.draw(); }
    this.plan();
  }

  private async poll(): Promise<void> {
    const turn = this.turn;
    const r = await this.call("GET");
    if (turn !== this.turn || !this.seat) return;
    const a = parse(r.status, r.body);
    if (a) this.read(a);
    else if (r.status === 403 || r.status === 404) { this.shown = false; this.reset(); } // no open class, or switched off
    this.draw();
    this.plan();
  }

  private read(a: Answer): void {
    const now = this.deps.now();
    if (!this.shown) {
      this.shown = true;
      if (a.state !== "off") this.take(a, now); // Studio was restarted with the light on
      return;
    }
    if (a.state === "off") {
      if (this.id && a.done === this.id) return this.goOut();
      if ((this.phase === "sent" || this.phase === "coming") && now - this.lastKnown >= UNKNOWN_AFTER_MS) this.goOut();
      return;
    }
    if (a.id !== this.id) return; // an older press the store still shows
    this.lastKnown = now;
    if (this.phase === "failed") this.take(a, now); // it had arrived after all
    else if (a.state === "coming" && this.phase === "sent") this.enter("coming");
  }

  private take(a: Answer, now: number): void {
    this.id = a.id ?? null;
    this.enter(a.state === "coming" ? "coming" : "sent");
    const waited = Date.parse(a.now ?? "") - Date.parse(a.at ?? "");
    if (this.phase === "sent" && Number.isFinite(waited) && waited > 0) this.since = now - waited;
    this.lastKnown = now;
  }

  private goOut(): void {
    this.reset();
    this.restUntil = this.deps.now() + REST_MS;
    this.draw();
    this.deps.setTimeout(() => this.draw(), REST_MS);
  }

  private reset(): void { this.phase = "off"; this.id = null; this.clearFailed = false; this.restUntil = 0; }
  private enter(phase: HelpLightPhase): void { this.phase = phase; this.since = this.deps.now(); this.clearFailed = false; }
  private call(method: "GET" | "POST", body?: { on: boolean; id?: string }) {
    return this.deps.call(method, body).catch(() => ({ status: 0, body: null as unknown }));
  }

  private stopTimer(): void { if (this.timer !== undefined) this.deps.clearTimeout(this.timer); this.timer = undefined; }
  /** A dark button that is already drawn needs no reads. */
  private plan(): void {
    this.stopTimer();
    if (!this.seat || (this.shown && this.phase === "off")) return;
    this.timer = this.deps.setTimeout(() => void this.poll(), this.shown ? LIT_POLL_MS : HIDDEN_POLL_MS);
  }
}
