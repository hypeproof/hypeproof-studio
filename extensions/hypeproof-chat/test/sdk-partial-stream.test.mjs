// UX W1 — the SDK coach streams the reply's text as it arrives. Partial messages are turned on and each
// text delta of a `stream_event` becomes one streamChunk (the host's onDelta), in arrival order.
//
// Fixture source (REQ-0442): HAND-WRITTEN, in the exact shape of the SDK's own type definitions —
// SDKPartialAssistantMessage = { type: "stream_event", event: BetaRawMessageStreamEvent,
// parent_tool_use_id: string | null, uuid, session_id } with event types message_start,
// content_block_start, content_block_delta (delta.type "text_delta"), content_block_stop,
// message_delta, message_stop. No captured stream exists for these exact texts.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import { registerHooks } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import test from "node:test";

const stub = new URL("./fixtures/vscode-stub.mjs", import.meta.url).href;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "vscode") return { url: stub, shortCircuit: true };
    if (specifier.startsWith(".") && !/\.[a-z0-9]+$/i.test(specifier)) {
      try {
        return nextResolve(`${specifier}.ts`, context);
      } catch {
        return nextResolve(specifier, context);
      }
    }
    return nextResolve(specifier, context);
  },
});

const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hps-partial-")));
const HOME = path.join(scratch, "home");
const WS = path.join(scratch, "ws");
fs.mkdirSync(HOME, { recursive: true });
fs.mkdirSync(WS, { recursive: true });
fs.writeFileSync(path.join(WS, "index.html"), "<!doctype html><title>t</title><p>홈</p>\n");
process.env.HOME = HOME;
process.on("exit", () => fs.rmSync(scratch, { recursive: true, force: true }));

const { consumeSdkStream } = await import("../src/sdkCoachHelpers.ts");
const { runSdkCoach } = await import("../src/sdkCoach.ts");

const base = { parent_tool_use_id: null, uuid: "u", session_id: "s" };
const ev = (event) => ({ type: "stream_event", ...base, event });
const textDelta = (text, index = 0) => ev({ type: "content_block_delta", index, delta: { type: "text_delta", text } });
/** One streamed text message: message_start, a text block with these deltas, stop events. */
const streamedText = (deltas, id = "msg_1") => [
  ev({ type: "message_start", message: { id, type: "message", role: "assistant", model: "claude-sonnet-5-5", content: [], usage: { input_tokens: 1, output_tokens: 1 } } }),
  ev({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }),
  ...deltas.map((d) => textDelta(d)),
  ev({ type: "content_block_stop", index: 0 }),
  ev({ type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 2 } }),
  ev({ type: "message_stop" }),
];
const assistantText = (text, id = "msg_1") => ({
  type: "assistant", ...base,
  message: { id, model: "claude-sonnet-5-5", content: [{ type: "text", text }], usage: { input_tokens: 1, output_tokens: 2, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } },
});
const result = { type: "result", subtype: "success", stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 2 }, total_cost_usd: 0 };

/** consumeSdkStream over scripted events; returns the posts the host would make, streamEnd last. */
async function mapStream(events) {
  const posts = [];
  const aborted = false;
  async function* gen() { for (const e of events) yield structuredClone(e); }
  const end = await consumeSdkStream(gen(), {
    isAborted: () => aborted,
    makeAbortError: () => Object.assign(new Error("aborted"), { name: "AbortError" }),
    abortQuery: () => {},
    makeFatalAuthError: (s) => new Error(`auth ${s}`),
    onDelta: (delta) => { posts.push({ type: "streamChunk", delta }); },
    stallMs: 0,
  });
  posts.push({ type: "streamEnd", failed: end.failed });
  return posts;
}
const chunks = (posts) => posts.filter((p) => p.type === "streamChunk").map((p) => p.delta);

function fakeZod() {
  const mk = (desc) => {
    const s = { __zod: desc };
    for (const m of ["min", "max", "optional", "describe"]) s[m] = () => mk(desc);
    return s;
  };
  return { string: () => mk("string"), boolean: () => mk("boolean"), number: () => mk("number"), enum: () => mk("enum"), object: () => mk("object"), array: () => mk("array") };
}

/** The real runSdkCoach against a scripted CLI. `script` may call options.canUseTool before it yields. */
async function runTurn({ events, partialMessages, probeWrite = false }) {
  const calls = [];
  const sdk = {
    createSdkMcpServer: (o) => ({ __server: true, name: o.name, tools: o.tools ?? [] }),
    tool: (name, description, inputSchema, handler) => ({ __tool: true, name, description, inputSchema, handler }),
    query({ prompt, options }) {
      calls.push({ prompt, options });
      return (async function* () {
        for (const e of events) {
          if (e === "PROBE_WRITE") {
            await options.canUseTool("Write", { file_path: path.join(WS, "index.html"), content: "<p>새 홈</p>" }, { toolUseID: "probe_1", signal: new AbortController().signal });
          } else yield structuredClone(e);
        }
      })();
    },
  };
  const seen = { deltas: [], activities: [], approvals: [] };
  const end = await runSdkCoach({
    gatewayUrl: "https://api.hypeproof-ai.xyz/v1", token: "hps-token", model: "claude-sonnet-5-5", effort: "medium", turnId: "turn_p",
    profile: { profile_id: "homepage-practice-s1", game: { template_tier: "website" }, sdk_tools: { read: true, write: true } },
    systemPrompt: "", history: [], userText: "홈페이지를 만들어 주세요", signal: new AbortController().signal, cwd: WS,
    stallTimeoutMs: 0, binaryResolution: { available: true, source: "setting", path: "/opt/claude", reasons: [] },
    sdk, zod: fakeZod(),
    ...(partialMessages === undefined ? {} : { partialMessages }),
    onDelta: (d) => seen.deltas.push(d),
    onActivity: (a) => seen.activities.push(a.kind === "approval" ? { ...a, at: 0 } : a),
    onUsage: () => {}, onCitations: () => {}, onAssetScore: () => {},
    requestApproval: async (action) => { seen.approvals.push(action); return { approved: true, actor: "user" }; },
  });
  void probeWrite;
  return { calls, seen, end };
}

// TC-0485
test("test_tc_0485_partial_text_deltas_map_to_stream_chunks_in_order_and_option_is_on", async () => {
  // Source of this fixture: hand-written in the SDK's partial-message shape (see the header).
  const posts = await mapStream([...streamedText(["He", "llo"]), assistantText("Hello"), result]);
  assert.deepEqual(chunks(posts), ["He", "llo"]);

  const on = await runTurn({ events: [...streamedText(["He", "llo"]), assistantText("Hello"), result], partialMessages: true });
  assert.equal(on.calls[0].options.includePartialMessages, true, "the SDK query asks for partial messages");
  assert.deepEqual(on.seen.deltas, ["He", "llo"], "through the real coach run, one chunk per delta");
});

// TC-0486
test("test_tc_0486_three_text_deltas_post_two_or_more_chunks_before_stream_end", async () => {
  // Source of this fixture: hand-written in the SDK's partial-message shape (see the header).
  const posts = await mapStream([...streamedText(["가", "나", "다"]), assistantText("가나다"), result]);
  const endAt = posts.findIndex((p) => p.type === "streamEnd");
  assert.equal(endAt, posts.length - 1, "streamEnd is last");
  assert.ok(posts.slice(0, endAt).filter((p) => p.type === "streamChunk").length >= 2, "at least 2 chunks before streamEnd");
  assert.deepEqual(chunks(posts), ["가", "나", "다"]);
});

// TC-0488
test("test_tc_0488_final_text_equals_joined_chunks_and_tool_and_approval_order_is_unchanged", async () => {
  // Chunks ['Hel','lo'] and then the complete assistant message: the text is not doubled.
  const posts = await mapStream([...streamedText(["Hel", "lo"]), assistantText("Hello"), result]);
  assert.equal(chunks(posts).join(""), "Hello", "final text equals the joined chunks, no duplicate from the finished message");

  // A turn with an approval and a tool call between streamed text: same events in the same order with partial messages on or off.
  const toolUse = { type: "assistant", ...base, message: { id: "msg_2", model: "claude-sonnet-5-5", stop_reason: "tool_use", content: [{ type: "tool_use", id: "toolu_1", name: "Write", input: { file_path: path.join(WS, "index.html"), content: "<p>새 홈</p>" } }] } };
  const toolResult = { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_1", is_error: false, content: "ok" }] } };
  const withPartial = [...streamedText(["안녕", "하세요"]), assistantText("안녕하세요"), "PROBE_WRITE", toolUse, toolResult, ...streamedText(["끝", "났어요"], "msg_3"), assistantText("끝났어요", "msg_3"), result];
  const without = [assistantText("안녕하세요"), "PROBE_WRITE", toolUse, toolResult, assistantText("끝났어요", "msg_3"), result];
  const a = await runTurn({ events: withPartial, partialMessages: true });
  const b = await runTurn({ events: without });
  const order = (r) => r.seen.activities.map((x) => `${x.kind}:${x.id ?? ""}:${x.name ?? ""}`);
  assert.deepEqual(order(a), order(b), "tool calls and approvals come in the same order as without partial messages");
  assert.ok(order(a).some((x) => x.startsWith("approval:")), "the approval is among them");
  assert.ok(order(a).some((x) => x.startsWith("tool_use:")), "and the tool call");
  assert.equal(a.seen.approvals.length, b.seen.approvals.length);
  assert.equal(a.seen.deltas.join(""), "안녕하세요끝났어요");
  assert.equal(a.seen.deltas.join(""), b.seen.deltas.join(""), "the final text is the same either way");
  assert.ok(a.seen.deltas.length > b.seen.deltas.length, "and it arrives in more pieces");
});

test("a chunk that arrives after Stop is not posted", async () => {
  const posts = [];
  let aborted = false;
  async function* gen() { for (const e of [...streamedText(["He", "llo", "!"]), assistantText("Hello!"), result]) yield e; }
  await assert.rejects(consumeSdkStream(gen(), {
    isAborted: () => aborted, makeAbortError: () => Object.assign(new Error("a"), { name: "AbortError" }), abortQuery: () => {}, makeFatalAuthError: (s) => new Error(String(s)),
    onDelta: (d) => { posts.push(d); aborted = true; }, stallMs: 0,
  }), (e) => e.name === "AbortError");
  assert.deepEqual(posts, ["He"], "nothing after the stop is posted");
});

test("a finished message whose text was not streamed is still posted once, and a helper's stream is not mixed in", async () => {
  const noStream = await mapStream([assistantText("Hello"), result]);
  assert.deepEqual(chunks(noStream), ["Hello"], "partial messages off: the finished message is the text, as before");
  const helper = { ...ev({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "도우미" } }), parent_tool_use_id: "toolu_task" };
  const mixed = await mapStream([helper, ...streamedText(["He", "llo"]), assistantText("Hello"), result]);
  assert.deepEqual(chunks(mixed), ["He", "llo"], "a delegated helper's partial text does not enter the coach's reply");
});
