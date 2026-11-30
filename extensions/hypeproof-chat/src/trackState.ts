// REQ-STUDIO-TRACK-START / -BUILD / -RESET / -PACKAGE — the start page's track block (hypeproof-service
// routes/tracks.ts `GET /v1/me/track`, `track-state/1`). The block is drawn only while the Service returns
// a track for the signed-in account; a null track, an error or another account draws nothing. The block is
// generic over the track's kind (a game, a clinic homepage, a promotion agent, a knowledge dashboard): its
// words come from `labels`, and the files a build may carry from `files`. Pure: no vscode and no node import,
// so the webview can import its types.
import type { ApprovalIdentity } from './memberApproval';

/** The four builder tracks' kinds; another kind still draws the generic block. */
export const TRACK_KINDS = ['game-love2d', 'static-site', 'agent-spec', 'knowledge-dashboard'] as const;
export interface TrackLabels { thing: string; start: string; build: string; package: string | null }
/** `files.allowed` is the Service's regex source (compiled, anchored, in trackGame.ts `compileFileRule`). */
export interface TrackFileRule { allowed: string; required: string[]; maxFiles: number; maxBytes: number }
/** A Service from before kinds (no `kind`, `labels` or `files`) served only the game track. */
export const GAME_LABELS: TrackLabels = { thing: '게임', start: '게임 만들기 시작', build: 'Foundry로 검증하기', package: '데모 패키지 만들기' };
export const GAME_FILE_RULE: TrackFileRule = { allowed: '^(conf\\.lua|main\\.lua|game/[a-z0-9_]+(/[a-z0-9_]+)*\\.lua)$', required: ['main.lua', 'game/core.lua'], maxFiles: 64, maxBytes: 256 * 1024 };

/** The Korean object particle for a word: 게임을, 홈페이지를. */
export function objectParticle(word: string): string {
  const last = word.charCodeAt(word.length - 1);
  return last >= 0xac00 && last <= 0xd7a3 && (last - 0xac00) % 28 !== 0 ? '을' : '를';
}

export interface TrackView {
  title: string;
  kind: string;
  labels: TrackLabels;
  files: TrackFileRule;
  stage: string;
  /** The stage's name from the pack (`stage_name`), when the Service sends one. */
  stageName: string | null;
  complete: boolean;
  /** The chosen card names, in the pack's slot order (slots[].name). */
  chosen: { slot: string; question: string; name: string }[];
  /** REQ-STUDIO-TRACK-PACKAGE — the newest build only (builds[0]); `sourceDigest` is its receipt's `verify.source_digest`. */
  latestBuild: { id: string; status: 'queued' | 'leased' | 'passed' | 'failed'; sourceDigest: string | null } | null;
  /** REQ-STUDIO-TRACK-RETRO — the pack's closing retrospective, sent once the maker has a passed build; else null. */
  retro: TrackRetro | null;
  /** REQ-STUDIO-TRACK-LOOP — the improvement loop after a passed build (play → 소감 → 고칠 것 → 다시 검증); else null. */
  loop: TrackLoop | null;
}
export type LoopStep = 'play' | 'change' | 'rebuild';
export interface TrackLoop {
  round: number; step: LoopStep; buildId: string;
  played: string | null; change: string | null; previousChange: string | null;
  /** The gates' numbers before and after the last change, as the Service sent them (a number or its own text). */
  compare: { gate: string; label: string; before: number | string | null; after: number | string | null }[];
}
const LOOP_TEXT = 600, LOOP_COMPARE = 8;
const optionalText = (v: unknown): string | null | undefined => v === undefined || v === null || v === '' ? null : typeof v === 'string' && v.length <= LOOP_TEXT ? v : undefined;
const compareValue = (v: unknown): number | string | null | undefined => v === null || v === undefined ? null : typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.length <= 100 ? v : undefined;

/** `loop` read tolerantly like `retro`: absent, null or malformed is no loop, and the rest of the track still draws. */
export function parseLoop(v: unknown): TrackLoop | null {
  if (!record(v) || !Number.isInteger(v.round) || (v.round as number) < 1 || (v.round as number) > 1000 || !['play', 'change', 'rebuild'].includes(v.step as string)
      || !text(v.build_id, 80) || !(v.compare === undefined || (Array.isArray(v.compare) && v.compare.length <= LOOP_COMPARE))) return null;
  const played = optionalText(v.played), change = optionalText(v.change), previousChange = optionalText(v.previous_change);
  if (played === undefined || change === undefined || previousChange === undefined) return null;
  const compare: TrackLoop['compare'] = [];
  for (const c of (v.compare as unknown[] | undefined) ?? []) {
    if (!record(c) || !text(c.gate, 64) || !text(c.label, 100)) return null;
    const before = compareValue(c.before), after = compareValue(c.after);
    if (before === undefined || after === undefined) return null;
    compare.push({ gate: c.gate, label: c.label, before, after });
  }
  return { round: v.round as number, step: v.step as LoopStep, buildId: v.build_id, played, change, previousChange, compare };
}

/** REQ-STUDIO-TRACK-LOOP — 게임 실행 is offered for the game track once a build passed (or its loop has begun). */
export const playable = (t: TrackView): boolean => t.kind === 'game-love2d' && (t.latestBuild?.status === 'passed' || t.loop !== null);

/** A compare number as text: a rate gate's 0–1 fraction as a percent (0.31 → 31%), else Korean grouping; text as sent. */
export function loopValue(gate: string, v: number | string | null): string {
  if (v === null) return '–';
  if (typeof v === 'string') return v;
  if (/(^|_)(rate|pct|ratio)(_|$)/.test(gate) && Math.abs(v) <= 1) return `${Math.round(v * 100)}%`;
  return v.toLocaleString('ko-KR', { maximumFractionDigits: 2 });
}
export interface TrackRetro { name: string; intro: string; lessons: { id: string; title: string; saw: string; ask: string }[] }
const RETRO_TEXT = 600, RETRO_LESSONS = 20;

/**
 * `retro` read tolerantly: absent, null or malformed (a bad id, an empty or over-long string, more than 20
 * lessons) is no retro. A bad retro never hides the rest of the track.
 */
export function parseRetro(v: unknown): TrackRetro | null {
  if (!record(v) || !text(v.name, RETRO_TEXT) || !text(v.intro, RETRO_TEXT) || !Array.isArray(v.lessons) || !v.lessons.length || v.lessons.length > RETRO_LESSONS) return null;
  const lessons: TrackRetro['lessons'] = [];
  for (const l of v.lessons) {
    if (!record(l) || typeof l.id !== 'string' || !/^[a-z][a-z0-9_]*$/.test(l.id) || l.id.length > 64 || !text(l.title, RETRO_TEXT) || !text(l.saw, RETRO_TEXT) || !text(l.ask, RETRO_TEXT)) return null;
    lessons.push({ id: l.id, title: l.title, saw: l.saw, ask: l.ask });
  }
  return new Set(lessons.map(l => l.id)).size === lessons.length ? { name: v.name, intro: v.intro, lessons } : null;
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
  let kind = 'game-love2d', labels = GAME_LABELS, files = GAME_FILE_RULE;
  if (t.kind !== undefined) {
    const l = t.labels as Record<string, unknown> | undefined, f = t.files as Record<string, unknown> | undefined;
    if (typeof t.kind !== 'string' || !/^[a-z0-9-]{1,40}$/.test(t.kind) || !record(l) || !text(l.thing, 40) || !text(l.start, 60) || !text(l.build, 60) || !(l.package === null || text(l.package, 60))
        || !record(f) || !text(f.allowed, 500) || !Array.isArray(f.required) || f.required.length > 64 || !f.required.every(r => text(r, 200))
        || !Number.isInteger(f.max_files) || (f.max_files as number) < 1 || (f.max_files as number) > 256 || !Number.isInteger(f.max_bytes) || (f.max_bytes as number) < 1 || (f.max_bytes as number) > 4 * 1024 * 1024) throw new Error('Invalid track kind');
    kind = t.kind;
    labels = { thing: l.thing as string, start: l.start as string, build: l.build as string, package: (l.package as string | null) };
    files = { allowed: f.allowed as string, required: [...(f.required as string[])], maxFiles: f.max_files as number, maxBytes: f.max_bytes as number };
  }
  return { title: t.pack.title, kind, labels, files, stage: t.stage, stageName: typeof t.stage_name === 'string' ? t.stage_name : null, complete: t.complete, chosen, latestBuild, retro: parseRetro(t.retro), loop: parseLoop(t.loop) };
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
