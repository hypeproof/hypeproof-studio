// REQ-STUDIO-TRACK-START / -BUILD / -RESET / -PACKAGE — the start page's track block (hypeproof-service
// routes/tracks.ts `GET /v1/me/track`, `track-state/1`). The block is drawn only while the Service returns
// a track for the signed-in account; a null track, an error or another account draws nothing. Pure: no
// vscode and no node import, so the webview can import its types.
import type { ApprovalIdentity } from './memberApproval';

export interface TrackView {
  title: string;
  stage: string;
  /** The stage's name from the pack (`stage_name`), when the Service sends one. */
  stageName: string | null;
  complete: boolean;
  /** The chosen card names, in the pack's slot order (slots[].name). */
  chosen: { slot: string; question: string; name: string }[];
  /** REQ-STUDIO-TRACK-PACKAGE — the newest build only (builds[0]); `sourceDigest` is its receipt's `verify.source_digest`. */
  latestBuild: { id: string; status: 'queued' | 'leased' | 'passed' | 'failed'; sourceDigest: string | null } | null;
}
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const same = (a?: ApprovalIdentity, b?: ApprovalIdentity) => !!a && !!b && a.accountID === b.accountID && a.sessionID === b.sessionID;

/** `{ track: null }` is no track; anything malformed throws. Only presentation fields are kept. */
export function parseTrack(v: unknown): TrackView | null {
  if (!record(v) || !('track' in v)) throw new Error('Invalid track response');
  if (v.track === null) return null;
  const t = v.track;
  if (!record(t) || t.schema !== 'track-state/1' || !record(t.pack) || !text(t.pack.title, 200) || !text(t.stage, 16)
      || !(t.stage_name === undefined || t.stage_name === null || text(t.stage_name, 100)) || typeof t.complete !== 'boolean' || !Array.isArray(t.slots) || t.slots.length > 10) throw new Error('Invalid track');
  const chosen: TrackView['chosen'] = [];
  for (const s of t.slots) {
    if (!record(s) || !text(s.slot, 64) || !text(s.question, 500) || !(s.name === null || text(s.name, 200))) throw new Error('Invalid track slot');
    if (s.name) chosen.push({ slot: s.slot, question: s.question, name: s.name });
  }
  if (t.builds !== undefined && !Array.isArray(t.builds)) throw new Error('Invalid track builds');
  const b: unknown = Array.isArray(t.builds) ? t.builds[0] : undefined;
  let latestBuild: TrackView['latestBuild'] = null;
  if (b !== undefined) {
    if (!record(b) || typeof b.id !== 'string' || !/^tb_[A-Za-z0-9]{1,64}$/.test(b.id) || !['queued', 'leased', 'passed', 'failed'].includes(b.status as string)) throw new Error('Invalid track build');
    const digest = record(b.receipt) && record(b.receipt.verify) ? b.receipt.verify.source_digest : undefined;
    latestBuild = { id: b.id, status: b.status as 'queued' | 'leased' | 'passed' | 'failed', sourceDigest: typeof digest === 'string' && /^sha256:[0-9a-f]{64}$/.test(digest) ? digest : null };
  }
  return { title: t.pack.title, stage: t.stage, stageName: typeof t.stage_name === 'string' ? t.stage_name : null, complete: t.complete, chosen, latestBuild };
}

export interface TrackControllerOptions { identity(): Promise<ApprovalIdentity | undefined>; request(): Promise<unknown>; changed(): void }
/** Reads the track next to the question card, with the same identity fence as AccountCardsController. */
export class TrackController {
  private epoch = 0;
  private state: TrackView | null = null;
  private readonly options: TrackControllerOptions;
  constructor(options: TrackControllerOptions) { this.options = options; }
  view(): TrackView | null { return structuredClone(this.state); }
  invalidate() { this.epoch++; this.state = null; this.options.changed(); }
  async refresh() {
    const epoch = ++this.epoch;
    try {
      const identity = await this.options.identity();
      if (epoch !== this.epoch) return;
      if (!identity) { this.invalidate(); return; }
      const track = parseTrack(await this.options.request());
      if (epoch !== this.epoch) return;
      if (!same(identity, await this.options.identity()) || epoch !== this.epoch) { if (epoch === this.epoch) this.invalidate(); return; }
      this.state = track;
    } catch { if (epoch === this.epoch) this.state = null; }
    if (epoch === this.epoch) this.options.changed();
  }
}
