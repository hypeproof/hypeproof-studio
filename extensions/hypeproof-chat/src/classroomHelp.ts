// #751 native voluntary help — every decision of the Studio help loop, without `vscode` (driven under plain Node by
// test/classroom-help.smoke.mjs). The host adapter (classroomHelpHost.ts) only reads/writes storage and the network.
//
// Contract (docs/requirements/classroom-admin.md ADM-03/05 and the native help section; AT-47):
//   - The recipient is never typed or chosen by the learner. It is what the Service derives for this learner's live class
//     connection (GET /v1/classroom/help-recipient), and the Service re-checks it when the request arrives.
//   - Nothing leaves before the learner has seen the exact content, the recipient, the expiry and how to withdraw, and has
//     ticked consent (never pre-ticked). The learner's own question can be sent alone; no conversation is attached unless
//     the learner picked that turn.
//   - A draft belongs to one learner in one class (cohort, profile, learner, class run). A prepared request additionally
//     belongs to the class connection it was previewed under. Another learner, class or connection never sees or sends it.
//   - The end time shown in the preview is the Service's, signed for this learner, class, connection, instructor and request id
//     (GET help-recipient?request_id&duration_minutes). The POST carries it back and the Service stores exactly that end (or
//     earlier, if the learning token ends first) — never "duration counted from whenever the POST arrived".
//   - "Sent" means the Service stored it. A lost answer is `unknown`, retried with the same id and the same envelope only.
//   - answered ≠ resolved: only the learner's explicit confirmation resolves. A failed read is `unknown`, not "no requests".

export const HELP_DURATIONS = [30, 60, 120] as const;
export const FIELD_MAX = 8000;
/** A learner's draft or prepared request that was not touched for this long is dropped from this device. */
export const LOCAL_RETENTION_MS = 24 * 3_600_000;

export interface HelpBinding { u: string; c: string; p: string; run: string; grant: string; seat: string }
/** The Service's signed end time for one request id + duration (help-recipient with request_id & duration_minutes). */
export interface HelpConsent { request_id: string; duration_minutes: number; expires_at: number; proof: string }
export interface Assignment { recipient_id: string; class_run_id: string; seat_id: string; grant_id: string; class_ends_at: string; expires_cap: number; consent?: HelpConsent }
export type Availability = { state: "ready"; assignment: Assignment } | { state: "unavailable"; reason: string } | { state: "unknown" };
export interface HelpDraft { question: string; turnId: string | null; duration: number; updated_at: number }
export interface HelpEnvelope {
  request_id: string; draft_key: string; send_key: string; recipient_id: string; class_run_id: string; grant_id: string; seat_id: string;
  duration_minutes: number; content: Record<string, string>; prepared_at: number; class_ends_at: string;
  /** The end the learner consents to (Service-issued, seconds) and the Service's signature over it. */
  consent_expires_at: number; consent_proof: string;
  /** prepared = previewed, not consented · sending = consented, the POST left (or may have) · unknown = its answer was lost */
  state: "prepared" | "sending" | "unknown";
  truncated: string[];
}
export interface HelpStore { drafts: Record<string, HelpDraft>; envelopes: Record<string, HelpEnvelope> }
/** #1013 — the learner's own answer to a person's feedback, as the Service shows it on the share. */
export interface LearnerDecision { decision: string; reason: string; created_at?: number; answers_current_feedback: boolean }
/** `response` is present (null or an answer) only where the Service runs the feedback loop; absent means not offered. */
export interface ShareRecord { id: string; session_id: string; status: string; revision: number; recipient_id: string; created_at: number; expires_at: number; content: Record<string, string>; feedback: string; next_action: string; response?: LearnerDecision | null }
export interface HelpCard {
  id: string; status: string; label: string; revision: number; recipient_id: string; created_at: number; expires_at: number; content: Array<{ field: string; label: string; text: string }>; feedback: string; next_action: string; can_confirm: boolean;
  /** #5294 — the learner's decision on the feedback: offered by the Service, the answer already left, and whether a new one may be written. */
  decision_offered: boolean; decision: LearnerDecision | null; can_decide: boolean;
}
/** #5294 — "누가 열람했는지 확인" for one share, drawn only for the learner-in-connection who asked. */
export interface HelpAudit { id: string; entries: Array<{ actor_id: string; action: string; at: number }> }
export interface HelpTurn { id: string; text: string; at: number }
export interface HelpView {
  generation: number; draft_key: string | null; availability: Availability; seat: string | null;
  draft: HelpDraft; turns: HelpTurn[]; envelope: HelpEnvelope | null;
  current: HelpCard[]; history: HelpCard[]; refresh: { state: "ok" | "failed" | "never"; at: number | null }; note: string | null;
  audit?: HelpAudit | null;
}

export const draftKey = (b: Pick<HelpBinding, "c" | "p" | "u" | "run">) => [b.c, b.p, b.u, b.run].join("|");
export const sendKey = (b: HelpBinding) => draftKey(b) + "|" + b.grant;
export const emptyStore = (): HelpStore => ({ drafts: {}, envelopes: {} });
export const emptyDraft = (): HelpDraft => ({ question: "", turnId: null, duration: HELP_DURATIONS[0], updated_at: 0 });

/** Who the learning token says this is (u/c/p). Unverified on purpose: only used to pick this learner's own local drafts. */
export function tokenLearner(token: string): { u?: string; c?: string; p?: string } {
  try {
    const b64 = (token.split(".")[0] ?? "").replace(/-/g, "+").replace(/_/g, "/"), bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
    const p = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (ch) => ch.charCodeAt(0))));
    return { ...(typeof p.u === "string" ? { u: p.u } : {}), ...(typeof p.c === "string" ? { c: p.c } : {}), ...(typeof p.p === "string" ? { p: p.p } : {}) };
  } catch { return {}; }
}
/** The learner of the token AND the learner of the live class connection must be the same person, or there is no binding. */
export function bindingOf(token: string, conn: { grant_id: string; class_run_id: string; seat_id: string; student?: { u: string; c: string; p: string } } | null): HelpBinding | null {
  const t = tokenLearner(token);
  if (!conn?.student || !t.u || !t.c || !t.p) return null;
  if (t.u !== conn.student.u || t.c !== conn.student.c || t.p !== conn.student.p) return null;
  return { u: t.u, c: t.c, p: t.p, run: conn.class_run_id, grant: conn.grant_id, seat: conn.seat_id };
}

export const FIELD_LABEL: Record<string, string> = { question: "내가 쓴 질문", prompt: "내가 AI에게 보낸 말", response: "AI의 답", tool_summary: "도구 실행 요약", artifact_url: "결과물 주소", verification: "내가 확인한 것" };
export const STATUS_LABEL: Record<string, string> = { received: "보냄 · 강사가 아직 열어 보지 않음", reviewing: "강사가 보는 중", answered: "강사 답변 도착 · 내 확인 전", resolved: "해결됐다고 내가 확인함" };

const clamp = (text: string, field: string, cut: string[]) => { if (text.length <= FIELD_MAX) return text; cut.push(field); return text.slice(0, FIELD_MAX); };
/**
 * Exactly what would be stored. The question is the learner's own words; a turn is the learner's message and the AI answer
 * that followed it, and only when the learner picked that turn. Empty fields are omitted (the Service stores omitted as "").
 */
export function buildContent(question: string, turn: { prompt: string; response: string } | null): { content: Record<string, string>; truncated: string[] } {
  const cut: string[] = [], content: Record<string, string> = {};
  const q = question.trim(); if (q) content.question = clamp(q, "question", cut);
  if (turn) { if (turn.prompt.trim()) content.prompt = clamp(turn.prompt, "prompt", cut); if (turn.response.trim()) content.response = clamp(turn.response, "response", cut); }
  return { content, truncated: cut };
}

/** The learner's messages since the class started, newest first — the only turns offered for sharing. */
export function turnsOf(history: Array<{ id: string; role: string; content: string; createdAt: number }>, since: number, max = 12): HelpTurn[] {
  return history.filter((m) => m.role === "user" && m.createdAt >= since && m.content.trim()).slice(-max).reverse().map((m) => ({ id: m.id, at: m.createdAt, text: m.content.trim().slice(0, 140) }));
}
/** A picked turn = that learner message + the assistant text that answered it (up to the next learner message). Tool lines are not included. */
export function turnContent(history: Array<{ id: string; role: string; content: string; createdAt: number }>, turnId: string, since: number): { prompt: string; response: string } | null {
  const i = history.findIndex((m) => m.id === turnId && m.role === "user" && m.createdAt >= since); if (i < 0) return null;
  const answer: string[] = []; for (let j = i + 1; j < history.length && history[j].role !== "user"; j++) if (history[j].role === "assistant" && history[j].content.trim()) answer.push(history[j].content);
  return { prompt: history[i].content, response: answer.join("\n\n") };
}

/**
 * From when a chat message may be offered for sharing. The chat history of a workspace is kept per class, not per learner,
 * so a message from before THIS window's class connection cannot be attributed to the learner who is here now (a shared
 * PC). Without a known connection time nothing is offered — the learner can still write their own question.
 */
export function turnsSince(conn: { connected_at?: number; run?: { starts_at: number } } | null): number {
  return conn?.connected_at ? Math.max(conn.connected_at, conn.run?.starts_at ?? 0) : Number.POSITIVE_INFINITY;
}

export const helpDuration = (d: unknown): number => (HELP_DURATIONS.includes(d as 30) ? (d as number) : HELP_DURATIONS[0]);

/** null when the Service did not sign an end time for exactly this request id and duration: there is nothing to consent to. */
export function makeEnvelope(o: { binding: HelpBinding; assignment: Assignment; draft: HelpDraft; content: Record<string, string>; truncated: string[]; now: number; id: string }): HelpEnvelope | null {
  const a = o.assignment, d = helpDuration(o.draft.duration), k = a.consent;
  if (!k || k.request_id !== o.id || k.duration_minutes !== d || !Number.isInteger(k.expires_at) || typeof k.proof !== "string") return null;
  return { request_id: o.id, draft_key: draftKey(o.binding), send_key: sendKey(o.binding), recipient_id: a.recipient_id, class_run_id: a.class_run_id, grant_id: a.grant_id, seat_id: a.seat_id, duration_minutes: d, content: o.content, truncated: o.truncated, prepared_at: o.now, consent_expires_at: k.expires_at, consent_proof: k.proof, class_ends_at: a.class_ends_at, state: "prepared" };
}
/** The body sent. It names its class and connection so the Service refuses it (before writing) if either changed, and carries
 * the signed end time back so the Service stores what the learner saw. */
export const requestBody = (e: HelpEnvelope) => ({ id: e.request_id, recipient_id: e.recipient_id, kind: "help", consent: true, duration_minutes: e.duration_minutes, class_run_id: e.class_run_id, grant_id: e.grant_id, content: e.content, consent_envelope: { expires_at: e.consent_expires_at, proof: e.consent_proof } });

/**
 * May this envelope be sent from here, now? Local checks only — the Service decides again. The assignment is the one read
 * last; a different recipient, class or connection means the learner consented to something else.
 */
export function sendable(e: HelpEnvelope, binding: HelpBinding | null, assignment: Assignment | null, now: number): "ok" | "identity_changed" | "class_changed" | "recipient_changed" | "connection_changed" | "stale" {
  if (!binding || sendKey(binding) !== e.send_key) return binding && draftKey(binding) === e.draft_key ? "connection_changed" : "identity_changed";
  // An envelope stored before the Service signed end times (no proof) has nothing sendable in it: preview again.
  if (!e.consent_proof || !Number.isInteger(e.consent_expires_at) || now >= e.consent_expires_at * 1000) return "stale";
  if (!assignment) return "ok";
  if (assignment.class_run_id !== e.class_run_id) return "class_changed";
  if (assignment.grant_id !== e.grant_id) return "connection_changed";
  if (assignment.recipient_id !== e.recipient_id) return "recipient_changed";
  return "ok";
}

/** What an answer to the POST means. `stored` is the only outcome that says the request exists. */
export function classifyPost(status: number, reason?: string): "stored" | "unknown" | "changed" | "conflict" | "expired" | "too_large" | "refused" {
  if (status === 200 || status === 201) return "stored";
  if (status === 413) return "too_large";
  if (status === 409 && reason === "consent_expired") return "expired";
  if (status === 0 || status >= 500 || status === 429) return "unknown";
  if (status === 409 && (reason === "class_changed" || reason === "connection_changed" || reason === "recipient_not_assigned")) return "changed";
  if (status === 409) return "conflict";
  if (status === 403 && ["not_connected", "no_instructor", "instructor_revoked", "no_active_class", "ops_disabled"].includes(reason ?? "")) return "changed";
  return "refused";
}

export function cardOf(s: ShareRecord): HelpCard {
  const content = Object.keys(FIELD_LABEL).filter((k) => typeof s.content?.[k] === "string" && s.content[k].trim()).map((k) => ({ field: k, label: FIELD_LABEL[k], text: s.content[k] }));
  const offered = !!s && typeof s === "object" && "response" in s, decision = offered ? decisionOf(s.response) : null;
  return {
    id: s.id, status: s.status, label: STATUS_LABEL[s.status] ?? "상태 확인 불가", revision: s.revision, recipient_id: s.recipient_id, created_at: s.created_at, expires_at: s.expires_at, content, feedback: s.status === "answered" || s.status === "resolved" ? s.feedback : "", next_action: s.status === "answered" || s.status === "resolved" ? s.next_action : "", can_confirm: s.status === "answered",
    decision_offered: offered, decision, can_decide: offered && canDecide(s) && !(decision?.answers_current_feedback),
  };
}

// #5294 — the web sharing page's "피드백에 대한 내 결정" (#1013 AE-43), with its words. The Service accepts an answer only to a
// person's feedback that is answered or resolved with text, once per feedback text; a decision on the previous text is shown as such.
export const DECISIONS: Record<string, string> = { revise: "고치기", keep: "그대로 두기", hold: "보류" };
export const DECISION_REASON_MAX = 2000;
export const canDecide = (s: Pick<ShareRecord, "status" | "feedback">) => (s.status === "answered" || s.status === "resolved") && typeof s.feedback === "string" && s.feedback.trim() !== "";
function decisionOf(r: unknown): LearnerDecision | null {
  const x = r as Partial<LearnerDecision> | null | undefined;
  if (!x || typeof x !== "object" || typeof x.decision !== "string" || typeof x.reason !== "string") return null;
  return { decision: x.decision, reason: x.reason, ...(typeof x.created_at === "number" ? { created_at: x.created_at } : {}), answers_current_feedback: x.answers_current_feedback === true };
}
/** The body of POST shares/:id/response, or null when the learner has not picked a decision and written a reason. */
export function decisionBody(raw: { revision?: unknown; decision?: unknown; reason?: unknown }): { expected_revision: number; decision: string; reason: string } | null {
  if (!Number.isInteger(raw.revision) || typeof raw.decision !== "string" || !Object.prototype.hasOwnProperty.call(DECISIONS, raw.decision)) return null;
  if (typeof raw.reason !== "string" || !raw.reason.trim() || raw.reason.length > DECISION_REASON_MAX) return null;
  return { expected_revision: raw.revision as number, decision: raw.decision, reason: raw.reason };
}
/** The web page's refusal words, by the Service's reason, then by status. */
export const DECISION_REASON_TEXT: Record<string, string> = {
  no_human_feedback: "강사가 아직 답변을 마치지 않았습니다. 답변이 완료되면 결정을 남길 수 있습니다.",
  already_answered: "이 피드백에는 이미 결정을 남겼습니다.",
  invalid_reason: "이유를 2,000자 안에서 적어 주세요.",
  invalid_decision: "고치기·그대로 두기·보류 중 하나를 고르세요.",
  feedback_loop_unavailable: "이 서버에서는 아직 피드백에 대한 결정을 남길 수 없습니다.",
};
/** A failed call on the web sharing page, in its words: the Service's reason first, then the status (0 = never reached it). */
export function shareFailureText(status: number, reason?: string): string {
  if (reason && Object.prototype.hasOwnProperty.call(DECISION_REASON_TEXT, reason)) return DECISION_REASON_TEXT[reason];
  return status === 0 ? "서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요." : status === 401 ? "토큰을 확인하세요." : status === 403 ? "현재 수업 또는 프로필에서 공유할 수 없습니다." : status === 409 ? "기록이 변경됐습니다. 새로고침 후 확인하세요." : "요청에 실패했습니다. 잠시 후 다시 시도해 주세요.";
}
export function decisionOutcome(status: number, reason?: string): { saved: boolean; text: string } {
  if (status === 200 || status === 201) return { saved: true, text: "결정을 남겼습니다. 강사에게 보입니다." };
  return { saved: false, text: shareFailureText(status, reason) + " 입력 내용은 유지됩니다." };
}
/** GET shares/:id/audit, as the learner reads it. null = the answer cannot be read (shown as a failure, never as "no views"). */
export function auditOf(status: number, json: unknown): HelpAudit["entries"] | null {
  const list = status === 200 ? (json as { audit?: unknown } | null)?.audit : undefined;
  if (!Array.isArray(list)) return null;
  return list.filter((a) => a && typeof a.actor_id === "string" && typeof a.at === "number").map((a) => ({ actor_id: a.actor_id, action: typeof a.action === "string" ? a.action : "", at: a.at }));
}

/** Current class vs. earlier classes, by the class each share was stored under — never by when it was read. */
export function splitShares(all: ShareRecord[], run: string): { current: HelpCard[]; history: HelpCard[] } {
  return { current: all.filter((s) => s.session_id === run).map(cardOf), history: all.filter((s) => s.session_id !== run).map(cardOf) };
}

/** Drafts and prepared requests the device no longer needs. The current learner's own entries are kept. */
export function prune(store: HelpStore, now: number, keep: string | null): HelpStore {
  const fresh = <T extends { updated_at?: number; prepared_at?: number }>(k: string, v: T) => k === keep || (keep !== null && k.startsWith(keep + "|")) || now - (v.updated_at ?? v.prepared_at ?? 0) < LOCAL_RETENTION_MS;
  return { drafts: Object.fromEntries(Object.entries(store.drafts).filter(([k, v]) => fresh(k, v))), envelopes: Object.fromEntries(Object.entries(store.envelopes).filter(([k, v]) => fresh(k, v))) };
}

/** The webview's receiving edge: a draw numbered before the one on screen (an older learner's or an older read) is dropped. */
export const acceptHelp = (prev: HelpView | null, next: HelpView): HelpView => (prev && next.generation < prev.generation ? prev : next);

/** Normalises a draft coming from the webview. Anything unexpected becomes the empty value; the text is kept as typed. */
export function cleanDraft(d: unknown, now: number): HelpDraft {
  const x = (d ?? {}) as Partial<HelpDraft>;
  return { question: typeof x.question === "string" ? x.question.slice(0, FIELD_MAX) : "", turnId: typeof x.turnId === "string" && /^[A-Za-z0-9_.:-]{1,128}$/.test(x.turnId) ? x.turnId : null, duration: HELP_DURATIONS.includes(x.duration as 30) ? (x.duration as number) : HELP_DURATIONS[0], updated_at: now };
}

export const REASON_TEXT: Record<string, string> = {
  // A children's class: the Service refuses sharing and the class connection, so the card never names a code or a consent.
  child_class: "여기에서는 선생님께 글을 보낼 수 없어요. 막히면 손을 들고 선생님이나 가까이 있는 어른을 불러 주세요.",
  no_token: "수업 참여 확인 전입니다. 참여 코드로 들어온 뒤에 도움을 요청할 수 있습니다.",
  // #5484 — a rehearsal seat has no class connection, and the Service has no rehearsal help route yet: no code is asked for.
  rehearsal: "리허설에서는 도움 요청을 강사에게 보내지 않습니다. 실제 수업에서는 여기에서 강사에게 도움을 요청할 수 있습니다.",
  not_paired: "이 창은 아직 수업에 연결되지 않았습니다. 강사에게 받은 ‘수업 연결’ 코드로 연결하면 강사에게 도움을 요청할 수 있습니다.",
  other_learner: "이 창의 수업 연결은 다른 참여자의 것입니다. 지금 로그인한 참여자로 다시 연결해야 도움을 요청할 수 있습니다.",
  not_connected: "이번 수업에서 이 자리의 연결이 확인되지 않습니다. 강사에게 새 연결 코드를 받아 주세요.",
  no_active_class: "지금 진행 중인 수업이 없어 도움 요청을 보낼 수 없습니다.",
  instructor_revoked: "이 수업의 강사 권한이 바뀌어 지금은 보낼 수 없습니다. 강사에게 직접 알려 주세요.",
  no_instructor: "이 자리에 연결된 강사를 확인할 수 없습니다. 강사에게 직접 알려 주세요.",
  ops_disabled: "이 수업 서버에서는 앱 안 도움 요청을 쓰지 않습니다. 강사에게 직접 손을 들어 주세요.",
  sharing_unavailable: "이 수업에서는 앱에서 강사에게 내용을 보낼 수 없습니다. 강사에게 직접 손을 들어 도움을 요청하세요.",
};
