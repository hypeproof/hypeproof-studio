// REQ-STUDIO-TRACK-LEDGER — the after-release number ledger ("숫자 장부") on the track block
// (hypeproof-service routes/tracks.ts, lib/tracks/ledger.ts, `track-ledger/1`). The maker enters one week's
// numbers for their sales model; the Service computes the derived numbers and opens a question card when a
// rule holds. Pure: no vscode and no node import, so the webview imports the same parsing and number rules.
import type { ApprovalIdentity } from './memberApproval';

// '배' is the Service's unit for ROAS (광고비 대비 매출); '건' and '분' are the homepage, agent and dashboard
// tracks' (문의 건, 아낀 분). The list follows the four hypeproof-foundry packs' ledger sections.
export const LEDGER_UNITS = ['원', '$', '%', '명', '개', '회', '배', '건', '분'] as const;
/** The field whose help text is the model's fee note (the pack's `platform_fee`). */
export const FEE_FIELD = 'platform_fee';
/** The game track's two models; other tracks bring their own ids (clinic_site, promo_agent, internal, client). */
export const LEDGER_MODELS = ['premium', 'free_ads'] as const;
export type LedgerUnit = (typeof LEDGER_UNITS)[number];
/** A model id the ledger itself declares (`models[].id`); fields and entries may name only those. */
export type LedgerModelId = string;
/** `feeRate`/`feeNote` exist for sales models (the game track) only. */
export interface LedgerModel { id: LedgerModelId; name: string; feeRate: number | null; feeNote: string | null }
export interface LedgerField { id: string; label: string; unit: LedgerUnit; models: LedgerModelId[]; required: boolean }
export interface LedgerDerivedSpec { id: string; label: string; unit: LedgerUnit }
export interface LedgerReference { metric: string; value: number | string; source: string; url: string | null }
export interface LedgerSignal { rule: string; question: string }
export interface LedgerEntry { week: string; model: LedgerModelId; values: Record<string, number>; derived: Record<string, number | null>; signals: LedgerSignal[] }
export interface LedgerView {
  title: string;
  /** The newest entry's model, or null when there is no entry. */
  model: LedgerModelId | null;
  currentWeek: string;
  models: LedgerModel[];
  fields: LedgerField[];
  derived: LedgerDerivedSpec[];
  references: LedgerReference[];
  /** Oldest first, as the Service sends them. */
  entries: LedgerEntry[];
}
export interface LedgerProblem { field: string | null; message: string }
/** What the start page draws. `saved` is the entry the last save returned; `problems` the last refusal. */
export interface LedgerState { ledger: LedgerView; busy: boolean; saved?: LedgerEntry; problems?: LedgerProblem[]; message?: string }

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const ID = /^[a-z][a-z0-9_]{0,63}$/;
const WEEK = /^(\d{4})-W(\d{2})$/;
const unit = (v: unknown): v is LedgerUnit => (LEDGER_UNITS as readonly unknown[]).includes(v);
const model = (v: unknown): v is LedgerModelId => typeof v === 'string' && ID.test(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const fail = (what: string): never => { throw new Error('Invalid ledger: ' + what); };

// ── ISO weeks in Asia/Seoul (UTC+9, no daylight saving) ──────────────────────────────────────
const DAY = 86_400_000, KST = 9 * 3_600_000;
function isoWeekOfUtcDate(ms: number): string {
  const d = new Date(ms), weekday = (d.getUTCDay() + 6) % 7;
  const thursday = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) + (3 - weekday) * DAY;
  const year = new Date(thursday).getUTCFullYear();
  const week = 1 + Math.floor((thursday - Date.UTC(year, 0, 1)) / (7 * DAY));
  return `${year}-W${String(week).padStart(2, '0')}`;
}
/** The ISO week (`YYYY-Www`) it is now in Korea. */
export const currentWeek = (now = Date.now()): string => isoWeekOfUtcDate(now + KST);
/** Monday of an ISO week, as a UTC midnight, or null when the week does not exist (W53 only in long years). */
export function weekMonday(week: string): number | null {
  const m = WEEK.exec(week);
  if (!m) return null;
  const year = Number(m[1]), n = Number(m[2]), jan4 = Date.UTC(year, 0, 4), monday = jan4 - ((new Date(jan4).getUTCDay() + 6) % 7) * DAY + (n - 1) * 7 * DAY;
  return n >= 1 && isoWeekOfUtcDate(monday) === week ? monday : null;
}
export const validWeek = (week: unknown): week is string => typeof week === 'string' && weekMonday(week) !== null;
/** `count` weeks ending at `week`, newest first. */
export function recentWeeks(week: string, count = 8): string[] {
  const monday = weekMonday(week);
  return monday === null ? [] : Array.from({ length: count }, (_, i) => isoWeekOfUtcDate(monday - i * 7 * DAY));
}
export const weekAfter = (week: string): string | null => { const monday = weekMonday(week); return monday === null ? null : isoWeekOfUtcDate(monday + 7 * DAY); };

// ── Parsing (strict: an unknown unit or model, or a non-finite number, rejects the ledger) ───
function parseEntry(v: unknown, fieldIds: Set<string>, derivedIds: Set<string>): LedgerEntry {
  if (!record(v) || !validWeek(v.week) || !model(v.model) || !record(v.values) || !record(v.derived) || !Array.isArray(v.signals) || v.signals.length > 20) fail('entry');
  const e = v as Record<string, any>, values: Record<string, number> = {}, derived: Record<string, number | null> = {};
  for (const [k, n] of Object.entries(e.values as Record<string, unknown>)) { if (!fieldIds.has(k) || !finite(n)) fail('entry value ' + k); values[k] = n as number; }
  for (const [k, n] of Object.entries(e.derived as Record<string, unknown>)) { if (!derivedIds.has(k) || !(n === null || finite(n))) fail('entry derived ' + k); derived[k] = n as number | null; }
  const signals = (e.signals as unknown[]).map(s => { if (!record(s) || !text(s.rule, 64) || !text(s.question, 500)) fail('signal'); return { rule: (s as any).rule as string, question: (s as any).question as string }; });
  return { week: e.week, model: e.model, values, derived, signals };
}

/** `{ ledger: null }` is no track; anything malformed throws. */
export function parseLedger(v: unknown): LedgerView | null {
  if (!record(v) || !('ledger' in v)) fail('response');
  const body = v as Record<string, unknown>;
  if (body.ledger === null) return null;
  const l = body.ledger as Record<string, any>;
  if (!record(l) || l.schema !== 'track-ledger/1' || !record(l.pack) || !text(l.pack.title, 200) || !validWeek(l.current_week) || !(l.model === null || model(l.model))
      || !Array.isArray(l.models) || !Array.isArray(l.fields) || !Array.isArray(l.derived) || !Array.isArray(l.references) || !Array.isArray(l.entries)
      || l.models.length > 4 || l.fields.length > 40 || l.derived.length > 20 || l.references.length > 40 || l.entries.length > 260) fail('shape');
  const models: LedgerModel[] = l.models.map((m: unknown) => {
    if (!record(m) || !model(m.id) || !text(m.name, 100) || !(m.fee_rate === undefined || m.fee_rate === null || (finite(m.fee_rate) && m.fee_rate >= 0 && m.fee_rate < 1))
        || !(m.fee_note === undefined || m.fee_note === null || text(m.fee_note, 300))) fail('model');
    const x = m as Record<string, any>;
    return { id: x.id, name: x.name, feeRate: finite(x.fee_rate) ? x.fee_rate : null, feeNote: typeof x.fee_note === 'string' ? x.fee_note : null };
  });
  const declared = new Set(models.map(m => m.id)), known = (v: unknown): v is LedgerModelId => typeof v === 'string' && declared.has(v);
  if (!(l.model === null || known(l.model))) fail('model');
  const fields: LedgerField[] = l.fields.map((f: unknown) => {
    if (!record(f) || !text(f.id, 64) || !ID.test(f.id) || !text(f.label, 100) || !unit(f.unit) || !Array.isArray(f.models) || !f.models.length || !f.models.every(known)
        || !(f.required === undefined || typeof f.required === 'boolean')) fail('field');
    const x = f as Record<string, any>;
    return { id: x.id, label: x.label, unit: x.unit, models: [...x.models], required: x.required === true };
  });
  // `formula` and `digits` on a derived item are the Service's (it computes); they are read past, not used.
  const derived: LedgerDerivedSpec[] = l.derived.map((d: unknown) => {
    if (!record(d) || !text(d.id, 64) || !ID.test(d.id) || !text(d.label, 100) || !unit(d.unit)) fail('derived');
    return { id: (d as any).id, label: (d as any).label, unit: (d as any).unit };
  });
  const references: LedgerReference[] = l.references.map((r: unknown) => {
    if (!record(r) || !text(r.metric, 64) || !(finite(r.value) || text(r.value, 300)) || !text(r.source, 300) || !(r.url === undefined || r.url === null || (text(r.url, 500) && /^https:\/\//.test(r.url)))) fail('reference');
    const x = r as Record<string, any>;
    return { metric: x.metric, value: x.value, source: x.source, url: typeof x.url === 'string' ? x.url : null };
  });
  if (new Set(models.map(m => m.id)).size !== models.length || new Set(fields.map(f => f.id)).size !== fields.length) fail('duplicate ids');
  const fieldIds = new Set(fields.map(f => f.id)), derivedIds = new Set(derived.map(d => d.id));
  const entries = (l.entries as unknown[]).map(e => parseEntry(e, fieldIds, derivedIds));
  if (!entries.every(e => declared.has(e.model))) fail('entry model');
  return { title: l.pack.title, model: l.model, currentWeek: l.current_week, models, fields, derived, references, entries };
}

export const fieldsFor = (ledger: LedgerView, id: LedgerModelId): LedgerField[] => ledger.fields.filter(f => f.models.includes(id));
export const entryFor = (ledger: LedgerView, week: string): LedgerEntry | undefined => ledger.entries.find(e => e.week === week);

/**
 * References shown for a model: a metric that is one of the model's fields, or a derived number that this
 * model's entries have produced (with no entry yet, every derived metric is shown).
 */
export function referencesFor(ledger: LedgerView, id: LedgerModelId): LedgerReference[] {
  const own = ledger.entries.filter(e => e.model === id), fieldIds = new Set(fieldsFor(ledger, id).map(f => f.id));
  const derivedIds = new Set(ledger.derived.map(d => d.id).filter(d => !own.length || own.some(e => e.derived[d] !== null && e.derived[d] !== undefined)));
  return ledger.references.filter(r => fieldIds.has(r.metric) || derivedIds.has(r.metric));
}

/** Korean number input: `,`, `원`, `%`, `$` and spaces are dropped; empty is "not entered"; anything else is an error. */
export function formValues(fields: LedgerField[], raw: Record<string, string | undefined>): { values: Record<string, number>; errors: Record<string, string> } {
  const values: Record<string, number> = {}, errors: Record<string, string> = {};
  for (const f of fields) {
    const cleaned = (raw[f.id] ?? '').replace(/[,원%$\s]/g, '');
    if (!cleaned) continue;
    if (!/^-?(?:\d+(?:\.\d+)?|\.\d+)$/.test(cleaned) || !Number.isFinite(Number(cleaned))) errors[f.id] = '숫자로 적어 주세요. 예: 1,200,000';
    else values[f.id] = Number(cleaned);
  }
  return { values, errors };
}

/** The trend's number: 남는 돈 (`net`) where the track has it (the game), else the track's first derived number. */
export const trendMetric = (ledger: LedgerView): string | null => ledger.derived.some(d => d.id === 'net') ? 'net' : ledger.derived[0]?.id ?? null;
/**
 * The last `n` entries' `metric` (남는 돈 by default), oldest first, on one scale (`pct` of the largest absolute
 * value). `net` is the metric's value.
 */
export function trend(entries: LedgerEntry[], n = 8, metric = 'net'): { week: string; label: string; net: number | null; sign: 'positive' | 'negative' | 'zero' | 'none'; pct: number }[] {
  const last = [...entries].sort((a, b) => (a.week < b.week ? -1 : a.week > b.week ? 1 : 0)).slice(-n);
  const max = Math.max(0, ...last.map(e => Math.abs(e.derived[metric] ?? 0)));
  return last.map(e => {
    const net = e.derived[metric] ?? null;
    return { week: e.week, label: e.week.slice(5), net, sign: net === null ? 'none' : net > 0 ? 'positive' : net < 0 ? 'negative' : 'zero', pct: net === null || max === 0 ? 0 : Math.round(Math.abs(net) / max * 100) };
  });
}

/** One number with its unit, Korean grouping: 1,200,000원 · $12.5 · 30% · 1,200명. */
export function formatAmount(value: number, u: LedgerUnit): string {
  const n = value.toLocaleString('ko-KR', { maximumFractionDigits: 2 });
  return u === '$' ? (value < 0 ? '-$' + n.slice(1) : '$' + n) : n + u;
}

/** A 400 `invalid_ledger` body's `problems`; anything malformed becomes one general line. */
export function parseProblems(v: unknown): LedgerProblem[] {
  if (!Array.isArray(v) || !v.length) return [{ field: null, message: '저장하지 못했어요. 숫자를 확인하고 다시 저장해 주세요.' }];
  return v.slice(0, 50).map(p => record(p) && (p.field === null || text(p.field, 64)) && text(p.message, 500) ? { field: p.field as string | null, message: p.message as string } : { field: null, message: '저장하지 못했어요. 숫자를 확인하고 다시 저장해 주세요.' });
}

const same = (a?: ApprovalIdentity, b?: ApprovalIdentity) => !!a && !!b && a.accountID === b.accountID && a.sessionID === b.sessionID;
export interface LedgerControllerOptions {
  identity(): Promise<ApprovalIdentity | undefined>;
  read(): Promise<unknown>;
  put(week: string, body: { model: LedgerModelId; values: Record<string, number> }): Promise<unknown>;
  remove(week: string): Promise<unknown>;
  /** Asks before a week's numbers are deleted. */
  confirmRemove(week: string): Promise<boolean>;
  /** Runs after a saved week (the Service may have opened a question card). */
  saved?(): void;
  changed(): void;
}

/** The ledger next to the track, with the same identity fence as TrackController; dropped on sign-out or account change. */
export class LedgerController {
  private epoch = 0;
  private identity?: ApprovalIdentity;
  private state: LedgerState | null = null;
  private readonly options: LedgerControllerOptions;
  constructor(options: LedgerControllerOptions) { this.options = options; }
  view(): LedgerState | null { return structuredClone(this.state); }
  invalidate() { this.epoch++; this.identity = undefined; const had = this.state !== null; this.state = null; if (had) this.options.changed(); }
  private async current(epoch: number, identity: ApprovalIdentity) { return epoch === this.epoch && same(identity, await this.options.identity()) && epoch === this.epoch; }

  async refresh() {
    const epoch = ++this.epoch;
    try {
      const identity = await this.options.identity();
      if (epoch !== this.epoch) return;
      if (!identity) { this.invalidate(); return; }
      const ledger = parseLedger(await this.options.read());
      if (!await this.current(epoch, identity)) { if (epoch === this.epoch) this.invalidate(); return; }
      this.identity = identity;
      this.state = ledger ? { ledger, busy: false } : null;
    } catch { if (epoch === this.epoch) this.state = null; }
    if (epoch === this.epoch) this.options.changed();
  }

  /** Validates again on the host (the webview is not trusted), then PUTs one week. */
  async save(week: unknown, id: unknown, values: unknown) {
    const state = this.state, identity = this.identity, epoch = this.epoch;
    if (!state || state.busy || !identity || !validWeek(week) || week > state.ledger.currentWeek || !model(id) || !state.ledger.models.some(m => m.id === id) || !record(values)) return;
    const allowed = new Set(fieldsFor(state.ledger, id).map(f => f.id)), clean: Record<string, number> = {};
    for (const [k, n] of Object.entries(values)) { if (!allowed.has(k) || !finite(n)) return; clean[k] = n; }
    this.state = { ledger: state.ledger, busy: true }; this.options.changed();
    try {
      if (!await this.current(epoch, identity)) { if (epoch === this.epoch) this.invalidate(); return; }
      const response = await this.options.put(week, { model: id, values: clean });
      if (!await this.current(epoch, identity)) { if (epoch === this.epoch) this.invalidate(); return; }
      if (!record(response)) throw new Error('Invalid save response');
      const ledger = parseLedger({ ledger: response.ledger });
      if (!ledger) throw new Error('No ledger');
      const fieldIds = new Set(ledger.fields.map(f => f.id)), derivedIds = new Set(ledger.derived.map(d => d.id));
      this.state = { ledger, busy: false, saved: parseEntry(response.entry, fieldIds, derivedIds) };
      this.options.saved?.();
    } catch (error) {
      if (epoch !== this.epoch) return;
      const e = error as { code?: string; problems?: unknown[]; message?: string };
      this.state = e?.code === 'invalid_ledger'
        ? { ledger: state.ledger, busy: false, problems: parseProblems(e.problems) }
        : { ledger: state.ledger, busy: false, message: '저장하지 못했어요. 인터넷 연결을 확인하고 다시 저장해 주세요. 자동으로 다시 보내지 않아요.' };
    }
    if (epoch === this.epoch) this.options.changed();
  }

  async remove(week: unknown) {
    const state = this.state, identity = this.identity, epoch = this.epoch;
    if (!state || state.busy || !identity || !validWeek(week) || !entryFor(state.ledger, week)) return;
    if (!await this.options.confirmRemove(week) || epoch !== this.epoch) return;
    this.state = { ledger: state.ledger, busy: true }; this.options.changed();
    try {
      if (!await this.current(epoch, identity)) { if (epoch === this.epoch) this.invalidate(); return; }
      const response = await this.options.remove(week);
      if (!await this.current(epoch, identity)) { if (epoch === this.epoch) this.invalidate(); return; }
      if (!record(response) || response.ok !== true) throw new Error('Invalid delete response');
      const ledger = parseLedger({ ledger: response.ledger });
      this.state = ledger ? { ledger, busy: false, message: `${week}의 숫자를 지웠어요.` } : null;
    } catch { if (epoch === this.epoch) this.state = { ledger: state.ledger, busy: false, message: '지우지 못했어요. 잠시 뒤에 다시 시도해 주세요.' }; }
    if (epoch === this.epoch) this.options.changed();
  }
}
