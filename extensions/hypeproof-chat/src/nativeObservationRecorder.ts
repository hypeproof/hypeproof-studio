import { randomUUID } from "node:crypto";
import { isLearningEventKind } from "@hypeproof/measurement-core/learning-events";
import {
  OBSERVATION_FORMAT,
  validateObservation,
  type ObservationBatch,
  type ObservationEvent,
} from "./nativeObservationContract.ts";
import { scrubSecrets } from "./shellPolicy.ts";
import { fileRecordOf } from "./observationFileRecord.ts";

/** Events one batch holds; `record` refuses the next one with observation_capacity. */
export const OBSERVATION_EVENT_CAP = 500;

/** Longest text one event keeps; the rest is cut and the event is marked. */
export const OBSERVATION_TEXT_LIMIT = 20000;

const CUT_KEYS = ["original_length", "kept_length", "file_record"] as const;

/** The batch without the cut markers: the shape the shared validator and the Service know. */
export function withoutCutMarks<B extends { events: readonly object[] }>(batch: B): B {
  if (!batch || !Array.isArray(batch.events)) return batch;
  return {
    ...batch,
    events: batch.events.map((e) => {
      if (!e || !CUT_KEYS.some((k) => k in e)) return e;
      const copy = { ...e } as Record<string, unknown>;
      for (const k of CUT_KEYS) delete copy[k];
      return copy;
    }),
  } as B;
}

/** Uses the existing workspaceState persistence, scoped by Service identity/session.
 * No network upload occurs here. Captures host callbacks, never webview-supplied roles.
 */
export class NativeObservationRecorder {
  readonly batch: ObservationBatch;
  readonly missing: number[];
  private readonly toolRequests = new Set<string>();
  private capDropped = false;
  private otherLoss = false;
  constructor(context: Omit<ObservationBatch, "events">, saved?: unknown) {
    // The saved loss note sits beside the batch, not in it: the shared validator and the Service never see it.
    const savedLoss = (saved as { observation_loss?: { cap?: unknown; other?: unknown } } | null | undefined)?.observation_loss;
    if (saved && typeof saved === "object" && "observation_loss" in saved) {
      const { observation_loss: _drop, ...rest } = saved as Record<string, unknown>;
      saved = rest;
    }
    const marks = new Map<string, Record<string, unknown>>();
    const savedEvents = (saved as { events?: unknown } | null | undefined)?.events;
    if (Array.isArray(savedEvents))
      for (const e of savedEvents as Record<string, unknown>[]) {
        if (!e || typeof e.id !== "string") continue;
        const o = e.original_length, k = e.kept_length;
        const mark: Record<string, unknown> = {};
        if (typeof o === "number" && typeof k === "number") Object.assign(mark, { original_length: o, kept_length: k });
        if (fileRecordOf(e)) mark.file_record = e.file_record;
        if (Object.keys(mark).length) marks.set(e.id, mark);
      }
    const checked = validateObservation(
      saved === undefined || saved === null ? { ...context, events: [] } : withoutCutMarks(saved as ObservationBatch),
    );
    if (
      checked.batch.scope !== context.scope ||
      checked.batch.session !== context.session ||
      checked.batch.program !== context.program
    )
      throw Error("observation_scope_changed");
    this.batch = structuredClone(checked.batch);
    this.missing = checked.missing;
    this.capDropped = savedLoss?.cap === true;
    this.otherLoss = savedLoss?.other === true;
    // A record saved before the loss note existed: a full batch that is incomplete lost events at the cap.
    if (this.batch.incomplete === true && this.batch.events.length >= OBSERVATION_EVENT_CAP) this.capDropped = true;
    for (const e of this.batch.events) {
      const m = marks.get((e as { id: string }).id);
      if (m) Object.assign(e, m);
      if (e.kind === "tool_request")
        this.toolRequests.add(e.task + ":" + e.tool_id);
    }
  }
  /** Korean note on the cut range and the choices left, or undefined when no event was cut. */
  get guidance(): string | undefined {
    const cut = (this.batch.events as unknown as { seq: number; original_length?: number; kept_length?: number }[])
      .filter((e) => typeof e.original_length === "number");
    if (!cut.length) return undefined;
    const range = cut.map((e) => `#${e.seq}(${e.original_length}자 중 ${e.kept_length}자)`).join(", ");
    if (this.lostOtherThanCut)
      return `기록 한도 ${OBSERVATION_TEXT_LIMIT}자를 넘어 일부가 잘렸습니다: ${range}. 이 회차는 그 밖에도 빠진 기록이 있어 나머지 기록이 온전하다고 할 수 없고, 지금은 관찰을 요청할 수 없습니다. 작업 파일은 보존돼 있습니다.`;
    return `기록 한도 ${OBSERVATION_TEXT_LIMIT}자를 넘어 일부가 잘렸습니다: ${range}. 나머지 기록은 그대로 있습니다. 잘린 내용은 작업 파일에서 복구해 다시 기록하거나, 잘린 범위를 뺀 제한된 범위로 평가를 요청할 수 있습니다.`;
  }
  /** True when an event was dropped at the cap or a record/copy failed: more than a cut with a recorded range. */
  get lostOtherThanCut(): boolean {
    return this.capDropped || this.otherLoss;
  }
  /** A round whose only loss is cut events with recorded ranges may still be sent with the limited scope. */
  get limitedScopeOnly(): boolean {
    return this.guidance !== undefined && !this.lostOtherThanCut;
  }
  /** A record or artifact copy failed: the round is incomplete for a reason a cut range does not describe. */
  markIncomplete() {
    this.batch.incomplete = true;
    this.otherLoss = true;
  }
  /** What the saved record needs to remember about losses; undefined when there is nothing to remember. */
  get loss(): { cap?: true; other?: true } | undefined {
    if (!this.capDropped && !this.otherLoss) return undefined;
    return { ...(this.capDropped ? { cap: true as const } : {}), ...(this.otherLoss ? { other: true as const } : {}) };
  }
  /** Can `n` more events still be recorded? */
  hasRoom(n: number): boolean {
    return this.batch.events.length + n <= OBSERVATION_EVENT_CAP;
  }
  record(
    task: string,
    kind: ObservationEvent["kind"],
    text: string,
    extra: Partial<ObservationEvent> = {},
  ) {
    // SX-45 rule 2 — learning kinds are made by the webview-form handler and by
    // nothing else. Splitting `recordLearningEvent()` out was necessary but NOT
    // sufficient: this signature still accepts every /2 kind, and `extra` is
    // spread BEFORE the fixed fields, so a coach-stream caller passing
    // `{actor:"user", student_text}` would write AI prose as the student's own.
    // Today no caller does that — but "no caller does" is a convention, and the
    // requirement asks for a rule. So it is a rule.
    if (isLearningEventKind(kind)) throw Error("learning_kind_needs_form");
    if (this.batch.events.length >= OBSERVATION_EVENT_CAP) {
      this.batch.incomplete = true;
      this.capDropped = true;
      throw Error("observation_capacity");
    }
    const safe = scrubSecrets(text);
    const cut = safe.length > OBSERVATION_TEXT_LIMIT;
    if (cut) this.batch.incomplete = true;
    const event = {
      ...extra,
      ...(cut ? { original_length: safe.length, kept_length: OBSERVATION_TEXT_LIMIT } : {}),
      id: randomUUID(),
      seq: (this.batch.events.at(-1)?.seq ?? 0) + 1,
      task,
      at: Date.now(),
      kind,
      text: safe.slice(0, OBSERVATION_TEXT_LIMIT),
      assistance: "unknown",
    } as ObservationEvent;
    this.batch.events.push(event);
    return event;
  }
  /**
   * Appends one learning event (SX-44·45, P1-B).
   *
   * Being split from `record()` IS the rule. `record()` is where the coach stream
   * callbacks call in, and if a learning kind can be made from that seat, SX-45
   * rule 2 means nothing. This method is called by **the host handler that received
   * a webview form submission, and by nothing else**.
   *
   * `draft` has already passed `learningEventRequest()` — actor and context are not
   * decided again here. They must be decided in one place so the two cannot diverge.
   */
  recordLearningEvent(draft: { kind: string } & Record<string, unknown>) {
    if (this.batch.format !== "hps-observation/2") throw Error("observation_format");
    if (this.batch.events.length >= OBSERVATION_EVENT_CAP) {
      this.batch.incomplete = true;
      this.capDropped = true;
      throw Error("observation_capacity");
    }
    const { kind, student_text, ...rest } = draft;
    const safe = typeof student_text === "string" ? scrubSecrets(student_text).slice(0, 2000) : undefined;
    const event = {
      ...rest,
      ...(safe === undefined ? {} : { student_text: safe }),
      id: randomUUID(),
      seq: (this.batch.events.at(-1)?.seq ?? 0) + 1,
      task: String((draft.context as { task?: unknown } | undefined)?.task ?? ""),
      at: Date.now(),
      kind,
      // The body of a learning event is `student_text`. Leave `/1`'s `text` slot
      // empty but keep the key itself — the validator requires `text` on every event.
      text: safe ?? "",
      assistance: "unknown",
    } as unknown as ObservationEvent;
    this.batch.events.push(event);
    return event;
  }
  toolRequest(task: string, id: string, text: string) {
    const key = task + ":" + id;
    if (this.toolRequests.has(key)) return;
    this.toolRequests.add(key);
    this.record(task, "tool_request", text, { tool_id: id });
  }
  snapshot() {
    return structuredClone(this.batch);
  }
}
