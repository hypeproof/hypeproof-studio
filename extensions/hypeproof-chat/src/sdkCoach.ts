import { withoutTools } from './planFirst';
import { classRateLimit, type TurnDelayState } from "./turnDelay.ts";
import {DelegationStop, type DelegationStopState} from "./delegationStop";
import { approvalModeFor, approvalPresetBlockServed, servedApprovalPreset } from "./approvalPreset";
import { SdkProcesses } from "./runningProcesses";
// #282 — ORCHESTRATION: run the coach on the Claude Agent SDK instead of the
// single-turn proxy. Drop-in with proxyChat's callback contract so
// chatPanelProvider can route to it behind the `hypeproofChat.coachRuntime`
// flag (Phase 1), falling back to the proxy runtime when the SDK isn't present.
//
// Side effects are injected as callbacks (onDelta / onCitations / onAssetScore /
// requestApproval) — this module stays `vscode`-free and testable, same split
// as proxyClient. `@anthropic-ai/claude-agent-sdk` is a real dependency as of
// Phase 1 (#282); it is still loaded via a variable-specifier dynamic import
// (never bundled by esbuild — the SDK spawns a native `claude` binary from its
// platform package, which must resolve from node_modules at runtime). In a
// packaged build without node_modules the import fails and this throws
// SdkUnavailableError so the caller falls back to the proxy path instead of
// surfacing a raw error to the student (REQ-M7).

import { accessRemovedFeatures } from './accessClient.ts';
import { folderRemovedFeatures } from './folderConsent.ts';
import { sdkPromptWithImages } from "./visionInput.ts";
import { requireTurnTools, toolsForTurn, turnToolMode, turnToolsAvailability, userTextForTurn, type TurnToolMode } from './turnTools';
import { SdkWebCitations } from './sdkWebCitations';
import { canonicalizeExistingPath } from "./workspaceRouting.ts";
import { envWithoutToolsWindow } from "./missingAppleTools.ts";
import { isWriteToolName, withResolvedWritePath, WRITE_SCOPE_CHANGED_MESSAGE, writeScopeCovered, writeScopeKeys } from "./writeApprovalPaths.ts";
import type { Options } from "@anthropic-ai/claude-agent-sdk";
import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { crMcpRegistration } from "./crHostWiring";
import {
  buildHypeproofMcpServer,
  buildHypeproofToolsOnlyServer,
  crBrowserOpenRefusal,
  HYPEPROOF_MCP_SERVER_NAME,
  hypeproofMcpRegistration,
  MCP_BROWSER_OPEN,
  resolveAlreadyOpen,
  withServerTools,
  type BrowserMcpHost,
  type SdkMcpFactory,
  type ZodLike,
} from "./browserMcp";
import { buildMemoryMcpServer, MCP_MEMORY_REMEMBER, MEMORY_MCP_SERVER, type MemoryRememberHost } from "./memoryRememberTool";
import { buildGoogleAutomationMcpServer, GOOGLE_AUTOMATION_MCP_SERVER, GOOGLE_AUTOMATION_MCP_TOOLS, ALL_AUTOMATION_MCP_TOOLS, type GoogleAutomationMcpHost } from "./googleAutomationMcp";
import {
  resolveOrchestrator,
  startOrchestratorTurn,
  type OrchestratorHostArgs,
  type OrchestratorTurn,
} from "./orchestratorSurfaces.ts";
import type { AssetScoreChunk, Citation, ResolvedProfile } from "./protocol";
import { ProxyAuthError } from "./proxyClient";
import {
  GATEWAY_AUTH_FAILED_FRIENDLY,
  GATEWAY_BAD_REQUEST_FRIENDLY,
} from "./proxyClientHelpers";
import { WORLD_ARCHIVE_DIR, filterCoachVisibleFiles } from "./chatPanelHelpers";
import { stallNotice } from "./coachIdentity.ts";
import { profileAudience, rateLimitStallText } from "./seatVocabulary.ts";
import {
  buildSdkQueryOptions,
  consumeSdkStream,
  extractSdkActivity,
  evaluateSdkToolUse,
  isMinorProfile,
  sdkProviderErrorFriendly,
  SDK_STALL_FRIENDLY,
  SDK_STREAM_STALL_MS,
  absolutizeToolPaths,
  profileToAgentOptions,
  resolveSdkBinary,
  resolveSdkModule,
  resolveZodModule,
  sdkBinaryMarkerPath,
  coachSeatKeyFor,
  MCP_ORCHESTRATOR_TOOLS,
  sdkBusyPolicyFor,
  sdkConfigDirFor,
  sdkToolToActionRequest,
  seededSdkBinaryPath,
  type SdkActivity,
  type SdkUsageEvent,
  type CoachToolAction,
  type SdkBinaryResolution,
  type SdkBinaryStat,
} from "./sdkCoachHelpers";
import type { SdkTurnEnd } from "./sdkCoachHelpers";

export type { BrowserMcpHost } from "./browserMcp";

export type { CoachToolAction } from "./sdkCoachHelpers";

export type { OrchestratorEvent, OrchestratorHostArgs } from "./orchestratorSurfaces.ts";

/**
 * Thrown when the agent-sdk runtime is selected but the SDK package isn't
 * installed (the pre-Phase-1 state). The caller catches this and falls back to
 * the proxy runtime, so a misconfigured flag never breaks the live coach or
 * shows a technical English error to a child.
 */
export class SdkUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SdkUnavailableError";
  }
}

/**
 * #403 — thrown when the SDK stream produced no progress for the whole stall
 * budget. Carries the student-friendly Korean copy as its message, so
 * chatPanelProvider's generic error path renders it verbatim in the stream
 * error banner (no raw JSON, no English). A distinct class so a caller (or a
 * problem report) can tell "the coach wedged" apart from a real API error.
 */
export class CoachStallError extends Error {
  /** #751 U4 — the HTTP status of the retries still standing when the budget ran out (this turn only); absent = none seen. */
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "CoachStallError";
    if (status !== undefined) this.status = status;
  }
}

export type SdkDiagnosticPhase = 'starting' | 'binary_ready' | 'sdk_ready' | 'tools_loading' | 'tools_ready' | 'config_ready' | 'query_options_ready' | 'query_created' | 'first_event' | 'stalled';
/**
 * The Agent SDK exposes a rejected gateway request as status-only `api_retry`.
 * The host may use this marker to re-read `/profile`; the error itself stays
 * generic and non-destructive until that authenticated read names a cause.
 */
export class SdkGatewayAuthError extends ProxyAuthError {
  readonly status = 401;
  constructor() {
    super("missing", GATEWAY_AUTH_FAILED_FRIENDLY);
    this.name = "SdkGatewayAuthError";
  }
}

export interface SdkCoachArgs {
  /** Fixed phase names only: never emit prompts, credentials, paths or raw SDK diagnostics. */
  onDiagnostic?: (phase: SdkDiagnosticPhase) => void;
  /** #3640 — set only by a Dev app (devSdkConfigRoot); the CLI config dir goes under it. */
  sdkConfigRoot?: string;
  effort?: import('./protocol').CourseEffort;
  turnId?: string;
  fundingSource?: string;
  /** #751 U3 — sent on every request of this turn as `x-hps-lesson-binding` (the CLI's headers are fixed for the process, i.e. for the turn). */
  lessonBinding?: string;
  /** #751 G2 — the lesson step on screen and the learner's help mode for this turn. Teaching pointers the Service re-checks; never grants. */
  lessonStep?: string;
  helpMode?: string;
  /**
   * Epic #3418 D2/D8 — the installed store skill this turn runs, as `<item_id>@<version>`. The Service composes the
   * seller's private layer server-side; this turn runs with an ephemeral SDK session and without the orchestrator.
   */
  storeRun?: string;
  /**
   * The extension's proxyUrl setting (OpenAI-compat base ending in /v1).
   * ANTHROPIC_BASE_URL is DERIVED from it (the /v1 suffix stripped — the SDK
   * appends /v1/messages itself); see buildSdkGatewayEnv.
   */
  gatewayUrl: string;
  token: string;
  model: string;
  profile: ResolvedProfile;
  /**
   * Client-side system prompt for the SDK loop. The worker gateway DROPS the
   * client `system` field and injects the cohort profile blocks server-side
   * (REQ-M10, #316), so what the model sees is always the tuned Korean cohort
   * prompt regardless of this value. Kept in the contract for local-dev runs
   * against a non-gateway upstream.
   */
  systemPrompt: string;
  history: { role: string; content: string }[];
  userText: string;
  toolMode?: TurnToolMode;
  /** CGP-CHAT-R-004 — set on a "먼저 계획 보기" planning turn: no tool is advertised, registered or run. */
  planGate?: import('./planFirst').PlanFirstGate;
  /** Actual current-turn pixels, including explicit workspace reference re-reads. */
  images?: string[];
  signal: AbortSignal;
  /**
   * #747 — the AI's display name for this seat, so student-facing failure copy
   * names the same AI as the header and the approval modals. Omitted → "코치".
   */
  coachName?: string;
  /** Workspace root for the SDK's file tools (Phase-2 tiers). */
  cwd?: string;
  /**
   * #507 — 지금 떠 있는 라이브 서버 주소(없으면 생략). 워커가 헤더로 받아
   * 시스템 블록에 넣는다. 이 값이 없던 것이 코치가 `127.0.0.1:3000` 을
   * 반사적으로 추측하던 원인이다 — 주소를 알 통로가 아예 없었다.
   */
  previewUrl?: string;
  onDelta: (delta: string) => void;
  /** Explicit model refusal, never inferred from generated text. */
  onRefusal?: () => void;
  /**
   * #414 — what the coach is DOING (thinking / tool calls / results), so the
   * student sees real work instead of a static "만드는 중" line. Optional: the
   * proxy path has no equivalent, and a caller that omits it loses nothing else.
   */
  onActivity?: (activity: SdkActivity) => void;
  onDelegationControl?: (stop: (() => void) | null) => void;
  onDelegationStop?: (state: DelegationStopState) => void;
  processes?: { registry: import("./runningProcesses").RunningProcesses; prefix: string };
  /**
   * #580 — 토큰 usage 탭 (요청 단위 assistant usage / result 턴 합계).
   * Optional: 스풀을 안 쓰는 호출자·테스트는 그대로 동작한다.
   */
  onUsage?: (u: SdkUsageEvent) => void;
  onCitations: (citations: Citation[]) => void;
  onAssetScore: (score: AssetScoreChunk) => void;
  /** Manual-approve gate. Resolves true to allow the tool. */
  requestApproval: (action: CoachToolAction) => Promise<boolean | {approved: boolean; actor: 'user'|'policy'; denialSource?: import('./denialSource').DenialSource}>;
  /**
   * #282 P2 slice 2 — host capabilities behind the in-process "hypeproof" MCP
   * browser tools. Optional: when absent (or the profile doesn't grant
   * sdk_tools.browser) no MCP server is registered and the coach stays
   * browser-less. Implemented by chatPanelProvider (it has the vscode API).
   */
  browserHost?: BrowserMcpHost;
  emailAutomationHost?: GoogleAutomationMcpHost;
  /** REQ-STUDIO-MEMORY-REMEMBER-TOOL — present only on a personal activity (the host decides); absent, no `remember` tool exists. */
  memoryRememberHost?: MemoryRememberHost;
  /**
   * CGP-KNOW-R-028 — a file-tool write the host refuses because it lands in the activity's memory folder while this
   * task's "이 작업을 기억에 남기기" is off: the refusal sentence, or null. Checked on the absolute path, before the policy.
   */
  memoryFolderRefusal?: (toolName: string, input: unknown) => string | null;
  /**
   * A4 (ADR 0011) — the front-line orchestrator host. Read only when the served profile
   * carries a roster this seat may use (resolveOrchestrator: an adult seat and a
   * well-formed `orchestrator` value, then A2's orchestratorBindingFor). Then the turn
   * gets consult and site_check on the hypeproof MCP server, the Pre/PostToolUse check
   * hooks, A2's headers and env pins, and the busy notice. Absent, or no such roster →
   * today's turn, byte for byte (test/orchestrator-switch.smoke.mjs).
   */
  orchestrator?: OrchestratorHostArgs;
  /**
   * REQ-STUDIO-TRIAL-BUSY — where the busy notice (SDK_BUSY_NOTICE) goes on a seat that
   * has a busy policy but no orchestrator turn (a native-trial seat). Optional: absent,
   * the notice is dropped and the bounded abort still ends the turn. An orchestrator
   * turn keeps its own timeline notice and does not read this.
   */
  onNotice?: (text: string) => void;
  /** #5316 — the Service refuses this turn's requests (502, 503, 504, 529) or answers again. The 90 s end holds without it. */
  onDelay?: (state: TurnDelayState) => void;
  /** The class requires an allowance. With `fundingSource`, says whether a 429 can be a limit of this seat's own. */
  allowanceRequired?: boolean;
  /**
   * #282 W4a — the hypeproofChat.sdkBinaryPath setting (highest-priority
   * binary override). Undefined/empty = unset; resolution then walks
   * HPS_SDK_BINARY → seeded location → node_modules (REQ-M24).
   */
  binaryPathSetting?: string;
  /**
   * #403 — silence budget (ms) before a wedged turn is aborted with a visible
   * message instead of an endless "생각하는 중…". Undefined = the helper default
   * (SDK_STREAM_STALL_MS); 0 disables the watchdog.
   */
  stallTimeoutMs?: number;
  /**
   * UX W1 — ask the SDK for partial messages so the reply's text reaches `onDelta` as it is written, not when
   * the whole message is done. Opt-in per caller; the query options of a caller that leaves it out are unchanged.
   */
  partialMessages?: boolean;
  /** Test seam: inject a pre-computed binary resolution (skip fs probes). */
  binaryResolution?: SdkBinaryResolution;
  /**
   * REQ-STUDIO-MEMORY-USE (CGP-KNOW-R-026) — this turn's prompt carries the learner's memory, which lives only in the
   * activity folder (DEC-01). The CLI otherwise writes the whole prompt (and the system prompt) into a session transcript
   * under the seat's config dir, where no memory delete reaches it, so the turn runs with `persistSession: false`.
   * Measured 2026-11-01 on SDK 0.3.299: default → both in `projects/<cwd>/<session>.jsonl`; false → neither anywhere
   * under CLAUDE_CONFIG_DIR. Nothing resumes a session: every turn passes its history in the prompt.
   */
  ephemeralSession?: boolean;
  /**
   * REQ-STUDIO-MEMORY-USE (CGP-KNOW-R-026) — the learner's memory for this turn, kept out of the prompt. The Service takes the
   * last user message's text as the turn's prompt (`lastUserMessageText`), screens it and, on cohorts with
   * `analytics.log_user_messages`, stores it; memory must not ride there (DEC-01). It goes in as the UserPromptSubmit
   * hook's additionalContext, which the CLI sends as its own `role: "system"` message (measured on SDK 0.3.299); the
   * gateway hands that to the model as `<system-context>` (normalizeSystemRoleMessages) and does not store it.
   */
  memoryContext?: string;
  /** Test seam: inject a fake SDK module instead of importing the real one. */
  sdk?: AgentSdkModule;
  /** Test seam: inject a fake zod instead of importing the real one. */
  zod?: ZodLike;
}

/** npm package that provides the SDK once wired (Phase 1). */
const SDK_PACKAGE = "@anthropic-ai/claude-agent-sdk";

/**
 * The seam this module (and its tests) depend on from the Agent SDK. `Options`
 * is the REAL SDK type (type-only import — erased at build time), so the
 * option mapping below is checked against the actual package contract while
 * tests can still inject a fake module. The real `query()` returns a `Query`
 * (an AsyncGenerator with extra control methods); we only consume it as an
 * AsyncIterable of loosely-typed messages.
 */
export interface AgentSdkModule {
  query(input: {
    prompt: string | AsyncIterable<unknown>;
    options?: Options;
  }): AsyncIterable<Record<string, unknown>> & {stopTask?: (id: string) => Promise<void>};
  /**
   * In-process MCP server factory functions (#282 P2 slice 2). Optional on
   * the seam: an older/fake module without them simply gets no browser MCP
   * server (graceful degradation — chat still works).
   */
  createSdkMcpServer?: SdkMcpFactory["createSdkMcpServer"];
  tool?: SdkMcpFactory["tool"];
}

/**
 * The extension's dist/ dir at runtime — where the esbuild CJS bundle
 * (dist/extension.js) lives, and the anchor for the vendored SDK JS under
 * dist/vendor (#282 W4b). `__dirname` exists in the CJS bundle (esbuild
 * platform=node, no --format → cjs); under the ESM smoke tests this module
 * isn't loaded, so the guard is only belt. Undefined → resolveSdkModule falls
 * to the bare specifier (dev node_modules lookup).
 */
function extensionDistDir(): string | undefined {
  return typeof __dirname === "string" && __dirname ? __dirname : undefined;
}

/**
 * 워크스페이스에 지금 있는 파일 목록 (루트 기준 상대경로, 정렬).
 *
 * 시스템 프롬프트의 `<env>` 에 실려 코치가 "여기 뭐가 있지"를 툴로 묻지 않게 한다.
 * 2026-07-26 실측: cwd 를 받고도 `Glob` → `ls` → `find ~` 로 홈 전체를 훑었고
 * 그 한 턴의 151초 중 120초가 거기서 증발했다.
 *
 * 상한을 둔다 — 학생이 node_modules 를 만들어 두면 프롬프트가 터진다. 코호트
 * 워크스페이스는 보통 파일 10개 미만이라 실사용에서는 상한에 닿지 않는다.
 */
const WORKSPACE_LISTING_MAX = 80;
function listWorkspaceFiles(root?: string): string[] | undefined {
  if (!root) return undefined;
  // '이전 세상/' 은 코치에게 숨긴다 (#649, 2026-08-20). 그 안에는 지나간 세상들의
  // 전문이 들어 있어서, 목록에 뜨면 코치가 한 번 읽고 **남의 세상 이야기를 섞는다**
  // — #629 에서 공용 engine.js 로 겪은 오염과 같은 종류다. 보관본은 아이 것이지
  // 코치의 참고 자료가 아니다.
  const SKIP = new Set(["node_modules", ".git", "dist", "build", ".next", "__pycache__", WORLD_ARCHIVE_DIR]);
  const out: string[] = [];
  const walk = (dir: string, rel: string, depth: number): void => {
    if (out.length >= WORKSPACE_LISTING_MAX || depth > 3) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (out.length >= WORKSPACE_LISTING_MAX) return;
      if (e.name.startsWith(".") || SKIP.has(e.name)) continue;
      const next = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(path.join(dir, e.name), next, depth + 1);
      else out.push(next);
    }
  };
  walk(root, "", 0);
  // 목록이 없다는 것과 "비어 있다"는 다르다. 전자는 undefined(블록 생략),
  // 후자는 빈 배열 → "아직 아무것도 만들지 않았다"로 표시된다.
  return out.sort();
}

/**
 * 코치가 실제로 보는 목록 (#644, 2026-08-20).
 *
 * 아동 트랙에서는 index.html 하나만 남긴다 — engine.js(공용본이면 9개 세상 스프라이트가
 * 다 들어 있다)·'이전 세상/' 보관본·루트에 남은 옛 세상 *.html 은 전부 **남의 세상**이라,
 * 목록에 뜨는 순간 코치가 읽고 지금 세상과 섞는다(실기기: 초코 세상에서 얼음 이야기).
 * 판정은 순수 함수(filterCoachVisibleFiles)가 소유한다 — 성인 트랙은 무변경.
 */
function coachVisibleWorkspaceFiles(
  root: string | undefined,
  profile: ResolvedProfile,
): string[] | undefined {
  const files = listWorkspaceFiles(root);
  return files === undefined ? undefined : filterCoachVisibleFiles(files, profile);
}

/**
 * #384 — canonicalize a path for containment comparison: realpath the nearest
 * EXISTING ancestor (target may not exist yet — new-file writes) and re-append
 * the tail. Twin of chatPanelProvider.canonicalizeForCompare.
 */
const canonicalizeFsPath = canonicalizeExistingPath;

async function loadSdk(): Promise<AgentSdkModule> {
  // #282 W4b — prefer the vendored SDK JS under <dist>/vendor (packaged
  // built-in), else the bare specifier so Node's node_modules lookup runs
  // (dev). The vendored sdk.mjs is ESM and its own `import "ajv/..."` resolves
  // from the sibling vendor/node_modules; the native binary is located
  // separately (W4a, pathToClaudeCodeExecutable).
  const resolution = resolveSdkModule({
    distDir: extensionDistDir(),
    fileExists: (p) => fs.existsSync(p),
  });
  try {
    // Variable specifier → esbuild leaves this a true runtime dynamic import()
    // (never inlined into dist/extension.js). Vendored: an absolute file:// URL
    // to sdk.mjs (a raw absolute path is not portably importable on win32).
    // node-modules: the bare specifier.
    const spec: string =
      resolution.source === "vendored"
        ? pathToFileURL(resolution.entryPath).href
        : resolution.specifier;
    const mod = (await import(spec)) as AgentSdkModule;
    if (typeof mod.query !== "function") {
      throw new Error(`${SDK_PACKAGE} loaded but does not export query()`);
    }
    if (resolution.source === "vendored") {
      console.info(`[coach] agent-sdk JS via vendored copy: ${resolution.entryPath}`);
    }
    return mod;
  } catch (err) {
    if (err instanceof SdkUnavailableError) throw err;
    // Keep the technical detail for developers (console), NOT for the student.
    console.warn(`[coach] failed to load ${SDK_PACKAGE} (source=${resolution.source}):`, err);
    throw new SdkUnavailableError(
      `agent-sdk runtime selected but ${SDK_PACKAGE} could not be loaded ` +
        `(source=${resolution.source}; packaged build without the vendored SDK JS or node_modules?). ` +
        `Falling back to the proxy runtime (#282 W4b).`,
    );
  }
}

/**
 * Load zod (the SDK's peer dep — needed for MCP tool input schemas) the same
 * way the SDK itself is loaded: variable-specifier dynamic import, never
 * bundled. Returns null when unavailable (packaged build without
 * node_modules) so the caller degrades to a browser-less coach instead of
 * failing the turn.
 */
async function loadZod(): Promise<ZodLike | null> {
  // #282 W4b — same vendored-first resolution as the SDK: the packaged built-in
  // has no node_modules, so the bare "zod" specifier would fail and the coach
  // would silently lose the browser MCP tools. The vendored copy under
  // <dist>/vendor keeps them working; still null-tolerant (dev without zod).
  const resolution = resolveZodModule({
    distDir: extensionDistDir(),
    fileExists: (p) => fs.existsSync(p),
  });
  try {
    const spec: string =
      resolution.source === "vendored"
        ? pathToFileURL(resolution.entryPath).href
        : resolution.specifier;
    const mod = (await import(spec)) as {
      z?: ZodLike;
      string?: unknown;
      default?: ({ z?: ZodLike } & ZodLike) | undefined;
    };
    const z = (mod.z ?? mod.default?.z ?? mod.default ?? mod) as ZodLike;
    return typeof z.string === "function" ? z : null;
  } catch (err) {
    console.warn("[coach] failed to load zod for the browser MCP tools:", err);
    return null;
  }
}

// ── Native `claude` binary resolution — host side (#282 W4a, REQ-M24) ────────
// The pure order/gate logic lives in sdkCoachHelpers (resolveSdkBinary,
// isSeededBinaryTrusted); this side supplies the real fs/os/require probes.

function statBinary(p: string): SdkBinaryStat {
  try {
    const st = fs.statSync(p);
    if (!st.isFile()) return { exists: false, executable: false, size: 0 };
    let executable = true;
    if (process.platform !== "win32") {
      try {
        fs.accessSync(p, fs.constants.X_OK);
      } catch {
        executable = false;
      }
    }
    return { exists: true, executable, size: st.size };
  } catch {
    return { exists: false, executable: false, size: 0 };
  }
}

function readMarker(binaryPath: string): string | null {
  try {
    return fs.readFileSync(sdkBinaryMarkerPath(binaryPath), "utf8");
  } catch {
    return null;
  }
}

/**
 * Does the SDK's own node_modules optionalDependency lookup stand a chance?
 * Mirrors the SDK's fallback (doc §2.1): createRequire().resolve over the
 * platform package's `claude[.exe]` subpath. `__filename` exists in the
 * esbuild CJS bundle (extension host); under the ESM smoke tests it is
 * undefined and we anchor to cwd — either way this is only a cheap probe.
 */
function nodeModulesBinaryAvailable(): boolean {
  const anchor =
    typeof __filename === "string" && __filename
      ? __filename
      : path.join(process.cwd(), "noop.js");
  let req: NodeJS.Require;
  try {
    req = createRequire(anchor);
  } catch {
    return false;
  }
  const suffixes =
    process.platform === "linux"
      ? [`linux-${process.arch}`, `linux-${process.arch}-musl`]
      : [`${process.platform}-${process.arch}`];
  const binName = process.platform === "win32" ? "claude.exe" : "claude";
  for (const suffix of suffixes) {
    try {
      const resolved = req.resolve(`@anthropic-ai/claude-agent-sdk-${suffix}/${binName}`);
      if (fs.existsSync(resolved)) return true;
    } catch {
      // keep probing
    }
  }
  return false;
}

/**
 * Resolve the claude binary with real host probes. Exported for the
 * orchestration path (runSdkCoach calls it when no test seam is injected)
 * and for diagnostics.
 */
export function resolveSdkBinaryForHost(args?: { settingPath?: string }): SdkBinaryResolution {
  const seededPath = seededSdkBinaryPath({
    platform: process.platform,
    homeDir: os.homedir(),
    env: process.env,
  });
  return resolveSdkBinary({
    settingPath: args?.settingPath,
    envPath: process.env.HPS_SDK_BINARY,
    seeded: {
      path: seededPath,
      stat: statBinary(seededPath),
      markerRaw: readMarker(seededPath),
    },
    nodeModulesAvailable: nodeModulesBinaryAvailable(),
    fileExists: (p) => fs.existsSync(p),
  });
}

function abortError(): Error {
  // Mirror the proxy path (fetch throws a DOMException AbortError on abort) so
  // the caller's catch treats an SDK abort identically and skips history commit.
  if (typeof DOMException === "function") return new DOMException("Aborted", "AbortError");
  const err = new Error("Aborted");
  err.name = "AbortError";
  return err;
}

/**
 * Run one coach turn on the Agent SDK. Mirrors proxyChat's contract so the
 * caller doesn't care which runtime produced the stream. Throws an AbortError
 * on cancellation (parity with proxyChat) and SdkUnavailableError when the SDK
 * package is absent.
 *
 * #749 — the seat lock is NOT taken here, and that is the fix. It was, which
 * left the entire proxy runtime unguarded, and left this function's own
 * SdkUnavailableError fallback unguarded too: the lock released as this threw,
 * and the host then ran the duplicate turn on the proxy path. REQ-M37 claimed
 * flatly that a seat runs one turn at a time, so the row was wider than the
 * code. The host now holds `withCoachSeatLock` around the whole turn —
 * both runtimes and the fallback inside one guard.
 */
export async function runSdkCoach(args: SdkCoachArgs): Promise<SdkTurnEnd> {
  const diagnostic = (phase: SdkDiagnosticPhase) => { try { args.onDiagnostic?.(phase); } catch { /* Diagnostics cannot break a turn. */ } };
  diagnostic('starting');
  const mode = turnToolMode(args.toolMode);
  requireTurnTools(mode, turnToolsAvailability({ profile: args.profile, runtime: 'agent-sdk' }));
  // Bridge the caller's signal to an SDK AbortController UP FRONT — before any
  // await — so a stop during loadSdk() still cancels. (addEventListener added
  // after the signal already fired would never run.)
  if (args.signal.aborted) throw abortError();
  const abortController = new AbortController();
  args.signal.addEventListener("abort", () => abortController.abort(), { once: true });

  // #282 W4a — locate the native `claude` binary BEFORE loading the SDK JS:
  // setting > HPS_SDK_BINARY > seeded (integrity-gated) > node_modules. When
  // nothing resolves we throw SdkUnavailableError here — same proxy-fallback
  // contract as a missing SDK package (REQ-M7), but with the reasons logged —
  // instead of letting the SDK crash mid-turn on a missing binary.
  const binary = args.binaryResolution ?? resolveSdkBinaryForHost({
    settingPath: args.binaryPathSetting,
  });
  if (!binary.available) {
    console.warn(`[coach] no claude binary resolvable: ${binary.reasons.join("; ")}`);
    throw new SdkUnavailableError(
      "agent-sdk runtime selected but no claude CLI binary is available " +
        "(set hypeproofChat.sdkBinaryPath or run scripts/seed-sdk-binary.sh). " +
        "Falling back to the proxy runtime (#282 W4a).",
    );
  }
  if (binary.path) {
    console.info(`[coach] claude binary via ${binary.source}: ${binary.path}`);
  }

  diagnostic('binary_ready');
  const sdk = args.sdk ?? (await loadSdk());
  diagnostic('sdk_ready');
  // A4 — the front-line orchestrator (ADR 0011). On only with the host's arguments, an
  // adult seat and a well-formed served roster, and only when A2's binding takes it
  // (orchestratorBindingFor). Off, `orchestratorTurn` is null and every line below runs
  // exactly as it did before A4.
  const orchestratorHost = mode === 'auto' && !args.storeRun && !args.planGate ? args.orchestrator : undefined;
  const orchestrator = resolveOrchestrator(args.profile, orchestratorHost);
  const servedRoster = (args.profile as { orchestrator?: unknown }).orchestrator;
  if (
    orchestratorHost && !orchestrator.on && servedRoster && typeof servedRoster === "object" &&
    (servedRoster as { enabled?: unknown }).enabled !== false
  ) {
    // A roster was served and refused here: "configured but inert" must leave a trace.
    console.warn(`[coach] served orchestrator roster not used: ${orchestrator.reason}`);
  }
  const toolsOpts = toolsForTurn(profileToAgentOptions(
    args.profile,
    orchestrator.on
      ? { model: args.model, systemPrompt: args.systemPrompt, orchestrator: orchestrator.roster }
      : { model: args.model, systemPrompt: args.systemPrompt },
  ), mode, profileAudience(args.profile));
  // CGP-CHAT-R-004 — a planning turn advertises and registers nothing; canUseTool below refuses anything that still arrives.
  const opts = args.planGate ? withoutTools(toolsOpts) : toolsOpts;
  const webCitations = new SdkWebCitations(opts.permittedTools);
  const orchestratorTurn: OrchestratorTurn | null =
    orchestrator.on && orchestratorHost && opts.orchestrator
      ? startOrchestratorTurn({
          roster: orchestrator.roster,
          binding: opts.orchestrator,
          profile: args.profile,
          host: orchestratorHost,
          seatKey: coachSeatKeyFor(args),
          turnId: args.turnId,
          gateway: {
            url: args.gatewayUrl,
            token: args.token,
            lessonBinding: args.lessonBinding,
            fundingSource: args.fundingSource,
          },
          workspaceRoot: args.cwd,
          lessonStep: args.lessonStep,
          sitePort: args.browserHost ?? null,
          signal: args.signal,
          canonicalize: canonicalizeFsPath,
        })
      : null;

  // Compose the transcript into a single prompt string for now. A follow-up
  // switches to the SDK streaming-input session API to preserve real history.
  const transcript = args.history.map((m) => `${m.role}: ${m.content}`).join("\n");
  const userText = userTextForTurn(args.userText, mode);
  const promptText = transcript ? `${transcript}\nuser: ${userText}` : userText;
  const prompt = sdkPromptWithImages(promptText, args.images);

  // #282 P2 slice 2 — register the in-process "hypeproof" browser MCP server
  // ONLY when (a) the worker profile grants it (permittedMcpTools non-empty —
  // adults with sdk_tools.browser; minors are always stripped), (b) the host
  // provided the capabilities, and (c) the loaded SDK + zod expose the factory
  // (a fake/old module without them degrades to a browser-less coach).
  // grantedMcpTools mirrors what was ACTUALLY registered so canUseTool never
  // grants a name no server serves — and stays [] when registration didn't
  // happen, keeping the policy fail-closed.
  // #403 — stall-watchdog bookkeeping (see the consumeSdkStream call below).
  // `awaitingUser` is >0 while an approve/deny modal is open; `lastToolCallAt`
  // stamps every canUseTool decision, because the SDK then runs that tool with
  // NO stream events until its result — a subagent (copyclone grants them) can
  // legitimately be silent for a while there.
  let awaitingUser = 0;
  let lastToolCallAt = 0;

  let mcpServers: Options["mcpServers"];
  let grantedMcpTools: readonly string[] = [];
  diagnostic('tools_loading');
  // Each server registers only its own granted tools; absent hosts cannot borrow
  // capabilities from the email, browser/publishing or orchestrator path.
  const emailNames: readonly string[] = ALL_AUTOMATION_MCP_TOOLS;
  const orchestratorNames: readonly string[] = MCP_ORCHESTRATOR_TOOLS;
  const emailGrants = opts.permittedMcpTools.filter(name => emailNames.includes(name));
  const browserGrants = opts.permittedMcpTools.filter(name => !emailNames.includes(name) && !orchestratorNames.includes(name));
  const orchestratorGrants = opts.permittedMcpTools.filter(name => orchestratorNames.includes(name));
  const registerBrowser = !!args.browserHost && browserGrants.length > 0;
  const registerEmail = !!args.emailAutomationHost && GOOGLE_AUTOMATION_MCP_TOOLS.every(name => emailGrants.includes(name));
  const registerMemory = !!args.memoryRememberHost && mode === 'auto' && !args.storeRun && !args.planGate;
  if (registerBrowser || registerEmail || registerMemory || (orchestratorTurn && orchestratorGrants.length > 0)) {
    const hasFactory = typeof sdk.createSdkMcpServer === "function" && typeof sdk.tool === "function";
    const z = hasFactory ? args.zod ?? (await loadZod()) : null;
    if (hasFactory && z) {
      const factory: SdkMcpFactory = { createSdkMcpServer: sdk.createSdkMcpServer!, tool: sdk.tool! };
      const servers: NonNullable<Options["mcpServers"]> = {};
      const grants: string[] = [];
      const extra = orchestratorTurn ? orchestratorTurn.mcpTools(factory, z, orchestratorGrants) : { tools: [], names: [] };
      const server = registerBrowser
        ? buildHypeproofMcpServer(withServerTools(factory, extra.tools), z, args.browserHost!,
          { ...crMcpRegistration(browserGrants), ...hypeproofMcpRegistration(browserGrants) })
        : extra.tools.length > 0 ? buildHypeproofToolsOnlyServer(factory, extra.tools) : null;
      if (server) {
        servers[HYPEPROOF_MCP_SERVER_NAME] = server as NonNullable<Options["mcpServers"]>[string];
        grants.push(...(registerBrowser ? browserGrants : []), ...extra.names);
      }
      if (args.emailAutomationHost && registerEmail) {
        const host = args.emailAutomationHost;
        const humanWait = async <T>(work: () => Promise<T>): Promise<T> => {
          awaitingUser++;
          const cancel = () => host.cancelPendingQuestion?.();
          args.signal.addEventListener('abort', cancel, { once: true });
          try {
            if (args.signal.aborted) throw abortError();
            return await work();
          } finally { args.signal.removeEventListener('abort', cancel); awaitingUser--; }
        };
        const server = buildGoogleAutomationMcpServer(factory, z, {
          ...host,
          isAllowed: () => !args.signal.aborted && host.isAllowed(),
          refreshAuthorization: host.refreshAuthorization ? () => host.refreshAuthorization!() : undefined,
          isAppsScriptAllowed: () => !args.signal.aborted && host.isAppsScriptAllowed?.() === true && emailGrants.includes('mcp__hypeproof_email__apps_script_run'),
          appsScriptUpload: host.appsScriptUpload ? () => humanWait(() => host.appsScriptUpload!()) : undefined,
          appsScriptSetup: host.appsScriptSetup ? () => humanWait(() => host.appsScriptSetup!()) : undefined,
          appsScriptDeploy: host.appsScriptDeploy ? () => humanWait(() => host.appsScriptDeploy!()) : undefined,
          appsScriptRun: host.appsScriptRun ? mode => humanWait(() => host.appsScriptRun!(mode)) : undefined,
          confirmSend: preview => humanWait(() => host.confirmSend(preview)),
          askUser: host.askUser ? input => humanWait(() => host.askUser!(input)) : undefined,
          connectGoogle: host.connectGoogle ? mode => humanWait(() => host.connectGoogle!(mode)) : undefined,
          configureSheet: host.configureSheet ? mode => humanWait(() => host.configureSheet!(mode)) : undefined,
          publishSkill: host.publishSkill ? parentId => humanWait(() => host.publishSkill!(parentId)) : undefined,
          installSkill: host.installSkill ? id => humanWait(() => host.installSkill!(id)) : undefined,
        });
        if (server) {
          servers[GOOGLE_AUTOMATION_MCP_SERVER] = server as NonNullable<Options["mcpServers"]>[string];
          grants.push(...emailGrants.filter(name => (GOOGLE_AUTOMATION_MCP_TOOLS as readonly string[]).includes(name) || host.isAppsScriptAllowed?.() === true));
        }
      }
      if (registerMemory) {
        servers[MEMORY_MCP_SERVER] = buildMemoryMcpServer(factory, z, args.memoryRememberHost!) as NonNullable<Options["mcpServers"]>[string];
        grants.push(MCP_MEMORY_REMEMBER);
      }
      if (grants.length) mcpServers = servers;
      grantedMcpTools = grants;
    } else {
      console.warn("[coach] managed MCP factory unavailable; capabilities remain disabled");
    }
  }

  // Installed host capabilities take precedence over stale lesson text. Attach
  // this guide only after the permitted shared tools were actually registered.
  if (args.emailAutomationHost?.isSharedRunner?.() === true
      && args.emailAutomationHost.isAppsScriptAllowed?.() === true
      && grantedMcpTools.includes('mcp__hypeproof_email__apps_script_run')) {
    opts.systemPrompt += '\n\n' + [
      'Installed Studio execution contract: shared Google runner. This host contract supersedes earlier personal Apps Script upload/deployment instructions for this activity; it grants no additional tools or permissions.',
      'Understand the learner’s work through one necessary question at a time using mcp__hypeproof_email__ask_user. Reuse known answers and saved skills. Never ask for JSON, account addresses or Sheet URLs in public conversation. Save the portable recipe with skill_save; use google_connect and sheet_configure mode:"reuse" for private setup. Then call apps_script_prepare followed by apps_script_run mode:"preview". All tool names use the mcp__hypeproof_email__ prefix.',
      'A recipe edit is not persisted by describing it or repeating JSON. Call skill_save with the intended complete recipe and require its saved:true result before claiming a save or opening publication review. Change only requested fields; recipe title/description are distinct from the email subject/body. A cancelled:true tool result is not evidence of a connection failure or a card failing to open. Briefly report that the action was not completed and wait for a new request, without automatic retry or invented diagnosis. Explain outcomes in plain Korean without internal receipt fields or publication IDs.',
      'The installed recipe store is restricted to this cohort. Describe visibility:cohort as 우리 반 공유, never public publication or an internet-wide store. Resolve a title through skill_list without id before selecting an ID returned by the store; never invent an ID or ask the learner for one. List responses contain metadata, not compared recipe bodies: contentsCompared:false cannot establish that two versions have the same content. Keep IDs in tool calls, not learner-facing tables or summaries.',
      'Show the actual workflow in workflow_plan: goal → skill and goal → connect → sheet; prepare depends on skill and connect, preview on prepare and sheet. Send and publish are optional independent branches after preview. Omit upload and deploy nodes. The host alone advances steps from observed results; no planned, ready or compatibility response proves execution.',
      'Studio manages the common Google execution code; each learner runs with their own Google identity and private data. Do not create personal scripts or ask learners to upload, deploy, change Cloud projects, grant IAM or enable Apps Script API access. apps_script_upload/deploy exist only for compatibility; ready:true with uploaded:false/deployed:false is not an upload or deployment. On recoveryRequired follow the safe host reason and nextTool, using apps_script_setup for private reconnect, retry or an operator blocker. Respect cancellation.',
      'A successful preview is not send approval. On nextAction:wait_for_user, report the safe result briefly and end the turn. Neither reviewed:true nor dismissal allows sending or sharing. Call mode:"send" only after a new explicit learner request and let the host obtain exact recipient/content approval. Never retry uncertain sends. A changed skill or account requires a fresh preview. Sharing requires separate host approval and includes only the portable recipe, never private account data or execution credentials.',
    ].join('\n');
  }

  diagnostic('tools_ready');
  // REQ-M13 — the coach's CLI gets a config dir of its own so stored Claude
  // Code / Claude Desktop credentials can't outrank the workshop token. The
  // path is derived purely (sdkConfigDirFor); creating it is the host's job.
  // A failure here is not fatal: the CLI creates it itself, and pointing the
  // env at a not-yet-existing dir still keeps ~/.claude out of the picture.
  const sdkConfigDir = sdkConfigDirFor(process.env, coachSeatKeyFor(args), args.sdkConfigRoot);
  try {
    fs.mkdirSync(sdkConfigDir, { recursive: true });
  } catch (err) {
    console.warn(`[coach] could not create SDK config dir ${sdkConfigDir}:`, err);
  }
  diagnostic('config_ready');

  // Pure option/env construction (allowedTools/settingSources pinned to [],
  // ANTHROPIC_BASE_URL derived from proxyUrl, ANTHROPIC_API_KEY scrubbed) is
  // locked by unit tests via buildSdkQueryOptions (REQ-M5/M6/M13); the two
  // host-bound fields are attached here. `Options` is the REAL SDK type.
  let delegationStop: DelegationStop | undefined;
  // DEC-11f (Jay 2026-11-05) — the folder the agent's shell is in when each Bash call starts, by tool use id. The
  // Bash tool keeps its folder between commands, so the host needs it to tell which repository a `git push` runs
  // in (chatPanelProvider approveOutwardCommand). Filled by the PreToolUse hook below (hooks run before canUseTool);
  // a call without an entry is resolved as before (work folder only).
  const autoSeat = approvalModeFor(servedApprovalPreset(args.profile)?.id ?? null, isMinorProfile(args.profile), approvalPresetBlockServed(args.profile)) === "auto";
  const shellCwds = new Map<string, string>();
  const options: Options = {
    ...buildSdkQueryOptions(opts, {
      proxyUrl: args.gatewayUrl,
      effort: args.effort,
      turnId: args.turnId,
      fundingSource: args.fundingSource,
      lessonBinding: args.lessonBinding,
      lessonStep: args.lessonStep,
      helpMode: args.helpMode,
      storeRun: args.storeRun,
      token: args.token,
      cwd: args.cwd,
      baseEnv: envWithoutToolsWindow(process.env, sdkConfigDir),
      configDir: sdkConfigDir,
      // W4a — explicit binary path (setting/env/seeded). Undefined for the
      // node-modules source: the option is omitted and the SDK's own
      // optionalDependency lookup runs (dev behavior, unchanged).
      pathToClaudeCodeExecutable: binary.path,
      // 코치가 "여기 뭐가 있지"를 툴로 묻지 않게 미리 준다. 실측에서 이 탐색이
      // 한 턴의 80%를 먹었다. #644 — 아동 트랙은 여기서 index.html 하나로 좁힌다.
      workspaceFiles: coachVisibleWorkspaceFiles(args.cwd, args.profile),
      // #507 — 떠 있는 라이브 서버 주소(없으면 생략). 코치가 미리보기 포트를
      // 추측하던 유일한 이유는 이 값이 컨텍스트에 없었기 때문이다.
      ...(args.previewUrl ? { previewUrl: args.previewUrl } : {}),
      // A4 — the check hooks (diff guard, archive, site-check summary). They report
      // through additionalContext only; A2's guardOrchestratorHooks drops anything else.
      ...(orchestratorTurn?.hooks ? { hooks: orchestratorTurn.hooks } : {}),
    }),
    // Every tool call routes here (allowedTools is empty — an entry there
    // would auto-approve and bypass this gate). The pure policy matrix
    // (evaluateSdkToolUse, #282 Phase 2) decides:
    //   deny  → not profile-granted (Bash & co) or path escapes the workspace;
    //           reason logged host-side, student sees the Korean line;
    //   allow → read tools contained in the workspace (auto, no modal);
    //   ask   → write tools (ALWAYS the approve/deny modal — the gate is the
    //           pedagogy) + web research (host approval tiers decide).
    // MCP server registration is conditional (see above); mcpServers stays
    // absent for ungranted cohorts, so the model never even sees the tools.
    ...(mcpServers ? { mcpServers } : {}),
    // UX W1 — text deltas arrive as `stream_event` messages; consumeSdkStream maps each to one onDelta.
    ...(args.partialMessages ? { includePartialMessages: true } : {}),
    canUseTool: async (name, input, options) => {
      const decision = (allowed: boolean, actor: 'user'|'policy' = 'policy', denialSource?: import('./denialSource').DenialSource, denialDetail?: import('./denialNotice').DenialDetail) => {
        if (!allowed) { webCitations.deny(options.toolUseID);delegationStop?.refused(options.toolUseID); }
        args.onActivity?.({kind:'approval',id:options.toolUseID,name,input,allowed,actor,...(denialSource ? { denialSource } : {}),...(denialDetail ? { denialDetail } : {}),at:Date.now()});
      };
      if(delegationStop?.requested && (name==="Task"||name==="Agent")){decision(false,"user");return {behavior:"deny" as const,message:"도우미 중지를 요청한 작업에서는 새 도우미를 시작하지 않아요."};}
      lastToolCallAt = Date.now();
      // CGP-CHAT-R-004 — host-side refusal while the plan waits for the learner; nothing below can widen it.
      if (args.planGate) { decision(false); return { behavior: "deny" as const, message: args.planGate.refusal(name) }; }
      // A browser-only turn cannot turn a model's mistaken authoring plan into writes,
      // a preview, or a delegated task. The existing capability/approval gates still run.
      if (args.browserHost?.generalBrowserRequest &&
          (name !== MCP_BROWSER_OPEN || (input?.url !== undefined && input.url !== "about:blank"))) {
        decision(false);
        return { behavior: "deny" as const, message: "브라우저만 열어 달라는 요청이에요. browser_open에서 url을 생략해 빈 브라우저를 열어 주세요." };
      }
      // 상대경로를 먼저 흡수한다. 벤더 SDK 의 파일 도구는 절대경로만 받으므로
      // (`sdk-tools.d.ts`: "must be absolute, not relative") `Read("agent.md")` 는
      // 파일이 있어도 거부된다. 코치는 그걸 "파일이 없다"로 읽고 `find ~` 로
      // 홈을 뒤진다 — 2026-07-26 실측에서 한 턴의 151초 중 120초가 여기서 증발했다.
      //
      // 판정(containment)보다 **먼저** 고친다. 그래야 정책도 절대경로를 보고
      // 판단하고, 학생에게 보이는 승인 모달에도 실제 경로가 뜬다.
      const abs = absolutizeToolPaths({ toolName: name, input, workspaceRoot: args.cwd });
      if (abs.rewritten.length > 0) {
        for (const r of abs.rewritten) {
          console.warn(`[coach] 상대경로 흡수: ${name}.${r.key} "${r.from}" → "${r.to}"`);
        }
      }
      input = abs.input as typeof input;
      const memoryRefusal = args.memoryFolderRefusal?.(name, input) ?? null;
      if (memoryRefusal) { decision(false); return { behavior: "deny" as const, message: memoryRefusal }; }
      const verdict = evaluateSdkToolUse({
        toolName: name,
        input,
        // Union of built-in grants + the Agent/Task invoker (when the profile
        // grants subagents, #282 P2 slice 3) + the MCP tools that actually
        // registered. Subagent-context calls (sdk.d.ts CanUseTool `agentID`)
        // arrive here too and face the same matrix.
        permittedTools: [...opts.permittedTools, ...opts.permittedAgentTools, ...grantedMcpTools],
        workspaceRoot: args.cwd,
        // #384 — realpath-based canonicalizer: without it a symlinked
        // workspace (macOS /var → /private/var, iCloud Desktop, …) fails
        // containment and EVERY coach write auto-denies. Twin of
        // chatPanelProvider.canonicalizeForCompare.
        canonicalize: canonicalizeFsPath,
        // REQ-STUDIO-DENIAL-SOURCE — solo seats get no teacher sentence in the deny copy.
        audience: profileAudience(args.profile),
        minor: isMinorProfile(args.profile),
        // Feature keys the selected 이용권 removed: those denies are 이용권 선택, not 수업 설정.
        accessRemoved: accessRemovedFeatures(args.profile),
        // REQ-STUDIO-FOLDER-CONSENT — what the learner's folder choice removed: 폴더 권한.
        folderRemoved: folderRemovedFeatures(args.profile),
        // CGP-AGENT-R-001 — the lesson's approval preset may only add asks (approvalPreset.ts).
        approvalPreset: servedApprovalPreset(args.profile)?.id ?? null,
        // DEC-11 amended (Jay 2026-11-04) — personal and adult seats with no preset run in auto.
        autoInFolder: approvalModeFor(servedApprovalPreset(args.profile)?.id ?? null, isMinorProfile(args.profile), approvalPresetBlockServed(args.profile)) === "auto",
      });
      if (verdict.decision === "deny") {
        if (verdict.drift) {
          // #375 — the SDK emitted a tool NAME the Phase 2 policy matrix has
          // never classified. The fail-closed deny is correct, but this is
          // capability drift, NOT a routine policy denial: the installed
          // @anthropic-ai/claude-agent-sdk likely grew a tool Studio hasn't
          // wired, and the coach is silently dropping it. Log loudly and
          // distinctly (console.error, not the high-volume warn) so an SDK
          // bump produces a signal instead of silence. The CI drift smoke test
          // (sdk-tool-drift.smoke.mjs) is the PR-time counterpart.
          console.error(
            `[coach] SDK TOOL DRIFT: unclassified tool "${name}" denied (fail-closed) — ${verdict.reason}. ` +
              `Update the classification sets in sdkCoachHelpers.ts (SDK_*_TOOL_NAMES / *_TOOLS) if Studio should ` +
              `handle this tool, or leave it denied deliberately.`,
          );
        } else {
          console.warn(`[coach] tool denied (${verdict.source}): ${name} — ${verdict.reason}`);
        }
        // #3224 — a path outside the work folder says so in the learner's step, not only to the coach.
        decision(false, 'policy', verdict.source, verdict.cause === 'path_outside_workspace' ? 'outside_folder' : undefined);
        return { behavior: "deny" as const, message: verdict.friendly };
      }
      if (verdict.decision === "allow") {
        decision(true);
        return { behavior: "allow" as const, updatedInput: input };
      }
      // #415 — 이미 열려 있는 페이지를 다시 여는 browser_open 은 모달 없이
      // 통과시킨다. 핸들러가 short-circuit 해서 **실제로 여는 동작이 없기**
      // 때문 — 물을 것이 없는데 뜨는 승인 모달은 학생의 턴을 몇 분씩 막고
      // (2026-07-24 실사용 ~2분), 반복되면 게이트가 교육 장치가 아니라 잡음이
      // 된다(delegation_judgment). 판정은 핸들러와 동일한 resolveAlreadyOpen
      // 단일 소스 — 갈라지면 "모달 없는 실제 오픈" 구멍이 된다.
      if (name === MCP_BROWSER_OPEN && args.browserHost) {
        const { url: openUrl, alreadyOpen } = await resolveAlreadyOpen(args.browserHost,
          (input as { url?: unknown } | undefined)?.url);
        // CR-11 — with the switch on, an out-of-scope open is denied with its reason, not asked.
        const crRefused = openUrl ? await crBrowserOpenRefusal(args.browserHost, openUrl) : null;
        if (crRefused) { decision(false, 'policy', 'safety'); return { behavior: "deny" as const, message: crRefused }; }
        if (alreadyOpen) { decision(true); return { behavior: "allow" as const, updatedInput: input }; }
      }
      // #403 — the modal blocks the SDK stream for as long as the human takes
      // to decide. Mark the turn as human-blocked so the stall watchdog below
      // doesn't read that (correct) silence as a wedged turn.
      awaitingUser += 1;
      let ok: boolean;
      // REQ-E1 / CGP-AGENT-R-005 — a write approval covers exactly the paths the modal listed. The approver gets a
      // copy (it cannot change what runs), and the scope is re-derived after the answer: a path that now resolves
      // somewhere else (a symlink swapped in while the modal was open) is refused instead of written.
      const writeScope = isWriteToolName(name) ? writeScopeKeys(name, input, args.cwd) : null;
      try {
        const shellCwd = shellCwds.get(options.toolUseID);
        shellCwds.delete(options.toolUseID);
        const approval = await args.requestApproval({
          ...(shellCwd ? { shellCwd } : {}),
          toolName: name,
          // A JSON copy: tool inputs are JSON, and some hosts (vm-bundled tests) have no structuredClone.
          input: writeScope ? (JSON.parse(JSON.stringify(input)) as typeof input) : input,
          ...(verdict.destructive ? { destructive: true } : {}),
        });
        ok = typeof approval === 'boolean' ? approval : approval.approved;
        decision(ok, typeof approval === 'boolean' ? 'policy' : approval.actor, typeof approval === 'boolean' ? undefined : approval.denialSource);
      } finally {
        awaitingUser -= 1;
        // The tool runs from NOW, not from when it was requested. Without this restamp a long
        // tool approved after a slow modal (publish_site waits on GitHub for minutes) would
        // lose the modal's time from its stall-watchdog slack and be aborted mid-run.
        lastToolCallAt = Date.now();
      }
      if (ok && writeScope && !writeScopeCovered(writeScope, writeScopeKeys(name, input, args.cwd))) {
        console.warn(`[coach] write refused after approval: ${name} no longer writes the approved path`);
        return { behavior: "deny" as const, message: WRITE_SCOPE_CHANGED_MESSAGE };
      }
      // The CLI writes the resolved path the gate judged, not the spelling it was given: no link or `..` in the
      // spelling can be read differently by the CLI than by the gate (CGP-AGENT-R-005 verify 2 F1).
      if (ok && writeScope) input = withResolvedWritePath(input, writeScope) as typeof input;
      if(delegationStop?.requested && (name==="Task"||name==="Agent")){decision(false,"user");return {behavior:"deny" as const,message:"도우미 중지를 요청한 작업에서는 새 도우미를 시작하지 않아요."};}
      return ok
        ? { behavior: "allow" as const, updatedInput: input }
        : { behavior: "deny" as const, message: "사용자가 이 작업을 허용하지 않았어요." };
    },
    abortController,
    ...(args.ephemeralSession || args.storeRun ? { persistSession: false } : {}),
  };
  if (args.memoryContext) {
    const additionalContext = args.memoryContext;
    options.hooks = {
      ...options.hooks,
      UserPromptSubmit: [...(options.hooks?.UserPromptSubmit ?? []), { hooks: [async () => ({ hookSpecificOutput: { hookEventName: "UserPromptSubmit" as const, additionalContext } })] }],
    };
  }

  if (autoSeat) {
    // DEC-11f — reports nothing and decides nothing: it only records the shell's folder for the approval host.
    const recordShellCwd = async (input: import("@anthropic-ai/claude-agent-sdk").HookInput, toolUseID: string | undefined) => {
      const id = (input as { tool_use_id?: unknown }).tool_use_id;
      const key = typeof id === "string" && id ? id : toolUseID;
      if (input.hook_event_name === "PreToolUse" && key && typeof input.cwd === "string" && input.cwd) {
        shellCwds.set(key, input.cwd);
        if (shellCwds.size > 200) shellCwds.delete(shellCwds.keys().next().value as string);
      }
      return {};
    };
    options.hooks = { ...options.hooks, PreToolUse: [...(options.hooks?.PreToolUse ?? []), { matcher: "Bash", hooks: [recordShellCwd] }] };
  }

  diagnostic('query_options_ready');
  const stream = sdk.query({ prompt, options });
  delegationStop = new DelegationStop(id=>stream.stopTask ? stream.stopTask(id) : Promise.reject(new Error("SDK task stop unavailable")),state=>args.onDelegationStop?.(state));
  if(stream.stopTask)args.onDelegationControl?.(()=>delegationStop?.request());
  // A4 — on an orchestrator turn the stream is read for failure events (F3–F5, spec §7)
  // and passed through unchanged; return() and throw() reach the CLI's iterator as before.
  diagnostic('query_created');
  const diagnosedStream = (async function* () {
    let first = true;
    for await (const event of stream) {
      if (first) { first = false; diagnostic('first_event'); }
      yield event;
    }
  })();
  const tapped = orchestratorTurn ? orchestratorTurn.tap(diagnosedStream) : diagnosedStream;
  const processes = args.processes ? new SdkProcesses(args.processes.registry, args.processes.prefix, stream.stopTask?.bind(stream)) : undefined;
  const observed = (async function* () {
    try { for await (const event of tapped) {
      processes?.observe(event);
      for(const a of extractSdkActivity(event as unknown as Record<string,unknown>)){if(a.kind==="tool_use")delegationStop?.tool(a.id,a.name);else if(a.kind==="tool_result"&&!a.launched)delegationStop?.result(a.id);}
      delegationStop?.observe(event);
      const citations = args.signal.aborted ? [] : webCitations.observe(event);
      if (citations.length) args.onCitations?.(citations);
      yield event;
    } } finally { processes?.close(); }
  })();
  // A2/A4 — one busy notice per turn and a bounded busy wait. An orchestrator turn posts
  // the notice as its timeline line. A native-trial seat (REQ-STUDIO-TRIAL-BUSY) gets the
  // same bound: its `429 trial_busy` lease refusal is otherwise retried by the CLI until
  // it prints its raw "API Error" line. sdkBusyPolicyFor answers undefined elsewhere.
  // Only a 429 is "busy" here; 502, 503, 504 and 529 are the `delay` below, in every seat. A class seat's 429 is the
  // AI provider's own limit, so it belongs to the `delay` as well.
  const rateLimit = !args.emailAutomationHost && classRateLimit({ activityKind: args.profile.activity_kind, allowance: !!args.fundingSource || args.allowanceRequired === true });
  const busy = rateLimit ? undefined : orchestratorTurn
    ? sdkBusyPolicyFor(opts, (text) => orchestratorTurn.notice(text))
    : sdkBusyPolicyFor({ activityKind: args.profile.activity_kind }, (text) => args.onNotice?.(text));

  // Map SDK messages → the proxyChat callback shape via the pure consumer
  // (sdkCoachHelpers.consumeSdkStream — unit-tested). Three exits besides
  // normal completion:
  // - user stop → AbortError (proxy-path parity, REQ-M8);
  // - gateway 401/400 api_retry → fast-fail (#320, REQ-M15): the SDK CLI would
  //   otherwise retry up to 10x with backoff, i.e. a bad/expired workshop token
  //   became a multi-minute silent hang for a kid. We abort the query on the
  //   FIRST such event and throw the SAME student-friendly token error the
  //   proxy path uses (ProxyAuthError kind "expired" → chatPanelProvider
  //   clears the dead token + reopens the token input box). "expired" fits
  //   both statuses here: the workshop token is the only credential on this
  //   path, so a 400/401 means that token is unusable — replacing it is the
  //   recovery, retrying is not.
  // - 429 or a synthetic assistant API failure → immediate safe error notice;
  //   the learner can fix funding/concurrency before explicitly retrying.
  // - stall watchdog → CoachStallError (#403, REQ-M26): everything the 4xx
  //   fast-fail does NOT cover (529/5xx/connection retries, or a first turn
  //   that simply never produces a token) left the student on "생각하는 중… ✨"
  //   with no error and no way out. After stallTimeoutMs of no progress we
  //   abort the query and surface a retry-me message.
  // Citations above come only from matched typed tool results; asset scores
  // remain outside this runtime's stream mapping.
  const stallMs = args.stallTimeoutMs ?? SDK_STREAM_STALL_MS;
  return await consumeSdkStream(observed, {
    isAborted: () => args.signal.aborted,
    makeAbortError: abortError,
    abortQuery: () => abortController.abort(),
    makeFatalAuthError: (status) => {
      // The status is the ONLY signal we get here — log it, because the friendly
      // copy deliberately does not name a cause. Without this line a 401 from a
      // mis-sent credential is indistinguishable from a real expiry in the logs.
      console.warn(
        `[coach] SDK gateway returned ${status} — aborting the turn. ` +
          `401 = the CLI's credential was rejected (expired token, or an ambient ` +
          `credential outranking it — CLAUDE_CONFIG_DIR is isolated for exactly that, ` +
          `REQ-M13); 400 = malformed request, not auth.`,
      );
      return status === 401
        ? // NOT "expired": this status cannot tell. The host may re-read the
          // authoritative profile; without that proof this remains generic.
          new SdkGatewayAuthError()
        : new ProxyAuthError("other", GATEWAY_BAD_REQUEST_FRIENDLY);
    },
    onDelta: args.onDelta,
    onRefusal: args.onRefusal,
    ...(args.onActivity ? { onActivity: args.onActivity } : {}),
    ...(args.onUsage ? { onUsage: args.onUsage } : {}),
    stallMs,
    makeStallError: (status) => {
      diagnostic('stalled');
      // Developer-side signal — the student only ever sees the Korean line.
      console.warn(
        `[coach] SDK stream stalled: no progress for ${stallMs}ms — aborting the turn (#403). ` +
          `Likely a gateway retry storm (429/529/5xx) or a first turn that never produced a token.`,
      );
      return new CoachStallError(status===429&&!rateLimit?rateLimitStallText(profileAudience(args.profile)):status&&status>=500?sdkProviderErrorFriendly(status):stallNotice(args.coachName), status);
    },
    // Silence that is NOT a stall: an open modal, or a tool the SDK is still
    // running (one budget of slack after the decision — a long subagent gets
    // ~2 budgets total before the watchdog calls it wedged, a never-returning
    // one still ends in a message rather than a hang).
    // A4 — a running consult or site check is host work, not a stall.
    isTurnBlocked: () => awaitingUser > 0 || args.emailAutomationHost?.isAwaitingUser?.() === true || (orchestratorTurn?.isWorking() ?? false) || Date.now() - lastToolCallAt < stallMs,
    ...(busy ? { busy } : {}),
    // Nobody watches an unattended automation run, so it keeps the CLI's own retries.
    ...(args.emailAutomationHost ? { failFast: true } : { delay: { rateLimit, onState: (state) => args.onDelay?.(state) } }),
  }).then(
    // A4 — the session keeps how the turn ended (F5 on the next turn); null when it threw.
    // The value and the error pass through as they are.
    (end) => {
      delegationStop?.end(); args.onDelegationControl?.(null);
      orchestratorTurn?.end(end);
      return end;
    },
    (err: unknown) => {
      delegationStop?.end(); args.onDelegationControl?.(null);
      orchestratorTurn?.end(null);
      throw err;
    },
  );
}
