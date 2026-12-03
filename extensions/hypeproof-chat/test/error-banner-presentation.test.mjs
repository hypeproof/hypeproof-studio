// REQ-0413 — errorBannerPresentation splits a failure into the retry presentation (a busy or slow
// service) and the support-card presentation (an account or pass reason).
import test from "node:test";
import assert from "node:assert/strict";
import { errorBannerPresentation } from "../webview-ui/src/errorBannerPresentation.ts";

// TC-0462
test("test_tc_0462_overloaded_is_retry_presentation_account_and_pass_are_support_presentation", () => {
  const overloaded = "AI 서비스 오류로 응답을 받지 못했습니다. 작업 파일은 보존돼 있습니다. (529)";
  const timeout = "응답 시간이 초과됐어요. 다시 보내 주세요.";
  const stalled = "HypeProof 응답이 너무 오래 걸려요. 다시 한 번 보내주세요. 🕐";
  for (const text of [overloaded, timeout, stalled]) {
    const view = errorBannerPresentation(text);
    assert.equal(view.surface, "retry", text);
    assert.notEqual(view.tone, "notice", text);
  }
  assert.equal(errorBannerPresentation(overloaded).title, "AI가 지금 바빠요");

  const account = [
    "참여 인증을 확인하지 못해 AI를 실행할 수 없습니다. 참여 코드를 확인해 주세요.",
    "참여 인증의 이용 기간이 끝나 AI를 실행할 수 없습니다.",
    "로그인이 필요해요. 세션이 만료됐어요.",
  ];
  const pass = [
    "이용권의 AI 요청을 모두 썼어요.",
    "이용권 기간이 끝났어요.",
    "환불된 이용권이에요.",
  ];
  for (const text of [...account, ...pass]) assert.equal(errorBannerPresentation(text).surface, "support", text);
  // The rest of the presentation is what it was.
  assert.equal(errorBannerPresentation(pass[0]).title, "이용권을 더 쓸 수 없어요");
  assert.equal(errorBannerPresentation(account[0]).title, "잠시 멈춰요");
  assert.equal(errorBannerPresentation("체험 시간이 끝났어요").tone, "notice");
});
