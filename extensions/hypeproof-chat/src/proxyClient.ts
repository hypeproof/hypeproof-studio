import { classSession, responseEvidence, type ClassSession, type FailureEvidence } from "./activityAvailability.ts";
import { proxyUserContent } from "./visionInput.ts";
import type { AssetScoreChunk, ChatMessage, Citation, ResolvedProfile } from "./protocol";

import {
  buildProxyHeaders,
  clientTurnIdHeader,
  observationHeaders,
  classifyProfileFailure,
  friendlyTransportMessage,
  profileNetworkFailure,
  usageFromStreamChunk,
  PROFILE_ISSUER_TOKEN_FRIENDLY,
  TOKEN_EXPIRED_FRIENDLY,
  TOKEN_MISSING_FRIENDLY,
  type ProfileFailure,
  type ProxyStreamUsage,
  namedRetrySeconds,
} from "./proxyClientHelpers.ts";
import { TURN_DELAY_STATUSES } from "./turnDelay.ts";
import { ORCHESTRATOR_FORMAT } from "./sdkCoachHelpers.ts";
import { applyChildPosture } from "./childProfile.ts";
import { applyDistributionPosture } from "./distribution.ts";
import { assertAiConsent } from "./aiConsent.ts";
import { carryLines, partPrefix, planChatSend } from "./chatRequestSize.ts";
import { SdkRequiredError, trialRequiresSdkMessage } from "./sdkRequiredHelpers.ts";
import { parseModerationBlock, ModerationBlockError } from "./safetyNotice.ts";
import { transportFailureText, type SeatAudience } from "./seatVocabulary.ts";

/**
 * A5 (orchestrator spec §2.2 condition 4, §2.3, §4.1) — this build's capability declaration on
 * GET /v1/profile: it can parse and run a served `hps-agent-roster/1` roster (agentRoster.ts).
 * The same ceiling-not-an-order rule as the observation format header: the Service still serves
 * the roster only to an adult agent-sdk seat whose cohort has it on, and never to a minor. A
 * Service without the feature ignores the header, so its answer has no `orchestrator` key and
 * the app runs exactly as before (test/orchestrator-panel.smoke.mjs).
 */
export const ORCHESTRATOR_CAPABILITY_HEADER = "x-hps-orchestrator";

/** The GET /v1/profile request headers: the observation negotiation, plus the roster capability. */
export function profileRequestHeaders(token: string): Record<string, string> {
  return { ...observationHeaders(token), [ORCHESTRATOR_CAPABILITY_HEADER]: ORCHESTRATOR_FORMAT };
}

/**
 * Auth/session failures need different handling than generic errors:
 * the kid should see a friendly message AND the host should re-prompt for a
 * token (expired/missing) or tell them to call the teacher (session/roster).
 */
export class ProxyAuthError extends Error {
  kind:
    | "expired"
    | "missing"
    | "wrong_role"
    | "session_inactive"
    | "session_window"
    | "not_in_roster"
    | "other";
  evidence?: FailureEvidence;
  friendly: string;
  requestId?: string;        // S-07 / #49 — surfaced in webview ErrorBanner
  runbookUrl?: string;       // #165 — when present, banner renders as clickable link
  constructor(
    kind: ProxyAuthError["kind"],
    friendly: string,
    requestId?: string,
    runbookUrl?: string,
  ) {
    super(friendly);
    this.kind = kind;
    this.friendly = friendly;
    this.requestId = requestId;
    this.runbookUrl = runbookUrl;
  }
}

/**
 * S-07 (#49): generic transport error that carries the request_id forwarded
 * from the server. Used when the upstream is non-auth-related (5xx, network
 * drop, etc). The webview ErrorBanner shows the request_id so the operator
 * can paste it into a DM and Jay greps Workers Logs.
 */
export class ProxyTransportError extends Error {
  evidence?: FailureEvidence;
  requestId?: string;
  /** The Service's own Retry-After on a 502, 503, 504 or 529, in seconds. */
  retryAfterSeconds?: number;
  constructor(message: string, requestId?: string, evidence?: FailureEvidence) {
    // Keep cause evidence separate from friendly copy.
    super(message);
    this.evidence = evidence;
    this.requestId = requestId;
  }
}

function classifyError(status: number, bodyText: string): ProxyAuthError | null {
  let parsed:
    | { error?: { message?: string; type?: string; code?: string; runbook_url?: string } }
    | null = null;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    parsed = null;
  }
  const type = parsed?.error?.type;
  const code = parsed?.error?.code;
  const serverMsg = parsed?.error?.message;
  const runbookUrl = parsed?.error?.runbook_url;

  if (status === 401) {
    if (code === "expired") {
      return new ProxyAuthError("expired", TOKEN_EXPIRED_FRIENDLY);
    }
    // #381 — an instructor token in the participant box. Naming it is the
    // difference between a 5-second fix and finding an instructor.
    if (code === "wrong_role") {
      return new ProxyAuthError("wrong_role", PROFILE_ISSUER_TOKEN_FRIENDLY);
    }
    return new ProxyAuthError("missing", TOKEN_MISSING_FRIENDLY);
  }
  if (status === 403) {
    if (type === "session_inactive" || code === "opening_not_started") {
      return new ProxyAuthError(
        "session_inactive",
        serverMsg ?? "수업이 아직 시작 전이에요. 강사가 곧 열어줄 거예요 — 잠시 후 다시 보내보세요.",
        undefined,
        runbookUrl,
      );
    }
    if (type === "session_window") {
      return new ProxyAuthError("session_window", serverMsg ?? "수업 시간이 끝났어요. 다음 시간에 다시 만나요.");
    }
    if (type === "not_in_roster") {
      return new ProxyAuthError("not_in_roster", serverMsg ?? "참가 등록이 필요합니다. 코드 발급 담당자에게 문의해 주세요.");
    }
    if (type === "session_profile_mismatch") {
      return new ProxyAuthError("other", serverMsg ?? "현재 수업 시간에 사용할 수 없는 참여 코드입니다. 코드 발급 담당자에게 확인해 주세요.");
    }
    return new ProxyAuthError("other", serverMsg ?? "현재 이용할 수 없습니다. 운영 담당자에게 문의해 주세요.");
  }
  return null;
}

/** #278 Phase 3 — a tool_use block the coach emitted (from an hps_tool_use chunk). */
export interface ToolUseBlock {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

/** #278 Phase 3 — what one streamed turn produced, so the loop can decide to run
 *  tools + continue (toolUses non-empty) or finish. */
export interface ProxyChatResult {
  finishReason: string | null;
  toolUses: ToolUseBlock[];
  text: string;
}

interface ProxyChatArgs {
  /** Fires once, before sending, when a long message is split into parts or trimmed. */
  onNotice?: (notice: string) => void;
  effort?: import('./protocol').CourseEffort;
  turnId?: string;
  fundingSource?: string;
  /** #751 U3 — the lesson binding this turn expects; an expectation, never a selector. */
  lessonBinding?: string;
  /** #751 G2 — the lesson step on screen and the learner's help mode for this turn. Teaching pointers the Service re-checks; never grants. */
  lessonStep?: string;
  helpMode?: string;
  proxyUrl: string;
  model: string;
  token: string | undefined;
  history: ChatMessage[];
  userText: string;
  /**
   * REQ-STUDIO-MEMORY-USE (CGP-KNOW-R-026) — the learner's memory for this turn, sent as its own user message right before
   * the turn. The Service takes only the LAST user message as the turn's prompt (`lastUserMessageText`: screened, and
   * stored on cohorts with `analytics.log_user_messages`), so memory never lands in that record (DEC-01).
   */
  contextText?: string;
  /**
   * Pasted-image data URLs attached to THIS user turn (website-copyclone).
   * Only the current turn carries images — `history` is mapped text-only
   * below, so a screenshot is injected to the model exactly once.
   */
  images?: string[];
  /**
   * #278 Phase 3 — scratch turns for the agentic browser loop: the assistant's
   * prior tool_use turn(s) + the user's tool_result turn(s), Anthropic-shaped
   * content blocks. Appended AFTER the current user turn so the model has its
   * own tool calls + results in context on re-invocation. Ephemeral (never
   * persisted to history).
   */
  toolTurns?: Array<{ role: "user" | "assistant"; content: unknown }>;
  signal: AbortSignal;
  onDelta: (delta: string) => void;
  /** Explicit model refusal, never inferred from generated text. */
  onRefusal?: () => void;
  /** #173 — fires for each citations chunk in the SSE stream. */
  onCitations?: (citations: Citation[]) => void;
  /** #204 — fires when the worker emits the final 7-asset score chunk. */
  onAssetScore?: (assetScore: AssetScoreChunk) => void;
  /** #278 Phase 3 — fires per streamed tool_use block (browser control loop). */
  onToolUse?: (block: ToolUseBlock) => void;
  /**
   * #580 — 이 호출 1건(= 워커로 나간 요청 1건)의 토큰 usage. 스트림이 정상
   * 종료될 때 **한 번만** 발화한다 — usage 청크가 여러 번 보여도(업스트림
   * verbatim + 워커 최종 청크) 마지막 값 하나만 쓴다. requestKey 는 워커의
   * x-request-id 응답 헤더 (없으면 null → 스풀이 기록을 포기한다).
   */
  onUsage?: (u: ProxyStreamUsage & { requestKey: string | null; model: string | null;
    /** REQ-M42 — 워커가 '요청한 모델을 못 지켰다' 고 말했나. 치환일 때만 온다. */
    serverSubstituted?: boolean; serverRequested?: string | null }) => void;
  coachName?: string;
  coachPersonality?: string;
  /** #507 — 지금 떠 있는 라이브 서버 주소(없으면 생략). 워커가 문구를 만든다. */
  previewUrl?: string;
  /** Trial diagnosis D3 — picks the generic failure card's remedy. Omitted → classroom copy. */
  audience?: SeatAudience;
}

// Streaming OpenAI-compatible chat completion call against the HypeProof Proxy.
// Expects SSE-style `data: {json}\n\n` chunks.
export async function proxyChat(args: ProxyChatArgs): Promise<ProxyChatResult> {
  if (args.toolTurns?.length) return proxyChatOnce(args);
  // The proxy's 413 is a limit on the whole request body, so the plan sizes every
  // request it will send (earlier conversation and context included; images not).
  const lines = args.history.filter((m) => m.role === "user" || m.role === "assistant");
  const plan = planChatSend({
    model: args.model,
    history: lines.map((m) => ({ role: m.role, content: m.content })),
    contextText: args.contextText,
    userText: args.userText,
  });
  if (!plan.notice) return proxyChatOnce(args);
  // The student is told first what was split or left out.
  args.onNotice?.(plan.notice);
  const kept = lines.slice(plan.droppedLines);
  const count = plan.parts.length;
  if (count === 1) return proxyChatOnce({ ...args, history: kept, contextText: plan.contextText });
  // A long message goes out in parts (never cut inside a character). A part request
  // never re-sends the earlier parts, only the coach's short summary of each, so no
  // part request is bigger than the plan checked. The earlier replies are not shown;
  // only the last part's answer is. Stopping (abort) ends the loop: no part is sent after it.
  const summaries: string[] = [];
  const now = Date.now();
  for (let i = 0; i < count; i++) {
    if (args.signal.aborted) throw new DOMException("aborted", "AbortError");
    const carried = carryLines(i, count, summaries).map((m, k) => ({ id: `split-${i}-${k}`, role: m.role as "user" | "assistant", content: m.content, createdAt: now }));
    const isLast = i === count - 1;
    const partArgs: ProxyChatArgs = {
      ...args,
      history: [...kept, ...carried],
      userText: partPrefix(i, count) + plan.parts[i],
      contextText: isLast ? plan.contextText : undefined,
      ...(isLast ? {} : {
        images: undefined,
        onDelta: () => {},
        onRefusal: undefined,
        onCitations: undefined,
        onAssetScore: undefined,
        onToolUse: undefined,
      }),
    };
    try {
      const result = await proxyChatOnce(partArgs);
      if (isLast) return result;
      summaries.push(result.text);
    } catch (err) {
      // One clear error: which part stopped the send, then the usual reason.
      if (args.signal.aborted || (err as { name?: string })?.name === "AbortError") throw err;
      const lead = `긴 글을 ${count}개 조각으로 나누어 보내다가 ${i + 1}번째 조각에서 멈췄어요.`;
      if (err instanceof ProxyTransportError) throw new ProxyTransportError(`${lead} ${err.message}`, err.requestId, err.evidence);
      if (err instanceof TypeError) throw new ProxyTransportError(`${lead} ${transportFailureText(args.audience ?? "classroom")}`);
      throw err;
    }
  }
  throw new Error("unreachable");
}

async function proxyChatOnce(args: ProxyChatArgs): Promise<ProxyChatResult> {
  assertAiConsent();
  const {
    proxyUrl,
    model,
    token,
    history,
    userText,
    images,
    toolTurns,
    signal,
    onDelta,
    onCitations,
    onAssetScore,
    onToolUse,
    onUsage,
    coachName,
    coachPersonality,
    previewUrl,
  } = args;

  // History is sent text-only (drops any in-memory thumbnails from earlier
  // turns); the only multimodal turn is the current one. When images are
  // attached, the user turn becomes OpenAI-style content blocks — a text
  // block (only if there's text) plus one image_url block per pasted image.
  const userContent = proxyUserContent(userText, images);
  const messages = [
    // #503 — 툴 줄(role:"tool")은 화면·히스토리 전용이다. 호출부(handleSend)에서
    // 이미 걸러 오지만, 이 함수는 모델로 나가는 마지막 문이라 여기서도 막는다.
    ...history.filter((m) => m.role === "user" || m.role === "assistant")
      .map((m) => ({ role: m.role, content: m.content })),
    ...(args.contextText ? [{ role: "user", content: args.contextText }] : []),
    { role: "user", content: userContent },
    // #278 Phase 3 — the loop's scratch tool_use/tool_result turns (if any).
    ...(toolTurns ?? []),
  ];

  const url = proxyUrl.replace(/\/$/, "") + "/chat/completions";
  const headers = buildProxyHeaders({ token, coachName, coachPersonality, previewUrl });

  if (args.effort) headers['x-hps-effort'] = args.effort;
  Object.assign(headers, clientTurnIdHeader(args.turnId));
  if (args.lessonBinding && /^(token:[a-f0-9]{16}|[a-f0-9]{32})$/.test(args.lessonBinding)) headers['x-hps-lesson-binding'] = args.lessonBinding;
  if (args.lessonStep && /^[a-zA-Z0-9_-]{1,64}$/.test(args.lessonStep)) {
    headers['x-hps-lesson-step'] = args.lessonStep;
    if (args.helpMode && /^[a-z_]{1,32}$/.test(args.helpMode)) headers['x-hps-help-mode'] = args.helpMode;
  }
  if(args.fundingSource){if(!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(args.fundingSource))throw Error('invalid funding source');headers['x-hps-funding-source']=args.fundingSource;}
  const res = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify({ model, messages, stream: true }),
    signal,
  });

  if (!res.ok || !res.body) {
    const text = await res.text().catch(() => "");
    const rid = res.headers.get("x-request-id") ?? undefined;
    const evidence = responseEvidence(res.status, text);
    // The daily free budget is a `cohort_paused` whose reason is `open_trial_daily_cap:<day>`; its body has no code.
    if (!evidence.code && /"reason"\s*:\s*"open_trial_daily_cap:/.test(text)) evidence.code = "open_trial_daily_cap";
    const authErr = classifyError(res.status, text);
    if (authErr) {
      authErr.requestId = rid;
      authErr.evidence = evidence;
      throw authErr;
    }
    // REQ-CGP-LEARN-13 — a minor-cohort moderation block is not a crash: the turn handler draws
    // the Service's calm sentence (and, when allowed, the help lines) instead of the red card.
    const block = parseModerationBlock(res.status, text);
    if (block) throw new ModerationBlockError(block, rid);
    // REQ-M45 — 409 trial_requires_sdk: an SDK-only grant reached the proxy route. Keep the
    // Service sentence, add the cause and the install remedy, and offer no retry.
    const sdkRequired = trialRequiresSdkMessage(res.status, text);
    if (sdkRequired) throw new SdkRequiredError(sdkRequired, rid);
    // #358 — a few non-auth statuses have a specific, friendlier message than
    // the generic card (413: oversized image, 429: request limit). Fall back to the
    // generic copy otherwise. Never dump raw JSON at a 9-10 year old; the
    // request_id is appended so the operator can DM a single string.
    const transport = new ProxyTransportError(
      friendlyTransportMessage(res.status, res.headers.get("retry-after"), Date.now(), !!images?.length || !!toolTurns?.length) ?? transportFailureText(args.audience ?? "classroom"),
      rid,
      evidence,
    );
    if (TURN_DELAY_STATUSES.has(res.status)) transport.retryAfterSeconds = namedRetrySeconds(res.headers.get("retry-after"), Date.now());
    throw transport;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  // #278 Phase 3 — accumulate what this turn produced for the loop caller.
  let text = "";
  let finishReason: string | null = null;
  const toolUses: ToolUseBlock[] = [];
  // #580 — 스트림에서 마지막으로 본 usage(최종치)와 그 청크의 model. 정상
  // 종료 시 onUsage 로 한 번만 낸다. 에러/abort 로 던져지면 안 낸다 — 그 턴은
  // turn_end(status:error) 로 남고, 서버 D1 기록이 남는다.
  //
  // requestKey 3단: 워커가 청크에 실은 hps_request_id → x-request-id 응답
  // 헤더 → 로컬 생성 키. 로컬 키는 서버 로그와 조인이 안 되지만(`local-`
  // 프리픽스로 표시), proxy 경로는 호출당 정확히 1회 발화가 구조적이라
  // dedupe 목적으로는 안전하다 — 키가 없다고 usage 를 버리면 이 경로의
  // 기록이 통째로 사라진다(리뷰 실측: 과거 스트리밍 200 엔 헤더가 없었다).
  // 알려진 한계: 워커 request id 는 cf-ray 앞 8자(≈100ms 시간 버킷)라, 같은
  // 세션의 두 요청이 같은 버킷에 떨어지면 뒤 레코드가 dedupe 로 조용히
  // 빠진다. 채팅 케이던스(요청 간 수 초)에선 실질 0 — 클라가 병렬화되면
  // 워커가 full ray 를 싣도록 바꿀 것.
  let lastUsage: ProxyStreamUsage | null = null;
  let usageModel: string | null = null;
  let chunkRequestId: string | null = null;
  // usageEmitted 는 미래의 비-return 호출부에 대한 벨트다 — 현재 두 호출부는
  // 모두 `return result()` 라 구조적으로 1회다.
  let usageEmitted = false;
  const result = (): ProxyChatResult => {
    if (onUsage && lastUsage && !usageEmitted) {
      usageEmitted = true;
      const requestKey =
        chunkRequestId ??
        res.headers.get("x-request-id") ??
        `local-${crypto.randomUUID()}`;
      // REQ-M42 — 워커는 **요청을 못 지켰을 때만** `x-hps-model-substituted` 를 싣는다.
      // 그래서 부재를 "치환 아님" 으로 읽으면 안 된다(구형 워커와 구별되지 않는다).
      // 있으면 `true` 로, 없으면 **아예 전달하지 않아** 판정 층이 정보 없음으로 다룬다.
      const substituted = res.headers.get("x-hps-model-substituted") === "1";
      onUsage({
        ...lastUsage, requestKey, model: usageModel,
        ...(substituted
          ? { serverSubstituted: true, serverRequested: res.headers.get("x-hps-model-requested") }
          : {}),
      });
    }
    return { finishReason, toolUses, text };
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let nl: number;
    while ((nl = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") return result();
      try {
        const j = JSON.parse(data);
        if (j?.type === "asset_score" && isAssetScoreChunk(j) && onAssetScore) {
          onAssetScore(j);
          continue;
        }
        // #257/#580 — 워커의 mid-stream stream_error. 이전에는 조용히 무시돼
        // 학생은 끊긴 응답을 정상처럼 봤고, 스풀은 그 턴을 ok 로 적었다.
        // 던져서 보이게 한다 — 재시도 UX(retryMessage)와 turn_end(error)가
        // 같이 맞는다.
        if (j?.error?.type === "stream_error") {
          throw new ProxyTransportError(
            "앗, 응답이 중간에 끊겼어요. 다시 한 번 보내볼까요?",
            typeof j.error.request_id === "string"
              ? j.error.request_id
              : res.headers.get("x-request-id") ?? undefined,
          );
        }
        // #580 — usage 청크 (워커 hps_usage 또는 업스트림 OpenAI usage).
        const streamUsage = usageFromStreamChunk(j);
        if (streamUsage) {
          lastUsage = streamUsage;
          if (typeof j?.model === "string" && j.model) usageModel = j.model;
        }
        if (typeof j?.hps_request_id === "string" && j.hps_request_id) {
          chunkRequestId = j.hps_request_id;
        }
        const c0 = j?.choices?.[0];
        const choice = c0?.delta;
        const delta = choice?.content;
        if (typeof delta === "string" && delta.length) {
          onDelta(delta);
          text += delta;
        }
        // #173 — citations chunk
        const cites = choice?.hps_citations;
        if (Array.isArray(cites) && cites.length > 0 && onCitations) {
          onCitations(cites as Citation[]);
        }
        // #278 Phase 3 — tool_use chunk (browser control loop).
        const tu = choice?.hps_tool_use;
        if (tu && typeof tu.id === "string" && typeof tu.name === "string") {
          const block: ToolUseBlock = {
            id: tu.id,
            name: tu.name,
            input: (tu.input ?? {}) as Record<string, unknown>,
          };
          toolUses.push(block);
          onToolUse?.(block);
        }
        if (c0?.finish_reason === "refusal" || c0?.finish_reason === "content_filter" ||
            (typeof choice?.refusal === "string" && choice.refusal.length > 0)) args.onRefusal?.();
        if (typeof c0?.finish_reason === "string") finishReason = c0.finish_reason;
      } catch (err) {
        // stream_error 는 위에서 의도적으로 던진 것 — 삼키면 끊긴 응답이
        // 정상처럼 끝난다. 나머지(깨진 JSON 라인)만 무시.
        if (err instanceof ProxyTransportError) throw err;
        // ignore malformed line
      }
    }
  }
  // Transport EOF alone does not prove the answer finished. Keep the legacy
  // usage-only EOF contract and explicit finish reasons, but surface a truncated
  // response through the existing partial-history and explicit-retry path.
  if (!finishReason && !lastUsage) {
    throw new ProxyTransportError(
      "앗, 응답이 중간에 끊겼어요. 다시 한 번 보내볼까요?",
      chunkRequestId ?? res.headers.get("x-request-id") ?? undefined,
    );
  }
  return result();
}

function isAssetScoreChunk(value: unknown): value is AssetScoreChunk {
  const chunk = value as AssetScoreChunk | null;
  if (!chunk || chunk.type !== "asset_score" || chunk.version !== 1 || chunk.method !== "heuristic-v1") {
    return false;
  }
  const scores = chunk.scores as Record<string, unknown> | undefined;
  return !!scores && typeof scores === "object";
}

interface FetchProfileArgs {
  proxyUrl: string;
  token: string;
  /** Optional caller lifecycle; always combined with the profile read's own 15 s bound. */
  signal?: AbortSignal;
}

/**
 * #381 — the outcome of a profile fetch, cause included. `null` used to be the
 * only answer, which is why first-run could not tell a participant what went
 * wrong.
 */
export type ProfileFetchResult =
  | { ok: true; profile: ResolvedProfile }
  | { ok: false; failure: ProfileFailure };

/** GET /v1/profile — used by extension host to cache cohort UX config. */
export async function fetchProfileResult(args: FetchProfileArgs): Promise<ProfileFetchResult> {
  const { proxyUrl, token } = args;
  const url = proxyUrl.replace(/\/$/, "") + "/profile";
  let res: Response;
  try {
    res = await fetch(url, {
      method: "GET",
      headers: profileRequestHeaders(token),
      signal: args.signal
        ? AbortSignal.any([args.signal, AbortSignal.timeout(15_000)])
        : AbortSignal.timeout(15_000),
    });
  } catch {
    // We never reached the server — the token is not the suspect.
    return { ok: false, failure: profileNetworkFailure() };
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    return { ok: false, failure: classifyProfileFailure(res.status, body) };
  }
  try {
    // GRD-08 — every reader of the profile sees a child seat's fail-closed posture (no change while the
    // guardian switch is off).
    const served = { ok: true as const, profile: applyChildPosture((await res.json()) as ResolvedProfile) };
    // REQ-STUDIO-MAS-DISTRIBUTION — a Mac App Store build also sees its posture (the same object on direct).
    return { ok: true, profile: applyDistributionPosture(served.profile) };
  } catch {
    // 200 with an unparseable body — a captive portal / proxy page, not a token
    // problem. Classified as server-side so the copy doesn't blame the paste.
    return { ok: false, failure: classifyProfileFailure(res.status, "") };
  }
}

/** Whether the class of a saved seat is open now: the same question as verifyActivity, answered without an error. */
export async function readClassSession(proxyUrl: string, token: string, waitMs = 8_000): Promise<ClassSession> {
  try {
    const response = await fetch(proxyUrl.replace(/\/$/, '') + '/activity', { headers: observationHeaders(token), signal: AbortSignal.timeout(waitMs) });
    const text = await response.text();
    if (!response.ok) return classSession(responseEvidence(response.status, text));
    // A login page of a guest network also answers 200.
    return typeof (JSON.parse(text) as { activity_id?: unknown } | null)?.activity_id === 'string' ? 'open' : 'unknown';
  } catch { return 'unknown'; }
}

/** Why the Service refuses this seat now, in its own codes: the same question. Null when it does not refuse or cannot be asked. */
export async function readSeatRefusal(proxyUrl: string, token: string, stop?: AbortSignal, waitMs = 5_000): Promise<FailureEvidence | null> {
  try {
    const limit = AbortSignal.timeout(waitMs); // a Stop of the turn ends the question at once
    const response = await fetch(proxyUrl.replace(/\/$/, '') + '/activity', { headers: observationHeaders(token), signal: stop ? AbortSignal.any([limit, stop]) : limit });
    return response.ok ? null : responseEvidence(response.status, await response.text());
  } catch { return null; }
}

/** The answer to "may this seat go on now?". `unknown`: nobody answered, or the answer says nothing about the seat (an outage, a login page of a guest network). */
export type SeatAnswer = { state: 'open' } | { state: 'refused'; evidence: FailureEvidence; friendly: string } | { state: 'unknown' };
export async function askSeat(proxyUrl: string, token: string, expectedId?: string, waitMs = 8_000): Promise<SeatAnswer> {
  try {
    const response = await fetch(proxyUrl.replace(/\/$/, '') + '/activity', { headers: observationHeaders(token), signal: AbortSignal.timeout(waitMs) });
    const text = await response.text();
    if (response.ok) {
      const id = (JSON.parse(text) as { activity_id?: unknown } | null)?.activity_id;
      return typeof id === 'string' && id && (!expectedId || id === expectedId) ? { state: 'open' } : { state: 'unknown' };
    }
    const evidence = responseEvidence(response.status, text);
    // The pauses come as 503, after the Service found the class open: a known word about the class counts whatever the status.
    const told = classSession(evidence) !== 'unknown' || (response.status < 500 && response.status !== 429 && !!(evidence.code || evidence.type));
    return told ? { state: 'refused', evidence, friendly: classifyProfileFailure(response.status, text).friendly } : { state: 'unknown' };
  } catch { return { state: 'unknown' }; }
}

/** Validates current execution eligibility without issuing a model request. */
export async function verifyActivity(args: FetchProfileArgs, expectedId: string): Promise<void> {
  let response: Response;
  try {
    response = await fetch(args.proxyUrl.replace(/\/$/, '') + '/activity', {
      headers: observationHeaders(args.token),
      signal:AbortSignal.timeout(15_000),
    });
  } catch { throw new ProxyTransportError(profileNetworkFailure().friendly); }
  if (!response.ok) {
    const text = await response.text();
    throw new ProxyTransportError(classifyProfileFailure(response.status,text).friendly, response.headers.get('x-request-id') ?? undefined, responseEvidence(response.status,text));
  }
  let body: {activity_id?:string};
  try { body=await response.json() as {activity_id?:string}; } catch { throw new ProxyTransportError('서버의 활동 응답을 읽지 못했습니다. 다시 연결해 주세요.'); }
  if (!expectedId || body.activity_id !== expectedId) throw new ProxyTransportError('활동 정보가 바뀌었습니다. 참여 코드를 다시 확인해 주세요.');
}
