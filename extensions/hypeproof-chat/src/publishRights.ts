// REQ-STUDIO-PUBLISH-RIGHTS: the one decision whether a seat may put something new on the internet as a user test.
// The host asks it from the served profile when the panel is drawn, at the start of every action and again right before each
// sending request. The screen never decides. Seeing and switching off links that exist already stays open to every seat.
import type { ResolvedProfile } from "./protocol";
import { TEST_LINKS_OFF } from "./galleryPublish.ts";
import { isMinorProfile } from "./sdkCoachHelpers.ts";

export const PUBLISH_MINOR_REFUSAL = "이 수업에서는 만든 것을 인터넷에 올리지 않아요. 옆 친구와 자리를 바꿔 이 컴퓨터에서 써 보게 해 주세요.";
/** The seat's profile is not here: not loaded yet, or the read failed. Trying again reads it again. */
export const PUBLISH_RIGHTS_UNREAD = "자리 정보를 아직 불러오지 못했어요. 인터넷 연결을 확인하고 잠깐 뒤에 다시 해 주세요.";
/** The profile is here and does not say it. Opening the app again would not change that. */
export const PUBLISH_RIGHTS_UNKNOWN = "이 자리에서 인터넷에 올려도 되는지 정해져 있지 않아요. 선생님이나 운영하는 분에게 알려 주세요.";

/** Why this seat may not make a new link, or null. The Service states `minor_cohort` on every profile; anything but its `false` is a no. */
export function newLinkRefusal(profile: ResolvedProfile | null | undefined): string | null {
  if (!profile) return PUBLISH_RIGHTS_UNREAD;
  if (isMinorProfile(profile) || profile.child_profile === true) return PUBLISH_MINOR_REFUSAL;
  // Sent since Service #712. Missing is an older Service: it says nothing about links and does not decide here.
  if (profile.curriculum_runtime?.test_links === false) return TEST_LINKS_OFF;
  return profile.minor_cohort === false ? null : PUBLISH_RIGHTS_UNKNOWN;
}

/** An action was refused and the account or folder changed meanwhile: said instead of its reason, which can name a file. */
export const PUBLISH_SCOPE_CHANGED = "계정이나 작업 폴더가 바뀌었어요. 다시 해 주세요.";
