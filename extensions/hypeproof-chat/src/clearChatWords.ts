// REQ-STUDIO-CLEAR-CHAT-WORDS: what the "대화 지우기" dialog says. The button empties the chat window. The session record
// (sessionSpool.ts), the coach program's own transcript and the files of the work folder stay on this computer, so the
// dialog says that they stay. It does not name the kinds of record: which ones exist depends on the activity's runtime.

export const CLEAR_CHAT_QUESTION = "이 대화를 대화창에서 지울까요?";

/** `temporary`: the open task is a "기록 없이 묻기" task (CGP-KNOW-R-029), of which this computer keeps no record. */
export function clearChatDetail(temporary: boolean): string {
  return temporary
    ? "지운 대화는 되돌릴 수 없어요. 이 대화는 이 컴퓨터에 기록으로 남지 않아요. 만든 파일은 그대로예요."
    : "지운 대화는 되돌릴 수 없어요. 주고받은 글은 이 컴퓨터에 기록으로 남아요. 만든 파일도 그대로예요.";
}
