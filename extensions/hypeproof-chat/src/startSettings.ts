/**
 * CGP-SHELL-R-014 (REQ-SHELL-14): the start page "설정" opens a small learner settings sheet,
 * never the VS Code settings editor. The editor is reachable only from the sheet's "고급 설정",
 * which minor cohorts do not see.
 *
 * Pure (no vscode, no DOM): the host builds the view and validates every write here; the webview
 * only draws the view and posts the learner's choice.
 *
 * Only rows whose behaviour exists today are listed (DEC-SHELL-R014 in decisions/DEC-SHELL-R014.md):
 * 글자 크기 (CGP-DS-R-009 text size), 움직임 줄이기 (workbench.reduceMotion, CGP-DS-R-015) and
 * 알림 (hypeproofChat.osTaskNotices, the task-notice core patch), 화면 밝기 (CGP-SHELL-R-016: HP Dark, HP Light or the
 * device's setting) and 내 작업 내보내기 (REQ-SHELL-28), an action row that runs the shipped export (CGP-SHELL-R-028).
 * 팁 보기 (REQ-SHELL-19): the per-seat lesson tips switch (CGP-SHELL-R-019, lessonTips.ts). The host reads and writes it
 * through the chat provider's own LessonTipsPreference and seat, so this row and the chat's 팁 그만 보기 / 다시 켜기 are one
 * choice: either one changes what the other shows, without a reload.
 */
import { normalizeTextSize, type TextSize } from "./textSize";
import { CLEAR_COPY } from "./clearComputerWords";

/** The six rows REQ-SHELL-14 names, in its order. The sheet never lists more than these. */
export const START_SETTING_ROWS = ["textSize", "theme", "reduceMotion", "notices", "tips", "export"] as const;
export type StartSettingRow = (typeof START_SETTING_ROWS)[number];
export const START_SETTINGS_MAX_ROWS = 6;
/** Rows whose behaviour exists in this build. */
export const START_SETTING_ROWS_AVAILABLE: readonly StartSettingRow[] = ["textSize", "theme", "reduceMotion", "notices", "tips", "export"];

/**
 * CGP-SHELL-R-016 — 화면 밝기. `dark` / `light` pin one of the two HP themes; `system` follows the device (VS Code's
 * `window.autoDetectColorScheme` with the HP pair as preferred themes). `custom` = the learner chose another theme in VS
 * Code themselves: the row says so and offers no write, so an explicit theme setting is never overwritten (#725).
 */
export const HP_DARK_THEME = "HypeProof Studio", HP_LIGHT_THEME = "HypeProof Studio Light";
export const THEME_CHOICES = ["dark", "light", "system"] as const;
export type ThemeChoice = (typeof THEME_CHOICES)[number];
export type ThemeState = ThemeChoice | "custom";
/** What the row shows, from the effective theme, the learner's own explicit theme (if any) and the auto-detect switch. */
export function themeState(input: { colorTheme: unknown; explicitTheme: unknown; autoDetect: unknown }): ThemeState {
  if (typeof input.explicitTheme === "string" && input.explicitTheme !== HP_DARK_THEME && input.explicitTheme !== HP_LIGHT_THEME) return "custom";
  if (input.autoDetect === true) return "system";
  return input.colorTheme === HP_LIGHT_THEME ? "light" : "dark";
}
/** The settings a choice writes (user scope). `system` leaves the theme setting alone and turns on auto-detect. */
export function themeWrites(choice: ThemeChoice): Array<{ section: string; key: string; value: unknown }> {
  if (choice === "system") return [{ section: "window", key: "autoDetectColorScheme", value: true }];
  return [{ section: "window", key: "autoDetectColorScheme", value: false }, { section: "workbench", key: "colorTheme", value: choice === "light" ? HP_LIGHT_THEME : HP_DARK_THEME }];
}

export const REDUCE_MOTION_CHOICES = ["auto", "on", "off"] as const;
export type ReduceMotionChoice = (typeof REDUCE_MOTION_CHOICES)[number];

export const START_SETTINGS_COPY = {
  title: "설정",
  close: "설정 닫기",
  textSize: "글자 크기",
  textSizeHint: "대화와 시작 화면의 글자 크기예요.",
  theme: "화면 밝기",
  themeLabels: { dark: "어둡게", light: "밝게", system: "기기 설정 따르기" } as Record<ThemeChoice, string>,
  themeCustom: "VS Code에서 직접 고른 테마를 쓰고 있어요. 여기서는 바꾸지 않아요.",
  reduceMotion: "움직임 줄이기",
  reduceMotionLabels: { auto: "기기 설정 따르기", on: "줄이기", off: "줄이지 않기" } as Record<ReduceMotionChoice, string>,
  notices: "알림",
  noticesLabel: "창을 보고 있지 않을 때 컴퓨터 알림으로도 알려 줘요.",
  noticesHint: "코치가 일을 마치거나 확인을 기다릴 때 알려요. 답변 내용은 알림에 넣지 않아요.",
  tips: "팁 보기",
  tipsHint: "수업 단계의 도움말을 입력창 위에 보여 줘요. 대화의 '팁 그만 보기'와 같은 설정이에요.",
  tipsWindowHint: "아직 수업 좌석이 정해지지 않아서 이 창에서만 기억해요.",
  export: "내 작업 내보내기",
  exportHint: "작업 폴더와 대화를 ZIP 파일 하나로 저장해요. 저장할 폴더는 직접 골라요.",
  advanced: "고급 설정",
  clearSection: CLEAR_COPY.section,
  clearButton: CLEAR_COPY.button,
  clearHint: CLEAR_COPY.hint,
} as const;

export interface StartSettingsView {
  rows: StartSettingRow[];
  textSize: TextSize;
  theme: ThemeState;
  reduceMotion: ReduceMotionChoice;
  notices: boolean;
  /** 팁 보기: on unless this seat turned lesson tips off (CGP-SHELL-R-019). */
  tips: boolean;
  /** No seat is known yet, so the tips choice lasts only for this window (lessonTips.ts, an empty seat). */
  tipsWindowOnly: boolean;
  /** "고급 설정" is drawn (and honoured by the host) only when this is true. */
  advanced: boolean;
  /** REQ-STUDIO-CLEAR-CLASS-COMPUTER: "이 컴퓨터 비우기" at the foot of the sheet, for the teacher. Not one of the learner's rows. */
  clearComputer: boolean;
}

export function normalizeReduceMotion(value: unknown): ReduceMotionChoice {
  return (REDUCE_MOTION_CHOICES as readonly unknown[]).includes(value) ? (value as ReduceMotionChoice) : "auto";
}

/**
 * Whether "고급 설정" is offered. Hidden for a minor cohort (REQ-SHELL-14): a connected or
 * previewed profile that `isMinor` calls minor (it fails closed on an unknown tier), or a free
 * start answered "under14". With no profile and no under-14 answer it stays, as the start page
 * "설정" reached the editor before this row (setup by an adult or staff).
 */
export function advancedSettingsAllowed(input: { profileMinor: boolean | null; age: unknown }): boolean {
  if (input.profileMinor === true) return false;
  if (input.age === "under14") return false;
  return true;
}

export function startSettingsView(input: {
  textSize: unknown;
  theme?: { colorTheme: unknown; explicitTheme: unknown; autoDetect: unknown };
  reduceMotion: unknown;
  notices: unknown;
  /** The chat provider's lessonTipsState(): the seat's choice and the seat ("" when none is known). */
  tips?: { on: unknown; seat: unknown };
  profileMinor: boolean | null;
  age: unknown;
  clearComputer?: boolean;
}): StartSettingsView {
  return {
    rows: START_SETTING_ROWS.filter((row) => START_SETTING_ROWS_AVAILABLE.includes(row)).slice(0, START_SETTINGS_MAX_ROWS),
    textSize: normalizeTextSize(input.textSize),
    theme: themeState(input.theme ?? { colorTheme: undefined, explicitTheme: undefined, autoDetect: undefined }),
    reduceMotion: normalizeReduceMotion(input.reduceMotion),
    notices: input.notices === true,
    tips: input.tips?.on !== false,
    tipsWindowOnly: !(typeof input.tips?.seat === "string" && input.tips.seat.length > 0),
    advanced: advancedSettingsAllowed({ profileMinor: input.profileMinor, age: input.age }),
    clearComputer: input.clearComputer === true,
  };
}

export type StartSettingWrite =
  | { key: "textSize"; value: TextSize }
  | { key: "theme"; value: ThemeChoice }
  | { key: "reduceMotion"; value: ReduceMotionChoice }
  | { key: "notices"; value: boolean }
  | { key: "tips"; value: boolean };

/** A webview message is hostile input: only an exact known key with an exact known value is written. */
export function parseStartSettingWrite(msg: unknown): StartSettingWrite | null {
  if (!msg || typeof msg !== "object") return null;
  const { key, value } = msg as { key?: unknown; value?: unknown };
  if (key === "textSize" && typeof value === "string" && normalizeTextSize(value) === value) return { key, value: value as TextSize };
  if (key === "theme" && typeof value === "string" && (THEME_CHOICES as readonly string[]).includes(value)) return { key, value: value as ThemeChoice };
  if (key === "reduceMotion" && typeof value === "string" && normalizeReduceMotion(value) === value) return { key, value: value as ReduceMotionChoice };
  if (key === "notices" && typeof value === "boolean") return { key, value };
  if (key === "tips" && typeof value === "boolean") return { key, value };
  return null;
}
