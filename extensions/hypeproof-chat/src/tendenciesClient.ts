// REQ-0647..0650 — what Studio learned about how the person talks (response tendencies), /v1/me/tendencies.
// GET answers codes and numbers; this client maps the known ones to Korean labels and hides the rest. PATCH sends
// only length, tone, sharing and learning. DELETE erases. Only codes and numbers pass through here: the
// person's words are never read, kept or logged.

export type TendenciesAction = 'load' | 'patch' | 'delete';
export type TendenciesRequest = (method: 'GET' | 'PATCH' | 'DELETE', body?: unknown) => Promise<any>;
export interface TendencyItem { key: 'length' | 'tone' | 'question_ratio'; label: string; value: string }
export interface TendenciesView { items: TendencyItem[]; learning?: 'on' | 'off' }
export type TendenciesReply =
  | { state: 'ready'; view: TendenciesView }
  | { state: 'empty'; message: string }
  | { state: 'deleted' }
  | { state: 'error'; message: string }
  | { state: 'unavailable' };

export const TENDENCIES_COPY = {
  entry: 'Studio가 배운 나의 대화 방식',
  empty: '아직 배운 것이 없어요',
  pause: '배우기 멈추기',
  paused: '배우기를 멈췄어요',
  resumed: '다시 배워요',
  eraseAll: '모두 지우기',
  eraseConfirm: '정말 모두 지울까요? 지우면 Studio가 배운 대화 방식이 사라져요.',
  erase: '지우기',
  cancel: '취소',
  erased: '모두 지웠어요',
  loadFailed: '불러오지 못했어요. 잠시 뒤 다시 시도해 주세요.',
  patchFailed: '바꾸지 못했어요. 다시 시도해 주세요.',
  deleteFailed: '지우지 못했어요. 다시 시도해 주세요.',
  correct: '고치기',
  retry: '다시 시도',
} as const;

export const TENDENCY_LABELS = { length: '답 길이', tone: '말투', question_ratio: '질문 비율' } as const;
export const LENGTH_CODES = { short: '짧게', medium: '보통', long: '길게' } as const;
export const TONE_CODES = { casual: '편한 말투', polite: '정중한 말투', plain: '담백한 말투' } as const;

const has = (table: object, code: unknown): code is string => typeof code === 'string' && Object.prototype.hasOwnProperty.call(table, code);
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The known tendencies of a GET answer, as labels. Unknown keys, codes and out-of-range numbers are dropped. */
export function readTendencies(body: unknown): TendenciesView {
  const source = record(body) && record(body.tendencies) ? body.tendencies : record(body) ? body : {};
  const items: TendencyItem[] = [];
  if (has(LENGTH_CODES, source.length)) items.push({ key: 'length', label: TENDENCY_LABELS.length, value: LENGTH_CODES[source.length as keyof typeof LENGTH_CODES] });
  if (has(TONE_CODES, source.tone)) items.push({ key: 'tone', label: TENDENCY_LABELS.tone, value: TONE_CODES[source.tone as keyof typeof TONE_CODES] });
  const ratio = source.question_ratio;
  if (typeof ratio === 'number' && Number.isFinite(ratio) && ratio >= 0 && ratio <= 1) items.push({ key: 'question_ratio', label: TENDENCY_LABELS.question_ratio, value: `${Math.round(ratio * 100)}%` });
  const learning = source.learning === 'on' || source.learning === 'off' ? source.learning : undefined;
  return { items, ...(learning ? { learning } : {}) };
}

/** The PATCH body: length, tone, sharing and learning only, each a known code; anything else is left out. */
export function patchBody(change: unknown): { length?: string; tone?: string; sharing?: boolean; learning?: 'on' | 'off' } {
  const c = record(change) ? change : {};
  return {
    ...(has(LENGTH_CODES, c.length) ? { length: c.length } : {}),
    ...(has(TONE_CODES, c.tone) ? { tone: c.tone } : {}),
    ...(typeof c.sharing === 'boolean' ? { sharing: c.sharing } : {}),
    ...(c.learning === 'on' || c.learning === 'off' ? { learning: c.learning } : {}),
  };
}

const codeOf = (error: unknown): string => record(error) && typeof error.code === 'string' ? error.code : '';
const FAILED: Record<TendenciesAction, string> = { load: TENDENCIES_COPY.loadFailed, patch: TENDENCIES_COPY.patchFailed, delete: TENDENCIES_COPY.deleteFailed };

/** One press, one answer for the webview. A failure never claims success. */
export async function runTendencies(request: TendenciesRequest, action: TendenciesAction, patch?: unknown): Promise<TendenciesReply> {
  try {
    if (action === 'delete') { await request('DELETE'); return { state: 'deleted' }; }
    if (action === 'patch') {
      const body = patchBody(patch);
      if (Object.keys(body).length === 0) return { state: 'error', message: FAILED.patch };
      await request('PATCH', body);
    }
    const view = readTendencies(await request('GET'));
    return view.items.length === 0 && view.learning === undefined ? { state: 'empty', message: TENDENCIES_COPY.empty } : { state: 'ready', view };
  } catch (error) {
    // Not ready means nothing learned yet only when reading; a DELETE or PATCH that did not happen is a failure.
    if (action === 'load' && codeOf(error) === 'tendencies_not_ready') return { state: 'empty', message: TENDENCIES_COPY.empty };
    return { state: 'error', message: FAILED[action] };
  }
}
