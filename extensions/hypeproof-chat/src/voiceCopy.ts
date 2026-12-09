// Learner-facing Korean copy for dictation and read-aloud. Student-facing UI copy stays Korean; the
// comments stay English.
//
// Confirmed by Jay (2026-11-09, policy record Appendix B, `hps-voice-policy/1`): the three disclosure
// paragraphs, the button, the class-off line and the cap line. Agent-chosen, not confirmed: every other
// string here (decisions/README.md, CGP-VOICE-D-003 / D-018 / R-003 / R-012 / R-016 entries).
import type { VoicePolicyVersion } from "./voiceServed.ts";

// ---- Disclosure sheet (D-003, REQ-CGPV-04). Rendered only from an approved, versioned policy. ----
export const DISCLOSURE_TITLE = "음성 사용 안내";
export const DISCLOSURE_START = "시작하기";
export const DISCLOSURE_CLOSE = "음성 사용 안내 닫기";

interface DisclosureCopy { dictationMinor: string; dictationAdult: string; readAloud: string }
const DISCLOSURE: Record<VoicePolicyVersion, DisclosureCopy> = {
  "hps-voice-policy/1": {
    dictationMinor: "말하면 글자로 바꿔 줘요. 목소리는 글자로 바꾸는 데만 쓰고 저장하지 않아요. 보내기 전에 글을 고칠 수 있어요.",
    dictationAdult: "말한 내용을 글로 바꿔 입력창에 넣어요. 음성은 저장하지 않고, 보낸 글만 이 채팅에 남아요.",
    readAloud: "답을 소리로 읽어 줘요. 이 컴퓨터 안에서 읽어서 아무 데도 보내지 않아요.",
  },
};

/** The paragraphs of the sheet for what is served: dictation first, then read-aloud. Nothing else is added. */
export function disclosureParagraphs(version: VoicePolicyVersion, served: { dictation: boolean; readAloud: boolean }, minor: boolean): string[] {
  const copy = DISCLOSURE[version];
  const out: string[] = [];
  if (served.dictation) out.push(minor ? copy.dictationMinor : copy.dictationAdult);
  if (served.readAloud) out.push(copy.readAloud);
  return out;
}

// ---- Class off (D-018, REQ-CGPV-33) ----
/** The policy's own line, also what the Service answers with. */
export const CLASS_OFF = "이 수업에서는 쓸 수 없어요";
export const CLASS_OFF_HINT = "글로 이야기하면 돼요.";

// ---- Dictation control ----
export const DICTATE_LABEL = "받아쓰기";
export const DICTATE_START_TIP = "말해서 입력하기";
export const DICTATE_STOP_LABEL = "받아쓰기 끝내기";
export const DICTATE_CANCEL_LABEL = "취소";
export const DICTATE_RECORDING = "듣고 있어요";
export const DICTATE_WORKING = "글로 바꾸는 중이에요";
export const DICTATE_DONE = "입력창에 넣었어요. 고쳐서 보내세요.";
export const DICTATE_ELAPSED = (seconds: number, max: number) => `${seconds}초 / ${max}초`;
export const CLOSE = "닫기";
export const DICTATE_LIMIT_NOTE = "한 번에 1분 안으로 말해 주세요";

// ---- Failures, by cause with a recovery (REQ-CGPV-18). Service refusals are shown as the Service wrote them. ----
export const SOFT_UNREADABLE = "소리가 잘 들리지 않았어요. 다시 말해 볼까요?";
export const SOFT_TOO_SHORT = "너무 짧게 들렸어요. 조금 더 길게 말해 볼까요?";
export const NO_MIC = "마이크를 찾을 수 없어요. 마이크가 연결됐는지 확인해 주세요. 글로는 계속 이야기할 수 있어요.";
export const MIC_BUSY = "마이크를 다른 곳에서 쓰고 있어요. 그쪽을 끄고 다시 해 보세요.";
export const UNSUPPORTED = "이 컴퓨터에서는 받아쓰기를 쓸 수 없어요. 글로 이야기해 주세요.";
export const NETWORK = "인터넷 연결을 확인해 주세요. 글로는 계속 이야기할 수 있어요.";
export const GENERIC_UNAVAILABLE = "지금은 받아쓰기를 할 수 없어요. 글로 이야기해 주세요.";
export const TOO_LARGE = "녹음이 너무 커요. 조금 짧게 말해 주세요.";

// ---- Microphone permission recovery card (R-003) ----
export const MIC_DENIED_TITLE = "마이크를 쓸 수 없어요";
export const MIC_DENIED_BODY = "이 컴퓨터에서 마이크 사용이 허용되지 않았어요. 설정에서 허용한 뒤 받아쓰기를 다시 눌러 주세요. 글로는 계속 이야기할 수 있어요.";
export const MIC_SETTINGS_BUTTON = "마이크 설정 열기";
export const MIC_SETTINGS_FAILED = "설정을 열지 못했어요. 시스템 설정에서 마이크 권한을 확인해 주세요.";
export const MIC_DENIED_DISMISS = "글로 계속하기";
// ---- Microphone explainer before the OS prompt (CGP-SHELL-R-010 / DES-SHELL-09) ----
export const MIC_EXPLAIN_TITLE = "목소리로 말하려면 마이크가 필요해요";
export const MIC_EXPLAIN_BODY = "허용하기를 누르면 이 컴퓨터가 마이크를 써도 되는지 물어요. 허용하지 않아도 글로는 계속 이야기할 수 있어요.";
export const MIC_EXPLAIN_ALLOW = "허용하기";
export const MIC_EXPLAIN_LATER = "나중에";

// ---- A failed clip kept in memory for one retry (R-016, REQ-CGPV-19) ----
export const RETRY = "다시 시도";
export const RECOVERED_INSERT = "메시지에 넣기";
export const RECOVERED_COPY = "복사";
export const RECOVERED_COPIED = "복사했어요";
export const RETRY_TEXT_LABEL = "받아쓴 글";

// ---- Read-aloud ----
// The control's two labels are the design row's own copy (CGP-CHAT-D67, decisions/CGP-CHAT-D-009.md CGP-CHAT-D-009).
export const READ_ALOUD_LABEL = "읽어 주기";
export const READ_ALOUD_STOP = "그만 읽기";
export const READ_ALOUD_PLAYING = "읽는 중이에요";
export const READ_ALOUD_CODE_SKIPPED = "코드는 건너뛰었어요";
export const READ_ALOUD_UNAVAILABLE = "이 컴퓨터에서는 소리로 읽을 수 없어요";
/** CGP-VOICE-R-028 / DES-CGPV-41: the engine refused sound without a press (autoplay policy). One sentence + one action. */
export const READ_ALOUD_BLOCKED = "소리가 막혔어요.";
export const READ_ALOUD_RESUME = "소리 켜기";
/** CGP-VOICE-R-002: read-aloud is held while the voice panel's 소리 끄기 is on. */
export const READ_ALOUD_OUTPUT_OFF = "소리를 꺼 두었어요. 음성 대화에서 소리를 켜면 들을 수 있어요";

// ---- Microphone and speaker switches (CGP-VOICE-R-002 / CGP-VOICE-D-001) ----
// Two switches, never one. The button names stay the same while pressed (aria-pressed carries the
// state); the state words are written beside them and announced on a change.
export const MIC_MUTE_LABEL = "마이크 끄기";
export const OUTPUT_MUTE_LABEL = "소리 끄기";
export const MIC_OFF = "마이크 꺼짐";
export const MIC_ON = "마이크 켜짐";
export const OUTPUT_OFF = "소리 꺼짐";
export const OUTPUT_ON = "소리 켜짐";

// ---- Agent-status line in the voice panel (CGP-VOICE-R-007 / CGP-VOICE-D-006) ----
// The state words are the chat header's run state (coachRunState.ts); these are only the additions.
/** Said after a tool's own result event, never before (REQ-CGPV-08). The register's own word. */
export const AGENT_TOOL_DONE = "끝났어요";
/** The line's accessible group name. */
export const AGENT_STATUS_LABEL = "AI가 하는 일";
/** Reading a status aloud failed: said apart from any tool failure (VO-20). */
export const AGENT_STATUS_SPEECH_FAILED = "작업 상태를 소리로 읽지 못했어요. 화면의 글로 볼 수 있어요.";

// ---- Dictation states and recovery (CGP-VOICE-R-014 / R-015 / D-010 / D-012). Agent-written, decisions/CGP-VOICE-R-014.md. ----
/** D-010: the start before the microphone is open (the OS prompt may be up). Static text, no spinner. */
export const DICTATE_STARTING = "마이크를 켜는 중이에요";
/** R-015: the one recovery action of a failure line. */
export const RECOVER_SPEAK_AGAIN = "다시 말하기";
export const RECOVER_RESEND = "다시 보내기";
export const RECOVER_TYPE = "글로 쓰기";
/** R-014: why a control is off while the other one holds the microphone. */
export const DICTATE_BLOCKED_BY_CONVERSATION = "음성 대화 중에는 받아쓰기를 쓸 수 없어요";
export const CONVERSATION_BLOCKED_BY_DICTATION = "받아쓰기가 끝나면 쓸 수 있어요";

// CGP-VOICE-R-019 / D-015 (REQ-CGPV-23 / DES-CGPV-23): choosing the microphone, in the settings dialog.
export const MIC_SETTING_LABEL = "마이크";
export const MIC_SYSTEM_DEFAULT = "시스템 기본값";
export const MIC_NOT_CONNECTED = "연결되지 않은 마이크";
export const MIC_NUMBERED = (n: number) => `마이크 ${n}`;
export const MIC_CHOSEN = "고른 마이크";
export const MIC_SETTING_HINT = "받아쓰기와 음성 대화에 쓸 마이크예요.";
export const MIC_SETTING_HIDDEN = "마이크를 한 번 허용하면 이름을 보고 고를 수 있어요.";
export const MIC_SETTING_NONE = "마이크를 찾을 수 없어요";
export const MIC_SETTING_MISSING = "고른 마이크가 연결되어 있지 않아요. 다시 연결하면 그 마이크로 받아써요.";
export const MIC_TEST = "마이크 시험";
export const MIC_TEST_STOP = "시험 멈추기";
export const MIC_TEST_LISTENING = "말해 보세요. 5초 동안 들어요.";
export const MIC_TEST_HEARD = "소리가 들려요.";
export const MIC_TEST_SILENT = "소리가 들리지 않았어요. 마이크가 켜져 있는지 확인해 주세요.";
// At capture time: the chosen microphone is not connected. Nothing records until the learner picks the default.
export const MIC_MISSING = "선택한 마이크가 연결되어 있지 않아요";
export const RECOVER_USE_DEFAULT = "기본 마이크로 녹음";
export const CONVERSATION_MIC_MISSING = "선택한 마이크가 연결되어 있지 않아 멈췄어요. 대화 설정에서 마이크를 바꾸거나 글로 계속할 수 있어요.";

// CGP-VOICE-R-026 / R-027 (REQ-CGPV-38 / 39, DES-CGPV-38 / 39): push-to-talk in the voice conversation. Agent copy.
export const PTT_MODE_LEGEND = "말하는 방법";
export const PTT_MODE_AUTO = "말이 끝나면 자동으로 보내기";
export const PTT_MODE_HOLD = "누르고 말하기";
export const PTT_MODE_NEXT = "다음 대화부터 바뀌어요";
export const PTT_HOLD = "누르고 말하기";
export const PTT_HOLDING = "듣고 있어요";
export const PTT_READY = "버튼을 누르고 있는 동안 들어요. 손을 떼면 보내요.";
export const PTT_TOO_SHORT = "너무 짧게 들렸어요. 버튼을 누른 채로 말해 주세요.";
export const PTT_TOO_LONG = "한 번에 1분 안으로 말해 주세요. 보내지 않았어요.";
export const PTT_START_LABEL = "음성 대화 시작";
export const PTT_GROUP_LABEL = "음성 대화";
/** R-027: the endpoint detector could not start; this session switches to push-to-talk (the stored mode is unchanged). */
export const VAD_FALLBACK = "자동 말끝 감지를 쓸 수 없어 눌러서 말하기로 바꿨어요";
/** verify-4288: the status of a keyboard / assistive-technology toggle (Enter or a click): the second press sends. */
export const PTT_TOGGLE_LISTENING = "듣고 있어요. 다시 누르면 보내요.";

// Read-aloud voice choice (Jay, 2026-11-16): the one-time macOS hint when only the compact or novelty Korean voices exist.
// Agent copy. The macOS menu labels follow Apple's guide (Accessibility → Spoken Content → Manage Voices); their Korean
// wording on a Korean-language macOS is NOT VERIFIED.
export const READ_ALOUD_VOICE_HINT = "더 자연스러운 한국어 목소리로 읽어 줄 수 있어요. 시스템 설정 → 손쉬운 사용 → 읽기 및 말하기 → 음성 관리에서 한국어 Yuna(프리미엄)를 내려받아 주세요.";

// 읽어 주기 목소리 (Jay, 2026-11-16: "고를수있게해주면좋은데"): the settings row that chooses the read-aloud voice. Agent copy.
export const READ_ALOUD_VOICE_LABEL = "읽어 주기 목소리";
/** The quality of each voice in words; the compact Yuna and any other default-quality voice are both 기본. */
export const READ_ALOUD_VOICE_TIER: Record<"premium" | "enhanced" | "compact" | "other", string> = { premium: "고음질", enhanced: "향상됨", compact: "기본", other: "기본" };
export const READ_ALOUD_VOICE_RECOMMENDED = "추천";
export const READ_ALOUD_VOICE_PREVIEW = "들어 보기";
export const READ_ALOUD_VOICE_PREVIEW_STOP = "그만 듣기";
/** What 들어 보기 reads with the voice. */
export const READ_ALOUD_VOICE_SAMPLE = "안녕하세요. 이 목소리로 답을 읽어 줄게요.";
export const READ_ALOUD_VOICE_SETTING_HINT = "고른 목소리는 이 컴퓨터에만 저장돼요.";
export const READ_ALOUD_VOICE_NONE = "이 컴퓨터에는 고를 수 있는 한국어 목소리가 없어요.";
/** The chosen voice is no longer on this computer: the recommended one reads, and this is said once. */
export const READ_ALOUD_VOICE_MISSING = "고른 목소리가 없어져서 추천 목소리로 읽어요.";
