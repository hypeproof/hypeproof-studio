// REQ-STUDIO-PUBLISH-RIGHTS: the one decision whether a seat may put something new on the internet as a user test.
// The host asks it from the served profile when the panel is drawn, at the start of every action and again right before each
// sending request. The screen never decides. Seeing and switching off links that exist already stays open to every seat.
import type { ResolvedProfile } from "./protocol";
import { isMinorProfile } from "./sdkCoachHelpers.ts";

export const PUBLISH_MINOR_REFUSAL = "이 수업에서는 만든 것을 인터넷에 올리지 않아요. 옆 친구와 자리를 바꿔 이 컴퓨터에서 써 보게 해 주세요.";
export const PUBLISH_RIGHTS_UNKNOWN = "이 자리에서 인터넷에 올려도 되는지 확인하지 못했어요. 앱을 다시 연 뒤에 해 보세요.";

/** Why this seat may not make a new link, or null. The Service states `minor_cohort` on every profile; anything but its `false` is a no. */
export function newLinkRefusal(profile: ResolvedProfile | null | undefined): string | null {
  if (!profile) return PUBLISH_RIGHTS_UNKNOWN;
  if (isMinorProfile(profile) || profile.child_profile === true) return PUBLISH_MINOR_REFUSAL;
  return profile.minor_cohort === false ? null : PUBLISH_RIGHTS_UNKNOWN;
}
