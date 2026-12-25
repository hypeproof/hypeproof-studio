// The "사용자 테스트용으로 공개" panel state (cr-publish, #1393). Types only, shared by the
// host (publishSession.ts) and the webview (PublishPanel.tsx): no node or vscode imports.
import type { ProductVerification } from "@hypeproof/measurement-core/verification";
import type { PublishNoticeView } from "./publishNotice";
import type { VersionStats } from "./versionStats";

export interface PublishLinkView {
  id: string;
  channel: string | null;
  share_url: string | null;
  /** The QR of `share_url` as an image data URL, drawn on this machine; null when not live. */
  qr: string | null;
  expires_at: number;
  state: "live" | "revoked" | "expired";
}

export interface PublishExperimentView {
  id: string;
  week: number;
  question: string;
  method: string;
  success_criteria: string[];
  hypothesis: string | null;
  product_version_id: string;
  /** Is this the version now in the preview? */
  current_version: boolean;
  status: string;
  links: PublishLinkView[];
  /** Link opens per channel (a usage observation, never a demand claim; SX-58). */
  sessions: { channels: Record<string, number>; unlabelled: number; unknown: number } | null;
}

export interface PublishView {
  available: boolean;
  reason: string | null;
  project: { id: string; title: string } | null;
  /** The version in the preview now, as it would be published (R4 set plus manifest). */
  version: { id: string | null; files: Array<{ path: string; bytes: number }>; manifest_added: string[]; refusal: string | null; refusal_lines: string[] };
  /** CR-81: read from the record's events for exactly `version.id`; never set here. */
  verification: ProductVerification;
  hypotheses: Array<{ id: string; statement: string }>;
  /** REQ-STUDIO-LINK-BUTTON: what the form starts with (publishStart.ts). */
  start?: PublishStart;
  experiments: PublishExperimentView[];
  /** The last publish's timing (CR-64): under 10 s, or a recorded miss with its cause. */
  timing: { ms: number; ok: boolean; cause: string | null } | null;
  notice: string | null;
  /** REQ-STUDIO-PUBLISH-RIGHTS: this seat makes no new link; the panel shows this line and the existing links with their off switch. */
  new_link_refusal?: string | null;
  /** The Service read failed: the sharing state is unknown (never a failed publish). Set with a read-specific `reason`. */
  read_failed?: boolean;
  /** The page the panel stands for: what the host read from the preview, and the key a submit has to carry back. */
  target?: { key: string; page: string } | null;
  /** With `read_failed`: the rows above are the last good read, taken at this time. Absent when there was none. */
  stale_at?: number | null;
  /** CGP-ART-R-012: the responsibility notice for the signed-in learner; absent when no one is signed in. */
  publish_notice?: PublishNoticeView | null;
  /** CGP-ART-R-013: per shown version, sessions opened and finished in the last 7 days against the 7 before. */
  stats?: Record<string, VersionStats>;
}

/** The form's first values. `source`: whose words the hypothesis is; "studio" is a ready sentence nobody of the class wrote. */
export interface PublishStart {
  source: "test" | "hypothesis" | "brief" | "studio";
  /** One of the project's hypotheses, or "" with the text in `hypothesis`. */
  hypothesis_id: string;
  hypothesis: string;
  question: string;
  method: string;
  /** One criterion on each line. */
  criteria: string;
}

/** CGP-ART-R-011: what the panel says when the sharing state could not be read. */
export const SHARING_UNKNOWN = "공유 상태를 확인하지 못했어요";

/** What the student fills in to start a test (CR-39 fields the student owns). */
export interface PublishForm {
  /** `PublishView.target.key` of the panel this form was filled in; another page, task or folder by now refuses it. */
  target?: string;
  title?: string;
  /** Curriculum week (1–6 for the v5 course); the lesson's week when the panel knows it. */
  week?: number;
  hypothesis_id?: string;
  hypothesis?: string;
  question: string;
  method: string;
  success_criteria: string[];
  channel?: string;
  /** Days until the link expires; required while no default is set (CR-19). */
  expires_in_days?: number;
  manifest?: string[];
  devices?: Array<"microphone" | "camera">;
  repeated_use?: boolean;
  /** Task and milestone names the app reports (`declarations.labels`, cr-evidence): only these are recorded. */
  labels?: string[];
  /** CGP-ART-R-012: the notice version the learner just acknowledged with 알겠어요 in this panel. */
  notice_version?: string;
}

export const EXPIRY_CHOICES = [1, 3, 7, 14] as const;
export const METHOD_CHOICES = [
  { id: "task_test", label: "과제 해 보기" },
  { id: "interview", label: "인터뷰" },
  { id: "observation", label: "지켜보기" },
] as const;
