// One calm line above the conversation and one button that writes a ready sentence into the message field. The learner
// reads the sentence and sends it as an ordinary message; nothing is asked of the coach by itself.
export interface PageAsk {
  /** One ask; pressing its button answers it. */
  id: string;
  line: string;
  action: string;
  sentence: string;
}

/** REQ-STUDIO-PIECE-KEEPS-PAGE */
export const PIECE_ASK: Omit<PageAsk, "id"> = {
  line: "방금 코드는 페이지의 한 조각이라 지금 페이지는 그대로 두었어요.",
  action: "페이지에 넣어 달라고 쓰기",
  sentence: "방금 코드를 지금 페이지에 넣어서 페이지 전체를 고쳐 줘",
};
