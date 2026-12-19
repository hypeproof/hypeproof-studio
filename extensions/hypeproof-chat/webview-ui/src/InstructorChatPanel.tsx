// #1298 — Instructor-mode wrapper. Renders the standard ChatPanel beneath an
// instructor header band that shows connection status, the active model, and
// a model-select UI (dropdown + free-form input). Only mounted when
// config.isInstructor is true (host verified the token via GET /admin/chalk/whoami).

import { useState, useRef } from "react";
import type { ChatConfig, ChatMessage } from "../../src/protocol";
import { postToHost } from "./vscode";
import { ChatPanel } from "./ChatPanel";
import { imeComposing } from "./imeGuard";

interface Props {
  config: ChatConfig | null;
  incomingImage: { dataUrl: string; nonce: number } | null;
  messages: ChatMessage[];
  pageNotice: string | null;
  aiNotice: string | null;
  stopNotice: string | null;
  openWorldId: string | null;
  publish:
    | { state: "uploading" }
    | { state: "done"; url: string }
    | { state: "error"; message: string }
    | null;
  onPublish: () => void;
  /** #4934 — 학생으로 돌아가기: the host turns the instructor seat off and restores the learner seat. */
  onReturnToLearner?: () => void;
  streaming: boolean;
  streamingId: string | null;
  /** REQ-STUDIO-DELEGATION-ROW — passed through to ChatPanel. */
  runningStreamId?: string | null;
  progressSince?: number;
  progressApprovalPending?: boolean;
  /** REQ-STUDIO-COACH-RUN-STATE — passed through to ChatPanel. */
  lastOutcome?: import("../../src/taskRunState").TaskTurnOutcome;
  /** REQ-STUDIO-COACH-RUN-STATE: the product test run (내 제품 테스트) is running. */
  verifyRunning?: boolean;
  refusal?: boolean;
  onDismissRefusal?: () => void;
  error: string | null;
  activityUnavailable?: import("../../src/activityAvailability").ActivityUnavailable;
  errorRequestId: string | null;
  errorRunbookUrl: string | null;
  canRetryLast: boolean;
  /** UX W4 — passed through to ChatPanel: a retryable failure shows 다시 시도 inside the failed turn. */
  errorRetryInline?: boolean;
  onSend: (text: string, images?: string[]) => void;
  onRetry: (prompt: string) => void;
  onRetryLast: () => void;
  onDismissError: () => void;
  onCancel: () => void;
  onClear: () => void;
  onSetToken: () => void;
  onSettings: () => void;
  onRunCode: (html: string) => void;
  onNamingRitual: () => void;
  onSaveCoach: (name: string, personality: string) => void;
  onReportProblem: () => void;
  onInstallUpdate: () => void;
  onDismissUpdate: (version: string) => void;
  /** cr-review — the director's Weekly Review panel (null = hidden); passed to the chat panel like the student's CR panels. */
  verifyPanel?: import("react").ReactNode;
  /** CGP-CHAT-D-012 — the user message the host is answering, passed through to ChatPanel so a steered send can fade. */
  streamFor?: string | null;
  /** REQ-STUDIO-CONTEXT-TRIM-MARKER — the host's clamp boundary id, passed through to ChatPanel. */
  trimBoundaryId?: string | null;
}

export function InstructorChatPanel(props: Props) {
  const { config } = props;
  const [directInput, setDirectInput] = useState("");
  const [directError, setDirectError] = useState<string | null>(null);
  // Keep the last confirmed model so we can revert on invalid input.
  const lastGoodModel = useRef(config?.model ?? "");

  if (config?.model && config.model !== lastGoodModel.current && !directError) {
    lastGoodModel.current = config.model;
  }

  function handleDropdownChange(alias: string) {
    setDirectInput("");
    setDirectError(null);
    postToHost({ type: "selectModel", alias });
  }

  function handleDirectSubmit() {
    const id = directInput.trim();
    if (!id) return;
    // Optimistic: post immediately; the host validates and either applies or
    // returns an error via config (the error path is handled in chatPanelProvider).
    postToHost({ type: "selectModelDirect", modelId: id });
    setDirectInput("");
  }

  function handleDirectKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    // CGP-DS-R-027: a half-composed model ID is never submitted or cleared.
    if (imeComposing(e)) return;
    if (e.key === "Enter") {
      e.preventDefault();
      handleDirectSubmit();
    }
    if (e.key === "Escape") {
      setDirectInput("");
      setDirectError(null);
    }
  }

  // Surface model validation errors pushed by the host as config updates.
  // The host sets config.model back to the previous value on invalid input.
  const choices = config?.instructorModelChoices ?? config?.profile?.model_selection?.choices ?? [];

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <div className="hps-instructor-band" role="status" aria-live="polite">
        <span className="hps-instructor-badge">강사 모드</span>
        <span className="hps-instructor-seat" data-testid="instructor-seat">{config?.instructorSeatLabel ?? "강사 모드"}</span>
        {props.onReturnToLearner && <button type="button" className="hps-instructor-return" data-testid="return-to-learner" onClick={props.onReturnToLearner}>학생 모드로 돌아가기</button>}
        <span className="hps-instructor-connection">연결: {config?.instructorConnection ?? "서버"}</span>
        <span className="hps-instructor-model-label">· 모델:</span>
        <span className="hps-instructor-model">{config?.model ?? "—"}</span>

        {choices.length > 0 && (
          <select
            aria-label="모델 선택"
            value={config?.model ?? ""}
            onChange={(e) => handleDropdownChange(e.target.value)}
            disabled={props.streaming}
          >
            {choices.map((c) => (
              <option key={c.id} value={c.alias}>{c.label}</option>
            ))}
          </select>
        )}

        <input
          type="text"
          className="hps-instructor-model-input"
          placeholder="model-id 직접 입력 후 Enter"
          value={directInput}
          onChange={(e) => { setDirectInput(e.target.value); setDirectError(null); }}
          onKeyDown={handleDirectKeyDown}
          onBlur={handleDirectSubmit}
          disabled={props.streaming}
          aria-label="모델 ID 직접 입력"
        />
        {directError && (
          <span className="hps-instructor-model-error" role="alert">{directError}</span>
        )}
      </div>

      <div style={{ flex: 1, minHeight: 0 }}>
        {/* #1298 — instructor=true hides student-only surfaces (MissionHeader, HelpRequest, artifact approval). */}
        <ChatPanel {...props} instructor={true} />
      </div>
    </div>
  );
}
