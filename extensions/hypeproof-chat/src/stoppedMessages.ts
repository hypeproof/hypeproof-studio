// REQ-CGP-LEARN-13 — a stopped message stays readable in the chat window, with its notice, also after Studio is opened again.
// Pure: no vscode, no DOM.
//
// It is a record of its own, never a line of the conversation: only the chat window reads it. So the coach, "내 질문", copying,
// the takeaway, search and the phone share cannot hold it. It is kept on this computer only.
import type { ChatMessage } from './protocol.ts';
import type { SafetyHelpLine, SafetyNoticeView } from './safetyNotice.ts';

export interface StoppedMessage { id: string; text: string; at: number; notice: SafetyNoticeView }
/** workspaceState, one entry per conversation: an open task, else the activity. */
export const stoppedMessagesKey = (conversation: string): string => `hypeproofChat.stoppedMessages.v1:${conversation}`;
const MAX = 50, TEXT_MAX = 8000;

const text = (value: unknown): value is string => typeof value === 'string';
function notice(value: unknown): value is SafetyNoticeView {
  const v = value as SafetyNoticeView | null;
  return !!v && text(v.title) && text(v.message) && (v.help === undefined || (!!v.help && text(v.help.intro) && Array.isArray(v.help.lines)
    && v.help.lines.every(line => !!line && text(line.label) && text(line.number) && (line.notes === undefined || (Array.isArray(line.notes) && line.notes.every(text))))));
}
export const stoppedMessagesOf = (value: unknown): StoppedMessage[] => Array.isArray(value)
  ? value.filter((v): v is StoppedMessage => !!v && text(v.id) && text(v.text) && Number.isFinite(v.at) && notice(v.notice)) : [];
export const withStoppedMessage = (value: unknown, message: StoppedMessage): StoppedMessage[] =>
  [...stoppedMessagesOf(value).filter(known => known.id !== message.id), { ...message, text: message.text.slice(0, TEXT_MAX) }].slice(-MAX);

/** Where each one is drawn: before the first later request of the conversation, else at its end (the empty key). */
export function placeStoppedMessages(items: readonly ChatMessage[], stopped: readonly StoppedMessage[]): Map<string, StoppedMessage[]> {
  const out = new Map<string, StoppedMessage[]>();
  for (const message of [...stopped].sort((a, b) => a.at - b.at)) {
    const before = items.find(item => item.role === 'user' && item.createdAt > message.at)?.id ?? '';
    out.set(before, [...out.get(before) ?? [], message]);
  }
  return out;
}

/** A stop counts as one of the latest messages while fewer than this many requests came after it. */
export const LATEST_REQUESTS = 5;
/** The help lines of the newest stop that has them, while it is among the latest messages and its notice was not closed; else null. */
export function latestHelpLines(items: readonly ChatMessage[], stopped: readonly StoppedMessage[], closed: readonly string[] = []): readonly SafetyHelpLine[] | null {
  const newest = stopped.filter(message => message.notice.help?.lines.length).sort((a, b) => b.at - a.at)[0];
  return newest && !closed.includes(newest.id) && items.filter(item => item.role === 'user' && item.createdAt > newest.at).length < LATEST_REQUESTS ? newest.notice.help!.lines : null;
}
