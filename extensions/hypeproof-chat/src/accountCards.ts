/** Existing Service hps-card/1 contract. Questions never grant GitHub approval authority. */
import type { ApprovalIdentity } from './memberApproval';
export interface QuestionCard {
  schema: 'hps-card/1'; key: string; kind: string; attempt: number;
  urgency: 'low' | 'normal' | 'high'; expires_at: number | null; deliver_via: string[];
  title: string | null; preface: string | null; prompt: string;
  segments: { kind: 'text' | 'own_words' | 'ai_summary'; label: string | null; text: string }[];
  choices: { id: string; label: string }[]; select: 'tap' | 'pick';
  text: { label: string; placeholder: string; max: number; value: string | null } | null;
  actions: { id: string; label: string; primary: boolean; needs_answer: boolean }[];
  skip: string | null; note: string | null;
}
export type CardAction = 'shown' | 'answer' | 'skip';
export interface QuestionView { status: 'idle' | 'loading' | 'ready' | 'answered' | 'error'; card: QuestionCard | null; binding?: string; busy: boolean; message?: string }
export interface CardAnswer { action?: string; choice?: string; text?: string }
const object = (v: any): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const string = (v: unknown, max = 4000): v is string => typeof v === 'string' && v.length <= max;
const nullable = (v: unknown, max = 4000): v is string | null => v === null || string(v, max);
const id = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9_.:-]{1,64}$(?![\s\S])/.test(v) && !v.includes('..');
export const validQuestionKey = (v: unknown): v is string => typeof v === 'string' && /^[a-z][a-z0-9:.-]{1,63}$(?![\s\S])/.test(v) && !v.includes('..');
const same = (a?: ApprovalIdentity, b?: ApprovalIdentity) => !!a && !!b && a.accountID === b.accountID && a.sessionID === b.sessionID;
export function parseQuestionCard(v: unknown): QuestionCard {
  if (!object(v) || v.schema !== 'hps-card/1' || !validQuestionKey(v.key) || !string(v.kind, 128)
      || !Number.isInteger(v.attempt) || v.attempt < 1 || v.attempt > 100 || !['low','normal','high'].includes(v.urgency)
      || !(v.expires_at === null || (Number.isSafeInteger(v.expires_at) && v.expires_at > 0))
      || !Array.isArray(v.deliver_via) || v.deliver_via.length > 2 || !v.deliver_via.every((x: unknown) => x === 'in_app' || x === 'push')
      || !nullable(v.title) || !nullable(v.preface) || !string(v.prompt) || !v.prompt
      || !nullable(v.skip) || !nullable(v.note) || !['tap','pick'].includes(v.select)
      || !Array.isArray(v.segments) || v.segments.length > 20 || !Array.isArray(v.choices) || v.choices.length > 20
      || !Array.isArray(v.actions) || v.actions.length > 10) throw new Error('Invalid question card');
  const segments = v.segments.map((s: any) => { if (!object(s) || !['text','own_words','ai_summary'].includes(s.kind) || !nullable(s.label) || !string(s.text)) throw new Error('Invalid segment'); return {kind:s.kind,label:s.label,text:s.text}; });
  const choices: QuestionCard['choices'] = v.choices.map((c: any) => { if (!object(c) || !id(c.id) || !string(c.label, 500)) throw new Error('Invalid choice'); return {id:c.id,label:c.label}; });
  const actions: QuestionCard['actions'] = v.actions.map((a: any) => { if (!object(a) || !id(a.id) || !string(a.label, 500) || typeof a.primary !== 'boolean' || typeof a.needs_answer !== 'boolean') throw new Error('Invalid action'); return {id:a.id,label:a.label,primary:a.primary,needs_answer:a.needs_answer}; });
  if (new Set(choices.map(c => c.id)).size !== choices.length || new Set(actions.map(a => a.id)).size !== actions.length || (v.select === 'tap' && actions.length)) throw new Error('Ambiguous actions');
  let text: QuestionCard['text'] = null;
  if (v.text !== null) { const t = v.text; if (!object(t) || !string(t.label, 500) || !string(t.placeholder, 500) || !Number.isInteger(t.max) || t.max < 1 || t.max > 2000 || !nullable(t.value, t.max)) throw new Error('Invalid text field'); text = {label:t.label,placeholder:t.placeholder,max:t.max,value:t.value}; }
  return {schema:'hps-card/1',key:v.key,kind:v.kind,attempt:v.attempt,urgency:v.urgency,expires_at:v.expires_at,deliver_via:[...v.deliver_via],title:v.title,preface:v.preface,prompt:v.prompt,segments,choices,select:v.select,text,actions,skip:v.skip,note:v.note};
}
/** The existing answer rules, shared by the start-page card and the conversation card. */
export function validAnswer(card: QuestionCard, answer: unknown): answer is CardAnswer {
  if (!object(answer) || Object.keys(answer).some(k => !['choice','action','text'].includes(k))) return false;
  if (answer.choice !== undefined && !card.choices.some(c => c.id === answer.choice)) return false;
  if (answer.text !== undefined && (!card.text || !string(answer.text, card.text.max))) return false;
  if (card.select === 'tap') return !!answer.choice && answer.action === undefined;
  const chosen = card.actions.find(a => a.id === answer.action);
  return !!chosen && !(chosen.needs_answer && !answer.choice && !answer.text?.trim());
}
export class AccountCardsController {
  private epoch = 0;
  private identity?: ApprovalIdentity;
  private shown = false;
  private state: QuestionView = {status:'idle',card:null,busy:false};
  constructor(private readonly options: {
    identity(): Promise<ApprovalIdentity | undefined>;
    request(identity: ApprovalIdentity, key?: string, action?: CardAction, answer?: CardAnswer): Promise<unknown>;
    changed(): void; uuid(): string; now?(): number;
    observed?(type: 'question.presented' | 'question.answered' | 'question.skipped', journeyID: string): void;
  }) {}
  view(): QuestionView { return structuredClone(this.state); }
  private emit() { this.options.changed(); }
  invalidate() { this.epoch++; this.identity = undefined; this.shown = false; this.state = {status:'idle',card:null,busy:false}; this.emit(); }
  private async current(epoch: number, identity: ApprovalIdentity) { return epoch === this.epoch && same(identity, await this.options.identity()) && epoch === this.epoch; }
  async refresh() {
    if (this.state.busy) return;
    const epoch = ++this.epoch; this.state = {...this.state,status:'loading',busy:true,message:undefined}; this.emit();
    try {
      const identity = await this.options.identity(); if (epoch !== this.epoch) return;
      if (!identity) { this.invalidate(); return; }
      const result = await this.options.request(identity);
      if (!await this.current(epoch, identity)) { if (epoch === this.epoch) this.invalidate(); return; }
      if (!object(result) || !('card' in result)) throw new Error('Invalid cards response');
      const card = result.card === null ? null : parseQuestionCard(result.card);
      if (card?.expires_at && card.expires_at <= (this.options.now?.() ?? Date.now())) throw new Error('Expired card');
      // Preserve an unsent answer through an ordinary refresh of the identical card.
      const unchanged = same(this.identity, identity) && JSON.stringify(card) === JSON.stringify(this.state.card);
      this.identity = identity; this.shown = unchanged && this.shown;
      this.state = {status:'ready',card,binding:unchanged ? this.state.binding : this.options.uuid(),busy:false};
    } catch { if (epoch === this.epoch) this.state = {status:'error',card:null,busy:false,message:'질문을 불러오지 못했어요. 대화는 계속할 수 있어요.'}; }
    if (epoch === this.epoch) this.emit();
  }
  async act(binding: string, key: string, action: CardAction, answer: CardAnswer = {}) {
    if (!['shown','answer','skip'].includes(action)) return;
    const {card} = this.state, identity = this.identity, epoch = this.epoch;
    if (!identity || this.state.busy || binding !== this.state.binding || !card || card.key !== key || (card.expires_at !== null && card.expires_at <= (this.options.now?.() ?? Date.now()))) return;
    if (action === 'shown' && this.shown) return;
    if (action === 'skip' && card.skip === null) return;
    if (action === 'answer' && !validAnswer(card, answer)) return;
    this.state = {...this.state,busy:true,message:undefined}; this.emit();
    try {
      if (!await this.current(epoch, identity)) { if (epoch === this.epoch) this.invalidate(); return; }
      const response = await this.options.request(identity, key, action, answer);
      if (!await this.current(epoch, identity)) { if (epoch === this.epoch) this.invalidate(); return; }
      if (!object(response) || response.ok !== true) throw new Error('Invalid action response');
      if (action === 'shown') this.shown = true;
      else {
        const message = action === 'answer' ? response.thanks : response.message;
        if (!string(message)) throw new Error('Invalid receipt');
        this.state = {status:action === 'answer' ? 'answered' : 'ready',card:null,busy:false,message};
      }
      this.options.observed?.(action === 'shown' ? 'question.presented' : action === 'answer' ? 'question.answered' : 'question.skipped', binding);
    } catch { if (epoch === this.epoch) {
      if (action === 'shown') this.shown = true; // Do not loop an uncertain delivery acknowledgment.
      else this.state = {status:'error',card:null,busy:false,message:'처리 결과를 확인하지 못했어요. 다시 조회해 주세요. 선택은 자동으로 다시 보내지 않아요.'};
    } }
    if (epoch === this.epoch) { this.state = {...this.state,busy:false}; this.emit(); }
  }
}

/** Studio's own question as its next message in an open conversation. The copy is the server's; only the failure line is fixed. */
export const SERVER_CARD_ERROR = '답변을 저장하지 못했어요. 다시 시도해 주세요.';
export interface ServerCardView { binding: string; card: QuestionCard; busy: boolean; error?: string; value?: CardAnswer; tried?: 'answer' | 'skip' }
export interface ServerCardMessage { id: string; role: 'user'; content: string; createdAt: number }
/** What the device keeps per account and conversation: the last tried value, then the server's acceptance. */
interface Held { key: string; kind: 'answer' | 'skip'; answer?: CardAnswer; content: string; id: string; accepted: boolean; card?: QuestionCard }
interface Entry { card: QuestionCard; binding: string; identity: ApprovalIdentity; busy: boolean; error: boolean; held?: Held; messageID: string }
const entryKey = (account: string, task: string) => account + '\n' + task;
const b64 = (v: string) => Buffer.from(v).toString('base64url');
export const CONVERSATION_CARD_KEY = 'hypeproof.conversationCard.v1.';
export const CONVERSATION_CARD_ACCEPTED_KEY = 'hypeproof.conversationCardAccepted.v1.';
function parseHeld(v: unknown): Held | undefined {
  if (!object(v) || !validQuestionKey(v.key) || !['answer','skip'].includes(v.kind) || !string(v.content) || !string(v.id, 256) || !v.id || typeof v.accepted !== 'boolean') return;
  if (v.answer !== undefined && (!object(v.answer) || Object.keys(v.answer).some(k => !['choice','action','text'].includes(k)))) return;
  let card: QuestionCard | undefined;
  if (v.card !== undefined) { try { card = parseQuestionCard(v.card); } catch { return; } }
  return {key:v.key,kind:v.kind as Held['kind'],answer:v.answer as CardAnswer | undefined,content:v.content,id:v.id,accepted:v.accepted,card};
}
function bubbleText(card: QuestionCard, kind: 'answer' | 'skip', answer?: CardAnswer): string {
  if (kind === 'skip') return card.skip ?? '';
  const parts = [card.choices.find(c => c.id === answer?.choice)?.label, answer?.text?.trim()].filter((p): p is string => !!p);
  return (parts.length ? parts : [card.actions.find(a => a.id === answer?.action)?.label ?? '']).join('\n');
}
export class ConversationServerCards {
  private entries = new Map<string, Entry>();
  private answered = new Set<string>();
  private account?: string;
  constructor(private readonly options: {
    identity(): Promise<ApprovalIdentity | undefined>;
    request(identity: ApprovalIdentity, key?: string, action?: CardAction, answer?: CardAnswer): Promise<unknown>;
    /** The device record of the confirmed bubble; repeating the same id must not add a second one. */
    append(task: string, message: ServerCardMessage): Promise<void>;
    read(key: string): unknown; write(key: string, value: unknown): Promise<void>;
    changed(task: string): void; uuid(): string; now?(): number;
  }) {}
  view(task: string): ServerCardView | null {
    const entry = this.account ? this.entries.get(entryKey(this.account, task)) : undefined;
    if (!entry) return null;
    const held = entry.held;
    return {binding:entry.binding,card:structuredClone(entry.card),busy:entry.busy,...(entry.error ? {error:SERVER_CARD_ERROR} : {}),...(held?.answer ? {value:{...held.answer}} : {}),...(held ? {tried:held.kind} : {})};
  }
  private suffix(account: string, task: string) { return b64(account) + '.' + b64(task); }
  private load(account: string, task: string): Held | undefined {
    const suffix = this.suffix(account, task);
    const read = (prefix: string) => { try { return parseHeld(this.options.read(prefix + suffix)); } catch { return undefined; } };
    const primary = read(CONVERSATION_CARD_KEY), fallback = read(CONVERSATION_CARD_ACCEPTED_KEY);
    return fallback?.accepted && (!primary || primary.key === fallback.key) ? fallback : primary;
  }
  private async clear(account: string, task: string) {
    const suffix = this.suffix(account, task);
    for (const prefix of [CONVERSATION_CARD_KEY, CONVERSATION_CARD_ACCEPTED_KEY]) await this.options.write(prefix + suffix, undefined).catch(() => {});
  }
  private ownedElsewhere(account: string, task: string, key: string) {
    return [...this.entries].some(([k, e]) => k !== entryKey(account, task) && k.startsWith(account + '\n') && e.card.key === key);
  }
  /** Ask the Service for the card, and settle what an earlier launch left for this conversation. */
  async refresh(task: string) {
    const identity = await this.options.identity();
    if (!identity) { this.account = undefined; this.options.changed(task); return; }
    const account = identity.accountID, k = entryKey(account, task);
    this.account = account;
    if (this.entries.get(k)?.busy) return;
    let card: QuestionCard | null, offline = false;
    try {
      const result = await this.options.request(identity);
      if (!object(result) || !('card' in result)) throw new Error('Invalid cards response');
      card = result.card === null ? null : parseQuestionCard(result.card);
      if (card && card.kind !== 'qe:question') card = null;
      if (card?.expires_at && card.expires_at <= (this.options.now?.() ?? Date.now())) card = null;
    } catch { card = null; offline = true; }
    const existing = this.entries.get(k);
    if (existing?.busy) return;
    // Without the Service only an answer it already accepted can be settled; anything else waits for its offer.
    if (offline && (existing || !this.load(account, task)?.accepted)) { this.options.changed(task); return; }
    const fresh = (): Entry | undefined => card && !this.answered.has(account + '\n' + card.key) && !this.ownedElsewhere(account, task, card.key)
      ? {card,binding:this.options.uuid(),identity,busy:false,error:false,messageID:'server-card-' + this.options.uuid()} : undefined;
    if (existing) {
      // An accepted answer waits for its device write; an answer the server may not have taken goes with the card.
      if (!existing.held?.accepted && card?.key !== existing.card.key) { this.entries.delete(k); await this.clear(account, task); const next = fresh(); if (next) this.entries.set(k, next); }
    } else {
      const held = this.load(account, task);
      if (held?.accepted) {
        try { await this.options.append(task, {id:held.id,role:'user',content:held.content,createdAt:this.options.now?.() ?? Date.now()}); await this.clear(account, task); } catch {
          if (held.card) { this.entries.set(k, {card:held.card,binding:this.options.uuid(),identity,busy:false,error:true,held,messageID:held.id}); this.options.changed(task); return; }
        }
        this.answered.add(account + '\n' + held.key);
        if (card?.key === held.key) card = null;
        const next = fresh(); if (next) this.entries.set(k, next);
      } else if (held) {
        // The outcome was never seen: the Service's own offer decides.
        if (card?.key === held.key && !this.ownedElsewhere(account, task, card.key)) this.entries.set(k, {card,binding:this.options.uuid(),identity,busy:false,error:true,held,messageID:held.id});
        else { await this.clear(account, task); const next = fresh(); if (next) this.entries.set(k, next); }
      } else { const next = fresh(); if (next) this.entries.set(k, next); }
    }
    this.options.changed(task);
  }
  /** Save in this conversation, whichever one is open when the answer comes back. */
  async act(task: string, binding: string, key: string, action: unknown, answer?: unknown) {
    const account = this.account, entry = account ? this.entries.get(entryKey(account, task)) : undefined;
    if (!account || !entry || entry.busy || binding !== entry.binding || entry.card.key !== key || (action !== 'answer' && action !== 'skip')) return;
    const card = entry.card, expired = card.expires_at !== null && card.expires_at <= (this.options.now?.() ?? Date.now());
    // Once the server accepted, retry confirms that answer whatever the card shows now (D40a).
    if (!entry.held?.accepted && (expired || (action === 'skip' && card.skip === null) || (action === 'answer' && !validAnswer(card, answer)))) return;
    const given = action === 'answer' ? answer as CardAnswer : undefined, suffix = this.suffix(account, task);
    entry.busy = true; entry.error = false; this.options.changed(task);
    try {
      if (!entry.held?.accepted) {
        const held: Held = {key,kind:action,...(given ? {answer:{...given}} : {}),content:bubbleText(card,action,given),id:entry.messageID,accepted:false,card};
        entry.held = held;
        await this.options.write(CONVERSATION_CARD_KEY + suffix, held);
        const response = await this.options.request(entry.identity, key, action, given);
        if (!object(response) || response.ok !== true) throw new Error('Invalid action response');
        entry.held = {...held,accepted:true};
        // Two chances to remember that the server took it, so a relaunch can still show the confirmed bubble.
        await this.options.write(CONVERSATION_CARD_KEY + suffix, entry.held).catch(() => this.options.write(CONVERSATION_CARD_ACCEPTED_KEY + suffix, entry.held).catch(() => {}));
      }
      await this.options.append(task, {id:entry.held.id,role:'user',content:entry.held.content,createdAt:this.options.now?.() ?? Date.now()});
      this.entries.delete(entryKey(account, task)); this.answered.add(account + '\n' + key);
      await this.clear(account, task);
    } catch { entry.error = true; }
    entry.busy = false;
    this.options.changed(task);
  }
}
