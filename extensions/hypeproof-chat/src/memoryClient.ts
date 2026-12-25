import type { AccountSession } from './accountSession.ts';

export type MemoryAction = 'load' | 'delete' | 'deleteAll' | 'pause' | 'resume';
export interface MemoryCommand {
  type: 'memoryRecall'; requestId: string; action: MemoryAction;
  /** An opaque load request id, never an account credential or session id. */
  binding?: string; id?: string;
}
/** `title` is null when the Service sends none; the item is then shown without a title. */
export interface MemoryItem { id: string; title: string | null; ownWords: string[]; interpretation: string }
/** `off` is true when the Service writes no memory for this account (mode 'off' or no consent). */
export interface MemoryView { items: MemoryItem[]; paused: boolean; off?: boolean }
export type MemoryReply =
  | { state: 'ready'; view: MemoryView }
  | { state: 'error'; message: string; view?: MemoryView }
  | { state: 'unavailable' };
export interface MemoryReset { type: 'memoryRecallReset'; signedIn: boolean }
export const MEMORY_COPY = {
  entry: 'Studio가 기억하는 나',
  scope: '계정에 저장된 기억이에요. 이 컴퓨터에 저장된 작업 기억은 여기서 바뀌지 않아요',
  ownWords: '내가 한 말', interpretation: 'Studio의 해석', empty: '아직 저장된 기억이 없어요',
  pause: '기억 멈추기', resume: '다시 기억하기', pausedState: '계정 기억이 멈춰 있어요', offState: '지금은 계정에 기억하지 않아요',
  paused: '계정에 저장하는 기억을 멈췄어요. 방금 나눈 대화는 조금 뒤 남을 수 있어요',
  resumed: '계정에 다시 기억해요',
  erase: '이 기억 지우기', erased: '지웠어요. 이 내용은 질문에 다시 쓰지 않아요',
  eraseAll: '기억 모두 지우기', confirm: '모두 지우기 확인', cancel: '취소',
  confirmText: '계정에 저장된 기억을 모두 지울까요? 지우면 되돌릴 수 없어요.',
  erasedAll: '계정에 저장된 기억을 모두 지웠어요. 방금 나눈 대화는 조금 뒤 남을 수 있어요',
  loadFailed: '기억을 불러오지 못했어요. 다시 시도해 주세요.',
  deleteFailed: '기억을 모두 지우지 못했어요. 목록과 멈춤 상태를 다시 확인해 주세요.',
  itemFailed: '이 기억을 지우지 못했어요. 다시 시도해 주세요.',
  changeFailed: '기억 설정을 바꾸지 못했어요. 다시 시도해 주세요.',
  changed: '로그인 상태가 바뀌었어요. 기억 목록을 다시 불러와 주세요.',
  unknown: '결과를 확인하지 못했어요. 다시 시도해 목록과 멈춤 상태를 확인해 주세요.',
  retry: '다시 시도', loading: '계정 기억을 불러오는 중이에요',
} as const;
const failed = (action: MemoryAction) => action === 'load' ? MEMORY_COPY.loadFailed
  : action === 'deleteAll' ? MEMORY_COPY.deleteFailed : action === 'delete' ? MEMORY_COPY.itemFailed : MEMORY_COPY.changeFailed;
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Service's account memory contract. Malformed data must never look empty or enabled.
 * An item's title, kind, key, status and updated_at may be null; only id, own_words and
 * interpretation are needed to show and delete it.
 */
function readMemory(value: unknown): MemoryView {
  if (!record(value) || !Array.isArray(value.items) || (value.state !== 'on' && value.state !== 'none' && value.state !== 'paused')) throw Error('Invalid memory response');
  if ((value.mode !== 'off' && value.mode !== 'team' && value.mode !== 'on') || typeof value.consent !== 'boolean') throw Error('Invalid memory response');
  const items = value.items.map(item => {
    if (!record(item) || typeof item.id !== 'string' || !item.id || (item.title !== null && item.title !== undefined && typeof item.title !== 'string')
      || !Array.isArray(item.own_words) || !item.own_words.every(word => typeof word === 'string')
      || typeof item.interpretation !== 'string') throw Error('Invalid memory response');
    return { id: item.id, title: typeof item.title === 'string' && item.title ? item.title : null, ownWords: [...item.own_words] as string[], interpretation: item.interpretation };
  });
  if (new Set(items.map(item => item.id)).size !== items.length) throw Error('Invalid memory response');
  return { items, paused: value.state === 'paused', off: value.mode === 'off' || value.consent === false };
}
interface Binding { session: string; view: MemoryView; busy: boolean }

/** Host-owned, ephemeral account memory. No local memory store, settings, logger or persistence dependency. */
export class MemoryClient {
  private generation = 0;
  private accountCheck = 0;
  private identity?: { accounts: AccountSession; session: string | undefined };
  private bindings = new Map<string, Binding>();
  private readonly accounts: () => AccountSession | undefined;
  constructor(accounts: () => AccountSession | undefined) { this.accounts = accounts; }

  /** SecretStorage also changes on token refresh. Only a different login resets the surfaces. */
  async accountChanged(post: (message: MemoryReset) => unknown): Promise<void> {
    const check = ++this.accountCheck, accounts = this.accounts();
    let session: string | undefined;
    try { session = await accounts?.approvalSessionKey(); }
    catch { /* An unreadable account must clear any previously displayed memory. */ }
    if (check !== this.accountCheck || accounts !== this.accounts()) return;
    if (this.identity?.accounts === accounts && this.identity?.session === session) return;
    this.identity = accounts ? { accounts, session } : undefined;
    const generation = ++this.generation;
    this.bindings.clear();
    await post({ type: 'memoryRecallReset', signedIn: false });
    if (session && generation === this.generation && accounts === this.accounts()) {
      await post({ type: 'memoryRecallReset', signedIn: true });
    }
  }

  async handle(message: MemoryCommand): Promise<MemoryReply> {
    const accounts = this.accounts(), generation = this.generation;
    const current = () => accounts === this.accounts() && generation === this.generation;
    const { action, requestId } = message;
    if (typeof requestId !== 'string' || !requestId || !['load', 'delete', 'deleteAll', 'pause', 'resume'].includes(action)) {
      return { state: 'error', message: MEMORY_COPY.loadFailed };
    }
    if (!accounts) return { state: 'unavailable' };
    if (action === 'load') {
      // Retrying abandons the old view's binding, including any remaining multi-step work.
      if (message.binding) this.bindings.delete(message.binding);
      try {
        const session = await accounts.approvalSessionKey();
        if (!current()) return { state: 'error', message: MEMORY_COPY.changed };
        // Remember the login before GET can refresh its token and emit a storage event.
        this.identity ??= { accounts, session };
        if (!session) return { state: 'unavailable' };
        const view = readMemory(await accounts.memoryRequest(session, 'GET'));
        if (!current()) return { state: 'error', message: MEMORY_COPY.changed };
        // Closed dialogs cannot retain an unbounded number of account snapshots.
        if (this.bindings.size >= 16) this.bindings.delete(this.bindings.keys().next().value!);
        this.bindings.set(requestId, { session, view, busy: false });
        return { state: 'ready', view };
      } catch { return { state: 'error', message: MEMORY_COPY.loadFailed }; }
    }
    const binding = message.binding ? this.bindings.get(message.binding) : undefined;
    if (!binding || binding.busy) return { state: 'error', message: MEMORY_COPY.changed };
    const bound = () => current() && this.bindings.get(message.binding!) === binding;
    const request = async (method: 'GET' | 'PUT' | 'DELETE', body?: unknown, id?: string) => {
      if (!bound()) throw Error('Memory binding changed');
      const response = await accounts.memoryRequest(binding.session, method, body, id);
      if (!bound()) throw Error('Memory binding changed');
      return response;
    };
    binding.busy = true;
    try {
      let view = binding.view;
      if (action === 'delete') {
        if (!message.id || !view.items.some(item => item.id === message.id)) throw Error('Invalid memory item');
        await request('DELETE', undefined, message.id);
        view = { ...view, items: view.items.filter(item => item.id !== message.id) };
      } else if (action === 'deleteAll') {
        // Another device may have paused or resumed memory since the list loaded; only a fresh
        // read decides the final enable. If it fails nothing has been written yet.
        let paused: boolean, off: boolean | undefined;
        let fresh: unknown;
        try { fresh = await request('GET'); }
        catch {
          // Nothing was written, so the list the person sees is still the account's. A changed
          // login must never get the old account's view back.
          let same = false;
          try { same = bound() && (await accounts.approvalSessionKey()) === binding.session && bound(); } catch { /* unknown login: no view */ }
          return same ? { state: 'error', message: MEMORY_COPY.deleteFailed, view: binding.view }
            : { state: 'error', message: MEMORY_COPY.deleteFailed };
        }
        try { ({ paused, off } = readMemory(fresh)); }
        catch { return { state: 'error', message: MEMORY_COPY.deleteFailed }; }
        await request('PUT', { enabled: false });
        await request('DELETE', { pause: true });
        if (!paused) await request('PUT', { enabled: true });
        view = { items: [], paused, off };
      } else {
        await request('PUT', { enabled: action === 'resume' });
        view = { ...view, paused: action === 'pause' };
      }
      binding.view = view;
      return { state: 'ready', view };
    } catch {
      // A failed final enable may leave an empty, paused account. Only a fresh GET can say so.
      // The same session guard applies to recovery; it must never read the replacement account.
      if (action === 'deleteAll' && bound()) {
        try {
          const view = readMemory(await request('GET'));
          binding.view = view;
          return { state: 'error', message: MEMORY_COPY.deleteFailed, view };
        } catch { this.bindings.delete(message.binding!); }
      }
      return { state: 'error', message: failed(action) };
    } finally { binding.busy = false; }
  }
}
