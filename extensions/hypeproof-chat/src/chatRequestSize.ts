// Chat request sizing — a message above the size limit is split into parts so the
// request is not rejected with HTTP 413. Size is counted in UTF-8 bytes and a part
// never ends inside a multi-byte character.

/** Largest chat request body (UTF-8 bytes, pasted images not counted) sent in one request. */
export const CHAT_REQUEST_LIMIT_BYTES = 60_000;

export interface SizedChatRequest {
  /** One part when the text fits; otherwise parts that join back to the original. */
  parts: string[];
  /** Korean notice for the student, only when the text was split. */
  notice: string | null;
}

// UTF-8 size of one code point. Counted by hand, not with TextEncoder: host bundles are
// loaded in vm contexts that do not carry TextEncoder, and loading must not need it.
function codePointBytes(cp: number): number {
  return cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
}

/** UTF-8 byte length of the text (a lone surrogate counts as 3, like its U+FFFD replacement). */
export function utf8ByteLength(text: string): number {
  let total = 0;
  for (const ch of text) total += codePointBytes(ch.codePointAt(0) ?? 0);
  return total;
}

export function splitChatRequest(text: string, limit: number = CHAT_REQUEST_LIMIT_BYTES): SizedChatRequest {
  const total = utf8ByteLength(text);
  if (total <= limit) return { parts: [text], notice: null };
  // Plain one-byte text fills each part up to the limit. Text with multi-byte
  // characters is spread evenly over the same number of parts, so a part never ends
  // up as a lone leftover character (12 bytes, limit 10 → 2 characters + 2 characters).
  const multiByte = total !== text.length;
  const count = Math.ceil(total / limit);
  if (multiByte) limit = Math.max(Math.ceil(total / count), 1);
  const parts: string[] = [];
  let current = "";
  let used = 0;
  for (const ch of text) { // iterates by code point: never cuts a character
    const size = codePointBytes(ch.codePointAt(0) ?? 0);
    if (used + size > limit && current) {
      parts.push(current);
      current = "";
      used = 0;
    }
    current += ch;
    used += size;
  }
  if (current) parts.push(current);
  return { parts, notice: chatSplitNotice(parts.length) };
}

export function chatSplitNotice(count: number): string {
  return `글이 너무 길어서 ${count}개 조각으로 나누어 보냈어요.`;
}

// ─── Whole-request sizing ────────────────────────────────────────────────────
// The proxy's 413 is a limit on the whole request body, not on one message: the
// earlier conversation and the work context count too. A part request therefore
// never re-sends the earlier parts; it carries only a short summary of each (the
// coach's reply to that part), and every part request's body is checked against
// the limit before anything is sent. Pasted images are not counted here; a 413
// caused by them keeps the existing image-size message.

export interface ChatLine { role: string; content: string }

export interface ChatSendInput {
  model: string;
  /** Earlier conversation, already limited to user/assistant lines. */
  history: ChatLine[];
  contextText?: string;
  userText: string;
}

export interface ChatSendPlan {
  /** The earlier conversation that is sent (oldest lines dropped when it alone was too big). */
  history: ChatLine[];
  droppedLines: number;
  contextText?: string;
  contextTrimmed: boolean;
  /** One part (the text unchanged) or the parts of a split text, joining back to it. */
  parts: string[];
  /** Korean notice for the student whenever anything was split or left out. */
  notice: string | null;
}

/** How many earlier-part summaries a part request carries (the most recent ones). */
export const SPLIT_CARRY_COUNT = 5;

/** Largest JSON-escaped size of one carried summary for the given limit. */
export function splitCarryBytes(limit: number): number {
  return Math.max(Math.min(1000, Math.floor(limit / 40)), 16);
}

/** Bytes the request body has: the same JSON proxyChat sends. */
export function requestBodyBytes(model: string, messages: ChatLine[]): number {
  return utf8ByteLength(JSON.stringify({ model, messages, stream: true }));
}

function jsonCharBytes(ch: string): number {
  return utf8ByteLength(JSON.stringify(ch)) - 2;
}

/** The start of the text whose JSON-escaped size is at most `max` bytes (never cuts a character). */
export function fitJsonBytes(text: string, max: number): string {
  let out = "";
  let used = 0;
  for (const ch of text) {
    const size = jsonCharBytes(ch);
    if (used + size > max) break;
    out += ch;
    used += size;
  }
  return out;
}

/** The line a part request carries in front of its part. */
export function partPrefix(index: number, count: number): string {
  return index < count - 1
    ? `(긴 글 ${index + 1}/${count} 조각 — 마지막 조각까지 다 받은 뒤에 답해 주세요. 지금은 이 조각의 요점만 두세 줄로 적어 주세요)\n`
    : `(긴 글 ${count}/${count} 조각 — 마지막 조각이에요. 앞 조각 요점을 함께 보고 글 전체에 답해 주세요)\n`;
}

/**
 * What part `index` carries about the earlier parts: a short line for each of the
 * last SPLIT_CARRY_COUNT parts plus the coach's summary of it, cut to the carry size.
 */
export function carryLines(index: number, count: number, summaries: string[], limit: number = CHAT_REQUEST_LIMIT_BYTES): ChatLine[] {
  const max = splitCarryBytes(limit);
  const lines: ChatLine[] = [];
  for (let j = Math.max(0, index - SPLIT_CARRY_COUNT); j < index; j++) {
    lines.push({ role: "user", content: `(긴 글 ${j + 1}/${count} 조각은 앞 요청에서 보냈어요)` });
    lines.push({ role: "assistant", content: fitJsonBytes(summaries[j] || "받았어요.", max) || "받았어요." });
  }
  return lines;
}

function bodyOf(model: string, history: ChatLine[], contextText: string | undefined, userText: string): number {
  return requestBodyBytes(model, [
    ...history,
    ...(contextText !== undefined ? [{ role: "user", content: contextText }] : []),
    { role: "user", content: userText },
  ]);
}

export function sendNotice(parts: number, droppedLines: number, contextTrimmed: boolean): string | null {
  const left: string[] = [];
  if (droppedLines) left.push(`앞 대화 ${droppedLines}줄은 빼고`);
  if (contextTrimmed) left.push("함께 보내는 작업 내용은 앞부분만");
  const leftOut = left.length ? `요청 크기를 맞추려고 ${left.join(", ")} 보냈어요.` : "";
  if (parts > 1) return leftOut ? `${chatSplitNotice(parts)} ${leftOut}` : chatSplitNotice(parts);
  return leftOut || null;
}

/**
 * Plan one chat send so that no request body is over the limit. A request whose
 * whole body fits is returned unchanged with no notice.
 */
export function planChatSend(input: ChatSendInput, limit: number = CHAT_REQUEST_LIMIT_BYTES): ChatSendPlan {
  const { model, userText } = input;
  const ctx = input.contextText ? input.contextText : undefined;
  if (bodyOf(model, input.history, ctx, userText) <= limit) {
    return { history: input.history, droppedLines: 0, contextText: ctx, contextTrimmed: false, parts: [userText], notice: null };
  }
  // The earlier conversation and the context may take at most half the body; the
  // oldest lines go first, then the context is cut to its start.
  const half = Math.floor(limit / 2);
  let history = input.history;
  let dropped = 0;
  while (history.length && bodyOf(model, history, ctx, userText) > limit && bodyOf(model, history, ctx, "") > half) {
    history = history.slice(1);
    dropped++;
  }
  let context = ctx;
  let contextTrimmed = false;
  if (context !== undefined && bodyOf(model, history, context, userText) > limit && bodyOf(model, history, context, "") > half) {
    context = fitJsonBytes(context, Math.max(half - bodyOf(model, history, "", ""), 0));
    contextTrimmed = true;
  }
  if (bodyOf(model, history, context, userText) <= limit) {
    return { history, droppedLines: dropped, contextText: context, contextTrimmed, parts: [userText], notice: sendNotice(1, dropped, contextTrimmed) };
  }
  // Split the text; check every part request with the largest summaries it may carry,
  // and shrink the part size until all of them fit.
  const worstSummary = "x".repeat(splitCarryBytes(limit));
  let budget = limit - bodyOf(model, history, context, "");
  for (;;) {
    if (budget < 1) throw new Error("chat request limit is too small to split");
    const parts = splitChatRequest(userText, budget).parts;
    const n = parts.length;
    const summaries = parts.map(() => worstSummary);
    const fits = parts.every((part, i) =>
      bodyOf(model, [...history, ...carryLines(i, n, summaries, limit)], i === n - 1 ? context : undefined, partPrefix(i, n) + part) <= limit);
    if (fits && n > 1) {
      return { history, droppedLines: dropped, contextText: context, contextTrimmed, parts, notice: sendNotice(n, dropped, contextTrimmed) };
    }
    budget = Math.floor(budget * 0.9);
  }
}
