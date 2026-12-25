import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { EMPTY_HISTORY, HELP_MODE_LABELS, MATERIAL_REPORT_REASONS, MATERIAL_REPORT_REASON_WORDS, MATERIAL_TEXT, REHEARSAL_REASON_WORDS, collapseBlock, collapsedFor, collapsedStateFrom, helpChoices, historyBoundary, historyEdit, historyReset, historyUndo, stepMaterial, surfaceOf, type BlockFields, type BlockHistory, type HelpMode, type MaterialKind, type MaterialReportReason, type RenderedStep, type StepWork } from "../../src/lessonFocus";
import type { ResolvedProfile, WebviewMessage } from "../../src/protocol";
import { ChatIcon, type IconKind } from "./ChatDetails";
import { CopyFeedback } from "./CopyFeedback";
import { imeComposing } from "./imeGuard";
import { onHostMessage, patchWebviewState, readWebviewState } from "./vscode";
import { checklistSnapshot } from "./rehearsalChecklist";
import { BoxSpacingBlock, NarratedDiagramBlock, StageStepperBlock } from "./ParamBlocks";
import { boxCaption, boxEdit, boxReset, boxUndo, stageLabel, type BoxHistory, type BoxValues } from "../../src/blockParams";
import { beatLabel } from "../../src/narratedDiagram";
import "./learningBlockCard.css";

type Lesson = NonNullable<ResolvedProfile["lesson"]>;
type Step = Lesson["content"]["steps"][number];

/** CGP-LEARN-R-011 — what the report row says when the Service did not take the report. "sent" is never said for these. */
const REPORT_FAILED: Partial<Record<string, string>> = {
  not_sent: "수업 연결이 없어 보내지 못했어요. 선생님께 직접 말해 주세요.",
  capped: "오늘은 자료를 더 알릴 수 없어요. 선생님께 직접 말해 주세요.",
  unconfirmed: "선생님께 전달됐는지 아직 확인하지 못했어요. 잠시 뒤 다시 보내 보세요.",
  // The connection is fine; the Service refused this report (e.g. the lesson on this computer is not the class's lesson).
  rejected: "이 자료는 선생님께 보낼 수 없었어요. 선생님께 직접 말해 주세요.",
};

/** CGP-LEARN-D-001 — the 자료 card's 48px thumbnail icon for each block kind (the card's title is MATERIAL_TEXT's). */
const BLOCK_ICONS: Record<MaterialKind, IconKind> = {
  criterion_form: "flag", decision_form: "pencil", canvas_editor: "code", canvas_preview: "eye",
  evidence_note: "book", coach_request: "message", metric_board: "ruler",
  box_spacing: "square", stage_stepper: "menu", narrated_diagram: "image",
};

/**
 * #751 G2 — the part of the current step that CHANGES what the learner does: the help modes this step offers (applied to
 * the next question), the step's work surface, and — in an instructor's rehearsal — the report of what this panel drew.
 * Quiet controls only: the screen's one Primary stays region A's "지금 할 행동" (SX-01·SX-04).
 */
/**
 * The mission header as the learner sees it right now, read from the rendered DOM (MissionHeader.tsx) — never from the lesson
 * data. The Service compares it word for word with the candidate, so a stale or missing header cannot pass a rehearsal.
 */
function drawnMission() {
  const h = document.querySelector<HTMLElement>("header.hp-mission");
  if (!h) return undefined;
  return {
    week: h.querySelector(".hp-mission-week")?.textContent ?? null,
    sentence: h.querySelector(".hp-mission-sentence")?.textContent ?? "",
    completion: [...h.querySelectorAll(".hp-mission-completion-text")].map((e) => e.textContent ?? ""),
  };
}

/** #4463 — the sentence for a sent rehearsal result, shared by the step panel and the fixed line above the composer. */
export function rehearsalVerdictSentence(rs: { verdict?: string; reasons?: string[] }): string {
  const reasons = (rs.reasons ?? []).map((x) => REHEARSAL_REASON_WORDS[x] ?? x).join(", ");
  return rs.verdict === "passed" ? "통과 — 강사 화면에서 확정할 수 있습니다." : rs.verdict === "unsupported" ? "지원 안 됨 — " + reasons : "통과하지 못함 — " + reasons;
}

export function LessonStepPanel(props: {
  lesson: Lesson;
  step: Step;
  rehearsal: ResolvedProfile["rehearsal"] | undefined;
  work: Record<string, StepWork>;
  rehearsalState: { state: "sending" | "sent" | "error"; verdict?: string; reasons?: string[]; message?: string } | null;
  busy: boolean;
  post: (m: WebviewMessage) => void;
  /** CGP-LEARN-R-011 (c) — the seat the collapsed set belongs to (lessonFocus.ts collapseSeat). */
  seat: string;
  /**
   * CGP-LEARN-R-011 (a) — this window has a live class connection to a Service that stores material reports (the inbox
   * view says so), so a report has an instructor to reach. Otherwise the 자료 메뉴 has no report item at all.
   */
  canReport?: boolean;
}) {
  const { lesson, step, post } = props;
  const choices = helpChoices(step), surface = surfaceOf(step);
  // CGP-LEARN-R-001 — the block this step of the confirmed lesson attaches (its `ui`), named on the element that draws it.
  // Nothing else in the screen carries `data-hps-material`: a coach reply is text and can never attach one.
  const material = stepMaterial(lesson, step.id);
  const [picked, setPicked] = useState<Record<string, HelpMode>>({});
  const key = lesson.sha256 + ":" + step.id;
  const chosen = picked[key] ?? null;
  // CGP-LEARN-D-001 — the block's card is closed by default; open/closed is keyed to the lesson version and step (not stored,
  // not an evidence event).
  const [openBlocks, setOpenBlocks] = useState<Record<string, boolean>>({});
  const blockKey = JSON.stringify([lesson.course_id, lesson.version, lesson.sha256, step.id]);
  const blockOpen = !!openBlocks[blockKey];
  // CGP-LEARN-R-011 (c) / CGP-LEARN-D-011 — "접기" in the card's 자료 메뉴 puts the block away for this learner; "다시 보기" brings it
  // back as it was (open or closed). The set lives in the webview's own state, so it survives a hide/show re-mount in this
  // session; it is never posted to the host: not work, not a report, not an observation event. The menu's other item, the report
  // (R-011 (a)), is below.
  // The set is stored with its seat, and a seat sees only its own. When another learner signs in on the same window, the
  // previous learner's set is cleared from the webview state, not just hidden.
  const [stored, setStored] = useState(() => collapsedStateFrom(readWebviewState<{ lessonBlocksCollapsed: unknown }>().lessonBlocksCollapsed));
  const collapsed = collapsedFor(stored, props.seat);
  // An empty seat (a local/dev runtime, or an instructor profile without a Service seat id) is not one learner: it would be a
  // bucket every such window shares. Its set lives in memory only, and switching to it clears what another seat stored.
  const persist = (own: { seat: string; keys: string[] }) => patchWebviewState({ lessonBlocksCollapsed: own.seat ? own : null });
  useEffect(() => {
    if (stored && stored.seat === props.seat) return;
    const own = { seat: props.seat, keys: [] };
    setStored(own); persist(own);
  }, [props.seat, stored]);
  const blockCollapsed = collapsed.includes(blockKey);
  const [menuFor, setMenuFor] = useState("");
  const menuOpen = menuFor === blockKey;
  const menuButton = useRef<HTMLButtonElement>(null), menuPanel = useRef<HTMLDivElement>(null), restoreButton = useRef<HTMLButtonElement>(null);
  const focusAfter = useRef<"" | "restore" | "menu">("");
  const setBlockCollapsed = (on: boolean) => {
    const next = collapseBlock(collapsed, blockKey, on);
    const own = { seat: props.seat, keys: next };
    setStored(own); persist(own); setMenuFor("");
    // A block is put away from its open card, so 다시 보기 brings it back open (also after a re-mount, which forgets open/closed).
    if (!on) setOpenBlocks((o) => ({ ...o, [blockKey]: true }));
    focusAfter.current = on ? "restore" : "menu";
  };
  useLayoutEffect(() => {
    const f = focusAfter.current;
    if (!f) return;
    focusAfter.current = "";
    (f === "restore" ? restoreButton : menuButton).current?.focus({ preventScroll: true });
  }, [blockCollapsed]);
  useLayoutEffect(() => { if (menuOpen) menuPanel.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus({ preventScroll: true }); }, [menuOpen]);
  const closeMenu = (restoreFocus: boolean) => { setMenuFor(""); if (restoreFocus) menuButton.current?.focus({ preventScroll: true }); };
  // CGP-LEARN-R-011 (a) / D-011 — "자료가 틀린 것 같아요" opens inline in the open card (not a modal): three reason chips, no text
  // field for any seat, and 선생님께 보내기. The host builds the block identity from the served lesson and sends it on the class
  // connection; the toast "선생님께 전달했어요" appears only after the Service accepted it. Not an evidence event, no transcript.
  const [reportFor, setReportFor] = useState(""), [reportReason, setReportReason] = useState<MaterialReportReason | "">("");
  type ReportState = "sending" | "sent" | "already" | "capped" | "unconfirmed" | "rejected" | "not_sent";
  const [reportState, setReportState] = useState<{ key: string; state: ReportState } | null>(null);
  const reportOpen = !!props.canReport && reportFor === blockKey;
  const reportPanel = useRef<HTMLDivElement>(null);
  const openReport = () => { setMenuFor(""); setReportReason(""); setReportState(null); setReportFor(blockKey); };
  const closeReport = (restoreFocus: boolean) => { setReportFor(""); setReportReason(""); if (restoreFocus) menuButton.current?.focus({ preventScroll: true }); };
  useLayoutEffect(() => { if (reportOpen) reportPanel.current?.querySelector<HTMLInputElement>('input[type="radio"]')?.focus({ preventScroll: true }); }, [reportOpen]);
  useEffect(() => onHostMessage((m) => {
    if (m.type !== "materialReportResult" || m.sha256 !== lesson.sha256) return;
    const k = JSON.stringify([lesson.course_id, lesson.version, lesson.sha256, m.stepId]);
    setReportState((cur) => cur && cur.key === k && cur.state === "sending" ? { key: k, state: m.state } : cur);
    if (m.state === "sent" || m.state === "already") { setReportFor((f) => (f === k ? "" : f)); setReportReason(""); menuButton.current?.focus({ preventScroll: true }); }
  }), [lesson.course_id, lesson.version, lesson.sha256]);
  const sent = reportState?.key === blockKey && (reportState.state === "sent" || reportState.state === "already");
  useEffect(() => { if (!sent) return; const t = setTimeout(() => setReportState(null), 4000); return () => clearTimeout(t); }, [sent]);
  const sendReport = () => { if (!reportReason || reportState?.state === "sending") return; setReportState({ key: blockKey, state: "sending" }); post({ type: "materialReport", stepId: step.id, reason: reportReason }); };
  const effective = chosen ?? (choices.includes(step.help?.default as HelpMode) ? (step.help!.default as HelpMode) : null);

  // The host holds the focus for the NEXT turn; a running turn keeps what it started with.
  useEffect(() => { post({ type: "lessonFocus", stepId: step.id, helpMode: chosen }); }, [lesson.sha256, step.id, chosen]);

  // Read back what was actually drawn, per step, for a rehearsal report (never recomputed from the lesson).
  const panel = useRef<HTMLDivElement>(null), drawn = useRef<{ sha: string; steps: Record<string, RenderedStep> }>({ sha: "", steps: {} });
  useLayoutEffect(() => {
    const el = panel.current;
    if (!el) return;
    if (drawn.current.sha !== lesson.sha256) drawn.current = { sha: lesson.sha256, steps: {} };
    const radios = [...el.querySelectorAll<HTMLInputElement>('input[name="hp-help-mode"]')];
    drawn.current.steps[step.id] = { id: step.id, visited: true, help_offered: radios.map((r) => r.value), help_default: el.querySelector<HTMLElement>("[data-help-default]")?.dataset.helpDefault ?? null, surface: el.querySelector<HTMLElement>("[data-surface]")?.dataset.surface ?? "not_drawn" };
  });

  const saved = props.work[step.id];
  const [text, setText] = useState(""), [reason, setReason] = useState(""), [draftOf, setDraftOf] = useState("");
  useEffect(() => { setText(saved?.text ?? ""); setReason(saved?.reason ?? ""); setDraftOf(key); }, [key, saved?.savedAt]);
  // CGP-LEARN-R-010 — reset ("처음으로") and undo ("되돌리기") for this step's fields. Local only: nothing is posted to the host,
  // so neither saves work nor emits an observation event. The history belongs to this lesson version and step.
  const [hist, setHist] = useState<{ key: string; h: BlockHistory }>({ key: "", h: EMPTY_HISTORY });
  const history = hist.key === key ? hist.h : EMPTY_HISTORY;
  const pause = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // A Korean IME composition is one burst however long the learner pauses inside it: the pause timer is not armed while
  // composing, and the burst may end only after compositionend. Otherwise undo could land on a lone jamo ("ㅎ").
  const composing = useRef(false);
  useEffect(() => () => clearTimeout(pause.current), []);
  const armPause = () => {
    clearTimeout(pause.current);
    if (composing.current) return;
    pause.current = setTimeout(() => { if (!composing.current) setHist((x) => (x.key === key ? { key, h: historyBoundary(x.h) } : x)); }, 1000);
  };
  const ime = { onCompositionStart: () => { composing.current = true; clearTimeout(pause.current); }, onCompositionEnd: () => { composing.current = false; armPause(); } };
  const apply = (f: BlockFields) => { setText(f.text); setReason(f.reason); };
  const edit = (next: Partial<BlockFields>) => {
    setHist((x) => ({ key, h: historyEdit(x.key === key ? x.h : EMPTY_HISTORY, { text, reason }) }));
    armPause();
    apply({ text: next.text ?? text, reason: next.reason ?? reason });
  };
  const endBurst = () => setHist((x) => (x.key === key ? { key, h: historyBoundary(x.h) } : x));
  const reset = () => { const r = historyReset(history, { text, reason }); if (!r) return; clearTimeout(pause.current); setHist({ key, h: r.history }); apply(r.fields); };
  const undo = () => { const r = historyUndo(history); if (!r) return; clearTimeout(pause.current); setHist({ key, h: r.history }); apply(r.fields); };
  // CGP-LEARN-R-006 — box_spacing's values start at the pinned params (re-validated in stepMaterial) and stay local: nothing
  // is posted, so there is no save and no observation event. One drag or one run of key presses is one change for 되돌리기
  // (it ends after a 1 s pause), and 처음으로 goes back to the pinned params.
  const pinnedBox = material?.box ?? null;
  const [boxState, setBoxState] = useState<{ key: string; values: BoxValues; history: BoxHistory }>({ key: "", values: { padding: 0, border: 0, margin: 0, layout: "block" }, history: { past: [] } });
  const boxNow = pinnedBox ? (boxState.key === key ? boxState.values : pinnedBox) : null;
  const boxHistory = boxState.key === key ? boxState.history : { past: [] };
  const boxBurst = useRef<{ key: string; timer?: ReturnType<typeof setTimeout> }>({ key: "" });
  useEffect(() => () => clearTimeout(boxBurst.current.timer), []);
  const boxChange = (next: BoxValues) => {
    if (!boxNow) return;
    const inBurst = boxBurst.current.key === key;
    clearTimeout(boxBurst.current.timer);
    boxBurst.current = { key, timer: setTimeout(() => { boxBurst.current = { key: "" }; }, 1000) };
    setBoxState({ key, values: next, history: inBurst ? boxHistory : boxEdit(boxHistory, boxNow, next) });
  };
  const boxDo = (r: { history: BoxHistory; values: BoxValues } | null) => { if (!r) return; clearTimeout(boxBurst.current.timer); boxBurst.current = { key: "" }; setBoxState({ key, values: r.values, history: r.history }); };
  const boxResetUndo = pinnedBox && boxNow && (
    <div className="hp-block-history" role="group" aria-label="바꾼 것 되돌리기">
      <button type="button" className="hp-cta-quiet" data-block-reset="" disabled={!boxReset(boxHistory, boxNow, pinnedBox)} onClick={() => boxDo(boxReset(boxHistory, boxNow, pinnedBox))}>처음으로</button>
      <button type="button" className="hp-cta-quiet" data-block-undo="" disabled={!boxHistory.past.length} onClick={() => boxDo(boxUndo(boxHistory))}>되돌리기</button>
    </div>
  );
  // CGP-LEARN-R-005 — the stage the learner is on, per lesson version and step; it moves only on the learner's action.
  const [stageState, setStageState] = useState<{ key: string; index: number }>({ key: "", index: 0 });
  const stageIndex = stageState.key === key ? stageState.index : 0;
  // CGP-LEARN-R-009 — the beat the learner is on (0..2), the same way: per lesson version and step, only on their action.
  const [beatState, setBeatState] = useState<{ key: string; index: number }>({ key: "", index: 0 });
  const beatIndex = beatState.key === key ? beatState.index : 0;
  const resetUndo = (
    <div className="hp-block-history" role="group" aria-label="고친 것 되돌리기">
      <button type="button" className="hp-cta-quiet" data-block-reset="" disabled={!text && !reason} onClick={reset}>처음으로</button>
      <button type="button" className="hp-cta-quiet" data-block-undo="" disabled={!history.past.length} onClick={undo}>되돌리기</button>
    </div>
  );

  const r = props.rehearsal, rs = props.rehearsalState;
  // CGP-LEARN-R-003 — the block's live text equivalent: a title, how its controls work, and a state sentence computed from the
  // fields as they are now. The status line stays one mounted node while its words change, so the change is announced.
  const ids = useId();
  const materialText = material ? MATERIAL_TEXT[material.kind] : null;
  // Until the fields are reset for this step, the sentence describes this step's own save, never the previous step's draft.
  const fresh = draftOf === key;
  // CGP-LEARN-R-005/006 — a parametric block's caption is computed from its own values: the box from the same clamped numbers
  // the preview uses, the stepper from the stage shown (its title is the instructor's text, drawn as text).
  const stagesNow = material?.stages ?? null;
  const diagramNow = material?.diagram ?? null;
  const state = material?.kind === "box_spacing" && boxNow ? { key: "box", sentence: boxCaption(boxNow) }
    : material?.kind === "stage_stepper" && stagesNow ? { key: `stage-${stageIndex}`, sentence: `${stageLabel(stageIndex, stagesNow.length)}: ${stagesNow[stageIndex].title}` }
    : material?.kind === "narrated_diagram" && diagramNow ? { key: `beat-${beatIndex}`, sentence: `${beatLabel(beatIndex)}: ${diagramNow.beats[beatIndex].title}. ${diagramNow.beats[beatIndex].sentence}` }
    : materialText?.state({ text: fresh ? text : saved?.text ?? "", reason: fresh ? reason : saved?.reason ?? "", saved: saved ? { text: saved.text, reason: saved.reason } : undefined });
  // CGP-LEARN-D-001 — the block is a collapsible 자료 card under the current step: closed, one row with a 48px thumbnail, the
  // block's title, its live state line and 열어 보기; opening expands it in place. The help and the work surface sit in the body,
  // which stays mounted while closed (`hidden`), so the rehearsal read-back keeps its nodes.
  // CGP-LEARN-D-003 — the state line (R-003's polite region) is the block's caption: it comes after the body, so open it is
  // drawn under the work surface and read after it, as the whole sentence. It is never inside the hidden body, so a step switch
  // or a host save that lands on a closed card is still drawn and announced; closed, the card's grid lifts it into the head row
  // under the title, one line with an ellipsis.
  // CGP-LEARN-D-011 — collapsed, the card is one row: "접은 자료: <title>" and 다시 보기. The body stays mounted and hidden (the
  // rehearsal read-back keeps its nodes); the polite state line is not drawn, so a block the learner put away says nothing.
  const block = (content: ReactNode) => !material || !materialText || !state ? content : blockCollapsed ? (
    <section className="hp-material hp-block-card hp-block-collapsed" data-block-card={material.kind} data-block-collapsed="" data-hps-material={material.kind} data-hps-material-step={material.stepId} data-hps-material-version={material.version}
      aria-labelledby={ids + "t"}>
      <p id={ids + "t"} className="hp-block-collapsed-name">접은 자료: {materialText.title}</p>
      <button ref={restoreButton} type="button" className="hp-cta-quiet" data-block-restore="" aria-label={"다시 보기: " + materialText.title}
        onClick={() => setBlockCollapsed(false)}>다시 보기</button>
      <div className="hp-block-card-body" hidden>{content}</div>
    </section>
  ) : (
    <section className="hp-material hp-block-card" data-block-card={material.kind} data-block-open={blockOpen ? "" : undefined} data-block-menu={menuOpen ? "" : undefined} data-block-report={reportOpen ? "" : undefined} data-hps-material={material.kind} data-hps-material-step={material.stepId} data-hps-material-version={material.version}
      aria-labelledby={ids + "t"} aria-describedby={ids + "h"}>
      <div className="hp-block-card-head">
        <span className="hp-block-card-thumb"><ChatIcon kind={BLOCK_ICONS[material.kind]} size={20} /><span className="hp-block-card-kicker">자료</span></span>
        <h3 id={ids + "t"} className="hp-material-title hp-block-card-name">{materialText.title}</h3>
        <button type="button" className="hp-cta-quiet" aria-expanded={blockOpen} aria-controls={ids + "b"} data-block-toggle=""
          onClick={() => { setMenuFor(""); setReportFor(""); setOpenBlocks((o) => ({ ...o, [blockKey]: !blockOpen })); }}>{blockOpen ? "닫기" : "열어 보기"}</button>
        {/* CGP-LEARN-D-011 — the 자료 메뉴 is on the open card only, after 닫기. The closed card keeps DES-CGP-LEARN-01's one row (a
            fourth head column leaves the title no width in a 280px rail), and the open card gains no height (a row of its own
            pushes the caption under the mission header at 480px / 200 %). */}
        {blockOpen && <button ref={menuButton} type="button" className="hp-cta-quiet hp-block-menu-toggle" data-block-menu-toggle="" aria-label={"자료 메뉴: " + materialText.title}
          aria-haspopup="menu" aria-expanded={menuOpen} aria-controls={menuOpen ? ids + "m" : undefined}
          onClick={() => { setReportFor(""); setMenuFor(menuOpen ? "" : blockKey); }}
          onKeyDown={(e) => { if (!menuOpen && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); setMenuFor(blockKey); } }}>
          <ChatIcon kind="dots" size={20} />
        </button>}
      </div>
      {menuOpen && <div ref={menuPanel} id={ids + "m"} className="hp-block-menu" role="menu" aria-label={"자료 메뉴: " + materialText.title}
        onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null) && e.relatedTarget !== menuButton.current) setMenuFor(""); }}
        onKeyDown={(e) => {
          if (e.defaultPrevented || imeComposing(e)) return;
          if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeMenu(true); return; }
          if (e.key === "Tab") { setMenuFor(""); return; }
          if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
          const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
          if (!items.length) return;
          e.preventDefault();
          const at = items.indexOf(document.activeElement as HTMLButtonElement);
          const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : (at + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
          items[next].focus({ preventScroll: true });
        }}>
        {props.canReport && <button type="button" role="menuitem" tabIndex={-1} data-block-report-open="" onClick={openReport}>자료가 틀린 것 같아요</button>}
        <button type="button" role="menuitem" tabIndex={-1} data-block-collapse="" aria-label={"접기: " + materialText.title} onClick={() => setBlockCollapsed(true)}>접기</button>
      </div>}
      {reportOpen && <div ref={reportPanel} className="hp-block-report" role="group" aria-labelledby={ids + "r"} data-block-report-panel=""
        onKeyDown={(e) => { if (e.key === "Escape" && !imeComposing(e)) { e.preventDefault(); e.stopPropagation(); closeReport(true); } }}>
        <p id={ids + "r"} className="hp-block-report-title">어떤 점이 이상한가요?</p>
        <div className="hp-block-report-reasons" role="radiogroup" aria-labelledby={ids + "r"}>
          {MATERIAL_REPORT_REASONS.map((r) => (
            <label key={r} className="hp-block-report-reason">
              <input type="radio" name={ids + "reason"} value={r} checked={reportReason === r} data-report-reason={r} onChange={() => setReportReason(r)} />
              {MATERIAL_REPORT_REASON_WORDS[r]}
            </label>
          ))}
        </div>
        <p className="hp-block-report-note">어떤 자료인지와 고른 이유만 선생님께 가요. 대화 내용은 가지 않아요.</p>
        <div className="hp-block-report-actions">
          <button type="button" className="hp-cta-quiet" data-report-send="" disabled={!reportReason || reportState?.key === blockKey && reportState.state === "sending"} onClick={sendReport}>
            {reportState?.key === blockKey && reportState.state === "sending" ? "보내는 중…" : "선생님께 보내기"}
          </button>
          <button type="button" className="hp-cta-quiet" data-report-cancel="" onClick={() => closeReport(true)}>취소</button>
        </div>
        {reportState?.key === blockKey && REPORT_FAILED[reportState.state] && <p className="hp-block-report-failed" role="status" data-report-result={reportState.state}>{REPORT_FAILED[reportState.state]}</p>}
      </div>}
      {sent && <CopyFeedback failed={false} className="hp-block-report-sent">{reportState?.state === "already" ? "이미 선생님께 전달한 자료예요" : "선생님께 전달했어요"}</CopyFeedback>}
      <div className="hp-block-card-body" id={ids + "b"} hidden={!blockOpen}>
        <p id={ids + "h"} className="hp-material-help">{materialText.controlsHelp}</p>
        {content}
      </div>
      <p id={ids + "s"} className="hp-material-state hp-block-card-state" role="status" aria-live="polite" aria-atomic="true" data-material-state={state.key}>{state.sentence}</p>
    </section>
  );
  const describe = material ? ids + "h " + ids + "s" : undefined;
  return (
    <div ref={panel} className="hp-rail-lesson hp-step-work" data-lesson-step-panel={step.id}>
      {r && (
        <section className="hp-rehearsal" aria-label="강사 리허설">
          <p><strong>강사 리허설</strong> — 이 수업 후보(버전 {r.version})를 학생 조건으로 시험하고 있습니다. 단계마다 열어 보고 AI에게 한 번 이상 물어본 뒤 결과를 보내세요. 실제 학생 기록이 아닙니다.</p>
          <button type="button" className="hp-cta-quiet" data-rehearsal-send="" disabled={props.busy || r.judged || rs?.state === "sending" || rs?.state === "sent"}
            onClick={() => post({ type: "rehearsalSend", steps: Object.values(drawn.current.sha === lesson.sha256 ? drawn.current.steps : {}), mission: drawnMission(), checklist: checklistSnapshot() })}>
            {rs?.state === "sending" ? "보내는 중…" : "리허설 결과 보내기"}
          </button>
          {rs && rs.state !== "sending" && <p role="status" data-rehearsal-result={rs.verdict ?? rs.state}>
            {rs.state === "error" ? rs.message : rehearsalVerdictSentence(rs)}
          </p>}
        </section>
      )}
      {(lesson.content.objective || lesson.content.starter) && (
        <p className="hp-rail-lesson-meta">{lesson.content.objective ? "수업 목표: " + lesson.content.objective : ""}{lesson.content.objective && lesson.content.starter ? " · " : ""}{lesson.content.starter ? "시작 자료: " + lesson.content.starter : ""}</p>
      )}
      {choices.length > 0 && (
        <fieldset className="hp-help-modes" data-help-default={step.help?.default ?? ""}>
          <legend>이 단계의 도움 방식 · 다음 질문부터 적용</legend>
          {choices.map((m) => (
            <label key={m}>
              <input type="radio" name="hp-help-mode" value={m} checked={effective === m}
                onChange={() => setPicked((p) => ({ ...p, [key]: m }))} />
              {HELP_MODE_LABELS[m]}{m === step.help?.default ? " (수업 기본)" : ""}
            </label>
          ))}
          <p className="hp-rail-lesson-note">도움 방식은 AI가 돕는 방법만 바꿉니다. 쓸 수 있는 도구나 권한은 바뀌지 않고, 직접 해보기를 골라도 혼자 했다고 기록되지는 않습니다.</p>
        </fieldset>
      )}
      {block(surface === "criterion_form" ? (
        <form data-surface="criterion_form" className="hp-surface" onSubmit={(e) => { e.preventDefault(); post({ type: "lessonWork", stepId: step.id, kind: "criterion", text }); }}>
          <label>이 단계의 확인 기준 — 무엇이 되면 잘 된 것인지 한 줄로 적으세요
            <textarea value={text} maxLength={1000} onChange={(e) => edit({ text: e.target.value })} onBlur={() => { composing.current = false; endBurst(); }} {...ime} rows={2} aria-describedby={describe} />
          </label>
          <button type="submit" className="hp-cta-quiet" disabled={!text.trim()}>기준 저장</button>
          {resetUndo}
          {saved && <p className="hp-rail-lesson-note" data-saved-work="criterion">저장한 기준: {saved.text} · 다음 질문에 함께 보냅니다</p>}
        </form>
      ) : surface === "decision_form" ? (
        <form data-surface="decision_form" className="hp-surface" onSubmit={(e) => { e.preventDefault(); post({ type: "lessonWork", stepId: step.id, kind: "decision", text, reason }); }}>
          <label>무엇을 바꾸기로 했나요
            <input value={text} maxLength={1000} onChange={(e) => edit({ text: e.target.value })} onBlur={() => { composing.current = false; endBurst(); }} {...ime} aria-describedby={describe} />
          </label>
          <label>왜 그렇게 정했나요
            <textarea value={reason} maxLength={1000} onChange={(e) => edit({ reason: e.target.value })} onBlur={() => { composing.current = false; endBurst(); }} {...ime} rows={2} aria-describedby={describe} />
          </label>
          <button type="submit" className="hp-cta-quiet" disabled={!text.trim() || !reason.trim()}>결정 저장</button>
          {resetUndo}
          {saved && <p className="hp-rail-lesson-note" data-saved-work="decision">저장한 결정: {saved.text} · 이유: {saved.reason} · 다음 질문에 함께 보냅니다</p>}
        </form>
      ) : surface === "box_spacing" && boxNow ? (
        <div className="hp-surface">
          <BoxSpacingBlock values={boxNow} onChange={boxChange} />
          {boxResetUndo}
        </div>
      ) : surface === "stage_stepper" && stagesNow ? (
        <StageStepperBlock stages={stagesNow} index={stageIndex} onMove={(index) => setStageState({ key, index })} />
      ) : surface === "narrated_diagram" && diagramNow ? (
        <NarratedDiagramBlock diagram={diagramNow.diagram} beats={diagramNow.beats} index={beatIndex} onMove={(index) => setBeatState({ key, index })} />
      ) : surface.startsWith("unsupported:") ? (
        <p className="hp-rail-lesson-note" data-surface={surface}>이 단계의 작업 화면은 이 Studio에서 아직 열 수 없습니다. 대화로 진행하고 강사에게 알려 주세요.</p>
      ) : (
        <span hidden data-surface="chat" />
      ))}
    </div>
  );
}
