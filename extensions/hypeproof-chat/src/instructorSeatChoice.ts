// #4934 — the seat the instructor picked: "instructor" (강사 모드) or "learner" (학생 모드 · 이용권). The choice is stored
// with the account id it belongs to (a plain id, never an email or a token), or with null when no account is signed in
// (#5424: a choice for this computer). It never moves or deletes the learner credential. A choice is honored only for
// the account that made it (or, with null, only while no account is signed in), and it is cleared when the account
// changes or signs out. Pure: no vscode import. The host passes the memento (globalState) and the secret store.
import type { WhoamiStatus } from "./instructorMode.ts";
import { decideMode, type PanelMode, type StudentProfileStatus } from "./modeDecision.ts";
import { removeAccountIssuer, cancelPendingAccountIssuer, leaveInstructorSeat, seatAccountStatus, dropMismatchedAccountIssuer, OPEN_RATE_SENTENCE, type InstructorIssuerOutcome, type SeatAccountStatus } from "./instructorAccountIssuer.ts";
export { seatAccountStatus, type SeatAccountStatus };
import { returnHeld, type SeatSecrets } from "./rehearsalSeat.ts";

export const SEAT_CHOICE_KEY = "hypeproofChat.instructorSeatChoice.v1";
// #5479 — true on the instructor seat: the palette shows "HypeProof: 학생 모드로 돌아가기" only there (as the band does).
export const INSTRUCTOR_SEAT_CONTEXT_KEY = "hypeproofChat.instructorSeat";
/** The account id the last seen account state had (null when signed out). Read to detect a change. */
export const SEAT_ACCOUNT_KEY = "hypeproofChat.instructorSeatAccount.v1";
export type SeatChoice = "instructor" | "learner";

/** The part of vscode.Memento this module uses. */
export interface ChoiceMemento {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): PromiseLike<void>;
}

/**
 * The stored choice for this account, or undefined. With no account the choice made with no account is read (#5424).
 * A choice made by another account, or by an account while none is signed in now, is ignored (unknown values read as
 * none).
 */
export function readSeatChoice(memento: Pick<ChoiceMemento, "get"> | undefined, accountId: string | undefined): SeatChoice | undefined {
  if (!memento) return undefined;
  const value = memento.get<unknown>(SEAT_CHOICE_KEY);
  if (!value || typeof value !== "object") return undefined;
  const stored = value as { choice?: unknown; accountId?: unknown };
  if (stored.accountId !== (accountId ?? null)) return undefined;
  return stored.choice === "instructor" || stored.choice === "learner" ? stored.choice : undefined;
}

/** Stores the choice for this account, or for this computer with no account (accountId null). Undefined clears it. */
export async function writeSeatChoice(memento: ChoiceMemento, choice: SeatChoice | undefined, accountId: string | undefined): Promise<void> {
  await memento.update(SEAT_CHOICE_KEY, choice !== undefined ? { choice, accountId: accountId ?? null } : undefined);
}

/**
 * The choice the decision uses. A rehearsal return held: no choice (the rehearsal seat keeps its rules). An instructor
 * choice without an issuer in the slot: no choice (the learner seat), so the seat cannot trap the learner.
 */
export function effectiveSeatChoice(choice: SeatChoice | undefined, rehearsalHeld: boolean, issuerPresent: boolean): SeatChoice | undefined {
  if (rehearsalHeld) return undefined;
  if (choice === "instructor" && !issuerPresent) return undefined;
  return choice;
}

/**
 * On a change of account (a sign-out for sure, or another account signing in) the choice and the account-stored issuer go.
 * An unknown state changes nothing (the restore has not answered). Returns whether anything changed.
 */
export async function reconcileSeatAccount(input: {
  memento: ChoiceMemento;
  secrets: SeatSecrets;
  status: SeatAccountStatus;
}): Promise<boolean> {
  if (input.status.kind === "unknown") return false;
  const previous = input.memento.get<string | null>(SEAT_ACCOUNT_KEY) ?? null;
  const current = input.status.kind === "signedIn" ? input.status.accountId : null;
  if (previous === current) return false;
  // A silent renewal still in flight belongs to the previous account: it stores nothing when it finishes.
  cancelPendingAccountIssuer();
  await input.memento.update(SEAT_ACCOUNT_KEY, current);
  await writeSeatChoice(input.memento, undefined, undefined);
  await removeAccountIssuer(input.secrets);
  return true;
}

// Header copy (chalk-po, #4936).
export const SEAT_HEADER_INSTRUCTOR = "강사 모드";
export const SEAT_HEADER_LEARNER = "학생 모드 · 이용권";
export const RETURN_TO_LEARNER_SENTENCE = "학생 모드로 돌아왔어요.";
// Shown instead of 학생 모드로 돌아가기 during a rehearsal (chalk-po wording).
export const RETURN_BLOCKED_REHEARSAL_SENTENCE = "리허설 중에는 학생 모드로 돌아갈 수 없어요. 리허설을 끝낸 뒤 다시 눌러 주세요.";

/** The return is refused while a rehearsal return is held; otherwise it may go ahead (undefined). */
export function returnToLearnerBlocked(rehearsalHeld: boolean): string | undefined {
  return rehearsalHeld ? RETURN_BLOCKED_REHEARSAL_SENTENCE : undefined;
}

// The verdict sentences (chalk-po, #4936).
export const OPEN_WHOAMI_REJECTED_SENTENCE = "강사 권한을 받지 못했어요. Lab에 쓰는 Google 계정으로 로그인했는지 확인해 주세요.";
export const OPEN_WHOAMI_UNREACHABLE_SENTENCE = "서버에 연결하지 못해 강사 모드를 열지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.";
export const OPEN_WHOAMI_UNKNOWN_SENTENCE = "강사 모드를 열지 못했어요. 다시 시도해 주세요.";
export const OPEN_CHALK_SENTENCE = "강사 화면을 켜지 못했어요. 다시 시도해 주세요.";

export type InstructorOpenVerdict = { ok: true } | { ok: false; sentence: string };

/** The notice "강사 모드를 열었어요." may appear only when whoami accepted the issuer and the Chalk session is active. */
export function instructorOpenVerdict(input: { whoami: WhoamiStatus; chalkActive: boolean }): InstructorOpenVerdict {
  if (input.whoami === "rejected") return { ok: false, sentence: OPEN_WHOAMI_REJECTED_SENTENCE };
  if (input.whoami === "unreachable") return { ok: false, sentence: OPEN_WHOAMI_UNREACHABLE_SENTENCE };
  if (input.whoami !== "ok") return { ok: false, sentence: OPEN_WHOAMI_UNKNOWN_SENTENCE };
  if (!input.chalkActive) return { ok: false, sentence: OPEN_CHALK_SENTENCE };
  return { ok: true };
}

export type ReturnToLearnerResult = { ok: true } | { ok: false; reason: "rehearsal" };

export interface ReturnToLearnerDeps {
  secrets: SeatSecrets;
  memento: ChoiceMemento;
  /** The signed-in account id, read when the learner choice is written. */
  accountId(): string | undefined;
  refresh(): Promise<void>;
  /** #5479 — opens the learner screen after the refresh (a start with no chat view has none open). Before the notice. */
  show?(): Promise<void>;
  notify(sentence: string): void;
}

/**
 * #5424 — after a typed instructor token is stored ([강사 토큰 입력]): the instructor choice for this account, or for this
 * computer with no account, then one refresh. A token the Service rejected puts the previous choice back. Returns the
 * whoami status of that refresh.
 */
export async function pickInstructorAfterTypedToken(deps: {
  memento: ChoiceMemento;
  accountId: string | undefined;
  refresh(): Promise<void>;
  whoamiStatus(): WhoamiStatus;
}): Promise<WhoamiStatus> {
  const before = readSeatChoice(deps.memento, deps.accountId);
  await writeSeatChoice(deps.memento, "instructor", deps.accountId);
  await deps.refresh();
  const status = deps.whoamiStatus();
  if (status === "rejected") await writeSeatChoice(deps.memento, before, deps.accountId);
  return status;
}

/**
 * #4966 — the steps of 학생 모드로 돌아가기 (the hypeproof-chat.returnToLearnerSeat command). A held rehearsal return
 * refuses first and touches no key. Otherwise: a silent renewal in flight stores nothing after this point, the issuer
 * and the manual open limit go (#4936 ⑥; the background renewal time stays), the choice becomes learner, the panel
 * refreshes and one notice is shown.
 */
export async function returnToLearnerSteps(deps: ReturnToLearnerDeps): Promise<ReturnToLearnerResult> {
  const blocked = returnToLearnerBlocked(await returnHeld(deps.secrets));
  if (blocked) { deps.notify(blocked); return { ok: false, reason: "rehearsal" }; }
  cancelPendingAccountIssuer();
  await leaveInstructorSeat(deps.secrets);
  await writeSeatChoice(deps.memento, "learner", deps.accountId());
  await deps.refresh();
  await deps.show?.();
  deps.notify(RETURN_TO_LEARNER_SENTENCE);
  return { ok: true };
}

/**
 * #4966 — one line per seat event for the diagnostic channel (facts only). Only fixed words and an ISO time are written:
 * never a sentence, token, hash, account id, email, cohort or path, whatever else the outcome object carries.
 */
export type SeatOpenLogOutcome = "issued" | "limited" | "rate" | "refused" | "failed" | "cancelled" | "held" | "signedOut";
export function seatOpenLogOutcome(outcome: InstructorIssuerOutcome): SeatOpenLogOutcome {
  switch (outcome.kind) {
    case "limited": return outcome.sentence === OPEN_RATE_SENTENCE ? "rate" : "limited";
    case "issued": case "refused": case "failed": case "cancelled": case "held": case "signedOut": return outcome.kind;
    default: {
      // A new outcome kind must get its own log word: this line stops the typecheck until it does.
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}
export function openVerdictLogWord(verdict: InstructorOpenVerdict | undefined): string {
  if (!verdict) return "-";
  if (verdict.ok) return "ok";
  switch (verdict.sentence) {
    case OPEN_WHOAMI_REJECTED_SENTENCE: return "whoami-rejected";
    case OPEN_WHOAMI_UNREACHABLE_SENTENCE: return "whoami-unreachable";
    case OPEN_WHOAMI_UNKNOWN_SENTENCE: return "whoami-unknown";
    case OPEN_CHALK_SENTENCE: return "chalk-inactive";
    default: return "other";
  }
}
const isoAt = (at: number): string => new Date(at).toISOString();
/** `verdict` is given only for an issued outcome (the whoami and Chalk check after the issue). */
export function seatOpenLogLine(input: { at: number; outcome: InstructorIssuerOutcome; verdict?: InstructorOpenVerdict }): string {
  const verdict = input.outcome.kind === "issued" ? openVerdictLogWord(input.verdict) : "-";
  return `[instructor-seat] open at=${isoAt(input.at)} outcome=${seatOpenLogOutcome(input.outcome)} verdict=${verdict}`;
}
export function seatReturnLogLine(input: { at: number; result: ReturnToLearnerResult }): string {
  return `[instructor-seat] return at=${isoAt(input.at)} result=${input.result.ok ? "ok" : "rehearsal"}`;
}

/**
 * The whoami verdict of the latest decision, by generation. A refresh that returns before it settles leaves no verdict,
 * so an old verdict cannot make a later notice succeed.
 */
export class WhoamiDecisionRecord {
  private generation = 0;
  private settled: { generation: number; status: WhoamiStatus } | undefined;
  begin(): number {
    this.generation++;
    this.settled = undefined;
    return this.generation;
  }
  settle(generation: number, status: WhoamiStatus): void {
    if (generation === this.generation) this.settled = { generation, status };
  }
  read(): WhoamiStatus {
    return this.settled !== undefined && this.settled.generation === this.generation ? this.settled.status : null;
  }
}

/** The 학생 모드 · 이용권 header: a learner seat whose stored choice (for this account) is learner. Local state only. */
export function learnerSeatLabelFor(input: { studentSeat: boolean; storedChoice: SeatChoice | undefined }): string | undefined {
  return input.studentSeat && input.storedChoice === "learner" ? SEAT_HEADER_LEARNER : undefined;
}

/** The 강사 모드 열기 entry is offered to any signed-in account (the Lab answers the non-instructor). Local state only. */
export function openInstructorEntryVisible(input: { signedIn: boolean }): boolean {
  return input.signedIn;
}

export interface SeatInput {
  studentToken: string | undefined;
  studentProfileStatus: StudentProfileStatus;
  choice: SeatChoice | undefined;
  rehearsalHeld: boolean;
  issuer: string | undefined;
}

export interface SeatDeps {
  /** One whoami with this issuer: `ok` is the instructor verdict; `status` is the raw answer. */
  whoami(issuer: string): Promise<{ ok: boolean; status: WhoamiStatus; cohorts?: string[] }>;
  /** The silent renewal (rejected_sha256). Returns the new issuer when one was stored, otherwise undefined. */
  renew(): Promise<string | undefined>;
  setChoice(choice: SeatChoice): Promise<void>;
  /** The host's fallback for a rejected issuer (forgets it and shows the student start page). */
  dropIssuer(): Promise<void>;
}

export interface SeatOutcome {
  panelMode: PanelMode;
  isInstructor: boolean;
  issuer: string | undefined;
  choice: SeatChoice | undefined;
  whoami: WhoamiStatus;
  /** #5198 — the cohort list from the whoami that decided the instructor seat. Undefined for any other seat. */
  cohorts?: string[];
}

/** What a refresh found out about the person: an instructor, a learner, or not decided. */
export type DecidedSeat = "instructor" | "learner" | "undecided";

/**
 * The decided seat of one refresh. "learner" needs a reason: no instructor credential on this computer, one that the
 * Service refused, or the learner seat picked while the account is known. An unreachable whoami, or an account state
 * that is not known yet, decides nothing where a credential was given.
 */
export function decidedSeat(outcome: Pick<SeatOutcome, "panelMode" | "whoami">, seen: { instructor: boolean; issuerGiven: boolean; accountKnown: boolean }): DecidedSeat {
  if (seen.instructor) return "instructor";
  if (!seen.issuerGiven || outcome.whoami === "rejected") return "learner";
  return seen.accountKnown && outcome.whoami === null && outcome.panelMode === "student" ? "learner" : "undecided";
}

/**
 * The seat for one refresh. The instructor seat is tried only with an issuer in the slot. A rejected issuer gets one
 * silent renewal; if that fails the learner seat wins, the choice becomes learner, and no later refresh tries again.
 * An unreachable whoami falls back to the learner seat for this refresh only.
 */
export async function resolveInstructorSeat(input: SeatInput, deps: SeatDeps): Promise<SeatOutcome> {
  const { studentToken, studentProfileStatus, rehearsalHeld } = input;
  let issuer = input.issuer;
  let choice = input.choice;
  // A stored instructor choice with no issuer in the slot becomes the learner choice, so the seat cannot trap.
  if (choice === "instructor" && !issuer && !rehearsalHeld) {
    choice = "learner";
    await deps.setChoice("learner");
  }
  const panelOf = (seat: SeatChoice | undefined): PanelMode =>
    decideMode({ studentToken, studentProfileStatus, seatChoice: seat });
  const panelMode = panelOf(effectiveSeatChoice(choice, rehearsalHeld, !!issuer));
  if (panelMode !== "instructor" || !issuer) {
    return { panelMode, isInstructor: false, issuer, choice, whoami: null };
  }

  let answer = await deps.whoami(issuer);
  if (answer.ok) return { panelMode, isInstructor: true, issuer, choice, whoami: answer.status, cohorts: answer.cohorts };
  if (answer.status !== "rejected") {
    // unreachable (or not checked): this refresh uses the learner seat; the choice and the issuer stay
    return { panelMode: panelOf(undefined), isInstructor: false, issuer, choice, whoami: answer.status };
  }

  const renewed = await deps.renew();
  if (renewed) {
    issuer = renewed;
    answer = await deps.whoami(renewed);
    if (answer.ok) return { panelMode, isInstructor: true, issuer, choice, whoami: answer.status, cohorts: answer.cohorts };
  }
  // The rejection stands: no instructor seat until the instructor picks it again.
  await deps.dropIssuer();
  if (choice === "instructor") {
    choice = "learner";
    await deps.setChoice("learner");
  }
  return { panelMode: panelOf(choice), isInstructor: false, issuer: undefined, choice, whoami: answer.status };
}

/**
 * #4936 — the seat for one refresh, from the account state. Unknown: the learner seat for this refresh, with no issuer
 * use, no whoami and no write (no choice, no secret, no memento). Signed in or signed out for sure: a mismatched
 * account-stored issuer is removed first, then the seat rules run.
 */
export async function decideSeatForRefresh(input: Omit<SeatInput, "choice"> & {
  status: SeatAccountStatus;
  memento: Pick<ChoiceMemento, "get">;
  secrets: SeatSecrets;
  seat: SeatDeps;
}): Promise<SeatOutcome> {
  const { status, studentToken, studentProfileStatus, rehearsalHeld, issuer } = input;
  if (status.kind === "unknown") {
    return {
      panelMode: decideMode({ studentToken, studentProfileStatus, seatChoice: undefined }),
      isInstructor: false, issuer: undefined, choice: undefined, whoami: null,
    };
  }
  const accountId = status.kind === "signedIn" ? status.accountId : undefined;
  const dropped = await dropMismatchedAccountIssuer(input.secrets, status);
  return resolveInstructorSeat(
    { studentToken, studentProfileStatus, choice: readSeatChoice(input.memento, accountId), rehearsalHeld, issuer: dropped ? undefined : issuer },
    input.seat,
  );
}

/** chalk#193 — 강사 모드 열기 while account sign-in is off: the reason and the next step (the instructor token). */
export const ACCOUNT_OFF_SENTENCE = "계정 로그인을 쓸 수 없습니다. 받은 강사 토큰으로 여세요.";
export const ENTER_INSTRUCTOR_TOKEN_ACTION = "강사 토큰 입력";
export const SET_INSTRUCTOR_TOKEN_COMMAND = "hypeproof-chat.chalk.setInstructorToken";

/** Shows the notice with its one button; the button runs the token entry command. A dismiss does nothing. */
export async function showAccountOffNotice(ui: {
  warn(message: string, action: string): PromiseLike<string | undefined>;
  run(command: string): PromiseLike<unknown>;
}): Promise<void> {
  if ((await ui.warn(ACCOUNT_OFF_SENTENCE, ENTER_INSTRUCTOR_TOKEN_ACTION)) === ENTER_INSTRUCTOR_TOKEN_ACTION) {
    await ui.run(SET_INSTRUCTOR_TOKEN_COMMAND);
  }
}
