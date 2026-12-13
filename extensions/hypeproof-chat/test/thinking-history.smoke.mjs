// A finished thinking row carries tool.thinking clocks (chatTimeline). The task file must stay
// readable by an older build, and reopening the task must still show those clocks.
// Run: node --experimental-strip-types test/thinking-history.smoke.mjs

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const { emptyTimeline, timelineStart, timelineDelta, timelineTool, timelineEnd } = await import("../src/chatTimeline.ts");
const { TaskWorkspaceStore } = await import("../src/taskWorkspaceStore.ts");
const { decodeBeforeEditResend } = await import("./fixtures/task-store-validator-before-edit-resend.mjs");

const user = { id: "user-1", role: "user", content: "합성 릴리스 검사", createdAt: 900 };
let state = timelineStart(emptyTimeline(), "answer", 1000);
state = timelineTool(state, { id: "think-0", icon: "💭", label: "준비", state: "running", at: 1000 }, 1000);
state = timelineDelta(state, "파일을 만들었어요", 2000);
state = timelineTool(state, { id: "think-0", icon: "💭", label: "준비", state: "done", at: 3000 }, 3000);
state = timelineTool(state, { id: "toolu_write", icon: "🔧", label: "파일 만들기 acceptance.md", state: "done", at: 4000 }, 4000);
state = timelineEnd(state, 5000);
const turn = [user, ...state.items];
const thinkingRow = () => turn.find((message) => message.id === "think-0@answer");
assert.deepEqual(thinkingRow().tool.thinking, { startedAt: 1000, endedAt: 3000 });

const root = fs.mkdtempSync(path.join(os.tmpdir(), "hps-thinking-history-"));
try {
  const store = new TaskWorkspaceStore(root, "thinking-history");
  await store.initialize();
  const taskId = store.getView().activeTaskId;
  await store.append(taskId, turn);
  const saved = new TaskWorkspaceStore(root, "thinking-history").getHistory(taskId);
  const restored = saved.find((message) => message.id === "think-0@answer");
  assert.equal(restored.tool.label, "준비");
  assert.equal(restored.tool.state, "done");
  assert.deepEqual(restored.tool.thinking, { startedAt: 1000, endedAt: 3000 });
  assert.equal(saved.find((message) => message.id === "toolu_write").tool.thinking, undefined);

  const text = fs.readFileSync(store.filePath, "utf8");
  const onDisk = JSON.parse(text).data.tasks.find((task) => task.id === taskId).messages;
  assert.ok(onDisk.every((message) => !message.tool?.thinking), "thinking clocks leaked into the task file");
  const old = decodeBeforeEditResend(text, store.scope);
  assert.equal(old.tasks.find((task) => task.id === taskId).messages.length, turn.length);

  await store.append(taskId, [{ id: "user-2", role: "user", content: "이어서", createdAt: 6000 }]);
  const again = new TaskWorkspaceStore(root, "thinking-history").getHistory(taskId);
  assert.deepEqual(again.find((message) => message.id === "think-0@answer").tool.thinking, { startedAt: 1000, endedAt: 3000 });
  assert.equal(again.at(-1).id, "user-2");

  const before = fs.readFileSync(store.filePath, "utf8");
  let rejected = 0;
  for (const thinking of [{ startedAt: -1 }, { startedAt: 1, endedAt: 0 }, { startedAt: 1, note: "x" }, "yes"]) {
    const bad = { id: "think-bad", role: "tool", content: "", createdAt: 7000, tool: { icon: "💭", label: "준비", state: "done", thinking } };
    await store.append(taskId, [bad]).then(() => {}, (error) => { if (error?.code === "invalid") rejected++; });
  }
  assert.equal(rejected, 4);
  assert.equal(fs.readFileSync(store.filePath, "utf8"), before);
  assert.equal(store.getHistory(taskId).some((message) => message.id === "think-bad"), false);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

console.log("ok thinking history round trip");
