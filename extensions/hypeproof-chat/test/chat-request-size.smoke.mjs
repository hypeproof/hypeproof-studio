// Long chat messages are split into parts so the request is not rejected with HTTP 413.
//
// Run: node --experimental-strip-types test/chat-request-size.smoke.mjs

import assert from "node:assert/strict";

const { splitChatRequest, CHAT_REQUEST_LIMIT_BYTES } = await import("../src/chatRequestSize.ts");
const { proxyChat, ProxyTransportError } = await import("../src/proxyClient.ts");

const enc = new TextEncoder();
const bytes = (s) => enc.encode(s).length;

function test(name, fn) {
  return Promise.resolve(fn()).then(() => console.log(`✓ ${name}`));
}

// TC-1422
await test("test_tc_1422_http_413_splits_large_payload_one_byte_over_gives_two_parts", () => {
  const text = "a".repeat(CHAT_REQUEST_LIMIT_BYTES + 1);
  const { parts, notice } = splitChatRequest(text);
  assert.equal(parts.length, 2);
  assert.ok(parts.every((p) => bytes(p) <= CHAT_REQUEST_LIMIT_BYTES));
  assert.equal(parts.join(""), text);
  assert.ok(notice);
});

// TC-1423
await test("test_tc_1423_very_long_korean_text_is_split_without_breaking_characters", () => {
  const text = "가나다라마바사😀".repeat(20000);
  const { parts } = splitChatRequest(text);
  assert.ok(parts.length > 2);
  assert.ok(parts.every((p) => bytes(p) <= CHAT_REQUEST_LIMIT_BYTES));
  assert.equal(parts.join(""), text);
  assert.ok(parts.every((p) => !p.includes("\uFFFD")));
  assert.deepEqual(splitChatRequest("가나다라", 10).parts, ["가나", "다라"]);
});

// TC-1425
await test("test_tc_1425_exact_limit_is_one_request_unchanged_without_notice", () => {
  const exact = "b".repeat(CHAT_REQUEST_LIMIT_BYTES);
  const same = splitChatRequest(exact);
  assert.deepEqual(same.parts, [exact]);
  assert.equal(same.notice, null);
});

// TC-1434
await test("test_250_bytes_with_limit_100_become_100_100_50", () => {
  const text = "a".repeat(250);
  const { parts, notice } = splitChatRequest(text, 100);
  assert.deepEqual(parts.map(bytes), [100, 100, 50]);
  assert.equal(parts.join(""), text);
  assert.match(notice, /3/);
});

const sse = (text) =>
  new Response(
    new ReadableStream({
      start(c) {
        const e = new TextEncoder();
        c.enqueue(e.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: "stop" }] })}\n\n`));
        c.enqueue(e.encode("data: [DONE]\n\n"));
        c.close();
      },
    }),
    { headers: { "content-type": "text/event-stream" } },
  );

// A stand-in proxy. `raw` holds each request body exactly as sent, so a handler can
// answer 413 the way the proxy does: by the size of the whole body.
async function withServer(handler, run) {
  const orig = globalThis.fetch;
  const bodies = [];
  const raw = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    raw.push(init.body);
    return handler(body, init.body, bodies.length);
  };
  try {
    return await run(bodies, raw);
  } finally {
    globalThis.fetch = orig;
  }
}
// The proxy's 413: the whole request body is over the limit.
const tooBig = (_body, rawBody) => bytes(rawBody) > CHAT_REQUEST_LIMIT_BYTES;
const base = (over) => ({
  proxyUrl: "https://api.example.test/v1",
  model: "m",
  token: "t.s",
  history: [],
  signal: new AbortController().signal,
  onDelta: () => {},
  ...over,
});
const PREFIX = /^\(긴 글 \d+\/\d+[^\n]*\)\n/;
const lastUser = (b) => b.messages.filter((m) => m.role === "user").at(-1).content;
// Synthetic numbered lines, so each part of the text can be found in the request bodies.
const longText = (minBytes) => {
  let out = "";
  for (let i = 0; bytes(out) < minBytes; i++) out += `연습 문장 ${String(i).padStart(5, "0")}: 반복문과 조건문을 써서 점수를 계산해요. "quote" \\ end\n`;
  return out;
};
const line = (i, role, content) => ({ id: `h${i}`, role, content, createdAt: 1 });

// TC-1426
// Scenario review:65005:TC-1426:1
await test("http_413_splits_large_payload", async () => {
  // The boundary: the limit is one part, one byte more is two.
  assert.equal(splitChatRequest("c".repeat(CHAT_REQUEST_LIMIT_BYTES)).parts.length, 1);
  assert.equal(splitChatRequest("c".repeat(CHAT_REQUEST_LIMIT_BYTES + 1)).parts.length, 2);
  // Earlier talk and context are in the body too; the whole body as one request is at the 413 size.
  const history = [line(1, "user", "for 문을 알려 주세요"), line(2, "assistant", "for 문은 반복할 때 써요."), line(3, "user", "좋아요"), line(4, "assistant", "다음 단계로 가요.")];
  const contextText = `열린 파일: main.py\n${"print('hello')\n".repeat(120)}`;
  const text = longText(CHAT_REQUEST_LIMIT_BYTES * 2 + 5000);
  const unsplit = JSON.stringify({ model: "m", messages: [...history.map((m) => ({ role: m.role, content: m.content })), { role: "user", content: contextText }, { role: "user", content: text }], stream: true });
  assert.ok(tooBig(null, unsplit), "the request as one body would be answered 413");
  const notices = [];
  const shown = [];
  await withServer(
    (body, rawBody, n) => (tooBig(body, rawBody) ? new Response("too large", { status: 413 }) : sse(`요점 ${n}`)),
    async (bodies, raw) => {
      const result = await proxyChat(base({
        history,
        contextText,
        userText: text,
        onNotice: (n) => notices.push(n),
        onDelta: (d) => shown.push(d),
      }));
      const count = bodies.length;
      assert.ok(count >= 3, "one request per part");
      // Every request body, the last one included, is at most the limit: no 413 was answered.
      for (const r of raw) assert.ok(bytes(r) <= CHAT_REQUEST_LIMIT_BYTES, `body ${bytes(r)} bytes`);
      assert.ok(bytes(raw.at(-1)) < bytes(unsplit), "the last request is smaller than the unsplit one");
      // Each part is sent once, in its own request, and the parts join back to the text.
      const sent = bodies.map((b) => lastUser(b).replace(PREFIX, ""));
      assert.equal(sent.join(""), text);
      sent.forEach((part, i) => raw.forEach((r, j) => {
        if (j !== i) assert.ok(!r.includes(JSON.stringify(part.slice(0, 200)).slice(1, -1)), `part ${i + 1} is not re-sent in request ${j + 1}`);
      }));
      // Later parts carry the coach's summaries of the earlier parts instead of the parts.
      const lastMsgs = bodies.at(-1).messages.map((m) => m.content);
      assert.ok(lastMsgs.includes(`요점 ${count - 1}`));
      // The earlier conversation is kept on every part; the context goes with the last part.
      for (const b of bodies) assert.equal(b.messages[0].content, "for 문을 알려 주세요");
      assert.ok(lastMsgs.includes(contextText));
      // The student sees one notice with the part count and only the last answer.
      assert.equal(result.text, `요점 ${count}`, "only the last answer is the reply");
      assert.deepEqual(shown, [`요점 ${count}`]);
      assert.equal(notices.length, 1);
      assert.match(notices[0], new RegExp(`${count}개 조각`));
    },
  );
});

// TC-1424
await test("test_tc_1424_three_parts_show_a_notice_naming_three_parts", async () => {
  // The chat panel passes onNotice to the screen (handleSend → onDelta); the notice names the count.
  const text = longText(CHAT_REQUEST_LIMIT_BYTES * 2 + 5000);
  const notices = [];
  await withServer((body, rawBody) => (tooBig(body, rawBody) ? new Response("too large", { status: 413 }) : sse("ok")), async (bodies) => {
    await proxyChat(base({ userText: text, onNotice: (n) => notices.push(n) }));
    assert.equal(bodies.length, 3);
  });
  assert.equal(notices.length, 1);
  assert.match(notices[0], /3개 조각/);
});

await test("test_long_existing_history_is_trimmed_and_the_student_is_told", async () => {
  // A short new message, but the earlier conversation alone is over the limit.
  const history = Array.from({ length: 12 }, (_, i) => line(i, i % 2 ? "assistant" : "user", `대화 ${i} ` + "가".repeat(8000)));
  const notices = [];
  await withServer((body, rawBody) => (tooBig(body, rawBody) ? new Response("too large", { status: 413 }) : sse("ok")), async (bodies, raw) => {
    const result = await proxyChat(base({ history, userText: "이 코드 고쳐 줘", onNotice: (n) => notices.push(n) }));
    assert.equal(result.text, "ok");
    assert.equal(bodies.length, 1);
    assert.ok(bytes(raw[0]) <= CHAT_REQUEST_LIMIT_BYTES);
    assert.equal(lastUser(bodies[0]), "이 코드 고쳐 줘", "the new message itself is unchanged");
    assert.ok(bodies[0].messages.at(-2).content.startsWith("대화 11 "), "the newest earlier line is kept");
    assert.ok(!bodies[0].messages.some((m) => m.content.startsWith("대화 0 ")), "the oldest line is left out");
  });
  assert.equal(notices.length, 1);
  assert.match(notices[0], /앞 대화 \d+줄은 빼고/);
});

await test("test_long_context_with_long_text_is_cut_and_split_below_the_limit", async () => {
  const contextText = "열린 파일 내용 " + "나".repeat(40000);
  const text = longText(CHAT_REQUEST_LIMIT_BYTES + 1000);
  const notices = [];
  await withServer((body, rawBody) => (tooBig(body, rawBody) ? new Response("too large", { status: 413 }) : sse("ok")), async (bodies, raw) => {
    await proxyChat(base({ contextText, userText: text, onNotice: (n) => notices.push(n) }));
    assert.ok(bodies.length >= 2);
    for (const r of raw) assert.ok(bytes(r) <= CHAT_REQUEST_LIMIT_BYTES);
    assert.equal(bodies.map((b) => lastUser(b).replace(PREFIX, "")).join(""), text);
  });
  assert.equal(notices.length, 1);
  assert.match(notices[0], /조각/);
  assert.match(notices[0], /작업 내용은 앞부분만/);
});

for (const [name, fail] of [
  ["test_a_413_on_a_middle_part_gives_one_clear_error", () => new Response("too large", { status: 413 })],
  ["test_a_429_on_a_middle_part_gives_one_clear_error", () => new Response("slow down", { status: 429, headers: { "retry-after": "30" } })],
  ["test_a_network_failure_on_a_middle_part_gives_one_clear_error", () => { throw new TypeError("fetch failed"); }],
]) {
  await test(name, async () => {
    const text = longText(CHAT_REQUEST_LIMIT_BYTES * 2 + 5000);
    const notices = [];
    const shown = [];
    await withServer((_b, _r, n) => (n === 2 ? fail() : sse("ok")), async (bodies) => {
      let caught;
      await proxyChat(base({ userText: text, onNotice: (x) => notices.push(x), onDelta: (d) => shown.push(d) })).catch((e) => { caught = e; });
      assert.ok(caught instanceof ProxyTransportError, String(caught));
      assert.match(caught.message, /조각으로 나누어 보내다가 2번째 조각에서 멈췄어요\. \S/);
      assert.equal(bodies.length, 2, "no part is sent after the failure");
    });
    assert.equal(notices.length, 1);
    assert.deepEqual(shown, [], "no half answer is shown");
  });
}

await test("test_images_are_not_counted_and_a_413_with_them_keeps_the_image_message", async () => {
  const { IMAGE_TOO_LARGE_FRIENDLY } = await import("../src/proxyClientHelpers.ts");
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  // A short message with an image is sent once, unchanged and without a notice.
  const notices = [];
  await withServer(() => sse("ok"), async (bodies) => {
    await proxyChat(base({ userText: "이 화면 봐 줘", images: [png], onNotice: (n) => notices.push(n) }));
    assert.equal(bodies.length, 1);
    assert.ok(Array.isArray(bodies[0].messages.at(-1).content));
  });
  assert.deepEqual(notices, []);
  // A long message with an image: the image goes with the last part; a 413 there keeps the image message.
  await withServer((body) => (Array.isArray(body.messages.at(-1).content) ? new Response("too large", { status: 413 }) : sse("ok")), async (bodies) => {
    await assert.rejects(
      proxyChat(base({ userText: longText(CHAT_REQUEST_LIMIT_BYTES + 1000), images: [png] })),
      (e) => e instanceof ProxyTransportError && e.message.includes(IMAGE_TOO_LARGE_FRIENDLY),
    );
    assert.ok(bodies.length >= 2);
    assert.ok(bodies.slice(0, -1).every((b) => typeof b.messages.at(-1).content === "string"), "earlier parts carry no image");
  });
});

await test("test_under_limit_is_sent_unchanged_without_notice", async () => {
  const notices = [];
  await withServer(() => sse("ok"), async (bodies) => {
    await proxyChat(base({ userText: "hi", onNotice: (n) => notices.push(n) }));
    assert.equal(bodies.length, 1);
    assert.equal(bodies[0].messages.at(-1).content, "hi");
  });
  assert.deepEqual(notices, []);
});

await test("test_413_on_a_small_request_is_not_retried", async () => {
  await withServer(() => new Response("too large", { status: 413 }), async (bodies) => {
    await assert.rejects(proxyChat(base({ userText: "hi" })), (e) => e instanceof ProxyTransportError);
    assert.equal(bodies.length, 1);
  });
});

await test("test_stop_between_parts_sends_no_more_parts", async () => {
  const ctrl = new AbortController();
  const text = "x".repeat(CHAT_REQUEST_LIMIT_BYTES * 2 + 5000);
  await withServer(() => { ctrl.abort(); return sse("ok"); }, async (bodies) => {
    await assert.rejects(proxyChat(base({ userText: text, signal: ctrl.signal })));
    assert.equal(bodies.length, 1);
  });
});

await test("test_byte_count_matches_utf8_for_mixed_text", async () => {
  const { utf8ByteLength } = await import("../src/chatRequestSize.ts");
  for (const s of ["", "abc", "é", "가나다", "😀x", "a가é😀"]) assert.equal(utf8ByteLength(s), bytes(s), s);
  const { parts } = splitChatRequest("😀😀😀", 8);
  assert.equal(parts.join(""), "😀😀😀");
  assert.ok(parts.every((p) => bytes(p) <= 8));
});

// Host bundles are loaded in vm contexts without TextEncoder (host smoke tests);
// loading the sizing code there and splitting must not need it.
await test("test_sizing_loads_and_splits_without_text_encoder", async () => {
  const { build } = await import("esbuild");
  const vm = await import("node:vm");
  const out = await build({ entryPoints: [new URL("../src/chatRequestSize.ts", import.meta.url).pathname], bundle: true, platform: "node", format: "cjs", write: false, logLevel: "silent" });
  const module = { exports: {} };
  vm.runInNewContext(out.outputFiles[0].text, { module, exports: module.exports });
  const r = module.exports.splitChatRequest("가나다라", 10);
  assert.equal(r.parts.length, 2);
  assert.equal(r.parts.join(""), "가나다라");
  assert.equal(module.exports.splitChatRequest("hi", 10).notice, null);
});

console.log("chat-request-size.smoke.mjs — all green");
