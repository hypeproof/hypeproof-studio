// #4934 — the seat the instructor picked on a machine: "instructor" (강사 자리) or "learner" (이용권 학생 자리).
// Only the choice is stored here, as a plain value in globalState. The learner credential is never moved or deleted by
// this choice: it stays in its own slot, and the choice only decides which seat renders. No token is stored here.
// Pure: no vscode import. The host passes the memento (globalState) and the notice sink.
import type { WhoamiStatus } from "./instructorMode.ts";

export const SEAT_CHOICE_KEY = "hypeproofChat.instructorSeatChoice.v1";
export type SeatChoice = "instructor" | "learner";

/** The part of vscode.Memento this module uses. */
export interface ChoiceMemento {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): PromiseLike<void>;
}

/** The stored choice, or undefined when none was picked (the older decision rules then apply). Unknown values read as none. */
export function readSeatChoice(memento: Pick<ChoiceMemento, "get"> | undefined): SeatChoice | undefined {
  if (!memento) return undefined; // a host without a memento (tests, older fixtures) has no choice
  const value = memento.get<unknown>(SEAT_CHOICE_KEY);
  return value === "instructor" || value === "learner" ? value : undefined;
}

export async function writeSeatChoice(memento: ChoiceMemento, choice: SeatChoice | undefined): Promise<void> {
  await memento.update(SEAT_CHOICE_KEY, choice);
}

/**
 * While a rehearsal return is held the seat is the learner rehearsal (the instructor credential is held aside). The
 * picked instructor seat must not open over it, so the choice is not passed to the decision then.
 */
export function effectiveSeatChoice(choice: SeatChoice | undefined, rehearsalHeld: boolean): SeatChoice | undefined {
  return rehearsalHeld ? undefined : choice;
}

// Header copy, proposed for review in the PR (#4934 asks chalk-po to review it).
export const SEAT_HEADER_INSTRUCTOR = "강사 자리";
export const SEAT_HEADER_LEARNER = "이용권 학생 자리";
export const RETURN_TO_LEARNER_SENTENCE = "이용권 학생 자리로 돌아왔어요.";

// The verdict sentences. Shown only when the instructor seat did not open (whoami or the Chalk activation failed).
export const OPEN_WHOAMI_REJECTED_SENTENCE = "강사 권한이 거절됐어요. 계정과 강사 권한을 확인해 주세요.";
export const OPEN_WHOAMI_UNREACHABLE_SENTENCE = "서버에 연결하지 못해 강사 권한을 확인하지 못했어요. 다시 시도해 주세요.";
export const OPEN_WHOAMI_UNKNOWN_SENTENCE = "강사 권한을 확인하지 못했어요. 다시 시도해 주세요.";
export const OPEN_CHALK_SENTENCE = "강사 채팅을 켜지 못했어요. 다시 시도해 주세요.";

export type InstructorOpenVerdict = { ok: true } | { ok: false; sentence: string };

/**
 * The notice "강사 모드를 열었어요." may appear only when whoami accepted the issuer and the Chalk session is active.
 */
export function instructorOpenVerdict(input: { whoami: WhoamiStatus; chalkActive: boolean }): InstructorOpenVerdict {
  if (input.whoami === "rejected") return { ok: false, sentence: OPEN_WHOAMI_REJECTED_SENTENCE };
  if (input.whoami === "unreachable") return { ok: false, sentence: OPEN_WHOAMI_UNREACHABLE_SENTENCE };
  if (input.whoami !== "ok") return { ok: false, sentence: OPEN_WHOAMI_UNKNOWN_SENTENCE };
  if (!input.chalkActive) return { ok: false, sentence: OPEN_CHALK_SENTENCE };
  return { ok: true };
}
