// CGP-CHAT-R-005 (REQ-STUDIO-ANSWER-VERDICT) — where "맞아요 / 고쳐야 해요" and the reasons render.
// Bundled with esbuild and run with plain Node, like edit-resend.test.tsx.

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ChatPanel } from "../webview-ui/src/ChatPanel";
import { VerdictReasons, NOTE_LABEL, REASONS_LABEL, VERDICT_PRIVACY } from "../webview-ui/src/AnswerVerdict";
import { endsWithQuestion } from "../src/answerVerdict";
import type { ChatConfig, ChatMessage } from "../src/protocol";

(globalThis as unknown as Record<string, unknown>).window = { acquireVsCodeApi: undefined };
let fail = 0;
const t = (label: string, fn: () => void) => { try { fn(); console.log(`  ok   ${label}`); } catch (e) { console.error(`  FAIL ${label}: ${(e as Error).message}`); fail++; } };
const ok = (v: unknown, m: string) => { if (!v) throw new Error(m); };

const noop = () => {};
const PROPS = {
  messages: [] as ChatMessage[], streaming: false, streamingId: null, error: null, errorRequestId: null, errorRunbookUrl: null, canRetryLast: false,
  pageNotice: null, aiNotice: null, stopNotice: null, openWorldId: null, publish: null, incomingImage: null,
  onSend: noop, onRetry: noop, onRetryLast: noop, onDismissError: noop, onCancel: noop, onClear: noop,
  onSetToken: noop, onSettings: noop, onRunCode: noop, onNamingRitual: noop, onSaveCoach: noop,
  onReportProblem: noop, onInstallUpdate: noop, onDismissUpdate: noop, onPublish: noop,
  onEditResend: () => true, onVerdict: noop,
};
const UX = {
  coach: { naming_mode: "fixed" as const, fallback_name: "HypeProof", naming_prompt_md: "", personality_prompt_md: "" },
  suggestions: { initial: [], follow_up: [] },
  hints: { short_input: { enabled: false, min_chars: 0, message_md: "" }, roll_input_button: { enabled: false, label: "", probe_md: "" } },
  retry_button: { enabled: false, show_counter: false },
};
const classroom = {
  model: "claude-sonnet-5", hasToken: true, proxyUrl: "http://localhost:8787",
  coach: { name: "HypeProof", personality: "", configured: true },
  profile: { profile_id: "class-a", activity_kind: "classroom", observation: null, lesson: null, rehearsal: null, welcome: { greeting_md: "안녕하세요" }, model_selection: null, ux: UX },
  activity: { id: "a1", name: "수업", kind: "classroom", workspace: "/tmp/w", verified: true },
} as unknown as ChatConfig;
const personal = {
  ...classroom, profile: { ...(classroom as unknown as { profile: object }).profile, activity_kind: "personal" }, activity: { id: "p1", name: "내 작업", kind: "personal", workspace: "/tmp/p", verified: true },
  taskWorkspace: { scope: "s", revision: 1, activeTaskId: "t1", tasks: [{ id: "t1", title: "작업", createdAt: 1, updatedAt: 1, messageCount: 0 }], sourceSelection: null },
} as unknown as ChatConfig;

const u = (id: string, content: string): ChatMessage => ({ id, role: "user", content, createdAt: 1 });
const a = (id: string, content: string): ChatMessage => ({ id, role: "assistant", content, createdAt: 1 });
const tool = (id: string): ChatMessage => ({ id, role: "tool", content: "", createdAt: 1, tool: { icon: "🔧", label: "Write(index.html)", state: "done" } });
const plain = [u("u1", "첫 질문"), a("a1", "첫 답"), u("u2", "고양이 그려 줘"), a("a2", "만들게요"), tool("t2"), a("a2#2", "고양이 답")];

const RIGHT = ">맞아요</button>";
const FIX = ">고쳐야 해요</button>";
const count = (html: string, needle: string) => html.split(needle).length - 1;
const render = (config: ChatConfig, extra: Record<string, unknown> = {}) => renderToStaticMarkup(<ChatPanel {...PROPS} config={config} instructor={false} messages={plain} {...extra} />);

t("personal: one pair per finished answer, on its last bubble, Korean text labels (positive control)", () => {
  const html = render(personal);
  ok(count(html, RIGHT) === 2 && count(html, FIX) === 2, `right ${count(html, RIGHT)} fix ${count(html, FIX)}`);
  const second = html.indexOf(RIGHT, html.indexOf(RIGHT) + 1);
  ok(second > html.indexOf("고양이 답"), "the split answer's pair is not under its last bubble");
  ok(html.indexOf(RIGHT) > html.indexOf("첫 답") && html.indexOf(RIGHT) < html.indexOf("고양이 그려 줘"), "first pair misplaced");
  ok(count(html, 'aria-pressed="false"') >= 4, "aria-pressed missing");
  ok(!html.includes(`aria-label="${REASONS_LABEL}"`), "reasons shown before 고쳐야 해요");
});
t("personal: not on user lines, not on the first bubble of a split answer (negative controls)", () => {
  const html = render(personal);
  const userLine = html.slice(html.indexOf("고양이 그려 줘"), html.indexOf("만들게요"));
  ok(!userLine.includes(RIGHT), "verdict under a user line");
  const firstBubble = html.slice(html.indexOf("만들게요"), html.indexOf("고양이 답"));
  ok(!firstBubble.includes(RIGHT), "verdict under the first bubble of a split answer");
});
t("personal: hidden on the answer that is still streaming; earlier answers keep theirs", () => {
  const live = [...plain, u("u3", "하나 더"), a("a3", "쓰는 중")];
  const html = render(personal, { messages: live, streaming: true, streamingId: "a3" });
  ok(count(html, RIGHT) === 2, `count ${count(html, RIGHT)}`);
  ok(html.lastIndexOf(RIGHT) < html.indexOf("쓰는 중"), "verdict under the live answer");
  ok(count(render(personal, { messages: live }), RIGHT) === 3, "control: the finished answer gets one");
});
t("reasons appear only for 고쳐야 해요, as a labelled group with the four Korean reasons", () => {
  const fix = render(personal, { verdicts: { "a2#2": { verdict: "fix" } } });
  ok(count(fix, `aria-label="${REASONS_LABEL}"`) === 1, "reasons group missing");
  for (const label of ["틀렸어요", "내가 원한 게 아니에요", "너무 어려워요", "기타"]) ok(fix.includes(`>${label}</button>`), label);
  ok(/aria-pressed="true"[^>]*><svg[^>]*data-icon="check"[^>]*aria-hidden="true">(?:(?!<\/svg>)[\s\S])*<\/svg>고쳐야 해요<\/button>/.test(fix), "고쳐야 해요 is not drawn pressed with a check mark");
  ok(fix.includes(VERDICT_PRIVACY), "privacy line missing");
  ok(!fix.includes(NOTE_LABEL), "note box before a reason was chosen");
  const right = render(personal, { verdicts: { "a2#2": { verdict: "right" } } });
  ok(!right.includes(`aria-label="${REASONS_LABEL}"`), "reasons under 맞아요");
  ok(/aria-pressed="true"[^>]*><svg[^>]*data-icon="check"[^>]*aria-hidden="true">(?:(?!<\/svg>)[\s\S])*<\/svg>맞아요<\/button>/.test(right), "맞아요 not pressed");
  ok(!/aria-pressed="true"[^>]*><svg[^>]*data-icon="check"[^>]*aria-hidden="true">(?:(?!<\/svg>)[\s\S])*<\/svg>맞아요<\/button>/.test(fix), "control: 맞아요 pressed under 고쳐야 해요");
});
t("a chosen reason opens the optional note (≤300) with the saved text", () => {
  const html = renderToStaticMarkup(<VerdictReasons state={{ verdict: "fix", reason: "other", note: "색이 어두워요" }} onChange={noop} />);
  ok(html.includes('maxLength="300"') && html.includes(`aria-label="${NOTE_LABEL}"`), "note box");
  ok(html.includes(">색이 어두워요</textarea>"), "saved note not shown");
  ok(html.includes(">저장</button>"), "save button");
  ok(count(html, 'aria-pressed="true"') === 1, "the chosen reason is not the only pressed one");
});
t("no verdicts in a classroom seat, a lesson, instructor mode or without the handler (negative controls)", () => {
  ok(count(render(classroom), RIGHT) === 0, "classroom");
  const lesson = { ...personal, profile: { ...(personal as unknown as { profile: object }).profile, lesson: { version: 1, content: { steps: [] } } } } as unknown as ChatConfig;
  ok(count(render(lesson), RIGHT) === 0, "lesson");
  ok(count(render(personal, { onVerdict: undefined }), RIGHT) === 0, "no handler");
  ok(count(render(personal), RIGHT) > 0, "control: personal still shows them");
});
t("no score-like copy anywhere in the verdict UI", () => {
  const html = render(personal, { verdicts: { "a2#2": { verdict: "fix", reason: "wrong" } } });
  for (const word of ["점수", "등급", "평가 결과", "%"]) ok(!html.slice(html.indexOf("고양이 답")).includes(word), word);
});

const DIFF = ">내 상황과 달라요</button>";
const QUESTIONS = [
  "요즘 어떤 일에 시간을 많이 쓰세요?", "요즘 어떤 일에 시간을 많이 쓰세요?  ", "하루 중 가장 바쁜 때는 언제인가요？", "어떤 도구를 쓰세요？ ",
  "지금 가장 고민되는 일이 뭐예요?", "주로 누구와 일하세요?\n", "한 주에 몇 번 회의하세요?\t", "가장 반복되는 일은 무엇인가요？\n ",
  "이 일이 왜 중요한가요?", "더 말해 줄 수 있어요?   ",
];
const STATEMENTS = [
  "이렇게 하세요.", "정리했어요", "왜냐고요? 이렇게 하세요.", "파일을 만들었어요!", "다음 단계로 넘어가요. ",
  "좋아요. 그럼 시작할게요.", "표를 만들어 두었어요.\n", "확인해 보세요…", "끝났습니다", "무엇이 궁금한가요? 아래에 적었어요.",
];
const only = (content: string, id = "q1") => render(personal, { messages: [u("u1", "시작"), a(id, content)] });
// TC-1241
t("test_tc_1241_question_ending_messages_have_no_verdict_buttons", () => {
  ok(QUESTIONS.length === 10, "ten questions");
  for (const q of QUESTIONS) { const html = only(q); ok(!html.includes(RIGHT) && !html.includes(FIX), `verdict under ${JSON.stringify(q)}`); }
});
// TC-1242
t("test_tc_1242_a_question_carries_exactly_one_different_situation_button", () => {
  for (const q of QUESTIONS) ok(count(only(q), DIFF) === 1, `button count ${count(only(q), DIFF)} for ${JSON.stringify(q)}`);
  ok(count(only("요즘 어떤 일에 시간을 많이 쓰세요?"), DIFF) === 1, "exact question");
});
// TC-1243
t("test_tc_1243_statement_ending_messages_carry_both_buttons_and_no_different_situation", () => {
  ok(STATEMENTS.length === 10, "ten statements");
  for (const s of STATEMENTS) { const html = only(s); ok(count(html, RIGHT) === 1 && count(html, FIX) === 1 && !html.includes(DIFF), `buttons for ${JSON.stringify(s)}`); }
  const mid = only("왜냐고요? 이렇게 하세요.");
  ok(mid.includes(RIGHT) && mid.includes(FIX) && !mid.includes("내 상황과 달라요"), "mid-question");
});
// TC-1245
t("test_tc_1245_answers_keep_the_verdict_and_reasons; a stored fix under a question shows no reasons", () => {
  const fix = only("정리했어요", "s1");
  ok(fix.includes(RIGHT) && fix.includes(FIX), "buttons");
  const stored = render(personal, { messages: [u("u1", "시작"), a("s1", "정리했어요")], verdicts: { s1: { verdict: "fix" } } });
  ok(count(stored, `aria-label="${REASONS_LABEL}"`) === 1 && stored.includes(">틀렸어요</button>"), "reasons for an answer");
  const old = render(personal, { messages: [u("u1", "시작"), a("q1", "뭐 하세요?")], verdicts: { q1: { verdict: "fix" } } });
  ok(!old.includes(`aria-label="${REASONS_LABEL}"`) && !old.includes(FIX) && count(old, DIFF) === 1, "old fix on a question");
});
t("the last bubble of a split turn decides the button kind", () => {
  const split = [u("u1", "시작"), a("b1", "무엇이 궁금하세요?"), tool("t1"), a("b1#2", "이렇게 했어요.")];
  const html = render(personal, { messages: split });
  ok(count(html, RIGHT) === 1 && !html.includes(DIFF), "statement last");
  const split2 = [u("u1", "시작"), a("b1", "만들게요."), tool("t1"), a("b1#2", "어느 쪽이 좋으세요?")];
  const html2 = render(personal, { messages: split2 });
  ok(count(html2, RIGHT) === 0 && count(html2, DIFF) === 1, "question last");
});

// TC-1350
t("test_tc_1350_ends_with_question_skips_emoji_markdown_quotes_and_brackets", () => {
  for (const q of ["어떤 걸 원하세요? 🙂", "**어때요?**", "\"어때요?\"", "(어때요?)", "어때요? 🙂 ", "_어때요？_", "「어때요?」", "어때요? 👍🏽", "어때요? ❤️", "`어때요?`", "어때요?)”"])
    ok(endsWithQuestion(q), `should be a question: ${JSON.stringify(q)}`);
  for (const s of ["정리했어요 🙂", "왜냐고요? 이렇게 하세요.", "**정리했어요**", "(끝났어요)", "🙂", "", "  ", "**", "? 이렇게 해요 🙂"])
    ok(!endsWithQuestion(s), `should not be a question: ${JSON.stringify(s)}`);
});
// TC-1351
t("test_tc_1351_decorated_question_shows_only_the_different_situation_button", () => {
  for (const q of ["어떤 걸 원하세요? 🙂", "**어때요?**"]) {
    const html = only(q);
    ok(count(html, DIFF) === 1 && !html.includes(RIGHT) && !html.includes(FIX), `buttons for ${JSON.stringify(q)}`);
  }
  const old = render(personal, { messages: [u("u1", "시작"), a("q1", "어떤 걸 원하세요? 🙂")], verdicts: { q1: { verdict: "fix" } } });
  ok(!old.includes(`aria-label="${REASONS_LABEL}"`) && !old.includes(FIX) && count(old, DIFF) === 1, "old fix on a decorated question");
  const split = render(personal, { messages: [u("u1", "시작"), a("b1", "만들게요."), tool("t1"), a("b1#2", "**어느 쪽이 좋으세요?** 🙂")] });
  ok(count(split, RIGHT) === 0 && count(split, DIFF) === 1, "decorated question last bubble");
});
// TC-1352
t("test_tc_1352_statement_ending_in_emoji_keeps_both_verdict_buttons", () => {
  for (const s of ["정리했어요 🙂", "왜냐고요? 이렇게 하세요. 🙂"]) {
    const html = only(s);
    ok(count(html, RIGHT) === 1 && count(html, FIX) === 1 && !html.includes(DIFF), `buttons for ${JSON.stringify(s)}`);
  }
});
// TC-1353
t("test_tc_1353_stored_verdicts_draw_all_reasons_or_pressed_right", () => {
  const msgs = [u("u1", "시작"), a("s1", "정리했어요")];
  const fix = render(personal, { messages: msgs, verdicts: { s1: { verdict: "fix" } } });
  ok(count(fix, `aria-label="${REASONS_LABEL}"`) === 1, "one reasons group");
  for (const label of ["틀렸어요", "내가 원한 게 아니에요", "너무 어려워요", "기타"]) ok(count(fix, `>${label}</button>`) === 1, label);
  const pressed = (h: string, name: string) => new RegExp(`aria-pressed="true"[^>]*><svg[^>]*data-icon="check"[^>]*aria-hidden="true">(?:(?!<\\/svg>)[\\s\\S])*<\\/svg>${name}<\\/button>`).test(h);
  const right = render(personal, { messages: msgs, verdicts: { s1: { verdict: "right" } } });
  ok(pressed(right, "맞아요") && !right.includes(`aria-label="${REASONS_LABEL}"`), "right pressed, no reasons");
});

if (fail) { console.error(`answer-verdict:${fail} failed`); process.exit(1); }
console.log("answer-verdict render OK");
