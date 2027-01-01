// REQ-H17 — a child's seat asks the adult in the room instead of sending a report. Pure: no vscode, no DOM.
//
// On such a seat there is no report button, offer, form or command. Where one stood, one short sentence stands.
// The host decides (chatPanelProvider.reportInstead) and hands the sentence to the screens; they never work it out.

/** The sentence in a children's class: the same words as the help button's own hint to a child who still waits. */
export const ASK_ADULT_IN_ROOM = "손을 들고 가까운 어른을 불러 주세요.";
/** REQ-STUDIO-EXTERNAL-INSTRUCTIONS — on the same seats, when the instruction-skill command is called anyway. */
export const NO_EXTERNAL_INSTRUCTIONS = "여기서는 외부 지침을 가져오지 않아요.";
/** A child profile at home: nobody to raise a hand for. */
export const ASK_ADULT_AT_HOME = "가까운 어른을 불러 주세요.";

/**
 * Solo-seat copy (seatVocabulary, denialSource) ends with "‘문제 신고하기’로 알려 주세요". Where the sentence stands
 * instead of the form, that copy names a grown-up too, never a button that is not there.
 */
export const withoutReportHint = (text: string, instead: string | null | undefined): string =>
  instead ? text.replaceAll("‘문제 신고하기’로 알려 주세요", "가까운 어른께 알려 주세요") : text;

/**
 * globalState: the last profile served on this computer was a child's. Written and taken back only by a served profile,
 * so it outlives a disconnect and a restart (like the browser settings lock, REQ-N11, but never set by an adult class).
 */
export const LAST_SEAT_CHILD_KEY = "hypeproofChat.lastSeatChild";

/**
 * globalState: true on a minors' seat, false on any other and on the instructor's own. The editor's window reads it
 * (scripts/patches/core/hps-seat-extensions.patch) and takes no further extensions while it is true.
 * `false` is written, not removed: the window asks this editor profile first, then the default one.
 */
export const SEAT_EXTENSIONS_KEY = "hypeproofChat.extensionsLock";

/**
 * The sentence that stands in place of the report form, or null where the form stays (adults' classes, the free start,
 * passes, personal work). A loaded profile decides by its own `minor_cohort`; an unknown tier alone is not a child here.
 * Without a profile, what was last served decides: for the seat of the present code, or for this computer when there is
 * no code (after 연결 해제, or on the first screen before an activity is chosen).
 */
export function reportInsteadFor(
  profile: { minor_cohort?: boolean; child_profile?: unknown } | null | undefined,
  savedMinor?: boolean,
): string | null {
  if (profile) return profile.minor_cohort !== true ? null : profile.child_profile === true ? ASK_ADULT_AT_HOME : ASK_ADULT_IN_ROOM;
  return savedMinor === true ? ASK_ADULT_IN_ROOM : null;
}
