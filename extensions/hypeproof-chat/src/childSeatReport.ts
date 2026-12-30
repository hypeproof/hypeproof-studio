// REQ-H17 — a child's seat asks the adult in the room instead of sending a report. Pure: no vscode, no DOM.
//
// On such a seat there is no report button, offer, form or command. Where one stood, one short sentence stands.
// The host decides (chatPanelProvider.reportInstead) and hands the sentence to the screens; they never work it out.

/** The sentence in a children's class: the same words as the help button's own hint to a child who still waits. */
export const ASK_ADULT_IN_ROOM = "손을 들고 가까운 어른을 불러 주세요.";
/** A child profile at home: nobody to raise a hand for. */
export const ASK_ADULT_AT_HOME = "가까운 어른을 불러 주세요.";

/**
 * The sentence that stands in place of the report form, or null where the form stays (adults' classes, the free start,
 * passes, personal work). A loaded profile decides by its own `minor_cohort`; an unknown tier alone is not a child here.
 * Without a profile (it did not load, or the code ran out) what this seat's last served profile said decides.
 */
export function reportInsteadFor(
  profile: { minor_cohort?: boolean; child_profile?: unknown } | null | undefined,
  savedMinor?: boolean,
): string | null {
  if (profile) return profile.minor_cohort !== true ? null : profile.child_profile === true ? ASK_ADULT_AT_HOME : ASK_ADULT_IN_ROOM;
  return savedMinor === true ? ASK_ADULT_IN_ROOM : null;
}
