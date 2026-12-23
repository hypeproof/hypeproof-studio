// I-20261215-d9af9e (#4810) — the runtime download question of a first message, and the count of security
// questions a first-time invited person answers before the first reply.

/** Saved in the app's state while the question is open; only an app that closed leaves it behind. */
export const DOWNLOAD_PENDING_KEY = 'hypeproofChat.downloadQuestionPending';

/** A modal that ends with no answer is a Cancel only if the app is still running this long after. */
export const DOWNLOAD_CANCEL_GRACE_MS = 3000;

/** What the chat says while the question is unanswered (names the download and the wait). */
export const DOWNLOAD_WAIT_TEXT = 'Studio가 AI 실행 도구 내려받기에 대한 답을 기다리고 있어요. 열린 확인 창에서 골라 주세요.';

/** What the chat says after the app was closed before the question was answered. */
export const DOWNLOAD_UNFINISHED_TEXT = '내려받기가 끝나지 않았어요. 확인 창에 답하기 전에 앱이 닫혀서 AI 실행 도구를 받지 못했어요. 같은 말을 다시 보내면 한 번 더 물어볼게요.';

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
