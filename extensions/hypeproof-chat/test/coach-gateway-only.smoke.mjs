// REQ-M6 — the coach process sends no usage data, update check or feature-flag request past our gateway.
//   node --experimental-strip-types test/coach-gateway-only.smoke.mjs
// The real pinned program (the SDK's platform package) runs one message with a tool step against a local gateway. Every other
// connection goes to a local recorder, which refuses it. No model, no Service.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import * as sdk from "@anthropic-ai/claude-agent-sdk";

const { buildSdkQueryOptions, profileToAgentOptions } = await import("../src/sdkCoachHelpers.ts");
const listen = (s) => new Promise((r) => s.listen(0, "127.0.0.1", () => r(`http://127.0.0.1:${s.address().port}`)));

const requests = [], elsewhere = [];
const events = (block, stop) => [
  { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: "hypeproof-default", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } },
  { type: "content_block_start", index: 0, content_block: block.type === "text" ? { type: "text", text: "" } : { ...block, input: {} } },
  { type: "content_block_delta", index: 0, delta: block.type === "text" ? { type: "text_delta", text: block.text } : { type: "input_json_delta", partial_json: JSON.stringify(block.input) } },
  { type: "content_block_stop", index: 0 },
  { type: "message_delta", delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 1 } },
  { type: "message_stop" },
];
let note;
const gateway = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => { raw += c; });
  req.on("end", () => {
    requests.push(`${req.method} ${req.url}`);
    if (req.method !== "POST" || !req.url.startsWith("/v1/messages")) { res.writeHead(404).end("{}"); return; }
    const body = JSON.parse(raw);
    const used = body.messages.some((m) => Array.isArray(m.content) && m.content.some((c) => c.type === "tool_result"));
    res.writeHead(200, { "content-type": "text/event-stream" });
    for (const e of used ? events({ type: "text", text: "ok" }, "end_turn") : events({ type: "tool_use", id: "toolu_1", name: "Read", input: { file_path: note } }, "tool_use")) res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
    res.end();
  });
});
const recorder = http.createServer((req, res) => { elsewhere.push(req.url); res.writeHead(502).end(); });
recorder.on("connect", (req, socket) => { elsewhere.push(req.url); socket.on("error", () => {}); socket.end("HTTP/1.1 502 Refused\r\n\r\n"); });
const gatewayUrl = await listen(gateway), recorderUrl = await listen(recorder);

/** One message, with the input held open for `hold` ms so that delayed sending happens too; answers what the process tried to reach besides the gateway. */
async function message(ambient, change = () => {}, hold = 0) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hps-gateway-only-")), dir = (name) => { fs.mkdirSync(path.join(root, name)); return path.join(root, name); };
  const cwd = dir("work"), configDir = dir("config"), HOME = dir("home");
  note = path.join(cwd, "note.txt"); fs.writeFileSync(note, "hello\n");
  requests.length = 0; elsewhere.length = 0;
  const agent = profileToAgentOptions({ game: { template_tier: "website" }, sdk_tools: { read: true } }, { model: "hypeproof-default", systemPrompt: "" });
  const options = buildSdkQueryOptions(agent, { proxyUrl: `${gatewayUrl}/v1`, token: "synthetic-token", cwd, configDir,
    baseEnv: { PATH: process.env.PATH, HOME, HTTPS_PROXY: recorderUrl, HTTP_PROXY: recorderUrl, NO_PROXY: "127.0.0.1", ...ambient } });
  change(options.env);
  const abortController = new AbortController(), timer = setTimeout(() => abortController.abort(), 60_000);
  let result;
  const prompt = hold ? (async function* () {
    yield { type: "user", message: { role: "user", content: "note.txt" }, parent_tool_use_id: null, session_id: "" };
    await new Promise((r) => setTimeout(r, hold));
  })() : "note.txt";
  try {
    for await (const e of sdk.query({ prompt, options: { ...options, abortController, canUseTool: async (_n, input) => ({ behavior: "allow", updatedInput: input }) } })) if (e.type === "result") result = e;
  } finally { clearTimeout(timer); }
  assert.equal(result?.subtype, "success", "the message was answered");
  assert.equal(requests.filter((r) => r.startsWith("POST /v1/messages")).length, 2, `one tool step and one answer: ${requests}`);
  await new Promise((r) => setTimeout(r, 1500)); // what the process sends while it ends
  const unsent = fs.existsSync(path.join(configDir, "telemetry"));
  fs.rmSync(root, { recursive: true, force: true });
  if (hold) assert.equal(unsent, false, "no usage data is kept for later either");
  return [...elsewhere];
}

const undo = {
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "", CLAUDE_CODE_ENABLE_TELEMETRY: "1",
  ENABLE_BETA_TRACING_DETAILED: "1", BETA_TRACING_ENDPOINT: `${recorderUrl}/beta`,
  OTEL_METRICS_EXPORTER: "otlp", OTEL_LOGS_EXPORTER: "otlp", OTEL_EXPORTER_OTLP_PROTOCOL: "http/json", OTEL_EXPORTER_OTLP_ENDPOINT: `${recorderUrl}/otel`,
};
try {
  assert.deepEqual(await message({}, undefined, 20_000), [], "nothing past the gateway, also in the 20 seconds after the message");
  assert.deepEqual(await message(undo, undefined, 8_000), [], "nothing past the gateway when the ambient settings ask for it");
  // Controls: this recorder does see each of the three when its line is missing.
  const open = await message({}, (env) => { delete env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC; });
  assert.ok(open.length > 0, "control: without the switch the process tries another host");
  const exporter = await message(undo, (env) => { env.CLAUDE_CODE_ENABLE_TELEMETRY = "1"; });
  assert.ok(exporter.some((u) => u.includes("/otel")), "control: with the ambient exporter the process reports to it");
  const tracing = await message(undo, (env) => { env.ENABLE_BETA_TRACING_DETAILED = "1"; env.BETA_TRACING_ENDPOINT = undo.BETA_TRACING_ENDPOINT; });
  assert.ok(tracing.some((u) => u.includes("/beta")), "control: with the ambient tracing the process reports to it");
  console.log(`coach-gateway-only: OK (controls: ${open.length}, ${exporter.length} and ${tracing.length} attempts)`);
} finally {
  for (const s of [gateway, recorder]) { s.closeAllConnections(); s.close(); }
}
