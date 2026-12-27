import { masDistribution, MAS_REFUSAL } from './distribution.ts';
import { assertAiConsent } from './aiConsent.ts';
import { randomBytes } from 'node:crypto';
import { copyableSignInLink, copySignInLink, type SignInLinkState } from './signInLink.ts';

/** Host-only personal account credentials. Presentation state deliberately has no credential fields. */
export const ACCOUNT_SECRET_KEY = 'hypeproofChat.personalAccount.v1';
/** CONV-FUNNEL-R-007: longest wait for the free seat's credential before a sign-in starts without it. */
export const FREE_CREDENTIAL_READ_MS = 2_000;
/** The refusal codes that mean the stored session is gone (the same set authenticated() forgets). Exact matches only. */
export const SIGNED_OUT_CODES: ReadonlySet<string> = new Set(['account_suspended', 'account_deleted', 'account_session_revoked', 'session_revoked', 'unauthorized', 'invalid_token', 'authentication_required', 'http_401']);
export interface AccountIdentity { id: string; email: string; display_name: string }
export interface AccountPass {
  id: string; product_name: string; status: string; requests_used: number; requests_limit: number;
  requests_remaining: number; starts_at: number | null; expires_at: number | null; amount: number;
  duration_seconds: number; activation_deadline_at: number | null;
}
export interface AccountView {
  status: 'signedOut' | 'waiting' | 'signedIn'; busy?: boolean; message?: string;
  userCode?: string; expiresAt?: number; account?: AccountIdentity; passes?: AccountPass[];
  /** REQ-L13 ⑧: present only while a sign-in waits with a copyable verification URL. */
  link?: SignInLinkState;
  /** The verification URL, shown only after the clipboard refused it. Never a credential. */
  linkText?: string;
}
export interface AccountPassBinding { sessionId: string; passId: string }
interface Bundle { service: string; accessToken: string; refreshToken: string; expiresAt: number; sessionId: string }
interface SecretStore { get(key: string): PromiseLike<string | undefined>; store(key: string, value: string): PromiseLike<void>; delete(key: string): PromiseLike<void> }
interface Options {
  service: string; site: string; secrets: SecretStore; label: string;
  openBrowser(url: string): PromiseLike<boolean>; changed?(): void;
  /** Resolves the original desktop window through VS Code's URI router. No credentials. */
  createReturnUri?(state: string): PromiseLike<string>;
  returned?(): PromiseLike<void>;
  /** Runs once after an explicit device approval, never for background account refresh. */
  signedIn?(): PromiseLike<void>;
  invalidated?(sessionId: string): Promise<void>;
  /** Serializes mutation across extension-host windows, not only concurrent requests in one host. */
  lock?<T>(work: () => Promise<T>): Promise<T>;
  /**
   * CONV-FUNNEL-R-007: the free seat's own credential when a sign-in starts on a free seat, else
   * undefined. Sent as `x-hps-free-credential` on every device poll of that sign-in so the Service
   * links the free seat to the account. Never the account token; never stored or shown.
   */
  freeCredential?(): PromiseLike<string | undefined>;
  fetch?: typeof fetch; now?: () => number;
}
/** A reflection turn waits on a model; a show-link upload carries about 2 MB plus the picture; an account deletion erases stored files first. */
const timeoutFor = (path: string, body: unknown) => path === '/me/reflection/turns' ? 120_000 : (path === '/me/show-links' || path === '/me') && body !== undefined ? 60_000 : 12_000;
/** REQ-STUDIO-SHOW-LINK: the only show-link routes this client calls (hypeproof-service routes/show-links.ts). */
export const SHOW_LINK_ROUTE = /^\/me\/(?:show-links(?:\/[0-9a-f]{16}\/revoke)?|consents\/show-share)$/;
const record = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const identity = (v: unknown): AccountIdentity | undefined => record(v) && typeof v.id === 'string' && typeof v.email === 'string'
  ? { id: v.id, email: v.email, display_name: typeof v.display_name === 'string' ? v.display_name : v.email } : undefined;
export function accountPreviewEnabled(enabled: boolean, service: string, site: string): boolean {
  if (!enabled) return false;
  try { return [service, site].every(value => { const u = new URL(value); return u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) && !u.username && !u.password && !u.search && !u.hash; }); }
  catch { return false; }
}
/**
 * Decision B3 (free-start rollout, 2026-10-19): accounts are on by default, so a released free-start
 * user can sign in to buy. The default only arms the setting; accountProductionEnabled still requires
 * the exact canonical HTTPS Service and Lab, so any other proxyUrl/siteBase has no accounts.
 * Must equal `hypeproofChat.accountsEnabled`'s default in package.json (tested).
 */
export const ACCOUNTS_ENABLED_DEFAULT = true;
/** Production enrollment is separate from local preview and never accepts arbitrary origins. */
export function accountProductionEnabled(enabled: boolean, service: string, site: string): boolean {
  return enabled && service === 'https://api.hypeproof-ai.xyz/v1' && site === 'https://hypeproof-ai.xyz';
}
export function safeDeviceUrl(value: unknown, site: string): value is string {
  if (typeof value !== 'string') return false;
  try { const u = new URL(value), configured = new URL(site); return u.origin === configured.origin && u.pathname === '/studio/connect' && !u.username && !u.password && !u.hash && [...u.searchParams.keys()].every(k => k === 'code'); }
  catch { return false; }
}
export class AccountError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}
/** Web-to-app handoff refusal (Service answers every ticket failure with this one code). */
export const HANDOFF_REFUSED_MESSAGE = '이 연결 링크는 이미 쓰였거나 시간이 지났어요. 웹 페이지에서 Studio 열기를 다시 눌러 주세요.';
export const HANDOFF_SAME_ACCOUNT_MESSAGE = '이미 이 계정으로 로그인돼 있어요.';
export const HANDOFF_KEPT_MESSAGE = '지금 로그인한 계정을 그대로 쓸게요.';
/** Asked once when the handoff names another account than the one signed in. True switches. */
export type HandoffConfirm = (target: AccountIdentity, current: AccountIdentity | undefined) => PromiseLike<boolean>;
export const ACCOUNT_DELETED = '계정을 삭제했어요. 이 Mac에 만든 파일과 대화 기록은 그대로 있어요.';
export const ACCOUNT_DELETE_FAILED = '계정을 삭제하지 못했어요. 계정은 그대로 있어요. 잠시 뒤 다시 시도해 주세요.';
export const ACCOUNT_DELETE_UNKNOWN = '계정이 삭제됐는지 확인하지 못했어요. 인터넷 연결을 확인하고 계정 삭제를 다시 눌러 주세요.';
export const ACCOUNT_DELETE_SESSION_OVER = '로그인이 끝나 있어서 계정이 삭제됐는지 확인하지 못했어요. 다시 로그인한 뒤 계정 삭제를 한 번 더 눌러 주세요.';
export const ACCOUNT_DELETE_NOT_SENT = '지금 로그인한 계정을 확인하지 못해서 삭제 요청을 보내지 않았어요. 인터넷 연결을 확인하고 다시 눌러 주세요.';
export const ACCOUNT_DELETE_CHANGED = '다른 창에서 로그인한 계정이 바뀌어서 삭제하지 않았어요. 지금 보이는 계정을 확인하고 다시 눌러 주세요.';
export const ACCOUNT_DELETE_COPY = {
  title: '계정을 삭제할까요?', who: '삭제할 계정: ',
  detail: '계정과 서버에 저장된 대화, 동의 기록, 연결된 기기가 모두 지워지고 되돌릴 수 없어요. 이 Mac에 만든 파일과 대화 기록은 지우지 않아요. 주문과 결제 기록은 법에 정해진 기간 동안 따로 보관해요.',
  export: '내 정보 먼저 내려받기', confirm: '계정 영구 삭제', cancel: '취소',
} as const;
export type HandoffOutcome = 'signedIn' | 'kept' | 'refused';
const friendly = (code: string): string => {
  if (/handoff/.test(code)) return HANDOFF_REFUSED_MESSAGE;
  if (/denied/.test(code)) return '브라우저에서 연결을 거절했어요. 다시 시작할 수 있어요.';
  if (/expired/.test(code)) return '로그인 시간이 지났어요. Google로 시작하기를 다시 눌러 주세요.';
  if (/revoked|suspended|deleted|invalid.*token|unauthorized|refresh.*reuse/.test(code)) return '이 기기의 로그인이 끝났어요. Google로 다시 로그인해 주세요.';
  if (/pass|trial/.test(code)) return '이 이용권을 사용할 수 없어요. 이용권 목록을 새로고침해 주세요.';
  return '계정에 연결하지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.';
};
export class AccountSession {
  private readonly options: Options;
  private readonly request: typeof fetch;
  private readonly now: () => number;
  private serial: Promise<unknown> = Promise.resolve();
  private generation = 0;
  private device?: { code: string; url: string; link?: string; expiresAt: number; interval: number; generation: number; freeCredential?: string };
  private timer?: ReturnType<typeof setTimeout>;
  private browserReturn?: { state: string; uri: string; expiresAt: number; received: boolean };
  private polling?: Promise<void>;
  private handing?: Promise<HandoffOutcome>;
  private passTokens = new Map<string, { token: string; expiresAt: number; sessionId: string }>();
  private lastSession?: string;
  private state: AccountView = { status: 'signedOut' };
  // #4936 — true once a restore read the stored session to an answer (signed in, or signed out for sure). Local only.
  private settled = false;
  constructor(options: Options) { this.options = options; this.request = options.fetch ?? fetch; this.now = options.now ?? Date.now; }
  matches(service: string, site: string): boolean { return service === this.options.service && site === this.options.site; }
  view(): AccountView { return structuredClone(this.state); }
  /** #4936 — whether the restore has answered (local state only; no request). */
  accountSettled(): boolean { return this.settled; }
  private emit(): void { this.options.changed?.(); }
  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const next = this.serial.then(() => this.options.lock ? this.options.lock(work) : work());
    this.serial = next.catch(() => undefined); return next;
  }
  private async read(): Promise<Bundle | undefined> {
    const raw = await this.options.secrets.get(ACCOUNT_SECRET_KEY);
    if (!raw) return;
    try { const b = JSON.parse(raw); if (b.service === this.options.service && typeof b.accessToken === 'string' && typeof b.refreshToken === 'string' && typeof b.sessionId === 'string' && Number.isFinite(b.expiresAt)) { this.lastSession = b.sessionId; return b; } }
    catch { /* An unreadable or foreign-service credential never leaves storage. */ }
  }
  private parseBundle(body: any): Bundle {
    if (!record(body) || typeof body.access_token !== 'string' || typeof body.refresh_token !== 'string' || typeof body.session_id !== 'string' || !Number.isFinite(body.expires_in) || body.expires_in <= 0) throw new AccountError('invalid_response', friendly('invalid_response'));
    return { service: this.options.service, accessToken: body.access_token, refreshToken: body.refresh_token, sessionId: body.session_id, expiresAt: this.now() + body.expires_in * 1000 };
  }
  private async call(path: string, body?: unknown, token?: string, freeCredential?: string, method?: 'GET'|'POST'|'PATCH'|'PUT'|'DELETE', signal?: AbortSignal): Promise<{ status: number; body: any }> {
    if (masDistribution() && /^\/me\/passes\/[^/]+\/activate$/.test(path)) throw new AccountError('distribution', MAS_REFUSAL.purchase);
    try {
      const r = await this.request(this.options.service.replace(/\/+$/, '') + path, {
        method: method ?? (body === undefined ? 'GET' : 'POST'), headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(freeCredential ? { 'x-hps-free-credential': freeCredential } : {}) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }), redirect: 'error', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutFor(path, body))]) : AbortSignal.timeout(timeoutFor(path, body)),
      });
      const value: any = r.status === 204 ? {} : await r.json();
      if (!r.ok) { const code = typeof value?.error === 'string' ? value.error : typeof value?.error?.code === 'string' ? value.error.code : `http_${r.status}`; throw new AccountError(code, friendly(code)); }
      return { status: r.status, body: value };
    } catch (error) { if (error instanceof AccountError) throw error; throw new AccountError('unavailable', friendly('unavailable')); }
  }
  private async forget(bundle: Bundle, message: string): Promise<void> {
    this.passTokens.clear(); this.lastSession = undefined;
    await this.options.secrets.delete(ACCOUNT_SECRET_KEY);
    await this.options.invalidated?.(bundle.sessionId);
    this.state = { status: 'signedOut', message }; this.emit();
  }
  private async save(bundle: Bundle, previous?: Bundle): Promise<void> {
    try { await this.options.secrets.store(ACCOUNT_SECRET_KEY, JSON.stringify(bundle)); }
    catch {
      await this.call('/auth/logout', {}, bundle.accessToken).catch(() => undefined);
      await this.options.secrets.delete(ACCOUNT_SECRET_KEY);
      this.passTokens.clear(); this.lastSession = undefined;
      if (previous) await this.options.invalidated?.(previous.sessionId);
      this.state = {status:'signedOut',message:'이 기기에 로그인 정보를 저장하지 못했어요. 다시 로그인해 주세요.'}; this.emit();
      throw new AccountError('storage_failed', this.state.message!);
    }
  }
  /** Every refresh reads storage under the lock: another window may already have rotated it. */
  async accessToken(): Promise<string | undefined> {
    return this.exclusive(async () => {
      const b = await this.read(); if (!b) return;
      if (b.expiresAt > this.now() + 300_000) return b.accessToken;
      try { const response = await this.call('/auth/refresh', { refresh_token: b.refreshToken }); const next = this.parseBundle(response.body); await this.save(next, b); return next.accessToken; }
      catch (e) { if (e instanceof AccountError && /^(invalid_refresh|refresh_reuse|session_revoked|invalid_token|authentication_required)$/.test(e.code)) await this.forget(b, e.message); throw e; }
    });
  }
  /** Account-session-bound conversation transport; credentials remain in host SecretStorage. */
  async conversationSession(): Promise<string | undefined> {
    await this.accessToken(); return (await this.read())?.sessionId;
  }
  /** Host-only adoption key; no request, refresh or credential projection. */
  async approvalSessionKey(): Promise<string | undefined> { return (await this.read())?.sessionId; }
  async approvalIdentity(): Promise<import('./memberApproval').ApprovalIdentity | undefined> {
    const token = await this.accessToken(), bundle = await this.read();
    if (!token || !bundle) return;
    const me = (await this.call('/me', undefined, token)).body;
    if (!identity(me.account) || me.account.status !== 'active' || me.session_id !== bundle.sessionId || (await this.read())?.sessionId !== bundle.sessionId) throw new AccountError('unauthorized', friendly('unauthorized'));
    return {accountID:me.account.id,sessionID:bundle.sessionId};
  }
  async approvalRequest(binding: import('./memberApproval').ApprovalIdentity, id?: string, decision?: {id:string;request_digest:string;choice:import('./memberApproval').ApprovalChoice}): Promise<unknown> {
    if (id !== undefined && (id==='.' || id==='..' || !/^[A-Za-z0-9._:-]{1,128}$(?![\s\S])/.test(id))) throw new Error('Invalid approval route');
    if (decision && !id) throw new Error('Missing approval card');
    const token = await this.accessToken();
    if (!token || (await this.read())?.sessionId !== binding.sessionID) throw new AccountError('unauthorized', friendly('unauthorized'));
    const response = await this.call('/me/approval-inbox' + (id ? '/' + encodeURIComponent(id) : '') + (decision ? '/decisions' : ''), decision, token);
    if ((await this.read())?.sessionId !== binding.sessionID) throw new AccountError('unauthorized', friendly('unauthorized'));
    return response.body;
  }
  async productLoopRequest(binding: import('./memberApproval').ApprovalIdentity, route: import('./teamProductLoop').ProductRoute, body?: unknown): Promise<unknown> {
    const routes = {consent:'/me/product-events/consent',events:'/me/product-events',trigger:'/me/question-triggers'};
    if (!Object.prototype.hasOwnProperty.call(routes,route)) throw new Error('Invalid product route');
    if (route !== 'consent' && body === undefined) throw new Error('Missing product body');
    const token = await this.accessToken();
    if (!token || (await this.read())?.sessionId !== binding.sessionID) throw new AccountError('unauthorized',friendly('unauthorized'));
    const response = await this.call(routes[route],body,token);
    if ((await this.read())?.sessionId !== binding.sessionID) throw new AccountError('unauthorized',friendly('unauthorized'));
    return response.body;
  }
  async questionCardRequest(binding: import('./memberApproval').ApprovalIdentity, key?: string, action?: import('./accountCards').CardAction, answer?: import('./accountCards').CardAnswer): Promise<unknown> {
    if ((key === undefined) !== (action === undefined) || (key !== undefined && (!/^[a-z][a-z0-9:.-]{1,63}$(?![\s\S])/.test(key) || key.includes('..'))) || (action !== undefined && !['shown','answer','skip'].includes(action))) throw new Error('Invalid question route');
    const token = await this.accessToken();
    if (!token || (await this.read())?.sessionId !== binding.sessionID) throw new AccountError('unauthorized', friendly('unauthorized'));
    const response = await this.call('/me/cards' + (key ? '/' + encodeURIComponent(key) + '/' + action : '?surface=desktop'), action ? {...(action === 'answer' ? answer : {}), surface:'desktop'} : undefined, token);
    if ((await this.read())?.sessionId !== binding.sessionID) throw new AccountError('unauthorized', friendly('unauthorized'));
    return response.body;
  }
  async reflectionRequest(sessionId: string, suffix = '', body?: unknown, signal?: AbortSignal): Promise<unknown> {
    if (suffix !== '' && suffix !== '/turns' && !/^\/turns\/[A-Za-z0-9._:-]{1,128}\/(?:abandon|cancel)$/.test(suffix)) throw new Error('Invalid reflection route');
    if (suffix === '/turns') assertAiConsent();
    const token = await this.accessToken();
    if (!token || (await this.read())?.sessionId !== sessionId) throw new AccountError('unauthorized', friendly('unauthorized'));
    try {
      const response = await this.call('/me/reflection' + suffix, body, token, undefined, undefined, signal);
      if ((await this.read())?.sessionId !== sessionId) throw new AccountError('unauthorized', friendly('unauthorized'));
      return response.body;
    } catch (error) {
      if (error instanceof AccountError && /^(http_401|account_(suspended|deleted|session_revoked)|session_revoked|invalid_token|unauthorized|authentication_required)$/.test(error.code)) {
        await this.exclusive(async () => { const b=await this.read();if(b?.sessionId===sessionId)await this.forget(b,error.message); });
      }
      throw error;
    }
  }
  async conversationRequest(sessionId: string, suffix: string, body?: unknown, method: 'GET'|'POST'|'DELETE' = body === undefined ? 'GET' : 'POST'): Promise<any> {
    if (!/^\/(?:[A-Za-z0-9_-]{1,128})(?:\/(?:events|requests)(?:\/[A-Za-z0-9_-]{1,128}\/(?:claim|finish|cancel))?)?$/.test(suffix) && suffix !== '') throw new Error('Invalid conversation route');
    const token = await this.accessToken();
    if (!token || (await this.read())?.sessionId !== sessionId) throw new AccountError('unauthorized', friendly('unauthorized'));
    try {
      const response = await this.call('/me/conversations' + suffix, body, token, undefined, method);
      if ((await this.read())?.sessionId !== sessionId) throw new AccountError('unauthorized', friendly('unauthorized'));
      return response.body;
    } catch (error) {
      if (error instanceof AccountError && /^(http_401|account_(suspended|deleted|session_revoked)|session_revoked|invalid_token|unauthorized|authentication_required)$/.test(error.code)) {
        await this.exclusive(async () => { const b=await this.read();if(b?.sessionId===sessionId)await this.forget(b,error.message); });
      }
      throw error;
    }
  }
  /** Account memory is tied to the session that supplied the list, including every delete-all step. */
  async memoryRequest(sessionId: string, method: 'GET' | 'PUT' | 'DELETE', body?: unknown, id?: string): Promise<unknown> {
    let path = '/me/memory';
    let payload: unknown;
    if (id !== undefined) {
      if (method !== 'DELETE' || typeof id !== 'string' || !id || id === '.' || id === '..') throw new AccountError('invalid_memory_item', '이 기억을 지우지 못했어요.');
      // The Service deletes one item only at /me/memory/items/:id. encodeURIComponent leaves
      // !'()* literal; encode the complete path segment.
      path += '/items/' + encodeURIComponent(id).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
    } else if (method === 'PUT') {
      if (!record(body) || typeof body.enabled !== 'boolean') throw new AccountError('invalid_memory_settings', '기억 설정을 바꾸지 못했어요.');
      path += '/settings'; payload = { enabled: body.enabled };
    } else if (method === 'DELETE') {
      if (!record(body) || body.pause !== true) throw new AccountError('invalid_memory_delete', '기억을 지우지 못했어요.');
      payload = { pause: true };
    } else if (method !== 'GET') throw new AccountError('invalid_memory_method', '기억 요청을 보내지 못했어요.');
    const changed = () => new AccountError('memory_session_changed', '로그인 상태가 바뀌었어요. 기억 목록을 다시 불러와 주세요.');
    // Check before refreshing, then take the token and id from the same fresh bundle. Another
    // window can replace SecretStorage even between accessToken() and the next read.
    if ((await this.read())?.sessionId !== sessionId) throw changed();
    await this.accessToken();
    const bundle = await this.read();
    if (!bundle || bundle.sessionId !== sessionId) throw changed();
    try {
      const response = await this.call(path, payload, bundle.accessToken, undefined, method);
      if ((await this.read())?.sessionId !== sessionId) throw changed();
      return response.body;
    } catch (error) {
      // A 401 forgets the login only if it is still the one that sent the request.
      if (error instanceof AccountError && SIGNED_OUT_CODES.has(error.code)) {
        await this.exclusive(async () => { const b = await this.read(); if (b?.sessionId === sessionId) await this.forget(b, friendly('unauthorized')); });
      }
      // Never expose Service error codes or text: either may contain remembered content.
      throw new AccountError('memory_unavailable', '계정 기억 요청을 완료하지 못했어요. 다시 시도해 주세요.');
    }
  }
  private async authenticated(path: string, body?: unknown): Promise<any> {
    const token = await this.accessToken(); if (!token) throw new AccountError('unauthorized', friendly('unauthorized'));
    try { return (await this.call(path, body, token)).body; }
    catch (e) {
      if (e instanceof AccountError && /^(account_(suspended|deleted|session_revoked)|session_revoked|unauthorized|invalid_token|authentication_required|http_401)$/.test(e.code)) {
        await this.exclusive(async () => { const b = await this.read(); if (b?.accessToken === token) await this.forget(b, e.message); });
      }
      throw e;
    }
  }
  /**
   * REQ-STUDIO-SHOW-LINK — the person's own show links, with the account session. GET without a body,
   * POST with one. Called only after the person pressed 링크로 보여주기 (list) or 링크 만들기 / 링크 끄기.
   */
  async showLinkRequest(path: string, body?: unknown): Promise<any> {
    if (!SHOW_LINK_ROUTE.test(path)) throw new Error('Invalid show-link route');
    return this.authenticated(path, body);
  }
  /**
   * REQ-0647 — the person's own response tendencies (/me/tendencies) with the account session: GET to read,
   * PATCH to correct or pause, DELETE to erase. Called only after the person opened or pressed the settings view.
   */
  async tendenciesRequest(method: 'GET' | 'PATCH' | 'DELETE', body?: unknown): Promise<any> {
    const token = await this.accessToken(); if (!token) throw new AccountError('unauthorized', friendly('unauthorized'));
    try { return (await this.call('/me/tendencies', body, token, undefined, method)).body; }
    catch (e) {
      if (e instanceof AccountError && /^(account_(suspended|deleted|session_revoked)|session_revoked|unauthorized|invalid_token|authentication_required|http_401)$/.test(e.code)) {
        await this.exclusive(async () => { const b = await this.read(); if (b?.accessToken === token) await this.forget(b, e.message); });
      }
      throw e;
    }
  }
  async refreshView(): Promise<void> {
    const initial = await this.read();
    if (!initial) {
      this.settled = true; // no stored session: signed out for sure
      if (this.lastSession) { const old = this.lastSession; this.lastSession = undefined; this.passTokens.clear(); await this.options.invalidated?.(old); }
      if (!this.device) this.state = { status: 'signedOut', message: this.state.message }; this.emit(); return;
    }
    try {
      const me = await this.authenticated('/me');
      const passes = await this.authenticated('/me/passes');
      const a = identity(me.account); if (!a || !Array.isArray(passes.passes)) throw new AccountError('invalid_response', friendly('invalid_response'));
      if ((await this.read())?.sessionId !== initial.sessionId) return;
      this.settled = true;
      // Whitelist fields, even if a server accidentally adds credentials to an account response.
      this.state = { status: 'signedIn', account: a, passes: passes.passes.filter((p: any) => record(p) && typeof p.id === 'string').map((p: any) => ({ id: p.id, product_name: String(p.product_name ?? '이용권'), status: String(p.status), requests_used: Number(p.requests_used), requests_limit: Number(p.requests_limit), requests_remaining: Number(p.requests_remaining), starts_at: p.starts_at ?? null, expires_at: p.expires_at ?? null, amount: Number(p.amount), duration_seconds: Number(p.duration_seconds) || 0, activation_deadline_at: p.activation_deadline_at ?? null })) };
    } catch (e) {
      // #4936 — exact codes only. A refused session (the codes that forget the stored session) is signed out for sure.
      // Anything else (network, server, a forbidden or unrecognised answer) leaves the account state unknown.
      this.settled = e instanceof AccountError && SIGNED_OUT_CODES.has(e.code);
      this.state = { ...this.state, message: e instanceof AccountError ? e.message : friendly('unavailable') };
    }
    this.emit();
    await this.completeReturn();
  }
  /**
   * The check-up's 「Google 로그인 다시 열기」: the screen may still say signedIn while the server already refuses
   * the stored session, so ask the server first (a refused session is forgotten) and then start Google sign-in.
   * The check-up offers this only when the activity credential was refused: a session the server still accepts
   * then ends too (best effort on the server, with its activity connection here), so the sign-in that starts brings
   * a fresh session and grant instead of returning at once with the refused one.
   */
  async reopenSignIn(): Promise<void> {
    if (await this.read()) await this.refreshView();
    const kept = await this.read();
    if (kept) {
      this.cancel(false);
      await this.call('/auth/logout', {}, kept.accessToken).catch(() => undefined);
      await this.exclusive(async () => { const b = await this.read(); if (b?.sessionId === kept.sessionId) await this.forget(b, '브라우저에서 Google 로그인을 다시 해 주세요.'); });
    }
    await this.start();
  }
  async start(): Promise<void> {
    if (await this.read()) return;
    this.cancel(false); const generation = this.generation;
    this.state = { status: 'signedOut', busy: true }; this.emit();
    try {
      const state = randomBytes(32).toString('hex');
      const returnUri = await this.options.createReturnUri?.(state);
      if (generation !== this.generation) return;
      // CONV-FUNNEL-R-007: read once, here, so the link follows the seat the sign-in started from.
      // A failed or empty read only means no header; it never blocks or changes the sign-in.
      const freeCredential = await this.readFreeCredential();
      if (generation !== this.generation) return;
      const { body: d, usedReturn } = await this.deviceStart(returnUri, generation);
      if (generation !== this.generation) return;
      const url = d.verification_uri_complete ?? d.verification_uri;
      if (!safeDeviceUrl(url, this.options.site) || typeof d.device_code !== 'string' || typeof d.user_code !== 'string' || !Number.isFinite(d.expires_in) || d.expires_in <= 0) throw new AccountError('invalid_response', friendly('invalid_response'));
      const expiresAt = this.now() + Math.min(d.expires_in, 600) * 1000;
      this.browserReturn = returnUri && usedReturn ? { state, uri: returnUri, expiresAt, received: false } : undefined;
      const link = copyableSignInLink(url, this.options.site, d.user_code, [d.device_code]);
      this.device = { code: d.device_code, url, link, expiresAt, interval: Math.max(3, Number(d.interval) || 3) * 1000, generation, ...(freeCredential ? { freeCredential } : {}) };
      this.state = { status: 'waiting', userCode: d.user_code, expiresAt, message: '브라우저에서 Google 로그인 후 이 Studio 연결을 승인해 주세요.', ...(link ? { link: 'ready' as const } : {}) }; this.emit();
      if (!await this.options.openBrowser(url)) { this.state.message = link ? '브라우저를 열지 못했어요. 로그인 창 다시 열기를 누르거나 링크를 복사해 다른 브라우저에서 열어 주세요.' : '브라우저를 열지 못했어요. 로그인 창 다시 열기를 눌러 주세요.'; this.emit(); }
      this.schedule();
    } catch (e) { if (generation === this.generation) { this.state = { status: 'signedOut', message: e instanceof AccountError ? e.message : friendly('unavailable') }; this.emit(); } }
  }
  /**
   * POST /auth/device/start. The Service refuses a return_uri whose scheme it does not know (a Dev build's
   * per-install scheme against production) with `invalid_return_uri`. Then the same call runs once more
   * without return_uri, and the device flow continues without the browser-return shortcut. Any other
   * failure, and a failure of that retry, is thrown as-is: the retry never repeats.
   */
  private async deviceStart(returnUri: string | undefined, generation: number): Promise<{ body: any; usedReturn: boolean }> {
    const label = this.options.label;
    if (!returnUri) return { body: (await this.call('/auth/device/start', { label })).body, usedReturn: false };
    try {
      return { body: (await this.call('/auth/device/start', { label, return_uri: returnUri })).body, usedReturn: true };
    } catch (error) {
      if (!(error instanceof AccountError) || error.code !== 'invalid_return_uri') throw error;
    }
    // The user cancelled while the first call was in flight: no retry goes out. start() ignores the throw for a stale generation.
    if (generation !== this.generation) throw new AccountError('cancelled', '');
    return { body: (await this.call('/auth/device/start', { label })).body, usedReturn: false };
  }
  /** Bounded: a read that hangs (e.g. an unanswered keychain prompt) gives no header, not a stuck sign-in. */
  private async readFreeCredential(): Promise<string | undefined> {
    if (!this.options.freeCredential) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const value = await Promise.race([Promise.resolve(this.options.freeCredential()), new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), FREE_CREDENTIAL_READ_MS); })]);
      if (typeof value === 'string' && value) return value;
    } catch { /* no header */ } finally { if (timer) clearTimeout(timer); }
  }
  /**
   * Web-to-app sign-in handoff: the Lab done page's "Studio 열기" opens
   * `<scheme>://hypeproof.hypeproof-chat/account-handoff?ticket=<64 hex>`. The single-use ticket is
   * exchanged for an ordinary Studio session of the web account (same bundle as a device poll).
   * A different signed-in account is replaced only after `confirm` says yes; otherwise, and when the
   * same account is already signed in, the new session is revoked and the current one is kept.
   * The ticket is never stored, logged or shown.
   */
  handoff(ticket: string, confirm: HandoffConfirm): Promise<HandoffOutcome> {
    if (this.handing) return this.handing;
    const work = this.handoffOnce(ticket, confirm);
    this.handing = work;
    return work.finally(() => { if (this.handing === work) this.handing = undefined; });
  }
  private async handoffOnce(ticket: string, confirm: HandoffConfirm): Promise<HandoffOutcome> {
    if (!/^[a-f0-9]{64}$/.test(ticket)) return 'refused';
    const before = this.state;
    this.state = { ...before, busy: true, message: undefined }; this.emit();
    const done = (outcome: HandoffOutcome, message?: string): HandoffOutcome => { this.state = { ...this.state, busy: false, message }; this.emit(); return outcome; };
    let response: { status: number; body: any };
    try { response = await this.call('/auth/handoff/exchange', { ticket, label: this.options.label }, undefined, await this.readFreeCredential()); }
    catch (e) { return done('refused', e instanceof AccountError ? e.message : friendly('unavailable')); }
    const revokeNew = () => typeof response.body?.access_token === 'string' ? this.call('/auth/logout', {}, response.body.access_token).catch(() => undefined) : Promise.resolve(undefined);
    const target = identity(response.body?.account);
    let bundle: Bundle;
    try { if (!target) throw new AccountError('invalid_response', friendly('invalid_response')); bundle = this.parseBundle(response.body); }
    catch (e) { await revokeNew(); return done('refused', e instanceof AccountError ? e.message : friendly('invalid_response')); }
    // Who is signed in now. A credential the Service already refuses is forgotten by accessToken().
    let current: AccountIdentity | undefined;
    if (await this.read()) {
      try { const token = await this.accessToken(); if (token) current = identity((await this.call('/me', undefined, token)).body?.account); }
      catch { /* unknown: still asked below, never replaced silently */ }
    }
    const previous = await this.read();
    if (previous && current?.id === target.id) { await revokeNew(); await this.refreshView(); return done('kept', HANDOFF_SAME_ACCOUNT_MESSAGE); }
    if (previous) {
      let yes = false;
      try { yes = await confirm(target, current); } catch { yes = false; }
      if (!yes) { await revokeNew(); return done('kept', HANDOFF_KEPT_MESSAGE); }
    }
    this.cancel(false);
    let replaced: Bundle | undefined;
    try {
      await this.exclusive(async () => {
        replaced = await this.read();
        await this.save(bundle, replaced);
        this.passTokens.clear();
      });
    } catch (e) { return done('refused', e instanceof AccountError ? e.message : friendly('unavailable')); }
    if (replaced && replaced.sessionId !== bundle.sessionId) {
      // Best effort: the replaced device session ends on the server too; its pass binding ends here.
      await this.call('/auth/logout', {}, replaced.accessToken).catch(() => undefined);
      await this.options.invalidated?.(replaced.sessionId);
    }
    // The session is stored: the view says so with the account the exchange named, before the refresh. A refresh
    // that fails (offline, 5xx) then only adds its message and the 15-second watch fills in the passes; the view
    // never reads "signed out" while a working session is stored.
    this.state = { status: 'signedIn', busy: true, account: target }; this.emit();
    await this.refreshView();
    if ((await this.read())?.sessionId !== bundle.sessionId) {
      // The Service refused the new session at once (refreshView forgot it): not signed in.
      this.state = { ...this.state, busy: false }; this.emit();
      return 'refused';
    }
    this.state = { ...this.state, busy: false }; this.emit();
    // The caller continues (start page, invite grant): `signedIn` stays the device-approval hook.
    return 'signedIn';
  }
  private schedule(): void { if (this.timer) clearTimeout(this.timer); if (this.device) this.timer = setTimeout(() => { void this.poll(); }, this.device.interval); }
  async reopen(): Promise<void> {
    if (!this.device) return;
    try {
      const opened = await this.options.openBrowser(this.device.url);
      this.state.message = opened ? '브라우저에서 연결 번호를 확인하고 승인해 주세요.' : '브라우저를 열지 못했어요. 기본 브라우저 설정을 확인하고 다시 시도해 주세요.';
    } catch { this.state.message = '브라우저를 열지 못했어요. 기본 브라우저 설정을 확인하고 다시 시도해 주세요.'; }
    this.emit();
  }
  /** REQ-L13 ⑧: copies the verification URL this flow opens; the outcome is shown as it happened. */
  async copyLink(write: (text: string) => PromiseLike<void>): Promise<void> {
    const d = this.device; if (!d?.link || this.state.status !== 'waiting') return;
    const result = await copySignInLink(d.link, write);
    if (!result || this.device !== d) return;
    this.state = { ...this.state, link: result, linkText: result === 'failed' ? d.link : undefined }; this.emit();
  }
  /** Callback is a wake-up signal only. The Service's explicit device approval grants credentials. */
  async browserReturned(state: string): Promise<boolean> {
    const pending = this.browserReturn;
    if (!pending || state !== pending.state || this.now() >= pending.expiresAt) return false;
    pending.received = true;
    await this.poll();
    return this.state.status === 'signedIn';
  }
  private async completeReturn(): Promise<void> {
    const pending = this.browserReturn;
    if (!pending || this.state.status !== 'signedIn' || this.now() >= pending.expiresAt) return;
    this.browserReturn = undefined;
    try { await this.options.returned?.(); }
    catch { this.state.message = '로그인됐어요. Studio 시작 화면을 다시 열면 이용권을 확인할 수 있어요.'; this.emit(); }
    if (!pending.received) {
      // Do not await URI dispatch: its handler can join this very poll. VS Code's
      // resolved URI carries the originating windowId and requests OS foreground.
      void Promise.resolve().then(() => this.options.openBrowser(pending.uri)).then(opened => {
        if (!opened && this.state.status === 'signedIn') { this.state.message = '로그인됐어요. Dock 또는 작업 표시줄에서 Studio를 선택해 주세요.'; this.emit(); }
      }).catch(() => {
        if (this.state.status === 'signedIn') { this.state.message = '로그인됐어요. Dock 또는 작업 표시줄에서 Studio를 선택해 주세요.'; this.emit(); }
      });
    }
  }
  async poll(): Promise<void> {
    if (this.polling) return this.polling;
    this.polling = this.pollOnce();
    try { await this.polling; } finally { this.polling = undefined; }
  }
  private async pollOnce(): Promise<void> {
    const d = this.device; if (!d) return;
    if (this.now() >= d.expiresAt) { this.cancel(false); this.state = { status: 'signedOut', message: friendly('device_expired') }; this.emit(); return; }
    try {
      const result = await this.call('/auth/device/poll', { device_code: d.code }, undefined, d.freeCredential);
      if (this.device !== d || d.generation !== this.generation) {
        // Cancellation during the final poll must revoke the just-created session, never install it.
        if (result.body?.access_token) await this.call('/auth/logout', {}, result.body.access_token).catch(() => undefined);
        return;
      }
      if (result.status === 202 || result.body.status === 'pending') { this.schedule(); return; }
      const bundle = this.parseBundle(result.body);
      await this.exclusive(async () => {
        if (this.device !== d) { await this.call('/auth/logout', {}, bundle.accessToken).catch(() => undefined); return; }
        await this.save(bundle);
        if (this.device !== d) { await this.call('/auth/logout', {}, bundle.accessToken).catch(() => undefined); await this.options.secrets.delete(ACCOUNT_SECRET_KEY); }
      });
      if (this.device !== d) return;
      // Retain only the short-lived return nonce until the browser routes the original window.
      const browserReturn = this.browserReturn;
      this.cancel(false); this.browserReturn = browserReturn;
      await this.refreshView();
      await this.completeReturn();
      await this.options.signedIn?.();
    } catch (e) {
      if (this.device !== d) return;
      if (e instanceof AccountError && (e.code === 'unavailable' || e.code === 'slow_down' || e.code === 'rate_limited' || /^http_5/.test(e.code))) { if (e.code === 'slow_down') d.interval = Math.min(d.interval + 1000, 15000); this.state.message = '연결을 다시 확인하고 있어요. 잠시만 기다려 주세요.'; this.emit(); this.schedule(); return; }
      this.cancel(false); this.state = { status: 'signedOut', message: e instanceof AccountError ? e.message : friendly('unavailable') }; this.emit();
    }
  }
  cancel(notify = true): void { this.browserReturn = undefined; this.generation++; this.device = undefined; if (this.timer) clearTimeout(this.timer); this.timer = undefined; if (notify) { this.state = { status: 'signedOut', message: '로그인을 취소했어요.' }; this.emit(); } }
  async activate(passId: string): Promise<{ token: string; binding: AccountPassBinding }> {
    if (masDistribution()) throw new AccountError('distribution', MAS_REFUSAL.purchase);
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(passId)) throw new AccountError('invalid_pass', friendly('invalid_pass'));
    const before = await this.read(); if (!before) throw new AccountError('unauthorized', friendly('unauthorized'));
    const r = await this.authenticated(`/me/passes/${encodeURIComponent(passId)}/activate`, {});
    const current = await this.read();
    if (masDistribution()) throw new AccountError('distribution', MAS_REFUSAL.purchase);
    if (!current || current.sessionId !== before.sessionId) throw new AccountError('unauthorized', friendly('unauthorized'));
    if (typeof r.access_token !== 'string' || !Number.isFinite(r.expires_in)) throw new AccountError('invalid_response', friendly('invalid_response'));
    this.passTokens.set(passId, { token: r.access_token, expiresAt: this.now() + r.expires_in * 1000, sessionId: current.sessionId });
    return { token: r.access_token, binding: { passId, sessionId: current.sessionId } };
  }
  /** Invoked by ActivityConnections.token(), the credential path used by both proxy and SDK turns. */
  async resolvePass(binding: AccountPassBinding): Promise<string | undefined> {
    // Includes cached direct-distribution credentials and restored activity bindings.
    if (masDistribution()) return;
    const current = await this.read(); if (masDistribution() || !current || current.sessionId !== binding.sessionId) return;
    const cached = this.passTokens.get(binding.passId);
    if (cached?.sessionId === current.sessionId && cached.expiresAt > this.now() + 300_000) return cached.token;
    return (await this.activate(binding.passId)).token;
  }
  async signOut(): Promise<void> {
    this.cancel(false);
    await this.exclusive(async () => {
      const b = await this.read(); if (!b) { this.state = { status: 'signedOut' }; this.emit(); return; }
      // Local credentials are removed even offline. Remote revoke failures are visible and retryable on the account site.
      let revoked = true;
      try {
        // Already inside the cross-window lock: refresh directly, never nest accessToken().
        let token = b.accessToken;
        if (b.expiresAt <= this.now() + 60_000) token = this.parseBundle((await this.call('/auth/refresh', {refresh_token:b.refreshToken})).body).accessToken;
        await this.call('/auth/logout', {}, token);
      } catch { revoked = false; }
      await this.forget(b, revoked ? '이 기기에서 로그아웃했어요.' : '이 기기의 로그인 정보를 지웠어요. 서버에 연결하지 못해 원격 로그아웃은 확인하지 못했어요. 계정 페이지에서 기기 로그아웃을 확인해 주세요.');
    });
  }
  /**
   * REQ-STUDIO-MAS-ACCOUNT-DELETION: the Service erases the account (`DELETE /me`), and only its `ok` is called a
   * deletion. `accountId` is the account the person saw and confirmed. SecretStorage is shared by every window, so the
   * sign-in can belong to someone else by now: inside the lock, the same credential that will delete first says whose it is.
   */
  async deleteAccount(accountId: string): Promise<void> {
    this.cancel(false);
    await this.accessToken();
    try {
      await this.exclusive(async () => {
        const b = await this.read();
        if (!b) throw new AccountError('unauthorized', friendly('unauthorized'));
        // A refused sign-in is refused before anything is erased (a suspended account, a session ended elsewhere), and it
        // also looks like this after an earlier deletion whose answer was lost. So it never says that the account is gone.
        const over = (e: unknown) => e instanceof AccountError && /^(account_(suspended|deleted|session_revoked)|session_revoked|unauthorized|invalid_token|authentication_required|http_401)$/.test(e.code);
        let current: AccountIdentity | undefined;
        try { current = identity((await this.call('/me', undefined, b.accessToken)).body?.account); }
        catch (e) { if (over(e)) { await this.forget(b, ACCOUNT_DELETE_SESSION_OVER); return; } }
        if (!current) throw new AccountError('unavailable', ACCOUNT_DELETE_NOT_SENT);
        if (current.id !== accountId) throw new AccountError('account_changed', ACCOUNT_DELETE_CHANGED);
        let body: any;
        try { body = (await this.call('/me', { confirmation: 'DELETE' }, b.accessToken, undefined, 'DELETE')).body; }
        catch (e) {
          if (over(e)) { await this.forget(b, ACCOUNT_DELETE_SESSION_OVER); return; }
          // Only a refusal the Service gives before it erases anything proves that the account is still there.
          if (e instanceof AccountError && /^(confirmation_required|rate_limited|not_found|http_(400|403|404|429))$/.test(e.code)) throw new AccountError(e.code, ACCOUNT_DELETE_FAILED);
          throw new AccountError('unavailable', ACCOUNT_DELETE_UNKNOWN);
        }
        if (body?.ok !== true) throw new AccountError('unavailable', ACCOUNT_DELETE_UNKNOWN);
        await this.forget(b, ACCOUNT_DELETED);
      });
    } catch (e) {
      // Show the account that is signed in now, so the next press is about what is on screen.
      if (e instanceof AccountError && e.code === 'account_changed') await this.refreshView().catch(() => undefined);
      throw e;
    }
  }
  async openAccount(): Promise<void> { await this.options.openBrowser(new URL('/account', this.options.site).href); }
  dispose(): void { this.cancel(false); }
}
