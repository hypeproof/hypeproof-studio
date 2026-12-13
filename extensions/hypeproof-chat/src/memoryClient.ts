// REQ-0721..0727 — what Studio remembers about the person, /v1/me/memory. GET lists items, each with the person's own
// words and Studio's interpretation kept apart; DELETE /items/:id, DELETE / and PUT /settings erase or pause.
// The person's words pass through here only to be drawn: they are never cached on disk, logged, or put in an error.

export type MemoryAction = 'load' | 'deleteItem' | 'deleteAll' | 'pause' | 'resume';
export type MemoryRequest = (method: 'GET' | 'PUT' | 'DELETE', path: string, body?: unknown) => Promise<any>;
export interface MemoryItem { id: string; original: string; interpretation: string }
export interface MemoryView { items: MemoryItem[]; enabled: boolean }
export type MemoryReply =
  | ({ state: 'ready' } & MemoryView)
  | { state: 'deleted'; id: string }
  | { state: 'erased' }
  | { state: 'paused' }
  | { state: 'resumed' }
  | { state: 'error'; message: string }
  | { state: 'unavailable' };

export const MEMORY_COPY = {
  entry: 'Studio가 기억하는 나',
  empty: '아직 기억하는 것이 없어요',
  original: '내가 한 말',
  interpretation: 'Studio의 해석',
  eraseOne: '이 기억 지우기',
  deleted: '지웠어요. 이 내용은 질문에 다시 쓰지 않아요',
  eraseAll: '기억 모두 지우기',
  eraseConfirm: '정말 모두 지울까요? 지우면 Studio가 기억하던 내용이 사라져요.',
  erase: '전부 지우기',
  cancel: '취소',
  erased: '모두 지웠어요. 이 내용은 질문에 다시 쓰지 않아요',
  pause: '기억 멈추기',
  paused: '기억을 멈췄어요',
  resumed: '다시 기억해요',
  loadFailed: '불러오지 못했어요. 잠시 뒤 다시 시도해 주세요.',
  deleteFailed: '지우지 못했어요. 다시 시도해 주세요.',
  pauseFailed: '바꾸지 못했어요. 다시 시도해 주세요.',
  retry: '다시 시도',
} as const;

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const words = (v: unknown): string => typeof v === 'string' ? v : '';

/** The items of a GET answer: an item needs an id; its own words and the interpretation stay separate fields. */
export function readMemory(body: unknown): MemoryView {
  const source = record(body) ? body : {};
  const list = Array.isArray(source.items) ? source.items : [];
  const items: MemoryItem[] = [];
  for (const raw of list) {
    if (!record(raw) || typeof raw.id !== 'string' || !raw.id) continue;
    items.push({ id: raw.id, original: words(raw.original ?? raw.text), interpretation: words(raw.interpretation) });
  }
  const settings = record(source.settings) ? source.settings : source;
  return { items, enabled: settings.enabled !== false };
}

const FAILED: Record<MemoryAction, string> = {
  load: MEMORY_COPY.loadFailed, deleteItem: MEMORY_COPY.deleteFailed, deleteAll: MEMORY_COPY.deleteFailed,
  pause: MEMORY_COPY.pauseFailed, resume: MEMORY_COPY.pauseFailed,
};

/** One press, one answer for the webview. Success is claimed only after the request resolved; a failure never is one. */
export async function runMemory(request: MemoryRequest, action: MemoryAction, itemId?: string): Promise<MemoryReply> {
  try {
    switch (action) {
      case 'load': return { state: 'ready', ...readMemory(await request('GET', '')) };
      case 'deleteItem': {
        if (typeof itemId !== 'string' || !itemId) return { state: 'error', message: FAILED.deleteItem };
        await request('DELETE', `/items/${encodeURIComponent(itemId)}`); return { state: 'deleted', id: itemId };
      }
      case 'deleteAll': await request('DELETE', '/'); return { state: 'erased' };
      case 'pause': await request('PUT', '/settings', { enabled: false }); return { state: 'paused' };
      case 'resume': await request('PUT', '/settings', { enabled: true }); return { state: 'resumed' };
      default: return { state: 'error', message: MEMORY_COPY.loadFailed };
    }
  } catch {
    return { state: 'error', message: FAILED[action] ?? MEMORY_COPY.loadFailed };
  }
}
