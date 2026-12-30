import { RecipientMemory } from './RecipientMemory';
import { contentBytes, OUTBOUND_EXCLUDED } from "../../src/outboundConsent";
import { useEffect, useRef, useState } from "react";
import { DECISION_REASON_MAX, DECISIONS, HELP_DURATIONS, REASON_TEXT, type HelpAudit, type HelpCard, type HelpDraft, type HelpView } from "../../src/classroomHelp";
import { IntentChip } from "./StatusChip";
import { helpChip } from "./statusChipLogic";

/**
 * #751 native help — the learner asks the instructor of THIS class for help, from the coach rail (SX-05/06), closed by
 * default, no Primary (SX-04), no modal: the learner's work stays the centre of the screen (AT-39).
 *
 *   - The recipient is shown, never typed. The learner writes their own question and may add ONE turn they pick. Nothing is
 *     attached by default and consent is never pre-ticked (DES-09).
 *   - The preview shows exactly what the Service will store, to whom, until when, and how to withdraw — then consent + send.
 *   - Instructor feedback is drawn here as text only. It is not put into the chat, the input or the model's context.
 *   - "강사 답변 도착" is not "해결": only the learner's own "해결됐어요" resolves. A failed read says so; it never shows zero.
 * Every message to the host names the key (learner in class) this view was drawn under; the host ignores a stale one.
 */
type Post = (msg: any) => void;
const time = (ms: number | null) => { if (!ms) return ""; try { return new Date(ms).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" }); } catch { return ""; } };
const DURATION_LABEL: Record<number, string> = { 30: "30분", 60: "1시간", 120: "2시간" };

const when = (sec: number) => { try { return new Date(sec * 1000).toLocaleString("ko-KR"); } catch { return ""; } };
// #5294 — the web sharing page's outbound list for a decision: what leaves, in its labels and sizes.
const DECISION_OUTBOUND_LABEL: Record<string, string> = { expected_revision: "피드백 버전", decision: "내 결정", reason: "이유" };

/**
 * #5294 — the learner's decision on a person's feedback (#1013 AE-43), moved from the web sharing page. Optional, nothing
 * pre-selected. "결정 남기기" first shows what leaves and to whom; only "확인하고 보내기" sends it. The typed reason stays here
 * until the Service shows the decision on the card.
 */
function DecisionBox(props: { card: HelpCard; k: string; post: Post }) {
  const c = props.card, own = c.decision;
  const [pick, setPick] = useState(""), [reason, setReason] = useState(""), [checking, setChecking] = useState(false), [hint, setHint] = useState("");
  const name = "hp-help-decision-" + c.id;
  const body = { expected_revision: c.revision, decision: pick, reason };
  return (
    <div className="hp-help-decision" data-help-decision={c.id}>
      {own && <p className="hp-inbox-body" data-help-decision-own={own.decision}>내 결정: {DECISIONS[own.decision] ?? own.decision} — {own.reason}{own.answers_current_feedback ? "" : " (이전 피드백에 대한 결정)"}</p>}
      {c.can_decide && !checking && <fieldset className="hp-help-decision-form" data-help-decision-form="">
        <legend className="hp-inbox-meta">이 피드백에 대한 내 결정 (선택)</legend>
        {Object.entries(DECISIONS).map(([v, t]) => <label key={v} className="hp-help-consent"><input type="radio" name={name} value={v} data-help-decision-choice={v} checked={pick === v} onChange={() => { setPick(v); setHint(""); }} /> {t}</label>)}
        <label className="hp-help-label">이유
          <textarea data-help-decision-reason="" rows={2} maxLength={DECISION_REASON_MAX} value={reason} onChange={(ev) => { setReason(ev.target.value); setHint(""); }} />
        </label>
        <p className="hp-inbox-meta">남기지 않아도 됩니다. 남긴 결정은 강사에게 보이고, 공유를 철회하거나 만료되면 함께 지워집니다.</p>
        <button type="button" className="hp-cta-quiet" data-help-decision-submit="" onClick={() => { if (!pick || !reason.trim()) { setHint("결정과 이유를 함께 적어 주세요."); return; } setChecking(true); }}>결정 남기기</button>
        {hint && <p className="hp-rail-lesson-note" role="status" data-help-decision-hint="">{hint}</p>}
      </fieldset>}
      {c.can_decide && checking && <section className="hp-help-preview" data-help-decision-outbound="" aria-label="보내기 전에 확인해 주세요">
        <p className="hp-inbox-meta">보내기 전에 확인해 주세요</p>
        <p className="hp-inbox-meta">받는 사람: 강사 <strong data-help-decision-recipient="">{c.recipient_id}</strong></p>
        {Object.entries(body).map(([k, v]) => <p key={k} className="hp-inbox-meta" data-help-decision-size={k}>{DECISION_OUTBOUND_LABEL[k]} · {contentBytes(typeof v === "string" ? v : JSON.stringify(v)).toLocaleString("ko-KR")} 바이트</p>)}
        <RecipientMemory className="hp-inbox-body" />
        <p className="hp-outbound-excluded" data-help-decision-excluded="">{OUTBOUND_EXCLUDED}</p>
        <div className="hp-help-actions">
          <button type="button" className="hp-cta-quiet" data-help-decision-cancel="" onClick={() => setChecking(false)}>취소</button>
          <button type="button" className="hp-cta-quiet" data-help-decision-send="" onClick={() => { setChecking(false); props.post({ type: "helpDecide", key: props.k, id: c.id, revision: c.revision, decision: pick, reason }); }}>확인하고 보내기</button>
        </div>
      </section>}
    </div>
  );
}

/** #5294 — "공유를 철회하고 삭제할까요?" inside the card, not a browser dialog: 취소 is focused first and nothing leaves until 확인. */
function WithdrawConfirm(props: { onCancel: () => void; onConfirm: () => void }) {
  const cancel = useRef<HTMLButtonElement | null>(null);
  useEffect(() => { cancel.current?.focus?.(); }, []);
  return (
    <div className="hp-help-preview" role="group" aria-label="공유를 철회하고 삭제할까요?" data-help-withdraw-confirm="">
      <p className="hp-inbox-meta"><strong>공유를 철회하고 삭제할까요?</strong></p>
      <p className="hp-inbox-meta">강사 쪽 공유 기록도 삭제되며 되돌릴 수 없습니다.</p>
      <div className="hp-help-actions">
        <button type="button" className="hp-cta-quiet" ref={cancel} data-help-withdraw-cancel="" onClick={props.onCancel}>취소</button>
        <button type="button" className="hp-cta-quiet" data-help-withdraw-ok="" onClick={props.onConfirm}>확인</button>
      </div>
    </div>
  );
}

function Card(props: { card: HelpCard; k: string; post: Post; history?: boolean; audit?: HelpAudit | null }) {
  const c = props.card;
  const [confirming, setConfirming] = useState(false), withdrawBtn = useRef<HTMLButtonElement | null>(null);
  const audit = props.audit?.id === c.id ? props.audit : null;
  return (
    <li className="hp-inbox-card hp-help-card" data-help-share={c.id} data-help-status={c.status} data-help-revision={c.revision}>
      <p className="hp-inbox-meta"><IntentChip chip={helpChip(c.status, c.label)} status={c.status} className="hp-help-status" /> · 보낸 시각 {time(c.created_at * 1000)} · {time(c.expires_at * 1000)}까지 공유</p>
      <details><summary>보낸 내용</summary>
        {c.content.map((f) => <div key={f.field}><p className="hp-inbox-meta">{f.label}</p><p className="hp-inbox-body" data-help-sent={f.field}>{f.text}</p></div>)}
      </details>
      {(c.feedback || c.next_action) && <div className="hp-help-feedback" data-help-feedback="">
        <p className="hp-inbox-meta">강사 피드백 (대화나 AI에게 자동으로 넘어가지 않습니다)</p>
        {c.feedback && <p className="hp-inbox-body" data-help-feedback-text="">{c.feedback}</p>}
        {c.next_action && <><p className="hp-inbox-meta">다음에 해 볼 것</p><p className="hp-inbox-body" data-help-next="">{c.next_action}</p></>}
      </div>}
      {!props.history && c.decision_offered && (c.decision || c.can_decide) && <DecisionBox card={c} k={props.k} post={props.post} />}
      <div className="hp-help-actions">
        {c.can_confirm && !props.history && <button type="button" className="hp-cta-quiet" data-help-confirm="" onClick={() => props.post({ type: "helpConfirm", key: props.k, id: c.id, revision: c.revision })}>해결됐어요</button>}
        {!props.history && <button type="button" className="hp-cta-quiet" data-help-audit="" onClick={() => props.post({ type: "helpAudit", key: props.k, id: c.id })}>누가 열람했는지 확인</button>}
        <button type="button" className="hp-cta-quiet" ref={withdrawBtn} data-help-withdraw="" disabled={confirming} onClick={() => setConfirming(true)}>공유 철회</button>
      </div>
      {audit && <p className="hp-inbox-body" data-help-audit-result="">{audit.entries.length ? audit.entries.map((a) => a.actor_id + " · " + when(a.at)).join("\n") : "열람 기록이 없습니다."}</p>}
      {confirming && <WithdrawConfirm onCancel={() => { setConfirming(false); setTimeout(() => withdrawBtn.current?.focus?.(), 0); }} onConfirm={() => { setConfirming(false); props.post({ type: "helpWithdraw", key: props.k, id: c.id }); }} />}
      {c.can_confirm && !props.history && <p className="hp-inbox-meta">아직 안 풀렸다면 누르지 않아도 됩니다. 강사는 내가 확인하기 전까지 해결로 보지 않습니다.</p>}
    </li>
  );
}

/** CGP-ART-D-008 — append one line to the learner's question unless it is already there. Pure; nothing is sent. */
export function withPrefill(question: string, line: string): string {
  if (!line || question.includes(line)) return question;
  return question.trim() ? `${question.replace(/\s+$/, "")}\n${line}` : line;
}

export function HelpRequest(props: { view: HelpView | null; post: Post; prefill?: { text: string; nonce: number } | null; onPrefillUsed?: () => void; /** A children's class (the served `minor_cohort`). */ child?: boolean }) {
  const v = props.view, key = v?.draft_key ?? null;
  const [draft, setDraft] = useState<HelpDraft | null>(null), [consent, setConsent] = useState(false), [open, setOpen] = useState(false);
  const drawnFor = useRef<string | null>(null), saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const panel = useRef<HTMLDetailsElement | null>(null), prefilled = useRef<number | null>(null);
  // The local draft is (re)loaded only when the view is for another learner-in-class; typing is never overwritten by a refresh.
  useEffect(() => { if (!v) return; if (drawnFor.current !== key) { drawnFor.current = key; setDraft(v.draft); setConsent(false); } }, [v, key]);
  // A preview being made, sent or dropped is the host's decision about the draft (a sent question is cleared there): take it.
  // The form is hidden while a preview is open, so no typing can be lost here.
  const envSig = v?.envelope ? v.envelope.request_id + ":" + v.envelope.state : "";
  useEffect(() => { setConsent(false); if (v) setDraft(v.draft); }, [envSig]);
  // While open, read again now and then (the instructor's answer arrives without the learner doing anything).
  useEffect(() => { if (!open || props.child) return; props.post({ type: "helpRequest" }); const t = setInterval(() => { if (document.visibilityState !== "hidden") props.post({ type: "helpRequest" }); }, 15000); const stop = () => clearInterval(t); return stop; }, [open, props.child]);
  useEffect(() => () => { if (saveTimer.current) clearTimeout(saveTimer.current); }, []);
  const edit = (next: HelpDraft) => { setDraft(next); if (!key) return; if (saveTimer.current) clearTimeout(saveTimer.current); saveTimer.current = setTimeout(() => props.post({ type: "helpDraft", key, draft: { question: next.question, turnId: next.turnId, duration: next.duration } }), 400); };
  // CGP-ART-D-008 — "선생님께 알리기" on a blocked link: the host goes into the learner's own draft and the panel opens on it.
  // Only into an editable draft (no preview open); the learner still edits, previews and consents before anything leaves.
  useEffect(() => {
    const p = props.prefill; if (!p || prefilled.current === p.nonce || !v || !key || v.envelope) return;
    prefilled.current = p.nonce;
    const d = draft ?? v.draft; edit({ ...d, question: withPrefill(d.question, p.text) });
    if (panel.current) { panel.current.open = true; panel.current.scrollIntoView?.({ block: "nearest" }); }
    props.onPrefillUsed?.(); // consumed once: a remount must not bring a deleted line back
  }, [props.prefill?.nonce, key, !!v?.envelope]);
  if (!v) return null;
  // Known from the seat's own profile, before any class connection: nothing can be sent here, whatever the host could read.
  if (props.child) return (
    <details ref={panel} className="hp-inbox hp-rail-lesson hp-help" data-help-availability="unavailable">
      <summary>강사에게 도움 요청</summary>
      <p className="hp-rail-lesson-note" data-help-unavailable="child_class">{REASON_TEXT.child_class}</p>
    </details>
  );
  // #5484 — a rehearsal seat: the sentence only, no form, no class requests (nothing is read from the Service there).
  if (v.availability.state === "unavailable" && v.availability.reason === "rehearsal") return (
    <details ref={panel} className="hp-inbox hp-rail-lesson hp-help" data-help-availability="unavailable">
      <summary>강사에게 도움 요청</summary>
      <p className="hp-rail-lesson-note" data-help-unavailable="rehearsal">{REASON_TEXT.rehearsal}</p>
    </details>
  );
  const a = v.availability, answered = v.current.filter((c) => c.status === "answered").length, e = v.envelope, d = draft ?? v.draft;
  const summary = `강사에게 도움 요청${answered ? ` · 강사 답변 ${answered}개 도착` : ""}${e && e.state !== "prepared" ? " · 보냈는지 확인 필요" : ""}`;
  return (
    <details ref={panel} className="hp-inbox hp-rail-lesson hp-help" data-help-key={key ?? ""} data-help-availability={a.state} onToggle={(ev) => setOpen((ev.currentTarget as HTMLDetailsElement).open)}>
      <summary>{summary}</summary>
      <p className="hp-rail-lesson-note">내 과제·대화·파일은 그대로입니다. 보내기 전에 받는 강사와 보낼 내용을 먼저 보여 드립니다.</p>
      {a.state === "unavailable" && <p className="hp-rail-lesson-note" data-help-unavailable={a.reason}>{REASON_TEXT[a.reason] ?? "지금은 앱에서 도움 요청을 보낼 수 없습니다. 강사에게 직접 알려 주세요."}</p>}
      {a.state === "unknown" && <p className="hp-rail-lesson-note" data-help-unknown="">받는 강사를 지금 확인할 수 없습니다(서버 응답 없음). 쓰던 질문은 이 기기에 남아 있고, 연결되면 다시 확인합니다.</p>}
      {a.state === "ready" && <p className="hp-inbox-meta" data-help-recipient={a.assignment.recipient_id}>받는 강사: {a.assignment.recipient_id} · 이번 수업에서 내 자리({a.assignment.seat_id})를 연결한 강사</p>}

      {/* This class's requests come first: an instructor's answer is what the learner opens the panel for, and the panel is a
          short scroll box (45vh) — below the form it was off screen (Mac H5, 2026-09-22). */}
      {key && v.refresh.state !== "never" && v.current.length > 0 && <>
        <p className="hp-inbox-meta">이번 수업에서 보낸 도움 요청 {v.current.length}개</p>
        <ul className="hp-inbox-list" data-help-current="">{v.current.map((c) => <Card key={c.id} card={c} k={key} post={props.post} audit={v.audit} />)}</ul>
      </>}
      {key && v.refresh.state !== "never" && v.current.length === 0 && <p className="hp-inbox-meta" data-help-current="">이번 수업에서 보낸 도움 요청 0개</p>}

      {key && !e && a.state !== "unavailable" && d && <div className="hp-help-form">
        <label className="hp-help-label">무엇이 막혔나요? (내가 직접 쓰는 질문)
          <textarea data-help-question="" rows={3} maxLength={8000} value={d.question} onChange={(ev) => edit({ ...d, question: ev.target.value })} placeholder="예: 예약 버튼을 눌러도 아무 일도 안 일어나요" />
        </label>
        <label className="hp-help-label">함께 보낼 대화 (선택)
          <select data-help-turn="" value={d.turnId ?? ""} onChange={(ev) => edit({ ...d, turnId: ev.target.value || null })}>
            <option value="">대화는 보내지 않음</option>
            {v.turns.map((t) => <option key={t.id} value={t.id}>{time(t.at)} · {t.text}</option>)}
          </select>
        </label>
        <label className="hp-help-label">강사가 볼 수 있는 기간
          <select data-help-duration="" value={d.duration} onChange={(ev) => edit({ ...d, duration: Number(ev.target.value) })}>
            {HELP_DURATIONS.map((m) => <option key={m} value={m}>{DURATION_LABEL[m]}</option>)}
          </select>
        </label>
        <button type="button" className="hp-cta-quiet" data-help-preview="" disabled={a.state !== "ready" || (!d.question.trim() && !d.turnId)} onClick={() => props.post({ type: "helpPreview", key, draft: { question: d.question, turnId: d.turnId, duration: d.duration } })}>보낼 내용 미리 보기</button>
      </div>}

      {key && e && e.state === "prepared" && <section className="hp-help-preview" data-help-envelope={e.request_id} aria-label="보내기 전 확인">
        <p className="hp-inbox-meta">받는 강사: <strong data-help-preview-recipient="">{e.recipient_id}</strong> · 이번 수업 · 내 자리 {e.seat_id}</p>
        <p className="hp-inbox-meta">아래 내용이 이 글자 그대로 저장됩니다. 비밀번호·키처럼 보이는 글자는 저장할 때 가려집니다.</p>
        {Object.entries(e.content).map(([field, text]) => <div key={field}><p className="hp-inbox-meta" data-help-preview-size={field}>{({ question: "내가 쓴 질문", prompt: "내가 AI에게 보낸 말", response: "AI의 답" } as Record<string, string>)[field] ?? field} · {contentBytes(String(text)).toLocaleString("ko-KR")} 바이트</p><p className="hp-inbox-body" data-help-preview-field={field}>{text}</p></div>)}
        <RecipientMemory className="hp-inbox-body" />
        <p className="hp-outbound-excluded" data-help-preview-excluded="">{OUTBOUND_EXCLUDED}</p>
        {e.truncated.length > 0 && <p className="hp-inbox-meta">길어서 앞부분 8,000자만 보냅니다.</p>}
        <p className="hp-inbox-meta" data-help-preview-expiry="" data-help-preview-end={e.consent_expires_at}>강사는 {time(e.consent_expires_at * 1000)}까지 볼 수 있습니다(수업 참여 기간이 먼저 끝나면 그때까지). 기간이 지나면 강사도 나도 더 열 수 없습니다.</p>
        <p className="hp-inbox-meta">보낸 뒤에도 여기의 ‘공유 철회’로 언제든 거둘 수 있고, 철회하면 강사는 더 열 수 없습니다. 강사가 이미 읽은 것은 되돌릴 수 없습니다.</p>
        <label className="hp-help-consent"><input type="checkbox" data-help-consent="" checked={consent} onChange={(ev) => setConsent(ev.target.checked)} /> 위 내용을 이 강사에게 보내는 데 동의합니다</label>
        <div className="hp-help-actions">
          <button type="button" className="hp-cta-quiet" data-help-send="" disabled={!consent} onClick={() => props.post({ type: "helpSend", key, requestId: e.request_id, consent })}>동의하고 보내기</button>
          <button type="button" className="hp-cta-quiet" data-help-cancel="" onClick={() => props.post({ type: "helpCancel", key, requestId: e.request_id })}>보내지 않기</button>
        </div>
      </section>}
      {key && e && e.state !== "prepared" && <section className="hp-help-preview" data-help-pending={e.request_id}>
        <p className="hp-inbox-meta">보낸 요청이 서버에 저장됐는지 아직 확인하지 못했습니다. 같은 요청으로 다시 확인하므로 두 번 보내지지 않습니다.</p>
        <div className="hp-help-actions">
          <button type="button" className="hp-cta-quiet" data-help-retry="" onClick={() => props.post({ type: "helpRetry", key })}>다시 확인</button>
          <button type="button" className="hp-cta-quiet" data-help-discard="" onClick={() => props.post({ type: "helpDiscard", key, requestId: e.request_id })}>보내지 않기(지우기)</button>
        </div>
      </section>}

      {v.note && <p className="hp-rail-lesson-note" role="status" data-help-note="">{v.note}</p>}
      {key && v.refresh.state === "failed" && <p className="hp-rail-lesson-note" data-help-stale="">지금 상태를 확인할 수 없습니다. 아래는 {time(v.refresh.at)}에 확인한 내용입니다.</p>}
      {key && v.refresh.state === "never" && a.state !== "unavailable" && <p className="hp-rail-lesson-note" data-help-stale="">보낸 요청 목록을 아직 확인하지 못했습니다.</p>}
      {key && v.refresh.state !== "never" && <>
        {v.history.length > 0 && <details data-help-history=""><summary>이전 수업에서 공유한 것 {v.history.length}개 (철회만 할 수 있음)</summary>
          <ul className="hp-inbox-list">{v.history.map((c) => <Card key={c.id} card={c} k={key} post={props.post} history />)}</ul>
        </details>}
      </>}
    </details>
  );
}
