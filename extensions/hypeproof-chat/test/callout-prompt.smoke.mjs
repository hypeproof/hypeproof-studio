import assert from "node:assert/strict";
import { test } from "node:test";
import { removeCalloutPrompt, replaceCalloutPrompt } from "../webview-ui/src/calloutPrompt.ts";

const first = "첨부한 스크린샷의 번호 표시대로 수정해 주세요:\n1. 버튼을 크게";
const second = "첨부한 스크린샷의 번호 표시대로 수정해 주세요:\n1. 버튼을 더 크게";

test("re-annotate replaces the previous auto prompt instead of appending", () => {
  const draft = `내가 쓴 말\n\n${first}`;
  assert.equal(replaceCalloutPrompt(draft, first, second), `내가 쓴 말\n\n${second}`);
});

test("removing an attachment drops only its auto prompt", () => {
  const draft = `내가 쓴 말\n\n${first}`;
  assert.equal(removeCalloutPrompt(draft, first), "내가 쓴 말");
});
