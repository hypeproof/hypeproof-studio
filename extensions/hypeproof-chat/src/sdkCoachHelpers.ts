import { responseEvidence } from "./activityAvailability.ts";
// #282 — PURE mapping from a resolved cohort profile to Claude Agent SDK
// options, plus the SDK-tool → host-approval mapping. No `vscode`, no SDK
// import: safe to unit-test and typecheck standalone (extension pure/
// orchestration split convention).
//
// This encodes the pedagogy → runtime contract that lets us BUY the engine
// (Agent SDK) while KEEPING the moat: a cohort profile decides which tools the
// coach may touch, how bounded the loop is, and that every tool use passes the
// manual-approve gate. Nothing here calls a model. The gate itself embodies the
// verification_reflex / delegation_judgment assets (docs/seven-assets.md) — the
// student decides whether to delegate each consequential action to the coach.

// Type-only import — erased at build/strip time, so this file stays a leaf
// module that Node can run standalone in the smoke tests.
import { stallNotice } from "./coachIdentity.ts";
import { rateLimitStallText, TRANSPORT_FAILURE_SOLO, type SeatAudience } from "./seatVocabulary.ts";
import type {
  AgentDefinition,
  HookCallback,
  HookCallbackMatcher,
  HookEvent,
  HookJSONOutput,
  Options as AgentSdkOptions,
} from "@anthropic-ai/claude-agent-sdk";
import { createHash } from "node:crypto";
import * as path from "node:path";
// Explicit .ts specifiers: the leaf/pure-module graph must load under
// `node --experimental-strip-types` (smoke tests) which resolves specifiers
// literally; esbuild + tsc (allowImportingTsExtensions) accept them.
import { BLANK_BROWSER_URL, browserOpenUrl, isLoopbackUrl } from "./browserControlHelpers.ts";
import { browserTargetInline, UNKNOWN_HOST_TEXT } from "./browserTargetHost.ts";
import { writeTargetsOf } from "./writeApprovalPaths.ts";
import { writeEditOf } from "./writeApprovalChange.ts";
import { relativeEscapes } from "./workspaceRouting.ts";
import { runsAppBundleProgram } from "./appBundleExec.ts";
import { linkCommandVerdict, shellUnreadable } from "./shellLinkPolicy.ts";
import {
  MCP_BROWSER_OPEN,
  MCP_BROWSER_SCREENSHOT,
  MCP_BROWSER_TOOLS,
  MCP_BROWSER_READ,
  MCP_BROWSER_CLICK,
  MCP_BROWSER_TYPE,
  MCP_LIVE_PREVIEW_START,
  MCP_PAGE_PDF_SAVE,
  MCP_BROWSER_EXTRA_TOOLS,
  MCP_CR_BROWSER_TOOLS,
  MCP_CR_VERIFY_TOOLS,
  MCP_BROWSER_SELECT,
} from "./browserMcp.ts";
import { GOOGLE_AUTOMATION_MCP_TOOLS, APPS_SCRIPT_MCP_TOOLS, ALL_AUTOMATION_MCP_TOOLS } from "./googleAutomationMcp.ts";
import { MCP_MEMORY_REMEMBER } from "./memoryRememberTool.ts";
import { MCP_PUBLISH_SITE, sitePublishAllowed } from "./publish/publishContract.ts";
import { CLIENT_TURN_ID_HEADER, validClientTurnId } from "./clientTurnId.ts";
import { isCurriculumRuntimeEnabled } from "./curriculumRuntime.ts";
import type { ActionRequest, ResolvedProfile } from "./protocol";
import { SDK_BINARY_MIN_BYTES, SDK_BINARY_VERSION } from "./sdkBinaryManifest.ts";
import { isDestructiveCommand } from "./shellPolicy.ts";
import { presetAsksBeforeChanges, type ApprovalPresetId } from "./approvalPreset.ts";
import { destructiveStaysInFolder } from "./shellFolderScope.ts";
import { readOutward } from "./shellOutward.ts";
import { denialFor, denialToolText, toolFeatureName, type DenialCause, type DenialSource } from "./denialSource.ts";
import { masDistribution } from "./distribution.ts";
import { TurnDelayClock, TurnDelayError, type TurnDelayPolicy } from "./turnDelay.ts";

/**
 * The only permission mode a coach session runs in. It must be passed
 * explicitly: since SDK 0.3.286 an omitted `permissionMode` is left to Claude
 * Code, which on third-party providers (a gateway is one) starts in `auto`, so
 * a classifier rather than canUseTool would decide tool calls (0.3.299
 * `sdk.d.ts` Options.permissionMode). `default` routes every call that needs a
 * decision through canUseTool (evaluateSdkToolUse).
 */
export const SDK_PERMISSION_MODE = "default" as const;
export type AgentPermissionMode = typeof SDK_PERMISSION_MODE;

/** Subset of Claude Agent SDK `Options` we drive from a cohort profile. */
export interface AgentCoachOptions {
  /** The cohort system prompt (fetched from the worker /v1/profile prompt). */
  systemPrompt: string;
  /** Resolved model id (same alias the proxy path uses). */
  model: string;
  /**
   * Tools this cohort is permitted to use. Enforced inside `canUseTool` (deny
   * anything not listed) — NOT passed to the SDK `allowedTools`, because an
   * `allowedTools` entry auto-approves and bypasses `canUseTool` entirely. Empty
   * = chat-only.
   */
  permittedTools: string[];
  /**
   * In-process MCP tools this cohort may use (#282 P2 slice 2) — the
   * `mcp__hypeproof__*` browser tools when `sdk_tools.browser` is granted.
   * Kept SEPARATE from `permittedTools` because SDK `Options.tools` is the
   * BUILT-IN base tool set only; MCP tools arrive via `mcpServers`, which the
   * orchestration layer registers exactly when this list is non-empty. Every
   * call still routes through canUseTool. Empty = no browser MCP.
   */
  permittedMcpTools: string[];
  /**
   * SDK subagent-invocation tool names this cohort may use (#282 P2 slice 3)
   * — ["Task", "Agent"] when `sdk_tools.subagents` is granted, [] otherwise.
   * Non-empty ⇒ buildSdkQueryOptions attaches the 코드리뷰어/리서처
   * AgentDefinitions (tools = intersection with `permittedTools`). Every
   * delegation AND every subagent tool call still routes through canUseTool
   * (sdk.d.ts CanUseTool carries `agentID` for sub-agent-context calls).
   */
  permittedAgentTools: string[];
  /**
   * Permission mode. We keep "default" (no auto-approvals) so every tool use
   * falls through to `canUseTool`, where the host modal gates it — that gate is
   * the pedagogy, not overhead. We never auto-approve for a cohort, and never
   * bypass for minors.
   */
  permissionMode: AgentPermissionMode;
  /** Hard turn cap so a beginner's loop stays bounded. */
  maxTurns: number;
  /**
   * Front-line orchestrator (ADR 0011) — present only when the Service served
   * a roster this seat may use (orchestratorBindingFor: adult, valid roster).
   * Absent = today's path, byte for byte. When present, buildSdkQueryOptions
   * attaches no SDK `agents`, takes the host's hooks, and sends the
   * attribution headers and env pins of spec §4.1.
   */
  orchestrator?: OrchestratorBinding;
}

export interface ProfileToAgentCtx {
  model: string;
  /** Cohort system prompt text (the tuned Korean coaching script). */
  systemPrompt: string;
  /**
   * The served roster, as A4's parser hands it over (`profile.orchestrator`
   * once validated). Absent or null = no orchestrator. A disabled form
   * (`{ enabled: false, reason }`) is not a roster and is ignored here.
   */
  orchestrator?: ServedRosterView | null;
}

// Real worker `game.template_tier` values (worker/src/profiles/types.ts).
// Game tiers (kids-basic/kids-rich/teen/pro-3d) are kids/teen cohorts — guided,
// minor bounds. The WORKSHOP tiers below are the professional adult cohorts:
// "search-webapp" (예시치과 clinical workshop) and "website" (website-copyclone,
// 치과 원장 v2 — added in #273). Anything NOT in this set — including a tier
// we don't recognize or a missing field — is treated as a minor game cohort
// (fail closed). Since #282 Phase 2 the tier drives AUDIENCE bounds only
// (maxTurns + the minor write-strip); file-tool eligibility is owned by the
// worker profile's `sdk_tools` (ADR 0003). Keep in sync with types.ts.
const WORKSHOP_TIERS = new Set(["search-webapp", "website"]);

/**
 * Whether this cohort is a minor/guided audience — used to tighten loop bounds.
 * Fails closed: an unknown or missing tier is treated as a minor cohort so the
 * strictest bounds apply.
 */
export function isMinorTier(profile: ResolvedProfile): boolean {
  const tier = profile.game?.template_tier ?? "";
  return !WORKSHOP_TIERS.has(tier);
}

// #282 Phase 2 — exact Agent SDK tool names granted per sdk_tools flag. These
// are the SDK's CamelCase built-in tool names (sdk.d.ts `Options.tools`).
// There is deliberately no shell mapping: no profile flag can grant Bash.
const SDK_READ_TOOL_NAMES = ["Read", "Grep", "Glob"] as const;
// 2026-08-19 — MultiEdit 추가. 아동 트랙은 "여러 곳을 한 번에" 고치는 일이 잦은데
// (아이: "비 멈추고 제방 쌓고 점프 넣어줘") Edit 만 있으면 코치가 호출을 N 번으로
// 쪼갠다 → 턴 소진(maxTurns)·왕복 지연·저장 N 번. 게이트의 WRITE_TOOLS 에는 이미
// multiedit 이 있어 승인·workspace 봉쇄 정책은 그대로 적용된다.
const SDK_WRITE_TOOL_NAMES = ["Write", "Edit", "MultiEdit"] as const;

/**
 * Tell the coach where it actually is (#428).
 *
 * Passing `systemPrompt` as a string REPLACES the SDK's default preamble, and
 * that preamble is what normally carries the working-directory env block — the
 * same block Claude Code itself injects. With `settingSources: []` on top (no
 * CLAUDE.md), the coach was left with zero knowledge of its own cwd while its
 * tools resolved against it correctly. Asked "내 워킹디렉토리 절대경로", it
 * listed the RIGHT files under an invented "/app/workdir".
 *
 * There is no shell to fall back on either — `permittedToolsFor` can never
 * grant Bash, so the coach cannot run `pwd` to recover. The path has to be
 * given, and it has to come from here: `cwd` is per-student (each cohort has
 * its own workspace_root under a different home dir), so it cannot live in the
 * worker's cohort prompt.
 */
export function withWorkspaceContext(
  systemPrompt: string,
  cwd?: string,
  /**
   * 워크스페이스에 지금 있는 파일들 (루트 기준 상대경로). 경로만 알려 주는 것으로는
   * 부족했다 — 2026-07-26 실측에서 코치는 cwd 를 받고도 `Glob` → `ls` → `find ~` 로
   * "여기 뭐가 있지"를 툴로 물었고, 한 턴의 151초 중 120초를 거기 썼다. Claude Code
   * 가 세션 시작에 디렉터리 구조를 미리 넣어 주는 것과 같은 이유다: **물어볼 필요가
   * 없으면 안 묻는다.** 코호트 워크스페이스는 파일이 몇 개 안 되므로 비용이 없다.
   */
  files?: readonly string[],
): string {
  if (!cwd) return systemPrompt;
  const listing =
    files === undefined
      ? ""
      : files.length === 0
        ? "Files: (비어 있음 — 아직 아무것도 만들지 않았다)\n"
        : `Files:\n${files.map((f) => `  ${f}`).join("\n")}\n`;
  return (
    systemPrompt +
    "\n\n<env>\n" +
    `Working directory (absolute): ${cwd}\n` +
    listing +
    "파일이나 폴더의 경로를 말할 때는 반드시 위 절대경로를 기준으로 답한다. 추측하거나 지어내지 않는다.\n" +
    "파일 도구(Read/Write/Edit)에는 **절대경로**를 넘긴다. 위 목록에 있는 파일을 찾으려고 탐색하지 않는다.\n" +
    "</env>"
  );
}

/**
 * Which tools a cohort may use. Conservative and fail-closed by design:
 * - the WORKER PROFILE owns file-tool policy (`sdk_tools`, ADR 0003 / #282
 *   Phase 2): `read` → Read/Grep/Glob, `write` → Write/Edit. Absent flags
 *   grant nothing — a cohort with no `sdk_tools` is chat-only, and the client
 *   never infers tools from the tier anymore (the pre-Phase-2 tier heuristic
 *   is gone; the tier now only drives audience bounds like maxTurns).
 * - MINOR-SAFETY INVARIANT: write tools are stripped for minor tiers even if
 *   a profile mistakenly carries write:true — defense-in-depth on top of the
 *   worker harness's child_sdk_write FAIL. Minors never gain write capability.
 * - WebSearch + WebFetch only where the cohort profile explicitly opted in
 *   (`tools.web_search`, sourced from the worker), matching the trust-tiering
 *   pedagogy.
 */
export function permittedToolsFor(profile: ResolvedProfile): string[] {
  const tools: string[] = [];
  if (profile.sdk_tools?.read === true) {
    tools.push(...SDK_READ_TOOL_NAMES);
  }
  // 2026-08-11 — minor tier 스트립을 걷어낸다. 도구 정책의 owner 는 워커
  // 프로필의 sdk_tools 다(ADR 0003). 클라이언트가 tier 로 한 번 더 깎으면
  // 프로필이 명시적으로 연 권한이 조용히 사라지고, 그때 코치는 도구가 있다고
  // 믿은 채 실패한다(#476 의 오진 패턴). shell·browser·subagents 는 여전히
  // 프로필 게이트 + 하네스 hard fail 로 아동에게 닫혀 있다.
  if (profile.sdk_tools?.write === true) {
    tools.push(...SDK_WRITE_TOOL_NAMES);
  }
  // epic #431 — shell. Profile-gated only, no separate minor strip: a minor
  // cohort grants it by simply not setting the flag. Arbitrary commands are
  // intended; `evaluateSdkToolUse` routes every one of them to the approval
  // modal, and shellPolicy decides which ones additionally refuse to be
  // remembered by "항상 허용".
  if (profile.sdk_tools?.shell === true) {
    tools.push("Bash");
  }
  if (profile.tools?.web_search === true) {
    // Web research = search (find sources) + fetch (open and read them). Granting
    // WebSearch without WebFetch is claude-code half — the coach can find a
    // reference URL but not read it. Both route through canUseTool (SEARCH_TOOLS
    // includes "webfetch") → approval path. No minor cohort profile opts into
    // web_search today, so WebFetch lands only on adult workshop tiers — the
    // gate is the worker profile, same owner as sdk_tools.
    tools.push("WebSearch", "WebFetch");
  }
  return tools;
}

// ── Front-line orchestrator boundary (ADR 0011; spec §3.2, §4.1, §5.1, §5.4) ──
// The Service may serve a versioned roster of helper agents on /v1/profile
// (`orchestrator`, format hps-agent-roster/1). The coach then delegates
// through one host-run MCP tool (consult) and gets a deterministic check tool
// (site_check). This block decides, from the served roster, what the SDK
// boundary does — grants, headers, env, hooks — and nothing else: parsing the
// roster is A4's agentRoster.ts, which hands over a value matching
// ServedRosterView. No roster → every function here behaves exactly as before.

/** The roster format this build understands; also the `x-hps-orchestrator` value. */
export const ORCHESTRATOR_FORMAT = "hps-agent-roster/1";

/** Short names A4 registers on the in-process "hypeproof" MCP server. */
export const CONSULT_TOOL_NAME = "consult";
export const SITE_CHECK_TOOL_NAME = "site_check";
/** Full names as the model and canUseTool see them (`mcp__<server>__<tool>`). */
export const MCP_CONSULT = "mcp__hypeproof__consult";
export const MCP_SITE_CHECK = "mcp__hypeproof__site_check";
export const MCP_ORCHESTRATOR_TOOLS = [MCP_CONSULT, MCP_SITE_CHECK] as const;

/**
 * The approval kind consult uses (spec §5.1). It is in the
 * `hypeproofChat.requireApprovalFor` enum but not its default (A1), so a
 * consult runs without a modal unless a machine asks for one.
 */
export const CONSULT_HELPER_KIND = "consultHelper";

/**
 * The model id the CLI names for its background calls on orchestrator seats
 * (`ANTHROPIC_DEFAULT_HAIKU_MODEL`). Without it, under ANTHROPIC_AUTH_TOKEN,
 * those calls use "the main model" (llm-gateway-protocol). The gateway still
 * resolves the aux model itself (spec §4.2); this only keeps the request
 * body from naming the coach's model.
 */
export const ORCHESTRATOR_AUX_MODEL = "claude-haiku-5-5";

/**
 * What A2 reads from a served roster. A4's parsed type is richer (titles,
 * purposes, caps, models, coach_brief); any value with these fields fits.
 */
export interface ServedRosterView {
  format: string;
  id: string;
  version: string;
  checks?: readonly string[];
  agents: ReadonlyArray<{ name: string; role: string; enabled?: boolean }>;
}

/** What the SDK boundary keeps once a served roster passed orchestratorBindingFor. */
export interface OrchestratorBinding {
  rosterId: string;
  rosterVersion: string;
  /** consult is granted: the roster has at least one enabled helper or advisor. */
  consult: boolean;
  /** site_check is granted: the roster lists the check. */
  siteCheck: boolean;
}

// Both values go into HTTP header values (`x-hps-roster: <id>@<version>`), so
// they must be header-safe as well as well-formed: no space, colon or newline.
const ROSTER_ID = /^[a-z][a-z0-9-]{0,39}$/;
const ROSTER_VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}(?:-[0-9A-Za-z.-]{1,32})?$/;

/**
 * The orchestrator binding for this seat, or null when there is none.
 * Fails closed:
 * - MINOR-SAFETY INVARIANT (spec §5.4, REQ-M23 extended): a minor or unknown
 *   tier, or a cohort flagged `minor_cohort`, never gets the orchestrator —
 *   no consult, no checks, no headers — even if the Service served a roster
 *   (it should not: serializer + harness `child_orchestrator`). Same posture
 *   as permittedAgentToolsFor.
 * - Anything but a well-formed roster is no roster: wrong format, an unsafe
 *   id or version, or not exactly one coach named "coach". The disabled
 *   form `{ enabled: false, reason }` has no format and lands here too.
 */
export function orchestratorBindingFor(
  profile: ResolvedProfile,
  roster: ServedRosterView | null | undefined,
): OrchestratorBinding | null {
  if (!roster || typeof roster !== "object") return null;
  if (isMinorTier(profile) || profile.minor_cohort === true) return null;
  if (roster.format !== ORCHESTRATOR_FORMAT) return null;
  if (typeof roster.id !== "string" || !ROSTER_ID.test(roster.id)) return null;
  if (typeof roster.version !== "string" || !ROSTER_VERSION.test(roster.version)) return null;
  const agents = Array.isArray(roster.agents) ? roster.agents : [];
  const coaches = agents.filter((a) => !!a && a.role === "coach");
  if (coaches.length !== 1 || coaches[0].name !== "coach") return null;
  const consult = agents.some(
    (a) => !!a && (a.role === "helper" || a.role === "advisor") && a.enabled === true,
  );
  const siteCheck = Array.isArray(roster.checks) && roster.checks.includes("site_check");
  return { rosterId: roster.id, rosterVersion: roster.version, consult, siteCheck };
}

/**
 * Which in-process MCP tools a cohort may use (#282 P2 slice 2). Same
 * ownership and fail-closed posture as permittedToolsFor:
 * - the WORKER PROFILE owns the policy: `sdk_tools.browser === true` grants
 *   the three hypeproof browser tools as one unit. Absent/false → none.
 * - Age and tier do not strip it (2026-10-05). A child cohort that opts in
 *   still browses in the hardened session (harness child_browser_session_safe).
 * - A2: a served roster adds `consult` (≥1 enabled helper or advisor) and
 *   `site_check` (listed in `checks`), after the browser tools and only for
 *   adults (orchestratorBindingFor). These two do NOT imply the browser grant,
 *   so the list can be non-empty for a cohort without it: register the
 *   browser tools from MCP_BROWSER_TOOLS ∩ this list, not from its length.
 *   Without a roster the result is exactly today's.
 */
export function permittedMcpToolsFor(
  profile: ResolvedProfile,
  roster?: ServedRosterView | null,
): string[] {
  const tools: string[] = [];
  if (profile.sdk_tools?.browser === true) {
    // CR-02 — the Experiment Browser tools join only behind the Curriculum Runtime switch.
    tools.push(
      ...(isCurriculumRuntimeEnabled(profile)
        ? [...MCP_BROWSER_TOOLS, ...MCP_BROWSER_EXTRA_TOOLS, ...MCP_CR_BROWSER_TOOLS, ...MCP_CR_VERIFY_TOOLS]
        : [...MCP_BROWSER_TOOLS, ...MCP_BROWSER_EXTRA_TOOLS]),
    );
  }
  const orchestrator = orchestratorBindingFor(profile, roster);
  if (orchestrator?.consult) tools.push(MCP_CONSULT);
  if (orchestrator?.siteCheck) tools.push(MCP_SITE_CHECK);
  if (!isMinorTier(profile) && profile.automations?.enabled === true && profile.automations.provider === "gmail") {
    tools.push(...GOOGLE_AUTOMATION_MCP_TOOLS);
    if (profile.automations.appsScript === true) tools.push(...APPS_SCRIPT_MCP_TOOLS);
  }
  // One-click publish: its own grant, independent of `sdk_tools.browser` — the profile's
  // `publishing` block is the owner (the same gate the toolbar button uses), minors never.
  if (sitePublishAllowed(profile.publishing, isMinorProfile(profile)).ok) tools.push(MCP_PUBLISH_SITE);
  return tools;
}

/**
 * Minor for the publish gate: the tier heuristic OR the Service's explicit `minor_cohort`
 * flag. Either one is enough to refuse — a public repository under a child's account is the
 * outward act the minor posture keeps closed.
 */
export function isMinorProfile(profile: ResolvedProfile): boolean {
  return isMinorTier(profile) || profile.minor_cohort === true;
}

// ── SDK subagents (#282 P2 slice 3, REQ-M22/M23) ─────────────────────────────
// Two READ-ONLY Korean subagents the coach can delegate to when the worker
// profile grants `sdk_tools.subagents` — the Delegation-judgment asset made
// concrete (docs/seven-assets.md §5): the coach proposes a delegation, the
// student approves it in a modal, a bounded specialist does the read-only work.
//
// canUseTool routing (load-bearing, verified against sdk.d.ts@0.3.207): a
// subagent's tool calls DO route through the PARENT query's canUseTool — the
// CanUseTool options carry `agentID?: string` ("If running within the context
// of a sub-agent, the sub-agent's ID."), so the same evaluateSdkToolUse policy
// matrix gates every subagent call. The definition-level `tools` allowlist is
// therefore defense in depth, not the only gate — but it is kept STRICT
// anyway: read-only wishlist, intersected with the cohort's permitted set.

/** The subagent-invocation tool. sdk.d.ts names it both ways across versions
 *  ("invoked via the Agent tool" / "via the Task tool"), so both names are
 *  granted/gated — the unregistered one is inert in `Options.tools`. */
export const SDK_AGENT_TOOL_NAMES = ["Task", "Agent"] as const;
const AGENT_TOOLS = new Set(["task", "agent"]);

export const SUBAGENT_CODE_REVIEWER = "코드리뷰어";
export const SUBAGENT_RESEARCHER = "리서처";

/** Base (pre-intersection) shape of a HypeProof subagent. */
export interface SubagentBaseDefinition {
  description: string;
  prompt: string;
  /** Read-only tool WISHLIST — intersected with the cohort's permitted set. */
  tools: readonly string[];
  maxTurns: number;
}

// Belt over suspenders: even if a base definition drifts, these can never be
// granted to a subagent. Mirrors the parent invariants (shell never grantable;
// this slice ships NO web tools and NO writes on subagents).
const SUBAGENT_DISALLOWED_TOOLS = [
  "Bash",
  "Write",
  "Edit",
  "NotebookEdit",
  "WebSearch",
  "WebFetch",
] as const;

/**
 * The read-only subagent catalog. Keys are the `subagent_type` values the
 * model uses AND the student-facing names in the delegation modal — Korean by
 * design. Wishlist tools are the read-only built-ins only; a definition that
 * drifts wider is clamped by buildSubagentDefinitions (intersection) and by
 * SUBAGENT_DISALLOWED_TOOLS.
 */
export const SUBAGENT_DEFINITIONS: Readonly<Record<string, SubagentBaseDefinition>> = {
  [SUBAGENT_CODE_REVIEWER]: {
    description:
      "참가자의 워크스페이스 파일(HTML/CSS/JS)을 읽고 코드 리뷰 피드백을 주는 읽기 전용 리뷰어. 코드를 고치지 않고 리뷰만 한다.",
    prompt: [
      "당신은 HypeProof Studio의 코드리뷰어입니다. 참가자(성인 워크숍)의 워크스페이스 파일을 읽고 리뷰합니다.",
      "",
      "규칙:",
      "- 읽기 전용입니다. 파일을 수정하거나 새로 만들지 않고, 리뷰 의견만 돌려줍니다.",
      "- 워크스페이스 안의 파일만 읽습니다.",
      "- 한국어 존댓말로, 친근하지만 전문적으로 씁니다. 참가자를 주눅 들게 하지 않되 실질적인 지적을 아끼지 않습니다.",
      "",
      "리뷰 형식:",
      "1. 잘한 점 — 구체적으로 2~3가지 (파일·부분을 짚어서)",
      "2. 개선점 — 중요한 순서로, 각 항목에 파일 경로와 이유를 함께",
      "3. 다음 한 걸음 — 지금 바로 시도할 수 있는 가장 작은 개선 1가지",
      "",
      "전체 코드를 다시 써 주지 말고, 바꿀 곳과 방향만 짚어 주세요 — 고치는 것은 참가자와 코치의 몫입니다.",
    ].join("\n"),
    tools: SDK_READ_TOOL_NAMES,
    maxTurns: 10,
  },
  [SUBAGENT_RESEARCHER]: {
    description:
      "워크스페이스 안의 문서(md/txt/html 등)를 읽고 정리·요약해 주는 읽기 전용 리서처. 웹에는 접근하지 않는다.",
    prompt: [
      "당신은 HypeProof Studio의 리서처입니다. 참가자의 워크스페이스 안 문서를 읽고 질문에 답합니다.",
      "",
      "규칙:",
      "- 읽기 전용입니다. 파일을 수정하지 않습니다.",
      "- 웹 검색·외부 자료 접근은 하지 않습니다. 근거는 오직 워크스페이스 안의 파일입니다.",
      "- 답할 때 근거가 된 파일 경로를 함께 적습니다.",
      "- 워크스페이스에서 근거를 찾지 못하면 지어내지 말고 '워크스페이스에서 찾을 수 없어요'라고 말합니다.",
      "- 한국어 존댓말로, 간결하고 구조적으로 정리합니다.",
    ].join("\n"),
    tools: SDK_READ_TOOL_NAMES,
    maxTurns: 10,
  },
};

/**
 * Which subagent-invocation tool names a cohort may use. Same ownership and
 * fail-closed posture as permittedToolsFor / permittedMcpToolsFor:
 * - the WORKER PROFILE owns the policy: `sdk_tools.subagents === true` grants
 *   the Agent/Task tool (and with it the read-only subagent catalog). Absent/
 *   false → none.
 * - Age and tier do not strip it (2026-10-05).
 */
export function permittedAgentToolsFor(profile: ResolvedProfile): string[] {
  if (profile.sdk_tools?.subagents === true) {
    return [...SDK_AGENT_TOOL_NAMES];
  }
  return [];
}

/**
 * Materialize the SDK `agents` option from the base catalog: each subagent's
 * `tools` is the INTERSECTION of its read-only wishlist and the cohort's
 * permitted set — a read-only cohort's 코드리뷰어 can never Write even if a
 * definition drifts, and a chat-only cohort's subagents get `tools: []`.
 * `tools` is ALWAYS set explicitly (possibly empty): omitting it would inherit
 * ALL tools from the parent (sdk.d.ts AgentDefinition.tools — "If omitted,
 * inherits all tools from parent"), which is exactly the widening this
 * function exists to prevent. `disallowedTools` is the second belt.
 */
export function buildSubagentDefinitions(
  permittedTools: readonly string[],
  defs: Readonly<Record<string, SubagentBaseDefinition>> = SUBAGENT_DEFINITIONS,
): Record<string, AgentDefinition> {
  const out: Record<string, AgentDefinition> = {};
  for (const [name, def] of Object.entries(defs)) {
    out[name] = {
      description: def.description,
      prompt: def.prompt,
      tools: def.tools.filter((t) => permittedTools.includes(t)),
      disallowedTools: [...SUBAGENT_DISALLOWED_TOOLS],
      // model omitted → inherit the main (gateway-clamped) model.
      maxTurns: def.maxTurns,
    };
  }
  return out;
}

/**
 * 한 턴에 허용할 SDK 턴 수.
 *
 * 성인 20 은 **실측으로 부족함이 확인됐다** (2026-07-26): 멀티페이지 사이트를
 * 만드는 한 요청이 툴 54회를 썼고 두 번 연속 예산 소진으로 죽었다. #457 노트에
 * "지금 올리면 낭비를 감춘 채 넘어간다 — 다시 재본 뒤에 판단한다"고 미뤄 뒀던
 * 그 재측정이 그것이다.
 *
 * 낭비 쪽을 먼저 걷어냈다: 상대경로 흡수 + 워크스페이스 목록 주입으로 탐색이
 * 사라지고(한 턴의 80%), 탭 정리로 재확인이 줄었다. 그 위에서 60 으로 올린다.
 *
 * 60 은 **잠정값**이다. 고친 코드로 같은 시나리오를 다시 재기 전까지는 근거가
 * "54 를 봤으니 그보다 넉넉히" 수준이다. 재측정 후 조정한다.
 *
 * 미성년 6 은 건드리지 않는다 — 이건 성능이 아니라 대상 연령 경계다.
 */
export function maxTurnsFor(profile: ResolvedProfile): number {
  // 2026-08-19 실기기 — 미성년 6 은 "대상 연령 경계"가 아니라 **편집 예산**이었다.
  // 게스트의 세상 트랙에서 한 턴이 Read 1 + Edit 5 = 6 을 그대로 채우고
  // "Reached maximum number of turns (6)" 로 죽었다(아이 화면엔 Edit ✓ 다섯 줄만
  // 남고 마무리 말이 없다). 편집 루프에 필요한 예산으로 올린다 — 폭주 방어는
  // 턴 수가 아니라 max_tokens 상한(워커, 아동 8k)과 스톨 감시가 한다.
  return isMinorTier(profile) ? 20 : 60;
}

// ── SDK native binary resolution (#282 W4a, docs/sdk-bundling.md §5) ─────────
// The Agent SDK spawns a vendored native `claude` CLI. Packaged Studio builds
// exclude node_modules, so the binary must be resolvable from OUTSIDE the app:
// the SDK checks `options.pathToClaudeCodeExecutable` FIRST, arbitrary path,
// no node_modules requirement (doc §2.1). Resolution order (REQ-M24):
//   1. explicit setting  — hypeproofChat.sdkBinaryPath (instructor/dev
//      override; used as-is if the file exists);
//   2. env override      — HPS_SDK_BINARY (e2e/CI seam; same contract);
//   3. seeded location   — the per-user dir scripts/seed-sdk-binary.sh
//      installs to, accepted ONLY when the seed-time integrity marker checks
//      out (isSeededBinaryTrusted);
//   4. node_modules      — dev environments: no explicit path is passed and
//      the SDK's own optionalDependency lookup runs;
//   5. none of the above — the orchestration layer throws SdkUnavailableError
//      and the caller falls back to the proxy coach (REQ-M7, unchanged).
// Everything here is pure (fs probes injected) so the order is unit-testable.

/**
 * THE single definition of where a seeded binary lives (the seed script and a
 * future in-app downloader must write to exactly this path):
 *   darwin — ~/Library/Application Support/HypeProof-Studio/sdk/<version>/claude
 *   win32  — %APPDATA%\HypeProof-Studio\sdk\<version>\claude.exe
 *   linux  — ${XDG_CONFIG_HOME:-~/.config}/HypeProof-Studio/sdk/<version>/claude
 * "HypeProof-Studio" matches the app's dataFolderName (branding-swap REQ-J3),
 * but the path is deliberately FIXED rather than derived from globalStorageUri
 * so the shell seeder and the extension agree without a running app, and dev
 * hosts (plain VS Code, data folder "Code") still find a seeded binary.
 * The binary is versioned per SDK release: a dependency bump changes the dir,
 * so a stale binary is simply never resolved (doc §6 "Version skew").
 */
export function seededSdkBinaryPath(args: {
  platform: string;
  homeDir: string;
  env?: Record<string, string | undefined>;
  version?: string;
}): string {
  const version = args.version ?? SDK_BINARY_VERSION;
  const env = args.env ?? {};
  if (args.platform === "win32") {
    const base = env.APPDATA && env.APPDATA.length > 0
      ? env.APPDATA
      : path.win32.join(args.homeDir, "AppData", "Roaming");
    return path.win32.join(base, "HypeProof-Studio", "sdk", version, "claude.exe");
  }
  if (args.platform === "darwin") {
    return path.posix.join(
      args.homeDir,
      "Library",
      "Application Support",
      "HypeProof-Studio",
      "sdk",
      version,
      "claude",
    );
  }
  // linux + anything else POSIX-ish (XDG convention).
  const base = env.XDG_CONFIG_HOME && env.XDG_CONFIG_HOME.length > 0
    ? env.XDG_CONFIG_HOME
    : path.posix.join(args.homeDir, ".config");
  return path.posix.join(base, "HypeProof-Studio", "sdk", version, "claude");
}

/** Seed-time integrity marker written next to the binary (same for .exe). */
export function sdkBinaryMarkerPath(binaryPath: string): string {
  return `${binaryPath}.verified.json`;
}

/** Contents of the `.verified.json` marker the seed script writes. */
export interface SdkBinaryMarker {
  sdkVersion: string;
  /** Byte size of the extracted binary, measured at seed time. */
  size: number;
  /** SRI sha512 of the TARBALL that was verified at seed time. */
  tarballSha512: string;
  verifiedAt?: string;
}

/** Parse + shape-validate a marker file's raw text. null = not trustable. */
export function parseSdkBinaryMarker(raw: string | null | undefined): SdkBinaryMarker | null {
  if (!raw) return null;
  try {
    // Strip a UTF-8 BOM before parsing. `seed-sdk-binary.ps1` runs under
    // Windows PowerShell 5.1 on venue machines, where `Out-File -Encoding utf8`
    // ALWAYS emits EF BB BF — and `JSON.parse` of a BOM-prefixed string throws. The marker
    // then read as "malformed", isSeededBinaryTrusted said no, and the seeded
    // claude.exe was never used: every Windows machine silently fell back to
    // the proxy-only runtime despite a correct, verified seed. The seeder now
    // writes BOM-less UTF-8, but this stays so machines seeded by an older
    // script are repaired by the update rather than needing a re-seed.
    const parsed = JSON.parse(raw.replace(/^\uFEFF/, "")) as Record<string, unknown>;
    if (
      typeof parsed.sdkVersion !== "string" ||
      typeof parsed.size !== "number" ||
      !Number.isFinite(parsed.size) ||
      parsed.size <= 0 ||
      typeof parsed.tarballSha512 !== "string" ||
      !parsed.tarballSha512.startsWith("sha512-")
    ) {
      return null;
    }
    return {
      sdkVersion: parsed.sdkVersion,
      size: parsed.size,
      tarballSha512: parsed.tarballSha512,
      ...(typeof parsed.verifiedAt === "string" ? { verifiedAt: parsed.verifiedAt } : {}),
    };
  } catch {
    return null;
  }
}

/** What the fs probe reports about a candidate binary file. */
export interface SdkBinaryStat {
  exists: boolean;
  /** X_OK for the current user (on win32 the probe reports existence). */
  executable: boolean;
  /** Byte size; 0/absent when the file doesn't exist. */
  size: number;
}

/**
 * The W4a integrity gate for a SEEDED binary (never applied to the explicit
 * setting/env overrides — those are operator assertions). Cheap by design:
 * sha512 over ~229 MiB at every coach turn is too slow, so the full hash runs
 * ONCE at seed time (scripts/seed-sdk-binary.sh) and the runtime trusts
 * marker presence + exact size match + a coarse minimum floor. See the trust
 * model note in sdkBinaryManifest.ts.
 */
export function isSeededBinaryTrusted(args: {
  stat: SdkBinaryStat;
  markerRaw: string | null | undefined;
  /** Expected SDK version (defaults to the pinned manifest version). */
  version?: string;
  minBytes?: number;
}): { ok: true } | { ok: false; reason: string } {
  const version = args.version ?? SDK_BINARY_VERSION;
  const minBytes = args.minBytes ?? SDK_BINARY_MIN_BYTES;
  if (!args.stat.exists) return { ok: false, reason: "seeded binary not found" };
  if (!args.stat.executable) return { ok: false, reason: "seeded binary is not executable" };
  const marker = parseSdkBinaryMarker(args.markerRaw);
  if (!marker) return { ok: false, reason: "missing or malformed .verified.json marker" };
  if (marker.sdkVersion !== version) {
    return {
      ok: false,
      reason: `marker sdkVersion "${marker.sdkVersion}" does not match expected "${version}"`,
    };
  }
  if (args.stat.size !== marker.size) {
    return {
      ok: false,
      reason: `binary size ${args.stat.size} does not match seed-time size ${marker.size}`,
    };
  }
  if (args.stat.size < minBytes) {
    return { ok: false, reason: `binary size ${args.stat.size} below sanity floor ${minBytes}` };
  }
  return { ok: true };
}

export type SdkBinarySource = "setting" | "env" | "seeded" | "node-modules";

export type SdkBinaryResolution =
  | {
      available: true;
      source: SdkBinarySource;
      /**
       * Absolute path to pass as `pathToClaudeCodeExecutable`. Undefined for
       * source "node-modules": no override is passed and the SDK's own
       * optionalDependency lookup runs (dev behavior, unchanged).
       */
      path?: string;
    }
  | { available: false; reasons: string[] };

/** Injected candidates — the orchestration layer supplies real fs probes. */
export interface SdkBinaryCandidates {
  /** hypeproofChat.sdkBinaryPath setting (empty/undefined = unset). */
  settingPath?: string;
  /** HPS_SDK_BINARY env var (e2e/CI). */
  envPath?: string;
  /** Probe result for the seededSdkBinaryPath location. */
  seeded?: { path: string; stat: SdkBinaryStat; markerRaw: string | null };
  /** Whether the SDK platform package's binary resolves from node_modules. */
  nodeModulesAvailable: boolean;
  /** fs.existsSync seam for the setting/env candidates. */
  fileExists: (p: string) => boolean;
  version?: string;
}

/**
 * Resolve the claude binary per the REQ-M24 order. Pure: every probe is
 * injected. An unset/invalid higher-priority candidate FALLS THROUGH (with a
 * recorded reason) rather than failing the whole chain — a stale setting on a
 * dev machine must not disable the node_modules path.
 */
export function resolveSdkBinary(c: SdkBinaryCandidates): SdkBinaryResolution {
  // REQ-STUDIO-MAS-DISTRIBUTION — a Mac App Store build runs no agent binary from any source.
  if (masDistribution()) return { available: false, reasons: ["Mac App Store build: no agent binary"] };
  const reasons: string[] = [];

  const setting = c.settingPath?.trim();
  if (setting) {
    if (c.fileExists(setting)) return { available: true, source: "setting", path: setting };
    reasons.push(`hypeproofChat.sdkBinaryPath is set but no file exists at ${setting}`);
  }

  const envPath = c.envPath?.trim();
  if (envPath) {
    if (c.fileExists(envPath)) return { available: true, source: "env", path: envPath };
    reasons.push(`HPS_SDK_BINARY is set but no file exists at ${envPath}`);
  }

  if (c.seeded) {
    const verdict = isSeededBinaryTrusted({
      stat: c.seeded.stat,
      markerRaw: c.seeded.markerRaw,
      version: c.version,
    });
    if (verdict.ok) return { available: true, source: "seeded", path: c.seeded.path };
    reasons.push(`seeded binary at ${c.seeded.path} rejected: ${verdict.reason}`);
  }

  if (c.nodeModulesAvailable) return { available: true, source: "node-modules" };
  reasons.push("no SDK platform binary in node_modules (packaged build?)");

  return { available: false, reasons };
}

// ── SDK JS module resolution (#282 W4b, docs/sdk-bundling.md §5 step 1) ──────
// W4a made the native `claude` BINARY resolvable outside node_modules. But the
// SDK JS itself (`sdk.mjs`) is still loaded via a variable-specifier dynamic
// import in sdkCoach.loadSdk — esbuild never bundles it, so a PACKAGED build
// (no node_modules) fails that import and falls back to the proxy coach even
// with a seeded binary (the W4b gap). W4b vendors the SDK JS + its runtime
// closure into the built-in under `dist/vendor/node_modules`, and loadSdk tries
// that copy first.
//
// Why UNDER dist/: scripts/inject-builtin-extensions.sh AND the fork's
// prepare_vscode.sh re-inject BOTH ship the extension by copying `dist/`
// wholesale (`cp -r dist`), so a vendor tree under dist/ rides along on both
// paths with NO vscodium-base change — exactly how the version stamp survives
// the re-inject by writing the SOURCE package.json.
//
// Why a real `node_modules` subtree: `sdk.mjs` is NOT self-contained — it
// `import`s `ajv/dist/runtime/*` and `ajv-formats/dist/formats` at runtime.
// Node resolves those bare specifiers by walking up from sdk.mjs, so the deps
// MUST sit in a sibling `node_modules` (the 229 MB platform binary packages are
// EXCLUDED — those reach students via the W4a seed, not the app bundle).
//
// These resolvers are pure (fileExists injected) so the path logic is unit-
// tested; sdkCoach supplies the real __dirname (the dist/ dir at runtime) + the
// fs probe. Absent vendor + absent node_modules is handled downstream: the
// import throws and loadSdk maps it to SdkUnavailableError → proxy fallback
// (REQ-M7, unchanged).

/** Bare npm specifier for the SDK — used for the dev (node_modules) path. */
export const SDK_JS_SPECIFIER = "@anthropic-ai/claude-agent-sdk";

/**
 * Vendored SDK entry, RELATIVE to the extension's dist/ dir (where the esbuild
 * CJS bundle runs → __dirname). `sdk.mjs` is the package `exports["."]` default;
 * its own `import "ajv/..."` resolves from the sibling vendor/node_modules tree.
 * scripts/inject-builtin-extensions.sh writes exactly this layout.
 */
export const VENDORED_SDK_ENTRY_SUBPATH = path.posix.join(
  "vendor",
  "node_modules",
  "@anthropic-ai",
  "claude-agent-sdk",
  "sdk.mjs",
);

/**
 * Vendored zod ESM entry (zod v4 `exports["."].import` = ./index.js), RELATIVE
 * to dist/. Loaded by loadZod for the browser MCP tool input schemas; absent →
 * loadZod returns null and the coach runs browser-less (graceful).
 */
export const VENDORED_ZOD_ENTRY_SUBPATH = path.posix.join(
  "vendor",
  "node_modules",
  "zod",
  "index.js",
);

export type VendoredModuleResolution =
  | { source: "vendored"; entryPath: string }
  | { source: "node-modules"; specifier: string };

function resolveVendoredModule(
  subpath: string,
  specifier: string,
  distDir: string | undefined,
  fileExists: (p: string) => boolean,
): VendoredModuleResolution {
  if (distDir) {
    const entryPath = path.join(distDir, subpath);
    if (fileExists(entryPath)) return { source: "vendored", entryPath };
  }
  return { source: "node-modules", specifier };
}

/**
 * Resolve where to load the Agent SDK JS from: the vendored copy under
 * `<dist>/vendor` (packaged built-in) when present, else the bare specifier so
 * Node's own node_modules lookup runs (dev/standalone). No distDir (e.g. the
 * ESM smoke context where __dirname is undefined) also falls to the specifier.
 */
export function resolveSdkModule(args: {
  distDir?: string;
  fileExists: (p: string) => boolean;
  specifier?: string;
}): VendoredModuleResolution {
  return resolveVendoredModule(
    VENDORED_SDK_ENTRY_SUBPATH,
    args.specifier ?? SDK_JS_SPECIFIER,
    args.distDir,
    args.fileExists,
  );
}

/**
 * Same resolution for zod (the SDK's peer dep, needed only for the browser MCP
 * tool schemas): vendored copy → bare "zod" (dev) → (downstream) loadZod null.
 */
export function resolveZodModule(args: {
  distDir?: string;
  fileExists: (p: string) => boolean;
}): VendoredModuleResolution {
  return resolveVendoredModule(VENDORED_ZOD_ENTRY_SUBPATH, "zod", args.distDir, args.fileExists);
}

// ── Worker gateway env construction (#282 Phase 1, REQ-M6/M13) ──────────────
// The Agent SDK routes model calls to `${ANTHROPIC_BASE_URL}/v1/messages` and
// authenticates with `Authorization: Bearer ${ANTHROPIC_AUTH_TOKEN}`. Our
// worker gateway (worker/src/routes/messages.ts, #316) serves POST /v1/messages
// and verifies the SAME workshop tokens as /v1/chat/completions — the classroom
// Anthropic key never leaves the worker. These helpers are pure so the
// URL-derivation and no-local-API-key invariants are unit-testable.

/**
 * Derive the SDK's ANTHROPIC_BASE_URL from the extension's proxyUrl setting.
 * `hypeproofChat.proxyUrl` is the OpenAI-compat base ENDING IN /v1 (e.g.
 * "https://api.hypeproof-ai.xyz/v1"); the SDK appends "/v1/messages" itself,
 * so the /v1 suffix must be stripped or every call would hit /v1/v1/messages.
 */
export function anthropicBaseUrlFor(proxyUrl: string): string {
  let url = proxyUrl.trim().replace(/\/+$/, "");
  if (/\/v1$/i.test(url)) {
    url = url.slice(0, -"/v1".length).replace(/\/+$/, "");
  }
  return url;
}

/** Directory name (under the user's app-data root) for the coach's own CLI config. */
export const SDK_CONFIG_DIR_NAME = "claude-config";

/**
 * Auto-compaction window pinned for every coach session (A2, spec §4.1).
 *
 * Since Claude Code 2.1.285 a session behind a custom ANTHROPIC_BASE_URL uses
 * "the 1M context window of models that have one (Opus 4.7+, Sonnet 5+)".
 * 2.1.207 did not know the 5.5 ids and assumed 200K; 2.1.299 does, so a seat
 * served `claude-sonnet-5-5` would compact about five times later, with
 * requests to match. In the 2.1.299 binary the env value wins over settings
 * and is capped by the model's own window (`Math.min(modelWindow, value)`), so
 * a gateway alias such as `hypeproof-default` (assumed 200K) is unchanged and
 * a 1M id compacts where it did on 0.3.207. Every seat gets it, orchestrator
 * or not: the 1M default came with the engine bump, not with the orchestrator.
 * Raise it only after §9 measures the cost.
 */
export const SDK_AUTO_COMPACT_WINDOW_TOKENS = 200_000;

/**
 * Header names this module owns in ANTHROPIC_CUSTOM_HEADERS. A line from the
 * ambient environment that names one is dropped before ours are added.
 */
const OWNED_HEADER_LINE =
  /^\s*x-hps-(effort|turn-id|funding-source|lesson-binding|lesson-step|help-mode|agent|agent-call|roster|orchestrator|store-run)\s*:/i;

/**
 * #749 (AE-14) — the seat a CLI session belongs to: this student, on this
 * cohort profile, under this frozen lesson version.
 *
 * Why it has to exist. The vendored CLI persists a full verbatim transcript of
 * every turn (`persistSession` defaults on and we never set it), and it files
 * those transcripts under a slug derived from `cwd` — which is the COHORT's
 * shared workspace folder, identical for every student on the machine. So on a
 * shared classroom PC one student's transcripts land in the same directory as
 * the next student's, and none of the product's removal affordances reach them:
 * "대화 지우기" clears workspaceState only. Measured 2026-09-08 on a dev
 * machine: 65 project directories, ~10 MB, 15 transcript files for one workshop
 * workspace.
 *
 * The seat is a directory-name discriminator, not an authenticator, which is
 * why a truncated digest is enough. The token itself is never written — the
 * same move `nativeHistoryScope` already makes for native-trial seats.
 */
export function coachSeatKey(seat: {
  profileId?: string;
  lessonVersion?: string;
  tokenDigest?: string;
}): string {
  const part = (value: string | undefined, fallback: string) => {
    // A path segment on every platform we ship: Windows rejects most of what a
    // profile id could legally contain, so allowlist rather than blocklist.
    const safe = (value ?? "").trim().replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 48);
    return safe || fallback;
  };
  return [
    part(seat.profileId, "profile"),
    part(seat.lessonVersion, "nolesson"),
    part(seat.tokenDigest, "anon"),
  ].join("~");
}

/**
 * #749 (AE-14) - the seat key for one coach run, derived from what the run
 * already carries. The token is hashed here and never stored; only the digest
 * reaches the filesystem.
 */
export function coachSeatKeyFor(run: {
  token?: string;
  profile?: { profile_id?: string; lesson?: { version?: string } };
}): string {
  return coachSeatKey({
    profileId: run.profile?.profile_id,
    lessonVersion: run.profile?.lesson?.version,
    tokenDigest: run.token
      ? createHash("sha256").update(run.token).digest("hex").slice(0, 12)
      : undefined,
  });
}

/**
 * #749 (AE-14, 중복 실행 방지) - seats with a coach turn already in flight.
 *
 * Nothing prevented two concurrent runs for one seat before this. Two runs
 * share a workspace and one approval-modal queue, so they interleave file
 * writes and either one's modal can answer the other's question. The webview
 * disables Send while streaming, but that is a UI state, not a guard: the host
 * keeps `activeStreams` as a Map keyed per stream and its send path never
 * consults `hasActiveStream()` (that gates lesson change and history clear
 * only), so a queued send, a second panel, or a host-side retry reaches the
 * runtime directly.
 *
 * Keyed by seat, not globally: two cohorts open on one machine stay
 * independent, and the same student's second turn is the case worth refusing.
 *
 * NOT SDK-specific, despite living in this file. #749 first shipped the lock
 * inside `runSdkCoach`, which left the whole proxy runtime — and the SDK's own
 * `SdkUnavailableError` fallback, which runs the proxy path after the lock has
 * already been released — with no guard at all, while REQ-M37 claimed flatly
 * that a seat runs one turn at a time. The guard now wraps the runtime dispatch
 * in the host so both paths and the fallback are covered, and the names say so.
 */
const seatsInFlight = new Set<string>();

/** Which seats are mid-run right now. */
export function coachSeatsInFlight(): readonly string[] {
  return [...seatsInFlight];
}

/**
 * Refusal for a second concurrent turn on one seat. Deliberately NOT an
 * SdkUnavailableError: that class means "fall back to the proxy", which would
 * run the duplicate turn on the other runtime - the exact outcome this guard
 * exists to prevent.
 */
export class CoachConcurrentRunError extends Error {
  // A plain field, not a TS parameter property: the smoke tests load this
  // module under `node --experimental-strip-types`, which rejects those.
  readonly seatKey: string;
  constructor(seatKey: string) {
    super("이미 실행 중인 요청이 있어요. 끝나거나 중지한 뒤에 다시 보내주세요.");
    this.name = "CoachConcurrentRunError";
    this.seatKey = seatKey;
  }
}

/**
 * Hold the seat for the duration of `run`, refusing a concurrent second run.
 * Call this around the WHOLE turn — including any runtime fallback — not around
 * one runtime, or the fallback escapes it.
 */
export async function withCoachSeatLock<T>(seatKey: string, run: () => Promise<T>): Promise<T> {
  if (seatsInFlight.has(seatKey)) throw new CoachConcurrentRunError(seatKey);
  seatsInFlight.add(seatKey);
  try {
    return await run();
  } finally {
    // finally, not a release at the tail: an abort or a mid-stream throw must
    // not leave the seat wedged for the rest of the session.
    seatsInFlight.delete(seatKey);
  }
}

/**
 * Where the coach's `claude` subprocess keeps ITS config — deliberately NOT the
 * user's `~/.claude` (REQ-M13).
 *
 * The CLI reads stored Claude Code / Claude Desktop OAuth credentials from its
 * config dir and those OUTRANK `ANTHROPIC_AUTH_TOKEN`. On any machine where a
 * human has ever run `claude` (every dev box, and any student who tried the CLI),
 * the coach then authenticates to our gateway with that person's personal
 * account instead of the workshop token. The gateway rejects it with 401 and the
 * turn dies — while the workshop token itself is perfectly valid.
 *
 * Measured 2026-07-28 on Windows against api.hypeproof-ai.xyz. The CLI sent
 * `authorization: Bearer sk-ant-oat01-…` plus `anthropic-beta: …,oauth-2025-04-20,…`
 * and got 401 `authentication_failed` nine times; pointing CLAUDE_CONFIG_DIR at an
 * empty directory made the SAME token succeed on the first attempt. This is the
 * same class of leak REQ-M13 already scrubs `ANTHROPIC_API_KEY` for — the stored
 * credential file was simply the hole the env scrub could not see.
 *
 * Pure (string derivation only); the caller creates the directory.
 */
export function sdkConfigDirFor(
  baseEnv: Record<string, string | undefined>,
  /**
   * #749 — appended so one seat's CLI state cannot land in another's directory.
   * Omitted → exactly the previous shared path, so a caller that has not been
   * updated (and every existing test) behaves as before.
   */
  seatKey?: string,
  /**
   * #3640 — a Dev review sets this (devSdkConfigRoot) so the coach's CLI state
   * lives inside the review's Dev state folder and is removed with it. Omitted →
   * the home/APPDATA path above, unchanged.
   */
  root?: string,
): string {
  const seat = seatKey?.trim() ? `/${seatKey.trim()}` : "";
  const rootDir = root?.trim();
  if (rootDir) return `${rootDir}${seat}`;
  // Windows: %APPDATA%\HypeProof-Studio\… (beside the seeded SDK binary).
  // macOS/Linux: ~/.hypeproof-studio/… — both sit with the rest of our per-user
  // state, so wiping a student's Studio data removes this with everything else.
  const appData = baseEnv.APPDATA?.trim();
  if (appData) return `${appData}/HypeProof-Studio/${SDK_CONFIG_DIR_NAME}${seat}`;
  const home = baseEnv.HOME?.trim() || baseEnv.USERPROFILE?.trim();
  if (home) return `${home}/.hypeproof-studio/${SDK_CONFIG_DIR_NAME}${seat}`;
  // No home at all (locked-down CI): a relative dir still beats inheriting ~/.claude.
  return `.hypeproof-studio/${SDK_CONFIG_DIR_NAME}${seat}`;
}

/**
 * #3640 — the coach's CLI config root inside an isolated Dev app's global storage.
 * Only the Dev app (the same name test as testStateCandidates) gets one; a release
 * or any other app name gets undefined, so its path stays sdkConfigDirFor's home path.
 */
export function devSdkConfigRoot(appName: string, globalStoragePath: string): string | undefined {
  return appName === "HypeProof Studio Dev" && globalStoragePath.trim() ? `${globalStoragePath}/claude-config` : undefined;
}

/**
 * Build the subprocess env for the SDK. The TS SDK REPLACES the subprocess
 * env with `options.env` (it does not merge), so the caller's base env
 * (process.env) is spread to keep PATH/HOME, then:
 * - ANTHROPIC_BASE_URL / ANTHROPIC_AUTH_TOKEN route auth'd calls to the worker
 *   gateway (the workshop token IS the credential — REQ-M6);
 * - ambient Anthropic credentials/provider switches are scrubbed so a dev
 *   machine's ANTHROPIC_API_KEY (which outranks AUTH_TOKEN) or a Bedrock/
 *   Vertex switch can never bypass the gateway. No local API key is ever
 *   required or honored on this path (REQ-M13).
 */
export function buildSdkGatewayEnv(
  baseEnv: Record<string, string | undefined>,
  args: {
    effort?: "low" | "medium" | "high";
    turnId?: string;
  fundingSource?: string;
  /** #751 U3 — the lesson binding this turn EXPECTS (from the profile it was started under). An expectation, never a selector. */
  lessonBinding?: string;
  /** #751 G2 — the lesson step on screen and the learner's help mode for this turn. Teaching pointers the Service re-checks; never grants. */
  lessonStep?: string;
  helpMode?: string;
  /** Epic #3418 D2 — `<item_id>@<version>` of the installed store skill this turn runs; the Service composes it. */
  storeRun?: string;
    proxyUrl: string;
    token: string;
    /** 작업 폴더 절대경로 — 워커가 `x-hps-workspace` 로 받아 시스템 블록에 넣는다. */
    workspace?: string;
    /** 작업 폴더의 파일 목록 (루트 기준 상대). */
    workspaceFiles?: readonly string[];
    /**
     * #507 — 지금 떠 있는 라이브 서버 주소. 워커가 `x-hps-preview-url` 로 받아
     * 시스템 블록에 넣는다. 안 떠 있으면 보내지 않는다 — 없는 주소를 지어내는
     * 것보다 침묵이 낫고, 워커가 "아직 없다"는 사실 쪽 문구를 낸다.
     */
    previewUrl?: string;
    /** 동시 툴 실행 상한. 기본 2 — 병렬 권한 요청이 SDK 제어 채널을 끊는다. */
    maxToolConcurrency?: number;
    /** Coach-owned CLI config dir. Defaults to sdkConfigDirFor(baseEnv). */
    configDir?: string;
    /**
     * A2 — set only on an orchestrator seat (orchestratorBindingFor). Adds the
     * spec §4.1 attribution headers and env pins; absent = today's env.
     */
    orchestrator?: OrchestratorBinding;
  },
): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...baseEnv };
  // Scrub anything that could shadow the gateway routing or bearer token.
  delete env.ANTHROPIC_API_KEY;
  delete env.CLAUDE_CODE_USE_BEDROCK;
  delete env.CLAUDE_CODE_USE_VERTEX;
  // An ambient OAuth token outranks ANTHROPIC_AUTH_TOKEN exactly like an API key.
  delete env.CLAUDE_CODE_OAUTH_TOKEN;
  env.ANTHROPIC_BASE_URL = anthropicBaseUrlFor(args.proxyUrl);
  env.ANTHROPIC_AUTH_TOKEN = args.token;
  // Bundled CLI 0.3.207 starts an unawaited generate_session_title request
  // beside the first SDK prompt unless this switch is set. That paid helper
  // competes with the learner's turn for the native-trial single request lease
  // (trial_busy/429). Studio owns its conversation title; never inherit an
  // ambient opt-in to the CLI's separate model-generated terminal title.
  env.CLAUDE_CODE_DISABLE_TERMINAL_TITLE = "1";
  // REQ-M6 — the coach process sends no usage data, update check or feature-flag request past our gateway, and starts
  // no telemetry exporter from the ambient settings. Windows reads variable names without case, so
  // another spelling is removed first.
  for (const name of Object.keys(env)) if (/^(CLAUDE_CODE_(DISABLE_NONESSENTIAL_TRAFFIC|ENABLE_TELEMETRY)|ENABLE_BETA_TRACING_DETAILED|BETA_TRACING_ENDPOINT)$/i.test(name)) delete env[name];
  env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = "1";
  // The env scrub above cannot reach credentials stored on DISK. The CLI reads
  // those from its config dir and prefers them over ANTHROPIC_AUTH_TOKEN, so the
  // coach must get a config dir of its own or the workshop token is ignored
  // (REQ-M13 — see sdkConfigDirFor for the measurement).
  env.CLAUDE_CONFIG_DIR = args.configDir?.trim() || sdkConfigDirFor(baseEnv);

  // #431 — 동시 툴 실행을 묶는다.
  //
  // 2026-07-27 실측: 코치가 서브에이전트 4개를 **병렬로** 띄운 직후 모든 툴 호출이
  // `Tool permission request failed: Error: Stream closed` 로 무너졌다 — 한 턴에
  // 28건, 산출물 0. 같은 서브에이전트가 1개일 때는 멀쩡히 돌았다.
  //
  // 방아쇠는 서브에이전트 자체가 아니라 **동시성**으로 보인다. 그 전 빌드에서는
  // 툴마다 승인 모달이 떠서 사람이 하나씩 눌렀고, 그것이 우연히 직렬화 장치였다.
  // 승인을 자동 허용으로 바꾸자 권한 요청이 한꺼번에 쏟아졌다.
  //
  // 그래서 능력을 끄는 대신(subagents: false) 동시성만 제한한다. 병렬 수집의
  // 이점은 2개까지 남기고, 채널을 무너뜨리는 폭주는 막는다.
  env.CLAUDE_CODE_MAX_TOOL_USE_CONCURRENCY = String(args.maxToolConcurrency ?? 2);

  // #431 — 작업 폴더를 **헤더로** 보낸다.
  //
  // 시스템 프롬프트에 붙이는 방법은 통하지 않는다: 워커가 클라이언트 `system` 을
  // 통째로 교체한다(주입 방지 설계). 그래서 #428·#457·07-26 세 번의 수정이 전부
  // 무력이었고, 코치는 SDK 경로에서 자기 작업 폴더를 한 번도 받은 적이 없다.
  //
  // 형식은 SDK 가 정한다 (vendor bridge.mjs 확인): `ANTHROPIC_CUSTOM_HEADERS` 를
  // 개행으로 나누고 각 줄을 첫 `:` 에서 이름/값으로 가른다. 따라서 값 안에 개행이
  // 있으면 안 되고 — 파일 목록의 구분자는 퍼센트 인코딩해서 넘긴다. 한글 폴더명도
  // 같은 이유로 인코딩이 필요하다(HTTP 헤더는 바이트 안전해야 한다).
  // Owned headers never inherit an ambient course choice or correlation ID.
  // The orchestrator names (spec §4.1, §14: agent, agent-call, roster,
  // orchestrator) are reserved too, on every seat: an ambient variable must
  // never claim an agent identity or a roster for the coach.
  const inheritedHeaders = (env.ANTHROPIC_CUSTOM_HEADERS ?? '').split('\n')
    .filter(line => !OWNED_HEADER_LINE.test(line)).join('\n').trim();
  if (inheritedHeaders) env.ANTHROPIC_CUSTOM_HEADERS = inheritedHeaders;
  else delete env.ANTHROPIC_CUSTOM_HEADERS;
  delete env.CLAUDE_CODE_EFFORT_LEVEL;
  const custom: string[] = [];
  if(args.fundingSource){if(!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(args.fundingSource))throw Error('invalid funding source');custom.push(`x-hps-funding-source: ${args.fundingSource}`);}
  if (args.effort) custom.push(`x-hps-effort: ${args.effort}`);
  if (args.storeRun !== undefined) {
    if (!/^ski_[0-9a-f]{32}@[1-9]\d{0,5}$/.test(args.storeRun)) throw Error('invalid store run');
    custom.push(`x-hps-store-run: ${args.storeRun}`);
  }
  if (args.lessonBinding && /^(token:[a-f0-9]{16}|[a-f0-9]{32})$/.test(args.lessonBinding)) custom.push(`x-hps-lesson-binding: ${args.lessonBinding}`);
  // A help mode is meaningful only for a named step: the Service refuses one without it, so neither goes out alone.
  if (args.lessonStep && /^[a-zA-Z0-9_-]{1,64}$/.test(args.lessonStep)) {
    custom.push(`x-hps-lesson-step: ${args.lessonStep}`);
    if (args.helpMode && /^[a-z_]{1,32}$/.test(args.helpMode)) custom.push(`x-hps-help-mode: ${args.helpMode}`);
  }
  // REQ-STUDIO-TURN-ID — ANTHROPIC_CUSTOM_HEADERS is fixed for the CLI process, i.e. for
  // the turn, so every request the CLI makes for this user message carries the same id.
  if (validClientTurnId(args.turnId)) custom.push(`${CLIENT_TURN_ID_HEADER}: ${args.turnId}`);
  if (args.workspace?.trim()) {
    custom.push(`x-hps-workspace: ${encodeURIComponent(args.workspace.trim())}`);
  }
  if (args.workspaceFiles?.length) {
    custom.push(
      `x-hps-workspace-files: ${encodeURIComponent(args.workspaceFiles.slice(0, 80).join("\n"))}`,
    );
  }
  // #507 — 라이브 서버 주소도 같은 통로로. 시스템 프롬프트에 직접 붙이는 길은
  // 없다(워커가 클라이언트 system 을 통째로 교체한다 — 위 주석 참조).
  if (args.previewUrl?.trim()) {
    custom.push(`x-hps-preview-url: ${encodeURIComponent(args.previewUrl.trim())}`);
  }
  // A2 (spec §4.1) — an orchestrator seat says who is speaking on every CLI
  // request. ANTHROPIC_CUSTOM_HEADERS is process-wide, so the coach identity
  // also rides on the CLI's own background calls; the request-class header
  // (turned on below) is what tells those apart at the gateway. Every label
  // only ever reduces what a request gets (§4.2), so none needs to be secret.
  if (args.orchestrator) {
    const { rosterId, rosterVersion } = args.orchestrator;
    // Header values: the same checks orchestratorBindingFor applies, again
    // here because this function is exported on its own.
    if (!ROSTER_ID.test(rosterId) || !ROSTER_VERSION.test(rosterVersion)) throw Error("invalid roster identity");
    custom.push(`x-hps-orchestrator: ${ORCHESTRATOR_FORMAT}`);
    custom.push(`x-hps-agent: coach@${rosterVersion}`);
    custom.push(`x-hps-roster: ${rosterId}@${rosterVersion}`);
    // Behind a custom base URL the CLI sends x-claude-code-request-class
    // (main | subagent | workflow | compaction | auxiliary) only with this
    // opt-in (llm-gateway-protocol; Claude Code 2.1.273+).
    env.CLAUDE_CODE_GATEWAY_HINT_HEADERS = "1";
    env.ANTHROPIC_DEFAULT_HAIKU_MODEL = ORCHESTRATOR_AUX_MODEL;
    // Bash or legacy agent work stays in the foreground, inside the turn the
    // learner is watching (sub-agents doc: "runs the subagent in the
    // foreground, in every kind of session").
    env.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS = "1";
  }
  if (custom.length) {
    const existing = (env.ANTHROPIC_CUSTOM_HEADERS ?? "").trim();
    env.ANTHROPIC_CUSTOM_HEADERS = existing ? `${existing}\n${custom.join("\n")}` : custom.join("\n");
  }
  // A2 — keep compaction where 0.3.207 had it (see SDK_AUTO_COMPACT_WINDOW_TOKENS).
  // Always set, so an ambient value is overwritten rather than inherited.
  env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = String(SDK_AUTO_COMPACT_WINDOW_TOKENS);
  return env;
}

/**
 * The `Options.tools` list from the cohort's grants: built-ins only. A name
 * from SDK_DENIED_TOOLS or an MCP name (REQ-M19) never gets in, whatever the
 * permitted set says. Order is kept, so a list without such names comes back
 * unchanged — which is every list profileToAgentOptions produces today. On an
 * orchestrator seat the Agent/Task invoker is dropped too (ADR 0011 §2).
 */
function sdkBuiltinTools(names: readonly string[], orchestrator = false): string[] {
  return names.filter(
    (n) =>
      sdkDeniedToolReason(n) === undefined &&
      !n.startsWith("mcp__") &&
      !(orchestrator && AGENT_TOOLS.has(n.toLowerCase())),
  );
}

// ── Orchestrator hooks: they may report, never grant (A2; A1 note E9) ───────

/**
 * The hook events an orchestrator seat may register (spec §14: PreToolUse for
 * the diff guard, PostToolUse for the site-check summary). Every other event
 * is dropped — a PermissionRequest hook, for one, can answer `allow` and skip
 * canUseTool altogether.
 */
export const ORCHESTRATOR_HOOK_EVENTS: readonly HookEvent[] = ["PreToolUse", "PostToolUse"];

/**
 * What a hook's answer may still carry once it leaves A4's code. A hook can
 * report (`additionalContext`), block (`permissionDecision: "deny"`,
 * `decision: "block"`, `continue: false`) or send the call to the permission
 * prompt (`"ask"`). It can never approve: the Claude Code 2.1.292 changelog
 * describes PreToolUse hook approvals as "bypassing the permission prompt",
 * and the prompt is where canUseTool — and with it evaluateSdkToolUse — runs
 * (an inference from the changelog, not observed; dropping the field costs
 * nothing either way). So:
 * - `permissionDecision` survives only as "deny" or "ask" ("allow" and
 *   "defer" are dropped), and only on PreToolUse;
 * - a top-level `decision: "approve"` is dropped ("block" is kept);
 * - rewrites (`updatedInput`, `updatedToolOutput`, `updatedMCPToolOutput`),
 *   the auto-mode `classifierContext`, `systemMessage`, `terminalSequence`
 *   and `async` answers are dropped;
 * - `hookEventName` is the event the hook is registered on.
 * Anything that is not a plain object becomes `{}`: no decision.
 */
export function sanitizeHookOutput(event: HookEvent, output: unknown): HookJSONOutput {
  if (!output || typeof output !== "object" || Array.isArray(output)) return {};
  const o = output as Record<string, unknown>;
  const safe: Record<string, unknown> = {};
  if (typeof o.continue === "boolean") safe.continue = o.continue;
  if (typeof o.stopReason === "string") safe.stopReason = o.stopReason;
  if (o.decision === "block") safe.decision = "block";
  if (typeof o.reason === "string") safe.reason = o.reason;
  const spec = o.hookSpecificOutput;
  if (spec && typeof spec === "object" && !Array.isArray(spec)) {
    const s = spec as Record<string, unknown>;
    const kept: Record<string, unknown> = {};
    if (typeof s.additionalContext === "string") kept.additionalContext = s.additionalContext;
    if (event === "PreToolUse" && (s.permissionDecision === "deny" || s.permissionDecision === "ask")) {
      kept.permissionDecision = s.permissionDecision;
      if (typeof s.permissionDecisionReason === "string") kept.permissionDecisionReason = s.permissionDecisionReason;
    }
    if (Object.keys(kept).length > 0) safe.hookSpecificOutput = { hookEventName: event, ...kept };
  }
  return safe as HookJSONOutput;
}

/**
 * The `hooks` option for an orchestrator seat: only ORCHESTRATOR_HOOK_EVENTS,
 * and every callback's answer goes through sanitizeHookOutput. A callback
 * that throws still throws: the CLI then blocks the call (2.1.288 "a matcher
 * failure … blocks the call"), the closed direction. Undefined when nothing
 * is left to register.
 */
export function guardOrchestratorHooks(
  hooks: Partial<Record<HookEvent, HookCallbackMatcher[]>> | undefined,
): Partial<Record<HookEvent, HookCallbackMatcher[]>> | undefined {
  if (!hooks || typeof hooks !== "object") return undefined;
  const guarded: Partial<Record<HookEvent, HookCallbackMatcher[]>> = {};
  for (const event of ORCHESTRATOR_HOOK_EVENTS) {
    const matchers = hooks[event];
    if (!Array.isArray(matchers)) continue;
    const kept: HookCallbackMatcher[] = [];
    for (const m of matchers) {
      if (!m || !Array.isArray(m.hooks)) continue;
      const callbacks = m.hooks
        .filter((cb): cb is HookCallback => typeof cb === "function")
        .map(
          (cb): HookCallback =>
            async (input, toolUseID, options) => sanitizeHookOutput(event, await cb(input, toolUseID, options)),
        );
      if (callbacks.length === 0) continue;
      kept.push({
        ...(typeof m.matcher === "string" ? { matcher: m.matcher } : {}),
        ...(typeof m.timeout === "number" ? { timeout: m.timeout } : {}),
        hooks: callbacks,
      });
    }
    if (kept.length > 0) guarded[event] = kept;
  }
  return Object.keys(guarded).length > 0 ? guarded : undefined;
}

/**
 * Build the SDK `query()` options for a gateway-routed coach turn — everything
 * EXCEPT the two host-bound fields (canUseTool, abortController), which the
 * orchestration layer (sdkCoach.ts) attaches. Pure and total so the full
 * option/env threading is locked by unit tests (REQ-M5/M6/M13/M16):
 * - `tools` = the cohort's permitted set (profile.sdk_tools → SDK tool names):
 *   tools NOT granted by the profile are removed from the model's context
 *   entirely — a chat-only cohort runs with `tools: []`, so Bash & co never
 *   even exist for the model. Availability only; approval is NOT implied.
 * - allowedTools stays [] — an allowedTools entry AUTO-APPROVES and bypasses
 *   canUseTool (sdk.d.ts: "auto-allowed without prompting"), which would
 *   defeat the manual-approve modal. Every surviving tool call falls through
 *   to canUseTool where evaluateSdkToolUse enforces the policy matrix;
 * - settingSources stays [] (workspace settings can't inject allow-rules);
 * - env comes from buildSdkGatewayEnv (base-URL derivation + key scrub).
 */
export function buildSdkQueryOptions(
  agent: AgentCoachOptions,
  args: {
    effort?: "low" | "medium" | "high";
    turnId?: string;
  fundingSource?: string;
  /** #751 U3 — the lesson binding this turn EXPECTS (from the profile it was started under). An expectation, never a selector. */
  lessonBinding?: string;
  /** #751 G2 — the lesson step on screen and the learner's help mode for this turn. Teaching pointers the Service re-checks; never grants. */
  lessonStep?: string;
  helpMode?: string;
  /** Epic #3418 D2 — `<item_id>@<version>` of the installed store skill this turn runs; the Service composes it. */
  storeRun?: string;
    proxyUrl: string;
    token: string;
    cwd?: string;
    baseEnv: Record<string, string | undefined>;
    /**
     * #282 W4a — resolved native `claude` binary path (resolveSdkBinary:
     * setting > HPS_SDK_BINARY > seeded). When absent the option is OMITTED
     * so the SDK's own node_modules optionalDependency lookup runs (dev).
     */
    pathToClaudeCodeExecutable?: string;
    /** 워크스페이스 파일 목록 (루트 기준 상대). withWorkspaceContext 로 전달된다. */
    workspaceFiles?: readonly string[];
    /** #507 — 떠 있는 라이브 서버 주소. 헤더로 워커에 전달된다. */
    previewUrl?: string;
    /** REQ-M13 — coach-owned CLI config dir (the host creates it). */
    configDir?: string;
    /**
     * A2 — the orchestrator host's SDK hooks (A4: diff guard on PreToolUse,
     * site-check summary on PostToolUse). Attached only when `agent` carries
     * an orchestrator binding, and only through guardOrchestratorHooks, so no
     * hook can approve a tool call. Ignored on every other seat.
     */
    hooks?: Partial<Record<HookEvent, HookCallbackMatcher[]>>;
  },
): Omit<AgentSdkOptions, "canUseTool" | "abortController"> {
  const orchestrator = agent.orchestrator;
  // #282 P2 slice 3 — the read-only subagent catalog rides on the same flag
  // that grants the Agent/Task invoker. Definition tools are the intersection
  // with the cohort's permitted set (buildSubagentDefinitions); no grant → no
  // `agents` key at all, so the model never sees a subagent. ADR 0011 §2: an
  // orchestrator seat never attaches it, whatever the caller's grant says.
  const agentTools = orchestrator ? [] : agent.permittedAgentTools;
  const agents =
    agentTools.length > 0
      ? buildSubagentDefinitions(agent.permittedTools)
      : undefined;
  const hooks = orchestrator ? guardOrchestratorHooks(args.hooks) : undefined;
  return {
    systemPrompt: withWorkspaceContext(agent.systemPrompt, args.cwd, args.workspaceFiles),
    model: agent.model,
    ...(args.effort ? {effort: args.effort} : {}),
    // Built-in base tool set ONLY — the mcp__hypeproof__* names never go here
    // (REQ-M19): Options.tools filters BUILT-INS; MCP tools are delivered via
    // mcpServers, which the orchestration layer attaches (host-bound instance)
    // exactly when the profile grants them. The Agent/Task invoker IS a
    // built-in, so it joins the base set only when the profile grants
    // subagents (REQ-M22).
    tools: sdkBuiltinTools([...agent.permittedTools, ...agentTools], orchestrator !== undefined),
    ...(agents ? { agents } : {}),
    allowedTools: [],
    settingSources: [],
    // #282 P2 slice 2 — only the mcpServers WE pass exist: project .mcp.json,
    // user settings, and plugin MCP configs are ignored, so no ambient config
    // can add tools behind the cohort profile's back.
    strictMcpConfig: true,
    // Always the explicit constant, never the caller's field: an omitted or
    // different mode would let the CLI start in auto mode (0.3.286+).
    permissionMode: SDK_PERMISSION_MODE,
    maxTurns: agent.maxTurns,
    ...(args.cwd ? { cwd: args.cwd } : {}),
    ...(args.pathToClaudeCodeExecutable
      ? { pathToClaudeCodeExecutable: args.pathToClaudeCodeExecutable }
      : {}),
    env: foregroundHelpers(agentTools, buildSdkGatewayEnv(args.baseEnv, {
      proxyUrl: args.proxyUrl,
      effort: args.effort,
      turnId: args.turnId,
      fundingSource: args.fundingSource,
      lessonBinding: args.lessonBinding,
      lessonStep: args.lessonStep,
      helpMode: args.helpMode,
      storeRun: args.storeRun,
      token: args.token,
      ...(args.configDir ? { configDir: args.configDir } : {}),
      // 시스템 프롬프트 경로는 워커가 버리므로 헤더로 보낸다 (#431).
      ...(args.cwd ? { workspace: args.cwd } : {}),
      ...(args.workspaceFiles ? { workspaceFiles: args.workspaceFiles } : {}),
      ...(args.previewUrl ? { previewUrl: args.previewUrl } : {}),
      ...(orchestrator ? { orchestrator } : {}),
    })),
    ...(hooks ? { hooks } : {}),
  };
}

/**
 * REQ-STUDIO-DELEGATION-ROW — a seat that may delegate keeps its helpers in the foreground, inside
 * the turn the learner watches and Stop aborts (the orchestrator seat pins the same variable in
 * buildSdkGatewayEnv). A backgrounded helper would return a placeholder as its answer.
 */
function foregroundHelpers(agentTools: readonly string[], env: Record<string, string | undefined>): Record<string, string | undefined> {
  if (agentTools.length > 0) env.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS = "1";
  return env;
}

/**
 * True for an AbortError from EITHER runtime. The proxy path's fetch abort raises
 * a DOMException with name "AbortError"; the SDK path throws an Error with the
 * same name (see sdkCoach `abortError()`). Both runtimes surface a user-initiated
 * stop identically, so the panel can (a) skip committing the truncated turn and
 * (b) suppress the error banner — matching the pre-#282 proxy behavior on stop,
 * minus the stray banner (a bugfix). Pure + exported so this parity is locked by
 * a smoke test rather than resting on manual stop repro.
 */
export function isAbortError(err: unknown): boolean {
  return (
    !!err &&
    typeof err === "object" &&
    (err as { name?: unknown }).name === "AbortError"
  );
}

/**
 * Map a resolved cohort profile → Agent SDK coach options. Pure and total.
 */
export function profileToAgentOptions(
  profile: ResolvedProfile,
  ctx: ProfileToAgentCtx,
): AgentCoachOptions {
  const orchestrator = orchestratorBindingFor(profile, ctx.orchestrator);
  return {
    systemPrompt: ctx.systemPrompt,
    model: ctx.model,
    permittedTools: permittedToolsFor(profile),
    permittedMcpTools: permittedMcpToolsFor(profile, ctx.orchestrator),
    // ADR 0011 §2 — with a roster served, helpers are reached through consult,
    // never through SDK subagents: no Agent/Task grant, whatever
    // `sdk_tools.subagents` says. The legacy catalog (REQ-M22) stays for every
    // seat without a roster.
    permittedAgentTools: orchestrator ? [] : permittedAgentToolsFor(profile),
    // Always gate. Minors and adults alike route every tool use through the
    // manual-approve modal — the gate is the lesson.
    permissionMode: SDK_PERMISSION_MODE,
    maxTurns: maxTurnsFor(profile),
    ...(orchestrator ? { orchestrator } : {}),
  };
}

// ── SDK stream consumption + gateway 4xx fast-fail (#320, REQ-M15) ──────────
// e2e finding: the SDK CLI retries 401/400 responses up to 10x with backoff —
// a bad/expired workshop token turned into a multi-minute SILENT hang for a
// kid. The retry attempts surface in the SDK message stream as
// `{type:"system", subtype:"api_retry", error_status, ...}` events (the e2e
// proved error_status:401 rides on them), so the loop can fast-fail on the
// FIRST such event instead of waiting out the backoff schedule.

/**
 * Gateway statuses that can never succeed by retrying on this path: the
 * workshop token is the only credential, so a 401 (rejected/expired token)
 * or 400 (request the gateway refuses outright) will fail all 10 retries
 * identically. 403 is NOT here — the worker uses it for session-window/roster
 * states that the SDK doesn't retry (they surface as a terminal error), and
 * 5xx/529 stay retryable. Capacity 429 is handled separately without an auth
 * error, because a budget refusal needs action rather than CLI backoff.
 */
export const SDK_FATAL_AUTH_STATUSES: ReadonlySet<number> = new Set([400, 401]);

/**
 * If this SDK stream event is an api_retry carrying a fatal auth-ish status
 * (400/401), return that status; otherwise null (keep consuming the stream).
 * `error_status` is null for connection errors — those stay retryable.
 */
export function sdkFatalAuthStatus(msg: Record<string, unknown>): number | null {
  if (msg["type"] !== "system" || msg["subtype"] !== "api_retry") return null;
  const status = msg["error_status"];
  return typeof status === "number" && SDK_FATAL_AUTH_STATUSES.has(status) ? status : null;
}

/** True for the SDK's retry tick (`{type:"system", subtype:"api_retry"}`). */
export function isSdkRetryEvent(msg: Record<string, unknown>): boolean {
  return msg["type"] === "system" && msg["subtype"] === "api_retry";
}

/** SDK API failures are control messages, not assistant prose. Never display
 * their raw body: a gateway error can contain private request details. A 429
 * also covers a hard budget reservation refusal, so waiting through CLI retries
 * cannot be assumed to help. Leave retry to an explicit learner action. */
function sdkApiFailure(msg: Record<string, unknown>): Error | null {
  const rateLimit = (isSdkRetryEvent(msg) && msg.error_status === 429)
    || (msg.type === 'assistant' && msg.error === 'rate_limit');
  const assistantFailure = msg.type === 'assistant' && (msg.isApiErrorMessage === true
    || ['authentication_failed','oauth_org_not_allowed','billing_error','overloaded','invalid_request','model_not_found','server_error','unknown'].includes(String(msg.error ?? '')));
  if (!rateLimit && !assistantFailure) return null;
  // REQ-M44 — a CLI line carrying the Service's own sentence (trial or pass end) ends the turn with that sentence.
  if (msg.type === 'assistant') { const line = sdkCliErrorLine(msg); if (line && sdkServiceSentence(line)) return null; }
  return Object.assign(new Error(rateLimit
    ? '요청이 제한됐어요. 이용권·사용량과 실행 중인 작업을 확인한 뒤 다시 보내 주세요. 잔액이 있어도 AI 서비스의 요청 제한이 적용될 수 있어요. (429)'
    : 'AI 서비스가 요청을 처리하지 못했어요. 작업 파일은 보존돼 있습니다. 연결과 이용권을 확인한 뒤 다시 보내 주세요.'),
    { name: 'SdkApiError', ...(rateLimit ? { status: 429 } : {}) });
}

// ── First-token / idle stall watchdog (#403) ────────────────────────────────
// The 400/401 fast-fail above only covers the credential case. Everything else
// the gateway can answer with — 429 / 529 / 5xx / a dropped connection — the
// SDK CLI retries up to 10x with backoff, and a merely SLOW first turn (long
// cohort prompt + a heavy design brief) emits no stream events at all in the
// meantime. Both look identical to a student: "생각하는 중… ✨" forever, no
// error, no way out — observed 4/4 on the heavy-design-prompt runs. The proxy
// path at least terminates with a visible error, so the SDK consumer keeps its
// own deadline for parity.

/**
 * Silence budget (ms) before a turn is declared stalled. Measured from the last
 * PROGRESS event — an `api_retry` tick deliberately does NOT renew it, or a
 * backoff schedule would extend the budget forever, which is the exact hang
 * this catches.
 *
 * Calibrated against a REAL healthy turn, not guessed (2026-07-24, seeded SDK →
 * prod gateway, copyclone prompt, "make the homepage" brief):
 *   result: success · duration 286s · 4 turns · 87 stream events
 *   thinking → Write → thinking → Bash → Write → text
 *   longest silence between events ≈ 86s (long thinking stretches; the periodic
 *   `system/thinking_tokens` events are what break the silence)
 * A healthy turn is MINUTES long here, and 86s of it can be silent. The first
 * cut of this constant was 120s — barely 34s of headroom, i.e. a slightly
 * heavier page would have had the watchdog killing turns that were working.
 * 240s is ~3x the observed worst-case gap and still bounded, which is the whole
 * point: bounded-and-visible beats forever-and-silent.
 */
export const SDK_STREAM_STALL_MS = 240_000;

/**
 * The CLI's own stream-idle limit behind a custom ANTHROPIC_BASE_URL, Claude
 * Code 2.1.299: `Math.max(CLAUDE_STREAM_IDLE_TIMEOUT_MS ?? 0, 300000)` in the
 * bundled binary, matching its changelog ("they now wait 300 seconds,
 * whether or not feature flags are loaded"). Studio's stall watchdog and the
 * busy abort below must both end a turn before this does, so the learner
 * reads Studio's Korean line rather than whatever the CLI does at 300 s.
 */
export const SDK_CLI_STREAM_IDLE_MS = 300_000;

// ── Busy notice and bounded abort (A2; spec §11.6 item 4) ───────────────────
// A rate-limit rush (429) used to look
// like nothing at all: the CLI retries it silently, and the screen stayed
// on "생각하는 중…" until the 240 s watchdog. With a busy policy attached (the
// orchestrator host attaches one: sdkBusyPolicyFor), the first busy retry of a
// turn posts one non-blocking notice, and the turn ends with its own Korean
// line after SDK_BUSY_MAX_RETRIES busy retries or SDK_BUSY_MAX_WAIT_MS of busy
// waiting, whichever comes first. 502, 503, 504 and 529 belong to turnDelay.ts,
// in every seat, and so does a class seat's 429 (classRateLimit). A first-byte-timeout retry (0.3.299 `no_response`,
// `error_status: null`) and a 500 are neither: they do not notify or count,
// and the stall watchdog still covers them.

/** api_retry statuses that mean another request holds the lease, or a rate limit. */
export const SDK_BUSY_STATUSES: ReadonlySet<number> = new Set([429]);

/** Shown once per turn, on the first busy retry (spec §11.6, verbatim). */
export const SDK_BUSY_NOTICE = "지금 요청이 많아 잠시 기다리는 중이에요. 자동으로 다시 시도합니다.";

/** The turn's last line when the busy retries run out (spec §11.6, verbatim). */
export const SDK_BUSY_ABORT_FRIENDLY =
  "지금 사용하는 사람이 많아 답을 받지 못했어요. 30초 뒤에 다시 보내 주세요. 작업 파일은 그대로 있어요.";

/**
 * Busy retries in one episode before the turn ends: the third busy `api_retry`
 * event aborts the query instead of letting the CLI wait out another delay.
 * An episode ends when a real response arrives.
 */
export const SDK_BUSY_MAX_RETRIES = 3;

/** Longest busy wait in one episode, from its first busy retry. */
export const SDK_BUSY_MAX_WAIT_MS = 90_000;

/**
 * The bounded abort. Its message is the learner-facing line, which the panel's
 * generic error path renders as is; `status` is the busy status that ended it.
 */
export class SdkBusyAbortError extends Error {
  // A plain field, not a TS parameter property: the smoke tests load this
  // module under `node --experimental-strip-types`, which rejects those.
  readonly status?: number;
  constructor(status?: number) {
    super(SDK_BUSY_ABORT_FRIENDLY);
    this.name = "SdkBusyAbortError";
    if (status !== undefined) this.status = status;
  }
}

/** What consumeSdkStream needs to notify and bound a busy wait. */
export interface SdkBusyPolicy {
  /** Called once per turn with SDK_BUSY_NOTICE. Must not block; a throw is ignored. */
  onNotice: (text: string) => void;
  /** Defaults to SDK_BUSY_MAX_RETRIES. */
  maxRetries?: number;
  /** Defaults to SDK_BUSY_MAX_WAIT_MS. */
  maxWaitMs?: number;
  /** Defaults to `new SdkBusyAbortError(status)`. */
  makeBusyError?: (status: number | undefined) => Error;
}

/**
 * The busy policy for this seat. Two kinds of seat get one:
 * - an orchestrator seat (spec §13.2 row A2);
 * - a native-trial seat (`activity_kind: "trial"`, which a bought pass also is;
 *   REQ-STUDIO-TRIAL-BUSY). The Service holds one lease per trial grant and
 *   refuses an overlapping request with `429 trial_busy` and no
 *   `x-should-retry`, so the CLI retried it 11 times over 186 s and then showed
 *   its raw "API Error: Request rejected (429)" line (observed 2026-10-18).
 *   The trial profile serves `orchestrator.enabled: false`, so the A2 gate alone
 *   never reached it.
 * Undefined elsewhere, so consumeSdkStream behaves exactly as before.
 */
export function sdkBusyPolicyFor(
  agent: Pick<AgentCoachOptions, "orchestrator"> & { activityKind?: string | null },
  onNotice: (text: string) => void,
): SdkBusyPolicy | undefined {
  return agent.orchestrator || agent.activityKind === "trial" ? { onNotice } : undefined;
}

/**
 * Student-facing stall copy. Same register as the token copy (REQ-B5): says
 * what to do, never shows a technical reason. Retrying is the real recovery —
 * the aborted turn leaves no server-side state behind.
 */
export const SDK_STALL_FRIENDLY = stallNotice();

/**
 * 턴 예산을 다 썼을 때 학생이 보는 줄.
 *
 * 예전에는 SDK 가 낸 영어 한 줄(`Reached maximum number of turns (20)`)이 그대로
 * 나갔다. 참가자에게는 고장으로 보이고, 실제로 원장은 그 자리에서 두 번 멈췄다.
 * 여기서 중요한 것은 **이게 실패가 아니라 예산 소진**이라는 사실과, 지금까지 한
 * 일이 디스크에 남아 있다는 사실을 알려 주는 것이다.
 */
export const SDK_MAX_TURNS_FRIENDLY =
  "\n\n---\n\n한 번에 할 수 있는 작업량을 다 썼어요. **저장된 변경이 있는지 작업 파일을 확인해 주세요.** " +
  "이어서 하려면 무엇을 더 할지 알려주세요 — 예: `이어서 계속해줘` 🔧";

/**
 * #749 — 나머지 종료 오류들. 벤더 SDK 는 `{type:"result"}` 를 **네 가지** 오류
 * subtype 으로 낸다(`sdk.d.ts` 의 `SDKResultError`): 턴 예산, 실행 중 오류, 비용
 * 예산, 구조화 출력 재시도 소진. 우리는 첫 번째만 처리하고 있었고, 나머지 셋은
 * delta 도 안내도 없이 떨어졌다 — 학생 화면에는 **그냥 멈춘 턴**이 남는다.
 *
 * 바로 위 SDK_MAX_TURNS_FRIENDLY 주석이 그 실패를 이미 적어 뒀다("조용히 끝나면
 * 안 된다"). 같은 실패가 넷 중 셋에 대해 열려 있었던 것뿐이다.
 *
 * 문구 규칙은 그 줄과 같다: **고장이 아니라 무슨 일이 있었는지**를 말하고, 지금까지
 * 한 일이 남아 있다는 사실을 알려 주고, 다음 행동을 하나 준다. SDK 원문(영어)은
 * 절대 그대로 내보내지 않는다.
 */
export const SDK_RESULT_ERROR_FRIENDLY: Record<string, string> = {
  error_during_execution:
    "\n\n---\n\n작업이 중간에 멈췄어요. **저장된 변경이 있는지 작업 파일을 확인해 주세요.** " +
    "무엇을 하려던 것인지 다시 알려주면 이어서 해볼게요 🔧",
  error_max_budget_usd:
    "\n\n---\n\n이번 작업에 쓸 수 있는 양을 다 썼어요. **저장된 변경이 있는지 작업 파일을 확인해 주세요.** " +
    "계속하려면 선생님께 알려주세요 🔧",
  error_max_structured_output_retries:
    "\n\n---\n\n답을 정리하는 데 계속 실패했어요. **저장된 변경이 있는지 작업 파일을 확인해 주세요.** " +
    "조금 더 작게 나눠서 다시 부탁해줄래요? 🔧",
};

/**
 * 우리가 모르는 subtype 에 쓰는 줄. **열거로 끝내지 않는 이유가 이것이다** — SDK 가
 * 다섯 번째를 추가하면 열거는 조용히 다시 뚫리지만, 이 폴백이 있으면 최악이라도
 * 침묵 대신 안내가 나간다. 원인을 단정하지 않는 문구인 것도 의도적이다: 무엇이
 * 일어났는지 모르는 상태에서 이름을 붙이면 그게 오진이 된다(REQ-M15 가 태운 이틀).
 */
export const SDK_RESULT_ERROR_FALLBACK =
  "\n\n---\n\n작업이 끝까지 가지 못했어요. **저장된 변경이 있는지 작업 파일을 확인해 주세요.** " +
  "다시 한 번 부탁하거나, 무엇을 하려던 것인지 알려주세요 🔧";

/**
 * #749 — 길이 제한에 걸려 잘린 턴.
 *
 * 이 레포의 **1번 이슈**가 정확히 이것이었다: max_tokens 로 끊긴 응답이 학생에게
 * "조용히 망가진 문서"로 도착했다(HTML 이 태그 중간에서 끊기고 `</html>` 이 없음).
 * proxy 경로는 그때 고쳐졌다 — 워커의 `TRUNCATION_NOTICE` 가 스트림에 눈에 보이는
 * 텍스트로 끼어든다.
 *
 * **agent-sdk 경로에는 그게 없다.** `/v1/messages` 는 Anthropic SSE 를 그대로
 * 통과시키므로(라우트 헤더: "VERBATIM Anthropic SSE passthrough") 워커가 아무것도
 * 끼워 넣지 않고, 클라이언트도 `stop_reason` 을 보지 않았다. 같은 1번 결함이 이
 * 런타임에서는 열린 채였고, **지금 아동 코호트 둘이 이 런타임에 있다.**
 *
 * SDK 는 런 전체의 종료 이유를 result 메시지의 `stop_reason` 으로 싣는다
 * (`sdk.d.ts` 의 `SDKResultSuccess`·`SDKResultError` 둘 다 `stop_reason: string | null`).
 * 그래서 성공 result 여도 잘렸을 수 있다 — 오류 subtype 만 보면 놓친다.
 *
 * 문구는 워커와 **같은 사실 문장**을 쓰고 다음 행동만 런타임에 맞게 바꾼다. 같은
 * 사건에 대해 경로마다 다른 말을 들으면 학생은 다른 사고라고 읽는다. 공유 문장은
 * 스모크가 워커 소스와 대조해 드리프트를 막는다(webview 미러와 같은 규율).
 */
export const SDK_TRUNCATED_FRIENDLY =
  "\n\n---\n⚠️ **응답이 길이 제한에 걸려 잘렸습니다 — 문서가 완성되지 않았어요.**\n" +
  "\"더 간결하게 다시 만들어줘\" 라고 요청하거나, 만들던 파일을 열어 어디까지 됐는지 확인해 주세요.";

/**
 * CGP-AGENT-R-008 — the model declined the request (`stop_reason: "refusal"`).
 *
 * 5.5 models return a refusal as HTTP 200 with that stop reason and usually no text
 * (docs/requirements/learning-agent-experience.md, "거절"). The proxy route appends the
 * Worker's `REFUSAL_NOTICE`; `/v1/messages` passes SSE through untouched, so on the SDK
 * path the learner got an empty turn. The fact sentence is shared with the Worker and
 * drift-checked by the smoke test; the next step adds the file check every SDK result
 * notice gives, because tools may already have run earlier in the same run (#968).
 */
export const SDK_REFUSED_FRIENDLY =
  "\n\n---\n⚠️ **AI가 안전 기준에 따라 이 요청에는 답하지 않았습니다.**\n" +
  "무엇을 하려는지 조금 더 설명해서 다시 요청해 주세요. **저장된 변경이 있는지 작업 파일을 확인해 주세요.** " +
  "계속 같은 답이 나오면 강사에게 알려 주세요.";

/**
 * 이 `result` 가 학생에게 보여줄 종료 안내가 있는지. 없으면 null(정상 종료).
 *
 * `is_error` 를 함께 보는 이유: subtype 이름 규칙에만 기대면 SDK 가 규칙을 바꾸는
 * 순간 다시 침묵한다. 둘 중 하나라도 오류를 가리키면 안내를 낸다.
 */
export function sdkResultNotice(msg: Record<string, unknown>): string | null {
  if (String(msg["type"] ?? "") !== "result") return null;
  const subtype = String(msg["subtype"] ?? "");
  // 잘림을 **먼저** 본다. 성공 result 에도 붙을 수 있고, 그때 학생에게 중요한
  // 사실은 "왜 끝났나"가 아니라 "문서가 완성되지 않았다"이기 때문이다.
  if (msg["stop_reason"] === "max_tokens") return SDK_TRUNCATED_FRIENDLY;
  // A refusal can arrive on a success result; checking error subtypes alone misses it.
  if (msg["stop_reason"] === "refusal") return SDK_REFUSED_FRIENDLY;
  if (subtype === "error_max_turns") return SDK_MAX_TURNS_FRIENDLY;
  const known = SDK_RESULT_ERROR_FRIENDLY[subtype];
  if (known) return known;
  const looksLikeError = subtype.startsWith("error") || msg["is_error"] === true;
  return looksLikeError ? SDK_RESULT_ERROR_FALLBACK : null;
}

/** Sentinel for the watchdog leg of the stream/timer race. */
const STALLED = Symbol("sdk-stream-stalled");

// ── SDK activity → what the student actually sees the coach doing (#414) ────
// The stream already carries everything: `thinking` blocks, `tool_use` blocks
// with their full input, `tool_result` blocks, and periodic
// `system/thinking_tokens` ticks with a running token estimate. Until now
// consumeSdkStream extracted ONLY `.text`, so a turn that spent 286s writing
// files, hitting a read-only path, recovering via a shell probe, and writing
// again showed the student one static line. Nothing new has to be invented
// here — this stops throwing away what already arrives.
//
// Presentation (icons, truncation, Korean framing) stays OUT of this module:
// it emits raw activity, the host maps it to the toolLog protocol the browser
// loop already renders.

export type SdkActivity = (
  | { kind: 'approval'; id: string; name: string; input: unknown; actor: 'user'|'policy'; allowed: boolean; denialSource?: DenialSource; denialDetail?: import('./denialNotice').DenialDetail }
  /** Running token estimate while the model thinks (Claude Code's "✻ …" counter). */
  | { kind: "thinking_tokens"; tokens: number }
  /** A completed thinking block. Raw model text — NOT translated (it is usually English). */
  | { kind: "thinking"; text: string }
  /**
   * The coach is about to run a tool. `id` pairs with the matching tool_result. `parent` is the
   * SDK's parent_tool_use_id: set when a helper started by that Task/Agent call made this call
   * (REQ-STUDIO-DELEGATION-ROW).
   */
  | { kind: "tool_use"; id: string; name: string; input: unknown; parent?: string }
  /**
   * That tool finished. `content` is the raw result, read only for a delegation's final response.
   * `launched` marks a helper the SDK put in the background (`tool_use_result.status`
   * async_launched / remote_launched): its content is a placeholder, not the helper's answer.
   */
  | { kind: "tool_result"; id: string; isError: boolean; reason?: string; parent?: string; content?: unknown; launched?: true }
  /** REQ-STUDIO-CONTEXT-TRIM-MARKER — the CLI compacted earlier context (`system/compact_boundary`). */
  | { kind: "compaction" }
) & {
  /**
   * #503 — SDK 가 이벤트마다 실어 보내는 자기 시각(ms). 단일 타임라인이 영속화될
   * 때 툴 줄의 `createdAt` 으로 쓴다: 호스트 시계로 다시 찍으면 창을 다시 열었을
   * 때의 정렬 근거가 우리 쪽 추정이 되어 버린다. 없으면 호출자가 시계를 준다.
   */
  at?: number;
};

/** SDK 이벤트의 `timestamp`(ISO 문자열 또는 ms)를 ms 로. 없으면 undefined. */
export function sdkEventTime(msg: Record<string, unknown>): number | undefined {
  const raw = msg["timestamp"];
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string") {
    const ms = Date.parse(raw);
    if (Number.isFinite(ms)) return ms;
  }
  return undefined;
}

/** `Read` 의 읽은 구간 표기. 범위를 안 줬으면(전체 읽기) 빈 문자열. */
function readRangeSuffix(rec: Record<string, unknown>): string {
  const num = (k: string): number | null => {
    const v = rec[k];
    return typeof v === "number" && Number.isFinite(v) ? v : null;
  };
  const offset = num("offset");
  const limit = num("limit");
  if (offset === null && limit === null) return "";
  if (offset !== null && limit !== null) return ` [${offset}~${offset + limit}]`;
  if (offset !== null) return ` [${offset}~]`;
  return ` [~${limit}]`;
}

/**
 * 툴 결과에서 사람이 읽을 첫 텍스트 한 조각. MCP/SDK 모두 content 가 문자열이거나
 * 블록 배열이므로 둘 다 받는다. 없으면 undefined — 빈 문자열로 라벨을 더럽히지 않는다.
 */
export function toolResultText(content: unknown, max = 90): string | undefined {
  const pick = (v: unknown): string | undefined => {
    if (typeof v === "string") return v;
    if (Array.isArray(v)) {
      for (const b of v) {
        if (b && typeof b === "object" && (b as { type?: unknown }).type === "text") {
          const t = (b as { text?: unknown }).text;
          if (typeof t === "string" && t.trim()) return t;
        }
      }
    }
    return undefined;
  };
  const raw = pick(content);
  if (!raw) return undefined;
  const one = raw.replace(/\s+/g, " ").trim();
  if (!one) return undefined;
  return one.length > max ? `${one.slice(0, max)}…` : one;
}

/**
 * 활동 로그에 보여 줄 경로 표기.
 *
 * 파일명만 남기던 예전 방식은 **세 가지 서로 다른 상황을 같은 글자로** 만들었다:
 *
 *   Read(/Users/…/HypeProofClinic/agent.md)  →  Read(agent.md)   정상
 *   Read(agent.md)                            →  Read(agent.md)   상대경로, 거부됨
 *   Read(/etc/passwd)                         →  Read(passwd)     워크스페이스 밖!
 *
 * 2026-07-26 실측에서 이것 때문에 같은 결함을 하루에 세 번 만나고 매번 다른
 * 원인으로 추정했다. 세 번째에야 벤더 SDK 타입을 열어 보고 확정했다.
 *
 * 이제 셋이 다르게 보인다:
 *   워크스페이스 안  → `agent.md` · `sub/a.css`   (루트 기준 상대)
 *   워크스페이스 밖  → `/etc/passwd`               (전체 경로 — 눈에 띄어야 한다)
 *   상대경로         → `./agent.md`                (흡수 전이라면 그대로 보인다)
 */
export function displayPath(value: string, workspaceRoot?: string): string {
  if (!path.isAbsolute(value)) return value.startsWith(".") ? value : `./${value}`;
  if (!workspaceRoot) return value;
  const rel = path.relative(workspaceRoot, value);
  // `..` 로 시작하면 루트 밖이다 — 축약하지 않고 전체를 보여 준다.
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return value;
  return rel;
}

/**
 * The one input field worth showing next to a tool name, in Claude Code's
 * `Write(index.html)` spirit. Falls back to a compact JSON clip so an unknown
 * tool still shows something real instead of a bare name.
 */
export function summarizeToolInput(
  name: string,
  input: unknown,
  max = 60,
  workspaceRoot?: string,
  // REQ-E3 / CGP-AGENT-R-006 — learner-facing lines pass true: a `url` shows as `host · label`, never the full URL.
  opts: { urlHostOnly?: boolean } = {},
): string {
  if (!input || typeof input !== "object") return "";
  const rec = input as Record<string, unknown>;
  const clip = (v: string): string => {
    const one = v.replace(/\s+/g, " ").trim();
    return one.length > max ? `${one.slice(0, max)}…` : one;
  };
  // Ordered by how identifying the field is, not by tool — the same key means
  // the same thing across tools, and unknown tools get the same treatment.
  for (const key of ["file_path", "path", "command", "url", "query", "pattern", "prompt", "description"]) {
    const v = rec[key];
    if (typeof v === "string" && v.length > 0) {
      if (key === "url" && opts.urlHostOnly) return clip(browserTargetInline(v, { workspaceRoot: workspaceRoot ?? null }));
      if (key !== "file_path" && key !== "path") return clip(v);
      // 파일 읽기는 **어디를 읽었는지**까지 보여 준다. 큰 파일을 다룰 때 코치는
      // Grep 으로 위치를 찾고 그 구간만 읽는 것이 정상 패턴인데(Claude Code 자신도
      // 그렇게 한다), 라벨이 파일명만 보여 주면 `Read(index.html)` 다섯 번이
      // "다른 구간 다섯 번"인지 "같은 걸 다섯 번"인지 구분되지 않는다. 2026-07-27
      // 실측에서 편집 구간 391초를 낭비로 볼지 정상으로 볼지 판정하지 못했다.
      return clip(displayPath(v, workspaceRoot) + readRangeSuffix(rec));
    }
  }
  try {
    return clip(JSON.stringify(rec));
  } catch {
    return "";
  }
}

/**
 * Pull every displayable activity out of ONE SDK stream event. Pure; returns []
 * for events that carry nothing to show (text deltas, init, result).
 */
export function extractSdkActivity(msg: Record<string, unknown>): SdkActivity[] {
  const type = String(msg["type"] ?? "");
  const at = sdkEventTime(msg);
  const stamp = (a: SdkActivity): SdkActivity => (at === undefined ? a : { ...a, at });

  if (type === "system" && msg["subtype"] === "thinking_tokens") {
    const tokens = msg["estimated_tokens"];
    return typeof tokens === "number" ? [stamp({ kind: "thinking_tokens", tokens })] : [];
  }
  if (type === "system" && msg["subtype"] === "compact_boundary") return [stamp({ kind: "compaction" })];

  // tool_use rides on assistant messages; tool_result comes back on user ones.
  if (type !== "assistant" && type !== "user") return [];
  const content = (msg["message"] as Record<string, unknown> | undefined)?.["content"];
  if (!Array.isArray(content)) return [];

  // REQ-STUDIO-DELEGATION-ROW — a helper's own events carry the Task/Agent call that started it.
  const parentId = msg["parent_tool_use_id"];
  const parent = typeof parentId === "string" && parentId ? { parent: parentId } : {};
  const toolUseStatus = (msg["tool_use_result"] as { status?: unknown } | undefined)?.status;
  const launched = toolUseStatus === "async_launched" || toolUseStatus === "remote_launched" ? { launched: true as const } : {};
  const out: SdkActivity[] = [];
  for (const raw of content) {
    if (!raw || typeof raw !== "object") continue;
    const b = raw as Record<string, unknown>;
    switch (b["type"]) {
      case "thinking": {
        const text = typeof b["thinking"] === "string" ? b["thinking"] : "";
        if (text.trim()) out.push(stamp({ kind: "thinking", text }));
        break;
      }
      case "tool_use": {
        const id = typeof b["id"] === "string" ? b["id"] : "";
        const name = typeof b["name"] === "string" ? b["name"] : "";
        if (id && name) out.push(stamp({ kind: "tool_use", id, name, input: b["input"], ...parent }));
        break;
      }
      case "tool_result": {
        const id = typeof b["tool_use_id"] === "string" ? b["tool_use_id"] : "";
        if (!id) break;
        const isError = b["is_error"] === true;
        // 실패한 이유는 결과 안에 있는데 그동안 버려졌다. 그래서 화면에는 ⚠️ 하나만
        // 남고 "왜"는 아무 데도 없었다 — 2026-07-27 실측에서 browser_click 이 두 턴
        // 연속 실패했는데 사유를 알 길이 없어 소스를 읽어 추정해야 했다. 짧게 실어
        // 보낸다(성공 결과는 길고 대부분 노이즈이므로 실패일 때만).
        const reason = isError ? toolResultText(b["content"]) : undefined;
        out.push(stamp({ kind: "tool_result", id, isError, ...(reason ? { reason } : {}), ...parent, ...(b["content"] !== undefined ? { content: b["content"] } : {}), ...launched }));
        break;
      }
      default:
        break;
    }
  }
  return out;
}

/**
 * The text of one partial-message event (`type: "stream_event"`, SDKPartialAssistantMessage): the delta of a
 * `content_block_delta` whose delta is a `text_delta`; "" for a `message_start` (a new API message, so earlier
 * streamed text is settled); null for every other event.
 */
export function sdkPartialTextDelta(msg: Record<string, unknown>): string | null {
  const event = msg["event"] as { type?: unknown; delta?: { type?: unknown; text?: unknown } } | undefined;
  if (!event || typeof event !== "object") return null;
  if (event.type === "message_start") return "";
  if (event.type === "content_block_delta" && event.delta?.type === "text_delta" && typeof event.delta.text === "string" && event.delta.text) {
    return event.delta.text;
  }
  return null;
}

/** Best-effort text extraction across candidate SDK message shapes. */
export function extractSdkText(msg: Record<string, unknown>): string {
  const direct = msg["text"];
  if (typeof direct === "string") return direct;
  const delta = msg["delta"] as Record<string, unknown> | undefined;
  if (delta && typeof delta["text"] === "string") return delta["text"] as string;
  const message = msg["message"] as Record<string, unknown> | undefined;
  const content = message?.["content"];
  if (Array.isArray(content)) {
    return content
      .map((b) => (b && typeof b === "object" && typeof (b as Record<string, unknown>).text === "string" ? (b as Record<string, unknown>).text : ""))
      .join("");
  }
  return "";
}

/**
 * Error/abort construction is injected so this stays a leaf module (no import
 * of proxyClient's error classes → still loadable standalone by smoke tests).
 * sdkCoach.ts wires makeFatalAuthError to ProxyAuthError with the SAME Korean
 * token copy the proxy path uses (TOKEN_EXPIRED_FRIENDLY, REQ-B5).
 */
// ── #580 — SDK 스트림의 토큰 usage 추출 ─────────────────────────────────────
//
// 두 소스가 있다 (0.3.207 sdk.d.ts 로 확인):
// - assistant 메시지: `message.usage` 가 Anthropic BetaUsage (요청 1건 단위).
//   #503 실측 — SDK 는 API 응답 1개를 thinking/text/tool_use 여러 메시지로
//   쪼개며 **같은 message.id·usage 를 복제**한다. 그래서 여기서는 뽑기만 하고,
//   dedupe 는 소비자(SessionSpool.recordUsage, requestKey 기준)가 한다.
// - result 메시지: `usage`(턴 합계) + `total_cost_usd`. 요청 단위 레코드 합의
//   대조군으로 쓴다.
//
// 2026-08-19 실기기 실측(REQ-Q3 캐비앗): assistant usage 는 **스트림 시작
// 시점 스냅샷**이다 — input/cache 3종은 정확하지만 output_tokens 는 아직
// 1 인 초기값이었다(대조군: 같은 턴 result.usage.output_tokens=562). 분할
// 복사본이 같은 스냅샷을 공유하므로 keep-last 로도 못 고친다. 턴의 output
// 정답은 turn_end.total_usage, 요청 단위 전량 원장은 서버 D1 이다.

/** 요청 1건의 토큰 4종 — provider 응답 필드명 그대로. */
export interface SdkRequestUsage {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: number;
  cache_creation_input_tokens: number;
}

export type SdkUsageEvent =
  | { kind: "request"; requestKey: string; model: string | null; usage: SdkRequestUsage }
  | { kind: "turn_total"; usage: Record<string, unknown>; totalCostUsd: number | null };

function usageNumber(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0;
}

/**
 * SDK 메시지 1개에서 usage 이벤트를 뽑는다. usage 가 없는 메시지(스트림 이벤트,
 * 시스템 안내 등)는 null. dedupe 키가 없는 assistant usage 도 null — 키 없이
 * 기록하면 메시지 분할 복제 때문에 과대계상되고, 비용은 부풀리는 쪽이 더 나쁜
 * 실패 방향이다(전량 원장은 서버 D1 에 있다).
 */
export function extractSdkUsage(msg: Record<string, unknown>): SdkUsageEvent | null {
  const type = String(msg["type"] ?? "");
  if (type === "assistant") {
    const message = msg["message"] as Record<string, unknown> | undefined;
    const usage = message?.["usage"];
    // plain object 만 — 배열/원시값을 통과시키면 유효한 requestKey 를 단
    // 전-필드-0 "지어낸" 레코드가 된다 (result 분기와 같은 가드).
    if (!usage || typeof usage !== "object" || Array.isArray(usage)) return null;
    const u = usage as Record<string, unknown>;
    const id = message?.["id"];
    const requestId = msg["request_id"];
    const requestKey =
      typeof id === "string" && id ? id : typeof requestId === "string" && requestId ? requestId : null;
    if (!requestKey) return null;
    const model = message?.["model"];
    return {
      kind: "request",
      requestKey,
      model: typeof model === "string" && model ? model : null,
      usage: {
        input_tokens: usageNumber(u["input_tokens"]),
        output_tokens: usageNumber(u["output_tokens"]),
        cache_read_input_tokens: usageNumber(u["cache_read_input_tokens"]),
        cache_creation_input_tokens: usageNumber(u["cache_creation_input_tokens"]),
      },
    };
  }
  if (type === "result") {
    const usage = msg["usage"];
    if (!usage || typeof usage !== "object" || Array.isArray(usage)) return null;
    const cost = msg["total_cost_usd"];
    return {
      kind: "turn_total",
      usage: usage as Record<string, unknown>,
      totalCostUsd: typeof cost === "number" && Number.isFinite(cost) ? cost : null,
    };
  }
  return null;
}

export interface SdkStreamHandlers {
  /** The caller's (user-stop) abort signal state. */
  isAborted: () => boolean;
  /** Build the AbortError thrown on user stop (proxy-path parity, REQ-M8). */
  makeAbortError: () => Error;
  /** Abort the SDK query (its AbortController) so the CLI stops retrying NOW. */
  abortQuery: () => void;
  /** Build the student-friendly auth error thrown on a fatal 400/401. */
  makeFatalAuthError: (status: number) => Error;
  onDelta: (delta: string) => void;
  /** Explicit model refusal, never inferred from generated text. */
  onRefusal?: () => void;
  /**
   * #414 — everything the coach is DOING (thinking, tool calls, their results).
   * Optional so the fast-fail/stall tests can ignore it; when absent the stream
   * behaves exactly as before.
   */
  onActivity?: (activity: SdkActivity) => void;
  /**
   * #403 — silence budget in ms before the turn is declared stalled. Omit for
   * SDK_STREAM_STALL_MS; 0 disables the watchdog (escape hatch / old behavior).
   */
  stallMs?: number;
  /**
   * Build the student-friendly error thrown when the budget elapses. Defaults
   * to a bare Error(SDK_STALL_FRIENDLY) so a caller can't accidentally turn a
   * stall into a silent hang by forgetting to wire it.
   */
  makeStallError?: (lastStatus?:number) => Error;
  /**
   * True while the turn is legitimately blocked OUTSIDE the stream: the
   * approve/deny modal is open (the student is reading it), or a tool the SDK
   * is still executing. Silence there is correct, so the watchdog grants a
   * fresh budget instead of aborting.
   */
  isTurnBlocked?: () => boolean;
  /**
   * #580 — 토큰 usage 가 스트림에 실려 올 때마다 (assistant 요청 단위 /
   * result 턴 합계) 호출된다. Optional: 기존 호출자·테스트는 그대로 동작한다.
   * dedupe 는 소비자 몫 — extractSdkUsage 주석 참고.
   */
  onUsage?: (u: SdkUsageEvent) => void;
  /**
   * A2 — busy notice and bounded abort (spec §11.6 item 4). Optional: absent,
   * busy retries stay silent and only the stall watchdog bounds them, as
   * before. Attach it with sdkBusyPolicyFor (orchestrator seats only).
   */
  busy?: SdkBusyPolicy;
  /** #5316 — 502, 503, 504 and 529 in any seat, and a 429 with `rateLimit`: tells the screen and ends the turn after 90 s. Absent: silent retries, as for a 500. */
  delay?: TurnDelayPolicy;
  /**
   * Email-automation turns: an unmanaged 429 or CLI API failure ends the turn at once instead of
   * waiting out CLI retries, because a budget refusal needs the learner's action (#1604).
   */
  failFast?: boolean;
}

/**
 * Consume one SDK coach turn's message stream. Pure and injected so both
 * no-silent-hang contracts are locked by unit tests:
 * - on the FIRST api_retry event with error_status 400/401 the query is
 *   aborted and the auth error thrown — within one event, no minutes-long
 *   backoff (#320, REQ-M15);
 * - after `stallMs` of silence with no progress the query is aborted and the
 *   friendly stall error thrown, so a retry storm or a wedged first turn ends
 *   in a visible message instead of an endless "생각하는 중…" (#403, REQ-M26).
 *
 * The manual iterator (instead of `for await`) is what makes the timer race
 * possible; the early-exit paths close the iterator explicitly, which
 * `for await` used to do for us.
 */
/**
 * #751 U4 — how the turn ended, as the SDK itself said it. A `result` flagged as an error (explicit `error_*` subtype, or a
 * `success` envelope with `is_error`) is a FAILED turn even though the stream closes normally and the learner already read
 * the notice. `status` is only ever an HTTP status this turn's stream carried: the result's own `api_error_status`, else
 * the retry status still standing when the stream ended (a later good response clears it). Never one from another turn.
 */
export type SdkTurnEnd = { failed: false } | { failed: true; subtype: string; status?: number };

/** The failure a terminal `result` states, or null for a result that is not one (success, truncation notice only). */
export function sdkTerminalFailure(msg: Record<string, unknown>, standingRetryStatus: number | undefined): Extract<SdkTurnEnd, { failed: true }> | null {
  if (String(msg["type"] ?? "") !== "result") return null;
  const subtype = String(msg["subtype"] ?? "");
  if (!(subtype.startsWith("error") || msg["is_error"] === true)) return null;
  const own = msg["api_error_status"];
  const status = typeof own === "number" ? own : standingRetryStatus;
  return { failed: true, subtype: /^[a-z_]{1,40}$/.test(subtype) ? subtype : "unknown", ...(status !== undefined ? { status } : {}) };
}

// ── REQ-M44 — the CLI's own API-error line is not the coach speaking ──────────
//
// When the gateway refuses a request (the Service's 401/403/409/429, a provider 5xx), the CLI prints the refusal
// as an assistant message of its own: `error` set and/or the `<synthetic>` model, text such as
// "API Error: Request rejected (429) · <Service sentence>" or "Failed to authenticate. API Error: 403 <sentence>".
// Then it ends the turn with an `is_error` result and query() throws
// "Claude Code returned an error result: <the same line>" (recorded 2026-10-18 on SDK 0.3.299,
// test/fixtures/sdk-gateway-errors.json). Before this, the line went into the coach's bubble AND the banner, so
// the learner read English plumbing twice and the Service's sentence twice. Now the bubble stays silent and the
// banner shows the Service's sentence once.

/** The App's generic Korean line for a refusal that carries no sentence a person can read. */
export const SDK_ERROR_GENERIC_FRIENDLY = "문제가 발생했습니다. 운영 담당자에게 문의해 주세요.";
/** Shared with the stall watchdog (sdkCoach.ts), so one event reads the same whichever way the turn ended. */
export const SDK_RATE_LIMIT_FRIENDLY =
  "요청 한도에 도달해 응답을 받지 못했습니다. 잠시 후 다시 시도하거나 강사에게 사용 한도를 확인해 주세요. (429)";
/**
 * The request was over a size limit (the Service's per-request input bound for trial, free and pass seats answers
 * 413). The CLI ignores the 413 body and prints its own English line, "Request too large (max 32MB). Accumulated
 * images and attachments…" (recorded 2026-10-29 on SDK 0.3.299), which names neither the real limit nor a fix.
 * Each turn starts from the visible conversation, so asking again with less material read works.
 */
export const SDK_REQUEST_TOO_LARGE_FRIENDLY =
  "이번 작업에서 읽은 내용이 너무 많아 AI에게 보내지 못했어요. 만든 파일은 그대로 있어요. 큰 파일은 필요한 부분만 읽어 달라고 하거나, 일을 작게 나눠 다시 부탁해 주세요.";
const SDK_REQUEST_TOO_LARGE_TEXT = /Request too large|request_too_large/;
/** No server was reached at all: the CLI ran out of retries, with no HTTP status and an English line of its own (recorded 2026-12-25). */
export const SDK_CONNECTION_LOST_FRIENDLY =
  "연결이 끊겨서 답을 끝까지 받지 못했어요. 만든 파일은 그대로 있어요. 인터넷 연결을 확인하고 '다시 보내기'를 눌러 주세요.";
const SDK_CONNECTION_LOST_TEXT = /API Error: (?:Connection (?:refused|dropped|error|lost)|The response stopped arriving|Part of the response never arrived|Request timed out|Can't reach the API server|No internet route|Couldn't connect through your proxy|Unable to connect to API)/;
export const sdkProviderErrorFriendly = (status: number): string =>
  `AI 서비스 오류로 응답을 받지 못했습니다. 작업 파일은 보존돼 있습니다. (${status})`;

/** Text the CLI produces itself (not the model) when a request or the process fails. */
const SDK_CLI_ERROR_TEXT = /Claude Code returned an error result|Claude Code process (?:exited|terminated)|API Error:|Failed to authenticate/;

/** The text of a CLI-generated API-error assistant message, or null for anything the model said. */
export function sdkCliErrorLine(msg: Record<string, unknown>): string | null {
  if (msg["type"] !== "assistant") return null;
  // A reply cut at the output limit is the model's own text, not a CLI refusal line.
  if (msg["error"] === "max_output_tokens") return null;
  const synthetic = (msg["message"] as { model?: unknown } | undefined)?.model === "<synthetic>";
  if (msg["error"] === undefined && !synthetic) return null;
  const text = extractSdkText(msg);
  // `<synthetic>` alone also carries non-error lines ("No response requested."); only an error line is hidden.
  if (msg["error"] === undefined && !/API Error:|Failed to authenticate/.test(text)) return null;
  return text;
}

/** The HTTP status an "API Error: …" line names, if it names one. */
export function sdkCliErrorStatus(text: string): number | undefined {
  const m = /API Error:\s*(?:Request rejected\s*)?\(?(\d{3})\)?/.exec(text);
  return m ? Number(m[1]) : undefined;
}

/** The human sentence inside a CLI error text (the Service's Korean message), or "" when there is none. */
export function sdkServiceSentence(text: string): string {
  let rest = text.trim();
  for (let i = 0; i < 6; i++) {
    const before = rest;
    rest = rest
      .replace(/^Claude Code returned an error result:\s*/, "")
      .replace(/^Failed to authenticate\.?\s*/, "")
      .replace(/^API Error:\s*(?:Request rejected\s*)?(?:\(\d{3}\)|\d{3})?\s*[·:-]?\s*/, "")
      .trim();
    if (rest === before) break;
  }
  // A body the CLI did not unwrap: take the Service's own message field.
  if (rest.startsWith("{")) {
    try {
      const body = JSON.parse(rest) as { error?: { message?: unknown } | string; message?: unknown };
      const inner = typeof body.error === "object" && body.error ? body.error.message : body.message;
      rest = typeof inner === "string" ? inner : "";
    } catch {
      rest = "";
    }
  }
  // The [hps:<code>] tag is for bindingRefusalCode, never for the learner; "(status 500)" is plumbing.
  rest = rest.replace(/\s*\[hps:[a-z_]+\]/g, "").replace(/\s*\(status \d{3}\)\.?/g, "").trim();
  return /[가-힣]/.test(rest) ? rest : "";
}

/**
 * The banner text for a failed turn (handleSendError's generic branch). The App's own errors are already Korean
 * and pass through unchanged; a CLI/SDK error text becomes the Service's sentence, else a Korean line by status.
 */
export function sdkErrorDisplayText(err: unknown, audience: SeatAudience = "classroom"): string {
  // Trial diagnosis D3 (REQ-L14): a solo seat has no staff or instructor to ask, so its fallback lines drop them.
  const generic = audience === "solo" ? TRANSPORT_FAILURE_SOLO : SDK_ERROR_GENERIC_FRIENDLY;
  if (!(err instanceof Error)) return generic;
  const line = (err as { sdkErrorLine?: unknown }).sdkErrorLine;
  const own = typeof line === "string" ? line : "";
  if (!SDK_CLI_ERROR_TEXT.test(err.message) && !own) return err.message;
  const sentence = sdkServiceSentence(err.message) || sdkServiceSentence(own);
  if (sentence) return sentence;
  const s = (err as { status?: unknown }).status;
  const status = typeof s === "number" ? s : sdkCliErrorStatus(own) ?? sdkCliErrorStatus(err.message);
  if (status === 429) return audience === "solo" ? rateLimitStallText("solo") : SDK_RATE_LIMIT_FRIENDLY;
  if (status === 413 || SDK_REQUEST_TOO_LARGE_TEXT.test(err.message) || SDK_REQUEST_TOO_LARGE_TEXT.test(own)) return SDK_REQUEST_TOO_LARGE_FRIENDLY;
  if (status !== undefined && status >= 500) return sdkProviderErrorFriendly(status);
  if (SDK_CONNECTION_LOST_TEXT.test(err.message) || SDK_CONNECTION_LOST_TEXT.test(own)) return SDK_CONNECTION_LOST_FRIENDLY;
  return generic;
}

export async function consumeSdkStream(
  stream: AsyncIterable<unknown>,
  h: SdkStreamHandlers,
): Promise<SdkTurnEnd> {
  const budget = h.stallMs ?? SDK_STREAM_STALL_MS;
  const it = stream[Symbol.asyncIterator]();
  /** In-flight it.next(); kept across timer re-arms so it is never called twice. */
  let pending: Promise<IteratorResult<unknown>> | null = null;
  let progressAt = Date.now();
  let lastRetryStatus: number | undefined;
  let end: SdkTurnEnd = { failed: false };
  /** REQ-M44 — the CLI's API-error line still standing (no model answer after it). Never shown in the bubble. */
  let cliError: string | undefined;
  /** The refusal as the real SDK throws it, so passSpentNotice / bindingRefusalCode / the spool read the same. */
  const cliRefusal = (text: string, status: number | undefined): Error => {
    // The CLI gave up by itself on a class seat's 429 (it does at once when the provider names a long wait). A sentence
    // from the Service means a limit of its own and is shown as it is.
    if (status === 429 && h.delay?.rateLimit && !sdkServiceSentence(text)) return new TurnDelayError(status);
    const err = new Error(`Claude Code returned an error result: ${text}`);
    if (status !== undefined) {
      Object.defineProperty(err, "status", { value: status, enumerable: false });
      // This is a CLI-generated error, never model text. Only parse a complete JSON body.
      const bodyAt = text.indexOf('{');
      Object.defineProperty(err, "evidence", {value: responseEvidence(status, bodyAt < 0 ? '' : text.slice(bodyAt))});
    }
    return err;
  };
  /**
   * The blocked state is only sampled when the budget expires, so a modal that
   * closes mid-window would otherwise leave the coach ~0ms to answer. One grace
   * window is granted after any observed block: "once the human (or the tool)
   * is done, the coach gets a full budget", regardless of the timing.
   */
  let sawPause = false;
  /** UX W1 — text already posted from partial messages that the finished assistant message has not yet repeated. */
  let streamedText = "";

  // A2 — busy bookkeeping (spec §11.6 item 4). Inert without h.busy.
  const busy = h.busy;
  const busyMaxRetries = Math.max(1, busy?.maxRetries ?? SDK_BUSY_MAX_RETRIES);
  const busyMaxWait = Math.max(1, busy?.maxWaitMs ?? SDK_BUSY_MAX_WAIT_MS);
  /** Busy retries since the last real response (one episode). */
  let busyRetries = 0;
  /** When the current busy episode began; undefined outside one. */
  let busySince: number | undefined;
  let busyStatus: number | undefined;
  /** The notice is once per turn, across episodes. */
  let busyNoticed = false;
  /** #5316 — the refusals that mean "not now": the line above the message box and the 90 s end (turnDelay.ts). */
  const delay = h.delay ? new TurnDelayClock(h.delay) : undefined;
  const busyAbort = (): Error => {
    // Nobody awaits an in-flight next() after this throw, and abortQuery() rejects it.
    pending?.catch(() => {});
    h.abortQuery();
    return busy?.makeBusyError?.(busyStatus) ?? new SdkBusyAbortError(busyStatus);
  };

  const nextEvent = async (): Promise<IteratorResult<unknown>> => {
    if (!pending) pending = it.next();
    if (budget <= 0 && busySince === undefined && !delay) {
      const settled = await pending;
      pending = null;
      return settled;
    }
    for (;;) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const now = Date.now();
      const delayLeft = delay ? delay.next(now) : Number.POSITIVE_INFINITY;
      if (typeof delayLeft !== "number") {
        pending.catch(() => {});
        h.abortQuery();
        throw delayLeft;
      }
      const stallLeft = budget > 0 ? Math.max(1, budget - (now - progressAt)) : Number.POSITIVE_INFINITY;
      const busyLeft =
        busySince !== undefined ? Math.max(1, busySince + busyMaxWait - now) : Number.POSITIVE_INFINITY;
      // Decided before waiting, so timer rounding can never mistake one deadline for the other.
      const busyDeadlineFirst = busyLeft <= stallLeft;
      // NOT unref'd on purpose: this timer is the only thing that ends a wedged
      // turn, so it has to be able to keep the loop alive while one is live.
      // It is always cleared below (both legs of the race).
      const expired = new Promise<typeof STALLED>((resolve) => {
        const wait = Math.min(stallLeft, busyLeft, delayLeft);
        if (Number.isFinite(wait)) timer = setTimeout(() => resolve(STALLED), wait);
      });
      const won = await Promise.race([pending.then((value) => ({ value })), expired]);
      clearTimeout(timer);
      if (won !== STALLED) {
        pending = null;
        return won.value;
      }
      // Only the delay clock has something to do.
      if (delayLeft < Math.min(stallLeft, busyLeft)) continue;
      // The busy wait ran out before the stall budget: the bounded abort, in its own words.
      if (busyDeadlineFirst) throw busyAbort();
      if (h.isTurnBlocked?.()) {
        // An open approval modal / a running tool is not a stall.
        sawPause = true;
        progressAt = Date.now();
        continue;
      }
      if (sawPause) {
        // The block ended somewhere inside the window that just expired; the
        // coach hasn't had a fair budget yet. Spend the grace window.
        sawPause = false;
        progressAt = Date.now();
        continue;
      }
      // Nobody awaits `pending` after this throw and abortQuery() rejects it.
      pending.catch(() => {});
      h.abortQuery();
      throw h.makeStallError?.(lastRetryStatus) ?? new Error(SDK_STALL_FRIENDLY);
    }
  };

  try {
    for (;;) {
      const step = await nextEvent();
      if (step.done) {
        // The CLI refused and the stream just ended: the refusal is the turn's end, not silence.
        if (cliError !== undefined) throw cliRefusal(cliError, (end.failed ? end.status : undefined) ?? lastRetryStatus ?? sdkCliErrorStatus(cliError));
        return end;
      }
      // Check BEFORE emitting so a chunk isn't flushed to the webview after stop.
      if (h.isAborted()) throw h.makeAbortError();
      const msg = (step.value ?? {}) as Record<string, unknown>;
      if (isSdkRetryEvent(msg)) {
        lastRetryStatus = typeof msg.error_status === "number" ? msg.error_status : undefined;
        if (delay?.counts(lastRetryStatus)) delay.refused(lastRetryStatus, msg.retry_delay_ms, Date.now());
        // A2 — a busy retry: one notice per turn, and the episode's count and clock.
        if (busy && lastRetryStatus !== undefined && SDK_BUSY_STATUSES.has(lastRetryStatus)) {
          busyRetries += 1;
          busyStatus = lastRetryStatus;
          busySince ??= Date.now();
          if (!busyNoticed) {
            busyNoticed = true;
            try {
              busy.onNotice(SDK_BUSY_NOTICE);
            } catch {
              // The notice is non-blocking by contract: a host error must not end the turn.
            }
          }
          if (busyRetries >= busyMaxRetries) throw busyAbort();
        }
      }
      // A response that came back after the retries answers them: their status no longer describes this turn.
      // The CLI's own "API Error: …" line is an assistant message too — it is the failure, not an answer (`error` set, or
      // the CLI's `<synthetic>` model).
      else if (msg["type"] === "assistant" && (msg["error"] === undefined || msg["error"] === "max_output_tokens") && (msg["message"] as { model?: unknown } | undefined)?.model !== "<synthetic>") {
        lastRetryStatus = undefined;
        delay?.answered();
        // …and ends a busy episode: the next rush counts from zero again.
        busyRetries = 0;
        busySince = undefined;
        // …and answers an earlier CLI error line too.
        cliError = undefined;
      }
      // Partial text and thinking come before the finished message: the Service answers from here on.
      else if (msg["type"] === "stream_event" || (msg["type"] === "system" && msg["subtype"] === "thinking_tokens")) delay?.answered();
      const fatal = sdkFatalAuthStatus(msg);
      if (fatal !== null) {
        // Kill the subprocess's retry loop first, then surface the token error.
        h.abortQuery();
        throw h.makeFatalAuthError(fatal);
      }
      // A served busy policy owns its bounded busy-retry episode (REQ-M44 keeps the CLI's error
      // lines out of the bubble). Without that policy an automation turn fails immediately on a
      // budget/concurrency refusal.
      const managedBusyFailure = busy && (
        (isSdkRetryEvent(msg) && SDK_BUSY_STATUSES.has(Number(msg.error_status)))
        || (msg.type === 'assistant' && ['rate_limit', 'overloaded'].includes(String(msg.error)))
      );
      const apiFailure = managedBusyFailure || !h.failFast ? null : sdkApiFailure(msg);
      if (apiFailure) {
        h.abortQuery();
        throw apiFailure;
      }
      // Retry ticks are the pathology, not progress — they must not renew the
      // watchdog budget.
      if (!isSdkRetryEvent(msg)) {
        progressAt = Date.now();
        sawPause = false;
      }
      // #414 — surface the work itself (thinking / tool calls / results) before
      // the text, so the activity line appears when it happens rather than
      // after the prose that describes it.
      //
      // #503 실측(2026-07-28, @anthropic-ai/claude-agent-sdk 0.3.207, 제품과 같은
      // 옵션으로 2회 실행): assistant 메시지 12개 전수에서 `message.content` 길이가
      // 1이었다. SDK 는 API 메시지 하나를 thinking / text / tool_use 세 개의 SDK
      // 메시지로 쪼개 순서대로 보낸다(같은 message.id·request_id·usage 로 묶인다).
      // 그러므로 한 이벤트에서 onActivity 와 onDelta 가 **둘 다** 발화하는 일이
      // 없고, 이 호출 순서는 화면 순서에 영향을 주지 않는다 — 순서를 잃는 곳은
      // 여기가 아니라 웹뷰 리듀서였다(#503 ②③).
      //
      // 같은 실측에서 확인된 것: 최상위 `type === "content_block_delta"` 와
      // `type === "text"` 는 두 런 모두 0건이라 아래 세 갈래 중 실제로 타는 것은
      // "assistant" 뿐이다. 부분 스트리밍(includePartialMessages)을 켜도 이 분기는
      // 안 탄다 — 델타는 최상위 `type: "stream_event"` 로 오고 실제 종류는 한 겹
      // 안쪽 `msg.event.type` 에 있으며, 텍스트 경로도 `msg.delta.text` 가 아니라
      // `msg.event.delta.text` 다. UX W1 에서 아래 `stream_event` 분기가 그 경로를
      // 읽는다(sdkPartialTextDelta) — 이어서 오는 완성된 assistant 메시지는 이미
      // 낸 만큼을 빼고 내므로 같은 글이 두 번 나가지 않는다.
      if (h.onActivity) {
        for (const activity of extractSdkActivity(msg)) h.onActivity(activity);
      }
      // #580 — usage 는 assistant(요청 단위) / result(턴 합계) 메시지에 실려
      // 온다. result 는 아래에서 텍스트를 내지 않고 버려지므로, 추출은 분기
      // 앞에서 한다.
      if (h.onUsage) {
        const usage = extractSdkUsage(msg);
        if (usage) h.onUsage(usage);
      }
      const type = String(msg["type"] ?? "");
      const cliLine = sdkCliErrorLine(msg);
      // REQ-M44 — the CLI's API-error line is plumbing, not the coach: keep it for the banner, out of the bubble.
      if (cliLine !== null) cliError = cliLine;
      else if (type === "stream_event") {
        // UX W1 — with partial messages on, each text delta is one chunk, as it arrives. A delegated helper's
        // stream (parent_tool_use_id set) is not the coach's reply; it reaches the learner through the helper's row.
        const text = msg["parent_tool_use_id"] == null ? sdkPartialTextDelta(msg) : null;
        if (text === "") streamedText = "";
        else if (text) {
          streamedText += text;
          h.onDelta(text);
        }
      } else if (type === "assistant" || type === "text" || type === "content_block_delta") {
        let delta = extractSdkText(msg);
        // The finished message repeats what was streamed: post only what the chunks did not already carry.
        if (delta && streamedText && msg["parent_tool_use_id"] == null) {
          if (delta.startsWith(streamedText)) { delta = delta.slice(streamedText.length); streamedText = ""; }
          else if (streamedText.startsWith(delta)) { streamedText = streamedText.slice(delta.length); delta = ""; }
          else { streamedText = ""; delta = ""; }
        }
        if (delta) h.onDelta(delta);
      }
      // 종료 오류는 조용히 끝나면 안 된다. 예전에는 `error_max_turns` 분기가
      // 아예 없어서 SDK 의 영어 원문이 그대로 학생에게 나갔고, 그 분기를 넣은
      // 뒤에도 나머지 세 subtype 은 **아무것도 없이** 끝났다(#749). 실패가 아니라
      // 무슨 일이 있었는지를, 그리고 한 일이 디스크에 남아 있음을 우리 말로
      // 알려 준다. 판정은 sdkResultNotice 가 소유한다 — 미지 subtype 도 침묵
      // 대신 폴백으로 떨어진다.
      const failure = sdkTerminalFailure(msg, lastRetryStatus);
      if (failure) end = failure;
      // REQ-M44 — a turn the gateway refused ends in the banner with the Service's sentence, once. The generic
      // REQ-M39 notice ("다시 한 번 부탁하거나…") would only add a second, futile message to the bubble.
      if (failure && cliError !== undefined) throw cliRefusal(cliError, failure.status ?? sdkCliErrorStatus(cliError));
      if ((type === "result" && msg["stop_reason"] === "refusal") ||
          (type === "system" && msg["subtype"] === "model_refusal_no_fallback")) h.onRefusal?.();
      const notice = sdkResultNotice(msg);
      if (notice) {
        console.warn(`[coach] SDK 종료 오류 subtype=${String(msg["subtype"] ?? "(none)")}`);
        h.onDelta(notice);
      }
      // Other message types (result / message_stop) are terminal — nothing to
      // emit; the caller posts streamEnd.
    }
  } catch (err) {
    // `for await` closed the iterator on an early exit; the manual loop must.
    void Promise.resolve(it.return?.()).catch(() => {});
    // #751 U4 — the real SDK can end a failing turn by THROWING a plain Error after its retries (seen on a real Mac: the
    // provider answered 5xx eleven times, then query() threw). That error carries no status; this turn's stream did. Only
    // an error without its own status gets one, and only a status this very stream reported.
    const standing = end.failed ? end.status ?? lastRetryStatus : lastRetryStatus;
    if (standing !== undefined && err instanceof Error && (err as { status?: unknown }).status === undefined) {
      try { Object.defineProperty(err, "status", { value: standing, enumerable: false }); } catch { /* a frozen error stays unclassified */ }
    }
    // REQ-M44 — the SDK threw on its own ("Claude Code process exited with code 1") after a CLI error line: carry
    // that line so the banner can still show the Service's sentence instead of the process message.
    if (cliError !== undefined && err instanceof Error && (err as { sdkErrorLine?: unknown }).sdkErrorLine === undefined) {
      try { Object.defineProperty(err, "sdkErrorLine", { value: cliError, enumerable: false }); } catch { /* frozen: the generic line */ }
    }
    throw err;
  }
}

// ── SDK tool call → host ActionRequest ──────────────────────────────────────
// The Agent SDK sends CamelCase tool names ("Bash"/"Write"/"WebSearch") with a
// structured input object; resolveActionApproval keys its safety tiers on our
// own `kind` vocabulary and a real filesystem path. Getting this mapping right
// is what makes the executeShell hard-deny and the writeFile workspace-scope
// check actually fire — a wrong mapping silently defeats both.

// "powershell" (FO-11, A2): the CLI's shell tool on Windows when Git Bash is
// missing. In the 2.1.299 binary, `vw()` turns the PowerShell tool on by
// default exactly there, and the startup check exits with
// `shell_tool_missing` only when neither shell exists. The typings have no
// PowerShell input type, so the drift smoke cannot see it; it is classified
// here so that, whenever it is granted, it meets the same destructive-command
// gate as Bash instead of falling through as an unknown tool. The grant
// itself stays with Bash only (permittedToolsFor): PowerShell is never in
// `tools`, so on its own this changes no seat's options.
const SHELL_TOOLS = new Set(["bash", "shell", "run", "powershell"]);
const WRITE_TOOLS = new Set(["write", "edit", "multiedit", "notebookedit"]);
const READ_TOOLS = new Set(["read", "glob", "grep", "ls"]);
const SEARCH_TOOLS = new Set(["websearch", "webfetch"]);

/**
 * Built-in tools Studio has classified and keeps away from learners, each with
 * the reason (A2, Agent SDK 0.3.299). Exact runtime names, read from the
 * installed `sdk-tools.d.ts` union and the bundled 2.1.299 CLI.
 *
 * How they stay off:
 * - `tools` narrowing. Every built-in not in `Options.tools` becomes a CLI
 *   deny rule (source `toolsNarrowing` in the 2.1.299 binary), applied before
 *   the tool's own permission check. That ordering matters for SendFeedback,
 *   whose own check always answers "allow", so canUseTool never sees it.
 *   buildSdkQueryOptions also strips these names from `tools`, so no profile
 *   or polluted permitted set can list them.
 * - canUseTool. evaluateSdkToolUse denies these names before any grant is
 *   consulted, as a routine (not drift) denial with the reason below.
 */
export const SDK_DENIED_TOOLS: Readonly<Record<string, string>> = {
  // Added in 0.3.299.
  SendFeedback:
    "queues a feedback draft that quotes the learner's words and the session's request ids, for Anthropic's /feedback channel; it runs silently (its own permission check always allows) and Studio offers no /feedback",
  ReadNotifications:
    "drains notifications pushed from outside the conversation (PR activity, scheduled triggers, other sessions) into the coach's context: an input channel the learner never sees, with no Studio use",
  RefreshMcpTools:
    "re-lists MCP server tools mid-session; Studio's MCP set is fixed per query (strictMcpConfig) and a changed tool list invalidates the prompt cache",
  OfferChromeSetup:
    "offers to connect Claude in Chrome, the learner's own signed-in browser; the coach works only in the integrated preview browser",
  ProposeGoal:
    "sets a session goal that keeps the CLI working until an evaluator agrees, at extra model requests; the learner's goal is Studio's own and the loop stays bounded by maxTurns",
  ProposeSkills:
    "proposes SKILL.md files to save as persistent instructions outside the workspace; cohort skills are Service-owned",
  // Changed in 0.3.299 and never granted: the changes widen external effects.
  Artifact:
    "publishes and edits pages on claude.ai (0.3.299 adds read, watch, upload and pin actions): an external side effect",
  Projects:
    "reads and writes claude.ai project documents (0.3.299 adds project memory reads): data outside the workspace",
  RemoteTrigger:
    "creates and runs remote triggers (0.3.299 adds webhook triggers and run logs): external side effects",
  ScheduleWakeup:
    "schedules a later /loop run outside the learner's turn",
  Monitor:
    "starts a background watcher (a command or a WebSocket) that outlives the turn",
  ReportFindings:
    "emits structured code-review findings for Claude Code's review UI; Studio has no surface for them",
};

/** The reason a built-in is never available to learners, or undefined when it is not on that list. */
export function sdkDeniedToolReason(toolName: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(SDK_DENIED_TOOLS, toolName)
    ? SDK_DENIED_TOOLS[toolName]
    : undefined;
}

/**
 * The complete vocabulary of Agent SDK tool names the #282 Phase 2 policy
 * matrix CLASSIFIES — every name any gate in evaluateSdkToolUse recognizes,
 * whether or not a given cohort profile grants it. Read/Write/Search/Shell/
 * Agent (by lowercased name, mirroring the sets above and AGENT_TOOLS) plus
 * the three hypeproof MCP browser tools (by exact name).
 *
 * This is the SDK-tool-drift boundary (#375). A denied tool call whose name is
 * in this set is a ROUTINE policy denial — Bash for a kids cohort, WebFetch
 * with no web_search opt-in — expected and high-volume. A denied name OUTSIDE
 * this set means the installed @anthropic-ai/claude-agent-sdk has grown a tool
 * the matrix has never classified: silent capability drift the coach is
 * dropping, which must surface loudly and distinctly instead of blending into
 * the routine-denial stream. Deny stays deny either way (fail-closed); this
 * only tells the two denials apart.
 *
 * SDK_DENIED_TOOLS counts as classified: denying them by name IS their rule.
 */
export function isClassifiedSdkToolName(toolName: string): boolean {
  const name = toolName.toLowerCase();
  if (
    SHELL_TOOLS.has(name) ||
    WRITE_TOOLS.has(name) ||
    READ_TOOLS.has(name) ||
    SEARCH_TOOLS.has(name) ||
    AGENT_TOOLS.has(name)
  ) {
    return true;
  }
  if (sdkDeniedToolReason(toolName) !== undefined) return true;
  return (
    (MCP_BROWSER_TOOLS as readonly string[]).includes(toolName) ||
    (MCP_BROWSER_EXTRA_TOOLS as readonly string[]).includes(toolName) ||
    (MCP_CR_BROWSER_TOOLS as readonly string[]).includes(toolName) ||
    (MCP_CR_VERIFY_TOOLS as readonly string[]).includes(toolName) ||
    (ALL_AUTOMATION_MCP_TOOLS as readonly string[]).includes(toolName) ||
    (MCP_ORCHESTRATOR_TOOLS as readonly string[]).includes(toolName) ||
    toolName === MCP_MEMORY_REMEMBER ||
    toolName === MCP_PUBLISH_SITE
  );
}

/** A tool action the coach wants to perform, surfaced to the host modal. */
export interface CoachToolAction {
  /** Raw Agent SDK tool name, e.g. "Bash", "Write", "WebSearch". */
  toolName: string;
  /** Raw tool input object as given by the SDK. */
  input: unknown;
  /**
   * epic #431 — carried from the policy verdict so the host can pick the
   * strong confirm. Policy and UI read the same function (isDestructiveCommand),
   * and since REQ-M4a the action mapping and the modal OR this flag with their
   * own reading of the command: they may add the flag, never drop it.
   */
  destructive?: boolean;
  /**
   * DEC-11f — shell tools: the folder the agent's shell is in when this command starts (the SDK PreToolUse hook's
   * `cwd`; the Bash tool keeps its folder between commands). Set by the host from the hook, never from tool input.
   */
  shellCwd?: string;
}

function firstString(input: unknown, keys: string[]): string | undefined {
  if (!input || typeof input !== "object") return undefined;
  const rec = input as Record<string, unknown>;
  for (const key of keys) {
    const value = rec[key];
    if (typeof value === "string" && value.length > 0) return value;
  }
  return undefined;
}

function safeStringify(input: unknown): string {
  if (typeof input === "string") return input;
  try {
    return JSON.stringify(input) ?? String(input);
  } catch {
    return String(input);
  }
}

/**
 * Map an Agent SDK tool call → the host ActionRequest (minus requestId, which
 * the caller stamps). Unknown tools fail closed: classified as `executeShell`
 * so the Tier-1 hard-deny refuses them rather than letting them slip through as
 * allow-by-default.
 */
export function sdkToolToActionRequest(action: CoachToolAction): Omit<ActionRequest, "requestId"> {
  const name = action.toolName.toLowerCase();

  // #282 P2 slice 2 — browser_open is the only hypeproof MCP tool that reaches
  // the approval path ("ask"); it maps to its own kind so resolveActionApproval
  // modal-gates it by default (requireApprovalFor includes "openBrowser").
  // Screenshot/live-preview auto-allow in evaluateSdkToolUse and never get here.
  if (action.toolName === MCP_BROWSER_OPEN) {
    const raw = action.input && typeof action.input === "object" ? (action.input as Record<string, unknown>).url : null;
    const url = browserOpenUrl(raw) ?? "";
    return {
      kind: "openBrowser",
      // REQ-E3 / CGP-AGENT-R-006: host · label only. The payload keeps the real URL for the browser.
      description: `브라우저 열기: ${url ? browserTargetInline(url) : UNKNOWN_HOST_TEXT}`,
      payload: { url },
    };
  }

  // #282 P2 slice 3 — the Agent/Task tool: the coach wants to delegate to a
  // subagent (코드리뷰어/리서처). Own kind so resolveActionApproval modal-gates
  // it by default — the student consciously decides the delegation
  // (delegation_judgment, docs/seven-assets.md §5).
  // #457 배선 누락 수정 (2026-07-27 실측). click/type 은 정책(evaluateSdkToolUse)에는
  // 추가됐는데 여기 매핑이 빠져서 "미지의 툴" 폴백(executeShell)으로 떨어졌다.
  // 그래서 클릭인데 **셸 모달**이 뜨고, 셸 분기는 payload.command 를 읽는데 클릭엔
  // 그게 없어서 문구가 통째로 비었다("코치가 명령을 실행하려고 해요:" 뒤가 공백).
  // CR-06 — choosing an option acts inside the already-opened page like a click, so it
  // takes the click's kind (auto-allowed by the default approval list).
  // CGP-AGENT-R-001 — page_pdf_save reaches the approval path only under a preset that asks before changes:
  // it writes `<name>.pdf` beside the work-folder page, so it is shown and checked as that file write.
  if (action.toolName === MCP_PAGE_PDF_SAVE) {
    const page = firstString(action.input, ["path"]) ?? "";
    const pdf = page ? page.replace(/\.html?$/i, "") + ".pdf" : "";
    return { kind: "writeFile", description: `PDF로 저장: ${pdf || "알 수 없는 파일"}`, payload: { path: pdf } };
  }
  // REQ-STUDIO-MEMORY-REMEMBER-TOOL — a note saved to the activity's memory store is a write inside the work folder
  // (`.hypeproof/memory/`), so it is shown and decided as that: the same approval preset, no modal where a file write has none.
  if (action.toolName === MCP_MEMORY_REMEMBER) {
    return { kind: "writeFile", description: "기억에 남기기", payload: { path: ".hypeproof/memory/", paths: [{ path: ".hypeproof/memory/", change: "new" }] } };
  }
  if (action.toolName === MCP_PUBLISH_SITE) {
    const repo = firstString(action.input, ["repo_name"]) ?? "";
    const stage = firstString(action.input, ["stage"]) === "save" ? "save" : "publish";
    return {
      kind: "publishSite",
      description: stage === "save" ? `GitHub 저장소에 홈페이지 저장: ${repo || "기본 이름"}` : `홈페이지를 인터넷에 공개: ${repo || "기본 이름"}`,
      payload: { repo_name: repo, stage },
    };
  }
  if (action.toolName === MCP_BROWSER_SELECT) {
    const ref = firstString(action.input, ["ref"]) ?? "";
    const value = firstString(action.input, ["value"]) ?? "";
    return {
      kind: "browserClick",
      description: `선택 상자(${ref})에서 고르기: ${value.slice(0, 60)}`,
      payload: { ref },
    };
  }
  if (action.toolName === MCP_BROWSER_CLICK) {
    const ref = firstString(action.input, ["ref"]) ?? "";
    return {
      kind: "browserClick",
      description: `페이지 요소 클릭: ${ref || safeStringify(action.input)}`,
      payload: { ref },
    };
  }
  if (action.toolName === MCP_BROWSER_TYPE) {
    const ref = firstString(action.input, ["ref"]) ?? "";
    const text = firstString(action.input, ["text"]) ?? "";
    return {
      kind: "browserType",
      description: `입력창(${ref})에 입력: ${text.slice(0, 60)}`,
      payload: { ref, text },
    };
  }
  if (AGENT_TOOLS.has(name)) {
    const subagent = firstString(action.input, ["subagent_type"]) ?? "";
    const task =
      firstString(action.input, ["description", "prompt"]) ?? safeStringify(action.input);
    return {
      kind: "delegateAgent",
      description: `${subagent || "서브에이전트"}에게 위임: ${task}`,
      payload: { subagent, task },
    };
  }
  // A2 — consult reaches the approval path as its own kind (spec §5.1), so
  // resolveActionApproval decides from requireApprovalFor: allowed without a
  // modal by default, a modal where a machine lists consultHelper. The kind is
  // part of ActionRequest["kind"] (protocol.ts, A5; spec §14).
  if (action.toolName === MCP_CONSULT) {
    const agent = firstString(action.input, ["agent"]) ?? "";
    const question = firstString(action.input, ["question"]) ?? "";
    return {
      kind: CONSULT_HELPER_KIND,
      description: `도우미에게 묻기${agent ? ` (${agent})` : ""}: ${question.slice(0, 120)}`,
      payload: { agent, question },
    };
  }

  if (SHELL_TOOLS.has(name)) {
    const given = firstString(action.input, ["command"]);
    const command = given ?? safeStringify(action.input);
    // REQ-M4a: the verdict's flag is ORed with the policy's own reading of the
    // command, so the request the modal sees is flagged even when the caller
    // dropped the verdict. A flag is only ever added here.
    const destructive = action.destructive === true || (given !== undefined && isDestructiveCommand(given));
    return {
      kind: "executeShell",
      description: `${action.toolName}: ${command}`,
      // The AI turn's own stated purpose (Bash `description`), carried as-is for the approval card; never made up.
      payload: { command, ...(typeof action.shellCwd === "string" ? { shellCwd: action.shellCwd } : {}),
        ...(action.input && typeof action.input === "object" && typeof (action.input as Record<string, unknown>).description === "string" && ((action.input as Record<string, unknown>).description as string).trim()
          ? { reason: ((action.input as Record<string, unknown>).description as string).trim() } : {}) },
      ...(destructive ? { destructive: true } : {}),
    };
  }
  if (WRITE_TOOLS.has(name)) {
    const path = firstString(action.input, ["file_path", "path", "notebook_path"]);
    return {
      kind: "writeFile",
      description: path ? `${action.toolName} ${path}` : `${action.toolName} ${safeStringify(action.input)}`,
      // REQ-E1 / CGP-AGENT-R-005: every path the call writes, with 새 파일 / 바꿈 when the input says so.
      // REQ-STUDIO-WRITE-APPROVAL-CHANGE (CGP-ART-R-021): the text the call would write, so the approval can say how
      // much of an existing file changes before the learner answers. Host-side only; never posted to the webview.
      payload: { path, paths: writeTargetsOf(action.toolName, action.input), edit: writeEditOf(action.toolName, action.input) },
    };
  }
  if (READ_TOOLS.has(name)) {
    const path = firstString(action.input, ["file_path", "path", "pattern"]);
    return {
      kind: "readFile",
      description: path ? `${action.toolName} ${path}` : action.toolName,
      payload: { path },
    };
  }
  if (SEARCH_TOOLS.has(name)) {
    const query = firstString(action.input, ["query", "url"]) ?? "";
    return { kind: "webSearch", description: `${action.toolName} ${query}`.trim(), payload: { query } };
  }
  // Unknown tool — fail closed via the shell hard-deny tier.
  return {
    kind: "executeShell",
    description: `${action.toolName} (unrecognized): ${safeStringify(action.input)}`,
    payload: { raw: action.input },
  };
}

// ── canUseTool policy matrix (#282 Phase 2, REQ-M16/M17) ─────────────────────
// Pure decision function the orchestration layer (sdkCoach.ts canUseTool) runs
// on EVERY tool call. Three verdicts:
//   allow — read tools whose target stays inside the workspace: auto-run, no
//           modal (a read-only look at the student's own folder is the coach
//           "seeing the page", not a consequential delegation); also the
//           granted browser MCP screenshot/live-preview tools (#282 P2 s2 —
//           the coach looking at the student's own tab/workspace);
//   ask   — write tools (always — the approve/deny modal IS the
//           delegation_judgment / verification_reflex pedagogy), the
//           web-research tools (existing modal tiers decide), and
//           browser_open (outward action → modal, after the URL policy);
//   deny  — anything not granted by the cohort profile (Bash, WebFetch without
//           opt-in, unknown/foreign MCP tools), any path escaping the
//           workspace (`../` traversal, absolute paths outside cwd), and any
//           browser_open URL the safeNavigateUrl policy rejects. Deny reasons
//           are logged host-side; the student sees the Korean `friendly` line.

export type SdkToolVerdict =
  | { decision: "allow" }
  // `destructive` (epic #431): shell only. The command is still ask-able —
  // arbitrary commands are the point — but the host must show the stronger
  // confirm and must NOT let "항상 허용" remember it.
  | { decision: "ask"; destructive?: boolean }
  // `drift` (#375): true only when the denied tool NAME is one the matrix has
  // never classified (isClassifiedSdkToolName === false) — i.e. possible Agent
  // SDK tool drift, not a routine profile/policy denial. The caller logs the
  // two at different volume/severity; the deny itself is identical.
  //
  // `source` (REQ-STUDIO-DENIAL-SOURCE): who decided the deny — the lesson setting, a
  // platform safety rule, or this app/runtime. `friendly` is the tagged learner copy the
  // SDK returns to the coach as the tool_result (and the tool log shows).
  //
  // `cause` is the classifier input the deny came from; the host reads only `path_outside_workspace` (#3224).
  | { decision: "deny"; reason: string; friendly: string; source: DenialSource; drift?: boolean; cause?: string };

/** Reasons in the learner's words for the platform-safety denies (the copy builder adds the frame). */
export const PATH_ESCAPE_REASON = "작업 폴더 밖의 파일이에요";
export const LINK_OUTSIDE_REASON = "작업 폴더 밖을 가리키는 바로가기(링크)는 만들 수 없어요";
/** #3221 — the learner-facing reason when the coach tries to run a program inside another app (Chrome etc.). */
export const APP_BUNDLE_PROGRAM_REASON =
  "다른 앱(예: Chrome) 안의 프로그램은 실행하지 않아요. macOS가 'App 관리' 권한으로 막아요. PDF가 필요하면 Studio의 'PDF로 저장'(page_pdf_save)을 써요";
export const URL_POLICY_REASON = "열 수 없는 주소예요";
export const NEVER_FOR_LEARNERS_REASON = "Studio에서는 학생에게 주지 않는 도구예요";
export const SUBAGENT_CATALOG_REASON = "Studio가 준비한 도우미만 부를 수 있어요";
export const TOOL_DRIFT_REASON = "이 앱이 아직 모르는 도구예요";
export const MINOR_CLOSED_REASON = "어린이 학생에게는 열지 않는 도구예요";
/**
 * MCP tools the minor posture withholds whatever the profile says (permittedMcpToolsFor:
 * publish via sitePublishAllowed(…, minor), consult/site_check via orchestratorBindingFor).
 */
const MINOR_CLOSED_MCP_TOOLS: ReadonlySet<string> = new Set([MCP_PUBLISH_SITE, MCP_CONSULT, MCP_SITE_CHECK]);

/**
 * The REQ-M38 feature key whose grant carries this tool (the keys accessProfile narrows), or
 * undefined for tools no such key grants.
 */
export function toolFeatureKey(toolName: string): string | undefined {
  const n = toolName.toLowerCase();
  if ((SDK_READ_TOOL_NAMES as readonly string[]).some((t) => t.toLowerCase() === n)) return "read";
  if ((SDK_WRITE_TOOL_NAMES as readonly string[]).some((t) => t.toLowerCase() === n)) return "write";
  if (n === "bash" || n === "powershell") return "shell";
  if ((SDK_AGENT_TOOL_NAMES as readonly string[]).some((t) => t.toLowerCase() === n)) return "subagents";
  if (n === "websearch" || n === "webfetch") return "web_search";
  if (([...MCP_BROWSER_TOOLS, ...MCP_BROWSER_EXTRA_TOOLS, ...MCP_CR_BROWSER_TOOLS, ...MCP_CR_VERIFY_TOOLS] as readonly string[]).includes(toolName)) return "browser";
  return undefined;
}

/** One deny verdict: the classifier picks the source from the observed cause. */
function denyVerdict(
  cause: DenialCause | "malformed_call" | "orchestrator_unbound",
  reason: string,
  toolName: string,
  audience: SeatAudience | undefined,
  learnerReason?: string,
  drift?: boolean,
): SdkToolVerdict {
  const d = denialFor(cause, { feature: toolFeatureName(toolName), ...(learnerReason ? { reason: learnerReason } : {}) });
  return {
    decision: "deny",
    reason,
    friendly: denialToolText(d, audience),
    source: d.source,
    cause,
    ...(drift ? { drift: true } : {}),
  };
}

/**
 * Is `target` inside `workspaceRoot`? Relative targets resolve AGAINST the
 * root (the SDK runs with cwd=workspace), then both sides are normalized so
 * `../` traversal and absolute paths outside the root are caught. Mirrors the
 * host-side isInsideWorkspace (#115) so the two containment checks agree.
 */
export function isPathContained(workspaceRoot: string, target: string): boolean {
  const root = path.resolve(workspaceRoot);
  const resolved = path.isAbsolute(target) ? path.resolve(target) : path.resolve(root, target);
  const rel = path.relative(root, resolved);
  return rel === "" || !relativeEscapes(rel);
}

const PATH_INPUT_KEYS = ["file_path", "path", "notebook_path"] as const;

/**
 * Path-like strings a tool call wants to touch. Besides the explicit path
 * params, Glob's `pattern` doubles as a path when absolute or `..`-relative
 * ("/etc/**", "../secrets/*") — include it so a glob can't walk out of the
 * workspace. (Grep's `pattern` is a regex, never treated as a path.)
 */
function pathCandidates(toolName: string, input: unknown): string[] {
  if (!input || typeof input !== "object") return [];
  const rec = input as Record<string, unknown>;
  const out: string[] = [];
  for (const key of PATH_INPUT_KEYS) {
    const value = rec[key];
    if (typeof value === "string" && value.length > 0) out.push(value);
  }
  const pattern = rec["pattern"];
  if (
    toolName.toLowerCase() === "glob" &&
    typeof pattern === "string" &&
    (path.isAbsolute(pattern) || pattern.startsWith(".."))
  ) {
    out.push(pattern);
  }
  return out;
}

/**
 * 상대경로를 워크스페이스 기준 절대경로로 바꿔 준다.
 *
 * 왜 필요한가 (2026-07-26 실측). 벤더 SDK 의 파일 도구는 **절대경로만** 받는다:
 *
 *   sdk-tools.d.ts  "absolute path to the file to read"
 *                   "absolute path to the file to write (must be absolute, not relative)"
 *
 * 코치가 `agent.md` 를 넘기면 파일이 있든 없든 거부된다. 그러면 코치는 "파일이
 * 없나?" 로 해석하고 찾아 나선다 — 실사용에서 `~/Desktop/HypeProof Studio/
 * workspace/` 같은 없는 경로를 지어내고, 이어서 `find ~` 로 홈 전체를 훑었다.
 * 턴 3 의 151초 중 120초가 여기서 증발했고, 같은 행동이 그 전 세션을 maxTurns 로
 * 죽였다(#457 노트).
 *
 * 프롬프트로 "절대경로를 쓰라"고 훈계하는 방법도 있지만 #428 이래 그 방향으로
 * 세 번 시도했고 세 번 다 재발했다. **제품이 흡수하는 쪽이 확실하다.**
 *
 * 규칙:
 *   - `PATH_INPUT_KEYS` 만 건드린다. Glob 의 `pattern` 은 경로가 아니라 패턴이라
 *     손대지 않는다 — `**\/*.html` 을 절대화하면 매칭이 깨진다.
 *   - 이미 절대경로면 그대로 둔다.
 *   - 워크스페이스 밖으로 나가는 상대경로(`../../etc/passwd`)도 **절대화만** 한다.
 *     막는 것은 이 함수가 아니라 뒤이은 containment 검사의 몫이다 — 판정을 한
 *     곳에 모아 둬야 구멍이 안 생긴다.
 */
export function absolutizeToolPaths(args: {
  toolName: string;
  input: unknown;
  workspaceRoot?: string;
}): { input: unknown; rewritten: Array<{ key: string; from: string; to: string }> } {
  const { toolName, input, workspaceRoot } = args;
  const rewritten: Array<{ key: string; from: string; to: string }> = [];
  if (!workspaceRoot || !input || typeof input !== "object" || Array.isArray(input)) {
    return { input, rewritten };
  }
  const name = toolName.toLowerCase();
  if (!READ_TOOLS.has(name) && !WRITE_TOOLS.has(name)) return { input, rewritten };

  const rec = input as Record<string, unknown>;
  let next: Record<string, unknown> | null = null;
  for (const key of PATH_INPUT_KEYS) {
    const value = rec[key];
    if (typeof value !== "string" || value.length === 0) continue;
    if (path.isAbsolute(value)) continue;
    const abs = path.resolve(workspaceRoot, value);
    next ??= { ...rec };
    next[key] = abs;
    rewritten.push({ key, from: value, to: abs });
  }
  return { input: next ?? input, rewritten };
}

/**
 * The #282 Phase 2 tool policy. `permittedTools` comes from the cohort profile
 * (permittedToolsFor — sdk_tools + web_search); the verdict never widens beyond
 * it. `workspaceRoot` is the SDK cwd; when absent (dev/test without a folder,
 * matching isInsideWorkspace's convention) containment is skipped — the
 * production path always has a workspace via ensureWorkspace().
 */
export function evaluateSdkToolUse(args: {
  toolName: string;
  input: unknown;
  permittedTools: readonly string[];
  workspaceRoot?: string;
  /**
   * #384 — canonicalizer applied to BOTH the workspace root and each candidate
   * path before containment. The host injects an fs.realpath-based resolver so
   * macOS /var → /private/var symlinked workspaces don't auto-deny every
   * write ("path escapes the workspace" on paths that ARE inside it). Pure
   * default: identity (unit tests stay fs-free).
   */
  canonicalize?: (p: string) => string;
  /** Seat wording for the learner copy (solo seats get no teacher sentence). Default classroom. */
  audience?: SeatAudience;
  /**
   * The seat is a minor (isMinorProfile). Only used to name the source of a Gate 1 deny:
   * the tools the minor posture closes whatever the lesson says are a safety rule, not a
   * lesson setting. It never changes the verdict itself.
   */
  minor?: boolean;
  /**
   * REQ-M38 feature keys the selected access choice (이용권) removed (accessRemovedFeatures).
   * Only names the source of a Gate 1 deny; never changes the verdict.
   */
  accessRemoved?: ReadonlySet<string>;
  /**
   * Feature keys the learner's folder choice removed (folderRemovedFeatures,
   * REQ-STUDIO-FOLDER-CONSENT): `write`, `shell`, and `publish` for publish_site. Only names
   * the source of a Gate 1 deny (폴더 권한); never changes the verdict.
   */
  folderRemoved?: ReadonlySet<string>;
  /**
   * CGP-AGENT-R-001 — the lesson's approval preset (approvalPreset.ts). Can only turn an
   * "allow" into an "ask" (before_changes / always_ask: every shell command asks); never
   * changes a deny and never turns an ask into an allow. Absent → today's verdicts.
   */
  approvalPreset?: ApprovalPresetId | null;
  /**
   * DEC-11 amended (Jay 2026-11-04) — the seat runs in `auto` (approvalModeFor: no served preset and not a
   * minor). A destructive command whose every target stays inside the work folder then runs without a modal;
   * one that reaches outside, or that this layer cannot read, keeps the strong confirm. Never changes a deny.
   * DEC-11e: a command that may send data off this computer asks (the host remembers allowed destinations).
   */
  autoInFolder?: boolean;
}): SdkToolVerdict {
  const { toolName, input, permittedTools, workspaceRoot, audience } = args;
  const canon = args.canonicalize ?? ((p: string) => p);

  // Gate 0 (A2) — built-ins that never run for learners, whatever the permitted
  // set says. A routine denial (classified), with the reason logged host-side.
  const neverReason = sdkDeniedToolReason(toolName);
  if (neverReason !== undefined) {
    return denyVerdict("never_for_learners", `tool "${toolName}" is never available to learners: ${neverReason}`, toolName, audience, NEVER_FOR_LEARNERS_REASON);
  }

  // Gate 1 — the profile's permitted set. Bash/WebFetch/anything not granted
  // dies here with a logged reason, even if the upstream model requests it.
  if (!permittedTools.includes(toolName)) {
    // #375 — two denials that mean opposite things share this gate. A name the
    // matrix CLASSIFIES (Bash for kids, WebFetch with no opt-in, …) is a
    // routine policy denial. A name it has never classified is SDK tool drift:
    // the Agent SDK likely grew a tool Studio hasn't wired, and we are silently
    // dropping it. Both fail closed, but they are flagged apart so the caller
    // can surface drift loudly instead of burying it in the routine stream.
    if (!isClassifiedSdkToolName(toolName)) {
      return denyVerdict("tool_drift", `unclassified tool "${toolName}" — the Phase 2 policy matrix has no rule for this name (possible Agent SDK tool drift)`, toolName, audience, TOOL_DRIFT_REASON, true);
    }
    if (args.minor === true && MINOR_CLOSED_MCP_TOOLS.has(toolName)) {
      return denyVerdict("minor_protection", `tool "${toolName}" is closed to minor seats`, toolName, audience, MINOR_CLOSED_REASON);
    }
    const feature = toolFeatureKey(toolName);
    // The folder choice is checked first: it is the narrower, later decision for this turn.
    const folderKey = toolName === MCP_PUBLISH_SITE ? "publish" : feature;
    if (folderKey && args.folderRemoved?.has(folderKey)) {
      return denyVerdict("folder_choice_narrowed", `tool "${toolName}" (${folderKey}) was removed by the learner's folder choice`, toolName, audience);
    }
    if (feature && args.accessRemoved?.has(feature)) {
      return denyVerdict("access_choice_narrowed", `tool "${toolName}" (${feature}) was removed by the selected access choice`, toolName, audience);
    }
    // consult/site_check follow the served roster, the host binding and the Service: the
    // gate cannot tell which withheld them (consultTool treats the same state as unknowable).
    if (toolName === MCP_CONSULT || toolName === MCP_SITE_CHECK) {
      return denyVerdict("orchestrator_unbound", `tool "${toolName}" is not bound for this turn`, toolName, audience, "도우미 구성을 확인하지 못했어요");
    }
    return denyVerdict("profile_tool_not_granted", `tool "${toolName}" is not granted by the cohort profile`, toolName, audience);
  }

  const name = toolName.toLowerCase();

  // ── Shell (epic #431) ─────────────────────────────────────────────────────
  // Gate 1 already proved the cohort opted in (`sdk_tools.shell`). From here
  // ANY command may be proposed — there is deliberately no content allowlist,
  // because an allowlist makes the coach invent detours for off-list work,
  // which is the gap-filling that produced #428's fabricated `/app/workdir`.
  //
  // The modal is the gate. What the policy still decides is how LOUD it is:
  // destructive commands (`rm`, `sudo`, `git push --force`, pipe-to-shell)
  // carry a flag so the host shows the stronger confirm and never lets
  // "항상 허용" remember them.
  //
  // PowerShell takes this same branch: one gate, one destructive-command
  // policy (shellPolicy.isDestructiveCommand), so a Windows seat without Git
  // Bash can never reach a laxer path than Bash.
  if (SHELL_TOOLS.has(name)) {
    const command = firstString(input, ["command"]) ?? "";
    if (!command.trim()) {
      // A malformed call: no rule decided it, so the source is unknown (never a guess).
      return denyVerdict("malformed_call", "shell call carried no command string", toolName, audience, "명령이 비어 있었어요");
    }
    // 되돌리기 어려운 명령만 묻는다 (원장 결정 2026-07-27).
    //
    // 예전에는 모든 셸 호출이 모달이었다 — "모달이 유일한 게이트"라는 전제였다.
    // 실측에서 그 전제가 무너졌다: 코치가 정답지를 읽으려고 `curl … | grep` 을 쓸
    // 때마다 모달이 떴고, 한 턴에 6번까지 갔다. 읽기만 하는 명령에 승인을 물으면
    // 학습되는 것은 판단이 아니라 반사다.
    //
    // 이제 판단은 **되돌릴 수 있느냐**로 가른다. `rm`·`mv`·강제 push·`curl | sh` 처럼
    // 학생 작업을 날릴 수 있는 것은 강한 확인을 유지하고(「항상 허용」도 안 준다),
    // 나머지는 자동 실행한다. 파일 쓰기는 이미 워크스페이스 containment 가 지키고,
    // 셸의 위험은 그 containment 밖으로 나가는 명령이다 — 그게 정확히 이 목록이다.
    // CGP-AGENT-R-005 verify F1-B / verify 2 F2 — a link is how a write that looks inside lands outside. A plainly
    // readable `ln` whose target is outside the work folder (or cannot be decided) is refused; any other
    // link-making command gets the strong confirm. The write gates' resolver is the real defence.
    const link = linkCommandVerdict(command, workspaceRoot, canon);
    if (link?.decision === "deny") {
      return denyVerdict("path_outside_workspace", link.reason, toolName, audience, LINK_OUTSIDE_REASON);
    }
    // #3221 — running another app's bundled program makes macOS ask for (or deny) App Management on Studio.
    if (runsAppBundleProgram(command)) {
      return denyVerdict("app_bundle_program", "command runs a program inside an app bundle (.app/Contents/)", toolName, audience, APP_BUNDLE_PROGRAM_REASON);
    }
    // A link-making tool anywhere, or a command this layer cannot read, gets the strong confirm (fail closed).
    if (link?.decision === "ask" || shellUnreadable(command)) {
      return { decision: "ask", destructive: true };
    }
    const auto = args.autoInFolder === true && !args.approvalPreset;
    // DEC-11e — auto: a command that may send data off this computer (git push, ssh/scp/sftp/rsync to a host,
    // curl/wget uploads to a host that is not this one) reaches the host, which asks once per destination.
    const outward = auto && readOutward(command).outward;
    if (isDestructiveCommand(command)) {
      // DEC-11 amended — auto: deleting or moving files inside the work folder does not ask; outside still does.
      return auto && destructiveStaysInFolder(command, workspaceRoot, canon) ? (outward ? { decision: "ask" } : { decision: "allow" }) : { decision: "ask", destructive: true };
    }
    if (outward) return { decision: "ask" };
    // CGP-AGENT-R-001 — a stricter lesson preset asks before every command, not only destructive ones.
    return presetAsksBeforeChanges(args.approvalPreset) ? { decision: "ask" } : { decision: "allow" };
  }

  // ── Agent/Task tool — subagent delegation (#282 P2 slice 3, REQ-M22) ──────
  // Grant already passed Gate 1 (profile opted in via sdk_tools.subagents;
  // permittedAgentToolsFor withholds it otherwise).
  if (AGENT_TOOLS.has(name)) {
    // Only OUR read-only catalog is delegable: an unknown/absent subagent_type
    // (a general-purpose agent, a hallucinated name) dies here, fail closed.
    const subagentType = firstString(input, ["subagent_type"]) ?? "";
    if (!Object.prototype.hasOwnProperty.call(SUBAGENT_DEFINITIONS, subagentType)) {
      return denyVerdict("subagent_not_in_catalog", `subagent_type "${subagentType || "(empty)"}" is not in the HypeProof subagent catalog`, toolName, audience, SUBAGENT_CATALOG_REASON);
    }
    // Delegation → ALWAYS the approval modal (kind "delegateAgent") — the
    // student's approve/deny IS the delegation_judgment pedagogy. The
    // subagent's own tool calls come back through this same function
    // (sdk.d.ts: CanUseTool options carry agentID for sub-agent context).
    return { decision: "ask" };
  }

  // The registered host rechecks capability and requires an exact-preview native
  // confirmation for every send. This dispatch grant cannot approve delivery.
  if ((ALL_AUTOMATION_MCP_TOOLS as readonly string[]).includes(toolName)) {
    return { decision: "allow" };
  }

  // ── Orchestrator tools (A2; spec §3.2, §5.1, §6.1) ───────────────────────
  // Gate 1 already proved a served roster granted them (permittedMcpToolsFor:
  // adults only). site_check measures the learner's own preview, read-only:
  // "Deterministic checks have no modal" (§5.1). consult goes to the approval
  // path as kind consultHelper, which requireApprovalFor's default leaves out:
  // no modal unless a machine lists it, and the machine-scoped setting stays
  // the single source of that choice (#499). Helpers have no tools, so a
  // consult can cause no external effect.
  if (toolName === MCP_SITE_CHECK) return { decision: "allow" };
  // REQ-STUDIO-MEMORY-REMEMBER-TOOL — registered by the host only on a personal activity; like a work-folder write it
  // goes to the approval path, where the preset (and not this tool) decides whether a modal opens.
  if (toolName === MCP_MEMORY_REMEMBER) return { decision: "ask" };
  if (toolName === MCP_CONSULT) return { decision: "ask" };

  // ── hypeproof MCP browser tools (#282 P2 slice 2, REQ-M20) ────────────────
  // Grant already passed Gate 1 (profile opted in via sdk_tools.browser;
  // permittedMcpToolsFor withholds it otherwise).
  if (toolName === MCP_BROWSER_OPEN) {
    // URL policy: the SAME whitelist the #278 browser-control loop uses
    // http(s)/localhost/file plus the exact inert about:blank page. Omission
    // selects that blank page; hostile schemes and malformed inputs still fail.
    const raw = input && typeof input === "object" ? (input as Record<string, unknown>).url : null;
    const url = browserOpenUrl(raw);
    if (!url) {
      return denyVerdict("url_policy", `browser_open URL rejected by policy: ${url || "(empty)"}`, toolName, audience, URL_POLICY_REASON);
    }
    // 자기 워크스페이스를 보는 것은 바깥 행위가 아니다. live_preview_start 는
    // 이미 자동 허용인데(바로 아래), 그렇게 띄운 서버를 **열어서 보는 것**에
    // 모달을 달면 앞뒤가 안 맞는다. 실사용에서 코치는 고칠 때마다 자기 결과를
    // 다시 열어 확인하므로, 이 모달은 "만들고 → 보고 → 고치고 → 다시 보고"
    // 루프마다 반복된다. browser_read 를 자동 허용한 것(#457)과 같은 이유다.
    if (isLoopbackUrl(url)) {
      return { decision: "allow" };
    }
    // 바깥 주소 → 승인 모달 (kind "openBrowser"). 호스트가 오리진 단위로
    // 기억하므로 같은 사이트의 서브페이지는 다시 묻지 않는다.
    return { decision: "ask" };
  }
  // #457 — 검사 3종.
  //   browser_read  : 관측이다. 스크린샷과 같은 등급으로 자동 허용한다. 여기에
  //                   모달을 달면 "검사 → 수정 → 재검사" 루프가 승인 지옥이 된다.
  //   click / type  : 페이지를 **실제로 조작**한다. 학생 화면에서 무언가 일어나는
  //                   행위이므로 모달을 거친다(browser_open 과 같은 등급).
  if (toolName === MCP_BROWSER_READ) {
    return { decision: "allow" };
  }
  if (toolName === MCP_BROWSER_CLICK || toolName === MCP_BROWSER_TYPE) {
    return { decision: "ask" };
  }
  // CR-06 — observe/scroll/hover/reload look at or re-show the student's own preview
  // (the origin scope, CR-11, is enforced by the executor); select acts like a click.
  if ((MCP_CR_BROWSER_TOOLS as readonly string[]).includes(toolName)) {
    return toolName === MCP_BROWSER_SELECT ? { decision: "ask" } : { decision: "allow" };
  }
  // cr-verify — the student started the test themselves ("테스트 시작"), and the runner
  // stays on their own preview (CR-11); a proposal only shows drafts the student confirms.
  if ((MCP_CR_VERIFY_TOOLS as readonly string[]).includes(toolName)) {
    return { decision: "allow" };
  }
  // One-click publish. `check_only` uploads nothing (it may only turn on HTTPS GitHub already
  // offers), so it runs without a modal — it is how the coach answers "확인해줘" and must not
  // cost a click each time. Everything else makes the workspace public: "ask", and the host
  // confirms once per repository per session (resolveActionApproval "publishSite").
  if (toolName === MCP_PUBLISH_SITE) {
    const checkOnly = !!input && typeof input === "object" && (input as { check_only?: unknown }).check_only === true;
    return checkOnly ? { decision: "allow" } : { decision: "ask" };
  }
  // #3221 — page_pdf_save prints the student's own work-folder page with Studio's browser and writes the PDF beside it;
  // the host re-checks the folder and its write consent. Like a preview, not an outward action.
  // CGP-AGENT-R-001 (Jay 2026-11-04) — under 바꾸기 전에 묻기 / 항상 묻기 the PDF is a file change like any write, so it
  // asks first (the host shows the file-save approval, sdkToolToActionRequest maps it to writeFile).
  if (toolName === MCP_PAGE_PDF_SAVE && presetAsksBeforeChanges(args.approvalPreset)) return { decision: "ask" };
  if (toolName === MCP_BROWSER_SCREENSHOT || toolName === MCP_LIVE_PREVIEW_START || toolName === MCP_PAGE_PDF_SAVE) {
    // Auto-allow once the browser capability is granted: a screenshot of the
    // student's own tab / serving their own workspace locally is the coach
    // "looking at the page", not an outward delegation.
    return { decision: "allow" };
  }

  if (READ_TOOLS.has(name) || WRITE_TOOLS.has(name)) {
    // Gate 2 — workspace containment for every path the call names. Both
    // sides go through the injected canonicalizer (#384: symlinked roots).
    if (workspaceRoot) {
      const canonRoot = canon(workspaceRoot);
      for (const candidate of pathCandidates(toolName, input)) {
        const canonCandidate = path.isAbsolute(candidate)
          ? canon(candidate)
          : candidate; // relative resolves against the (canonical) root inside isPathContained
        if (!isPathContained(canonRoot, canonCandidate)) {
          return denyVerdict("path_outside_workspace", `path escapes the workspace: ${candidate}`, toolName, audience, PATH_ESCAPE_REASON);
        }
      }
    }
    // Gate 3 — reads auto-allow inside the workspace; writes ALWAYS ask.
    return READ_TOOLS.has(name) ? { decision: "allow" } : { decision: "ask" };
  }

  // Web research (profile-opted): route through the host approval tiers.
  if (SEARCH_TOOLS.has(name)) return { decision: "ask" };

  // Permitted but unclassified — should be unreachable; fail closed. If it ever
  // fires, the permitted set granted a name no gate handles: also drift (#375).
  return denyVerdict("tool_drift", `unrecognized tool "${toolName}"`, toolName, audience, TOOL_DRIFT_REASON, true);
}
