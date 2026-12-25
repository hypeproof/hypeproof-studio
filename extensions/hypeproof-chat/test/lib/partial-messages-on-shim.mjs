// UX W1 (REQ-0445) — what test/orchestrator-switch.smoke.mjs imports as ../src/sdkCoach.ts when it runs under
// partial-messages-on.mjs. Everything is the real module; runSdkCoach is the real one called the way the chat panel
// calls it (chatPanelProvider passes `partialMessages: true`).
//
// On each turn the scripted CLI then behaves like the real CLI with partial messages on:
// - the query options must carry `includePartialMessages: true` (counted; a turn without it is reported);
// - before each finished top-level assistant text message it streams that message as `stream_event`s in the SDK's
//   SDKPartialAssistantMessage shape (message_start, content_block_start, one text_delta per text block,
//   content_block_stop, message_stop; hand-written from the SDK's type definitions, no captured stream).
//
// The smoke compares what the scripted CLI receives with digests taken on main before streaming existed. Streaming
// adds exactly one options key, so that key is checked here and then taken off the copy the scripted CLI records:
// every other option, the prompt, env, tool decisions, approvals, deltas, activities, usage and the turn's end
// still go through the smoke's own comparison unchanged. The text reaches onDelta from the stream_events and the
// finished message adds nothing, so the smoke's recorded deltas are the streamed ones.
//
// At exit it prints one line to stderr that test/streaming-smokes.test.mjs reads:
//   partial-messages-on: turns=<runSdkCoach calls> on=<queries with includePartialMessages true> deltas=<text deltas streamed>

import * as real from "../../src/sdkCoach.ts";

export * from "../../src/sdkCoach.ts";

const count = { turns: 0, on: 0, deltas: 0 };
process.on("exit", () => {
  process.stderr.write(`partial-messages-on: turns=${count.turns} on=${count.on} deltas=${count.deltas}\n`);
});

function partialEventsFor(msg) {
  if (msg?.type !== "assistant" || msg.parent_tool_use_id != null || msg.error !== undefined) return [];
  const content = Array.isArray(msg.message?.content) ? msg.message.content : [];
  const texts = content.map((b, index) => ({ b, index })).filter(({ b }) => b?.type === "text" && typeof b.text === "string" && b.text);
  if (!texts.length) return [];
  const ev = (event) => ({ type: "stream_event", event, parent_tool_use_id: null, uuid: `partial-${count.deltas}-${event.type}`, session_id: "smoke" });
  const out = [ev({ type: "message_start", message: { id: msg.message.id, type: "message", role: "assistant", content: [], model: msg.message.model } })];
  for (const { b, index } of texts) {
    out.push(ev({ type: "content_block_start", index, content_block: { type: "text", text: "" } }));
    out.push(ev({ type: "content_block_delta", index, delta: { type: "text_delta", text: b.text } }));
    out.push(ev({ type: "content_block_stop", index }));
    count.deltas++;
  }
  out.push(ev({ type: "message_stop" }));
  return out;
}

function streamingSdk(sdk) {
  return {
    ...sdk,
    query({ prompt, options }) {
      if (options?.includePartialMessages === true) count.on++;
      const { includePartialMessages, ...rest } = options ?? {};
      const it = sdk.query({ prompt, options: rest });
      return (async function* () {
        for await (const e of it) {
          yield* partialEventsFor(e);
          yield e;
        }
      })();
    },
  };
}

export async function runSdkCoach(args) {
  count.turns++;
  return real.runSdkCoach({ ...args, partialMessages: true, ...(args.sdk ? { sdk: streamingSdk(args.sdk) } : {}) });
}
