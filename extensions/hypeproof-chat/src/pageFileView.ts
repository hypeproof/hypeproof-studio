// REQ-STUDIO-PAGE-FILE — the words of "내가 만든 화면 파일로 저장". Shared by host and webview: no imports.
export type PageFileAction = "go" | "stop" | "show";
/** One line above the conversation: the answer to the last press on the button. */
export interface PageFileView {
  id: string;
  kind: "saved" | "ask" | "key" | "busy" | "failed";
  text: string;
  /** File names, drawn after the text and set apart from it. */
  names?: string;
  note?: string;
  actions: { action: PageFileAction; label: string }[];
}

export const PAGE_FILE_COPY = {
  /** One name in three parts: in a narrow header only the later parts are drawn, beside "내가 만든 화면 열기". */
  button: ["내가 만든 화면 ", "파일로 ", "저장"],
  windowTitle: "어디에 저장할까요?",
  windowSave: "저장",
  windowType: "웹 페이지",
} as const;

type Words = Omit<PageFileView, "id">;
/** `keeps`: the page writes scores or entries into the browser; those of Studio stay in Studio. */
export const pageFileSaved = (place: string | null, name: string, online: boolean, keeps: boolean): Words => ({
  kind: "saved", text: place === null ? "바탕 화면에 저장했어요:" : `‘${place}’에 저장했어요:`, names: name,
  note: (online ? "집에서는 인터넷이 되는 컴퓨터로 열어요." : "집에서는 컴퓨터로 열어요.") + (keeps ? " 적어 둔 것과 점수는 따라가지 않아요. 집에서는 처음부터 시작해요." : ""),
  actions: [{ action: "show", label: "파일 보기" }],
});
/** Said before anything is saved. `code`: a script stays behind, so the page may do nothing at all. `inClass`: somebody can be
 *  called; on a personal seat nobody is there, and the line says what the person can do alone. */
export const pageFileAsk = (names: readonly string[], code: boolean, inClass: boolean): Words => ({
  kind: "ask", text: "이 화면에는 파일에 못 넣는 것이 있어요:", names: names.length > 2 ? `${names.slice(0, 2).join(", ")} 외 ${names.length - 2}개` : names.join(", "),
  note: code ? `집에서는 안 움직일 수 있어요.${inClass ? " 강사에게 말해 주세요." : ""}` : "집에서는 그 부분이 안 나올 수 있어요.",
  actions: [{ action: "go", label: "그래도 저장" }, { action: "stop", label: "그만두기" }],
});
export const pageFileKey = (inClass: boolean): Words => ({ kind: "key", text: `저장하지 않았어요. 화면 안에 비밀 열쇠 같은 글자가 있어요. ${inClass ? "강사에게 말해 주세요." : "코치에게 빼 달라고 말해 보세요."}`, actions: [] });
export const PAGE_FILE_BUSY: Words = { kind: "busy", text: "코치가 아직 고치고 있어요. 끝나면 다시 눌러 주세요.", actions: [] };
export const pageFileFailed = (inClass: boolean): Words => ({ kind: "failed", text: `저장하지 못했어요. ${inClass ? "강사에게 말해 주세요." : "다시 눌러 주세요."}`, actions: [] });
