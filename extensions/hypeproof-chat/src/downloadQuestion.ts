// I-20261215-d9af9e (#4810) — the runtime download question of a first message, and the count of security
// questions a first-time invited person answers before the first reply.

/**
 * Saved in the app's state while the question is open. An answer (download or 취소) clears it; a question that
 * ends with no answer keeps it until its turn saved the "not finished" note, so only an app that closed before
 * that leaves it behind.
 */
export const DOWNLOAD_PENDING_KEY = 'hypeproofChat.downloadQuestionPending';

/** What the chat says while the question is unanswered (names the download and the wait). */
export const DOWNLOAD_WAIT_TEXT = 'Studio가 AI 실행 도구 내려받기에 대한 답을 기다리고 있어요. 열린 확인 창에서 골라 주세요.';

/** What the chat says after the app (or the question's window) was closed before the question was answered. */
export const DOWNLOAD_UNFINISHED_TEXT = '내려받기가 끝나지 않았어요. 확인 창에 답하기 전에 창이 닫혀서 AI 실행 도구를 받지 못했어요. 같은 말을 다시 보내면 한 번 더 물어볼게요.';

export type SecurityQuestionKind = 'uri-open' | 'folder-trust' | 'runtime-download' | 'reply';
export interface SecurityQuestionEvent { kind: SecurityQuestionKind | string; folder?: string }

/**
 * The number of security questions between the invite page and the first reply. A folder-trust question
 * about a folder in the created-folder record is not asked (that is what the record is for), so it is not
 * counted; any other folder still asks. Events after the first reply are not part of the count.
 */
export function countSecurityQuestions(
  events: ReadonlyArray<SecurityQuestionEvent | string>,
  options: { created?: readonly string[] } = {},
): number {
  const created = new Set(options.created ?? []);
  let asked = 0;
  for (const event of events) {
    const item: SecurityQuestionEvent = typeof event === 'string' ? { kind: event } : event;
    if (item.kind === 'reply') break;
    if (item.kind === 'folder-trust') {
      if (item.folder !== undefined && created.has(item.folder)) continue;
      asked++;
    } else if (item.kind === 'uri-open' || item.kind === 'runtime-download') asked++;
  }
  return asked;
}

/** The questions seen so far on this profile, and the count once the first reply came. */
export const QUESTION_LOG_KEY = 'hypeproofChat.firstReplyQuestions';

export interface QuestionLogStore {
  get(key: string): unknown;
  update(key: string, value: unknown): PromiseLike<void> | void;
}
export interface QuestionLog { events: SecurityQuestionEvent[]; count?: number }

export function questionLogOf(saved: unknown): QuestionLog {
  const r = (saved && typeof saved === 'object' ? saved : {}) as { events?: unknown; count?: unknown };
  const events = Array.isArray(r.events)
    ? (r.events as Partial<SecurityQuestionEvent>[]).filter((e): e is SecurityQuestionEvent => !!e && typeof e.kind === 'string')
    : [];
  return typeof r.count === 'number' ? { events, count: r.count } : { events };
}

/** Records a question the person was asked. Nothing is recorded after the first reply was counted. */
export async function recordSecurityQuestion(store: QuestionLogStore, event: SecurityQuestionEvent): Promise<void> {
  try {
    const log = questionLogOf(store.get(QUESTION_LOG_KEY));
    if (log.count !== undefined) return;
    await store.update(QUESTION_LOG_KEY, { events: [...log.events, event] });
  } catch { /* the count is a check, never a reason to stop the app */ }
}

/**
 * The events up to the first reply: the folder-trust question of the open folder (asked when the folder
 * opened), the recorded questions and the reply. Undefined when the first reply was already counted.
 */
export function firstReplyQuestionEvents(store: QuestionLogStore, folder?: string): SecurityQuestionEvent[] | undefined {
  const log = questionLogOf(store.get(QUESTION_LOG_KEY));
  if (log.count !== undefined) return undefined;
  return [...(folder ? [{ kind: 'folder-trust', folder }] : []), ...log.events, { kind: 'reply' }];
}

/** Saves the counted first-reply events; later replies then leave the log as it is. */
export async function saveQuestionCount(store: QuestionLogStore, events: SecurityQuestionEvent[], count: number): Promise<void> {
  try { await store.update(QUESTION_LOG_KEY, { events, count }); } catch { /* the count is a check only */ }
}
