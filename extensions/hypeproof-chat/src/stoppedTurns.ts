// REQ-CGP-LEARN-13 — a message that was stopped is not part of what the coach gets later. Pure: no vscode, no DOM.
//
// A stopped turn is not saved with the conversation. Its id is kept, so that a copy a screen still holds, and an
// earlier try of the same request, stay out of the next request too. Ids only: no text is kept here.
import { attemptGroups, hasAnswer } from './answerAttempts.ts';
import type { ChatMessage } from './protocol.ts';

export const STOPPED_TURNS_KEY = 'hypeproofChat.stoppedTurns.v1';
const MAX = 500;

export const stoppedTurnIds = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 128) : [];
export const rememberStoppedTurn = (value: unknown, id: string): string[] =>
  [...stoppedTurnIds(value).filter(known => known !== id), id].slice(-MAX);

/** The conversation without each stopped request, every try of it, and what was answered to them. */
export function withoutStoppedTurns(items: readonly ChatMessage[], stopped: ReadonlySet<string>): ChatMessage[] {
  if (!stopped.size) return [...items];
  const out = new Set<string>();
  for (const group of attemptGroups(items)) {
    if (stopped.has(group.root.id) || group.attempts.some(attempt => stopped.has(attempt.user.id))) for (const attempt of group.attempts) out.add(attempt.user.id);
  }
  let skipping = false;
  return items.filter(message => {
    if (message.role === 'user') skipping = out.has(message.id);
    return !skipping;
  });
}

/**
 * A new try is saved before its answer is asked for. When that try is stopped it goes again: the request with it where
 * nothing ever answered it, else the answer that was on screen comes back.
 */
export function withoutStoppedTry(items: readonly ChatMessage[], id: string, shownAttemptId?: string): ChatMessage[] {
  const group = attemptGroups(items).find(entry => entry.attempts.some(attempt => attempt.user.id === id));
  if (!group) return [...items];
  const kept = group.attempts.filter(attempt => attempt.user.id !== id);
  const gone = new Set((kept.some(hasAnswer) ? group.attempts.filter(attempt => attempt.user.id === id) : group.attempts)
    .flatMap(attempt => [attempt.user.id, ...attempt.lines.map(line => line.id)]));
  return items.filter(message => !gone.has(message.id)).map(message =>
    message.id === group.root.id ? { ...message, visibleAttemptId: shownAttemptId ?? group.root.id } : message);
}
