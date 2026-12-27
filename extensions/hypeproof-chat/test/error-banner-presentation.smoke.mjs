// Error banner framing: an ended or spent personal trial is an account state, not a
// lost connection. Positive rows are the exact sentences the host and the Service send
// today; negative controls are real transport failures that must keep the connection frame.
import assert from 'node:assert/strict';
import { errorBannerPresentation } from '../webview-ui/src/errorBannerPresentation.ts';

const TRIAL_END = { icon: '⏳', title: '체험이 끝났어요', tone: 'notice' };
const CONNECTION = { icon: '🔌', title: '연결이 끊겼어요' };

// Positive: trial expiry / exhaustion copy (proxyClientHelpers.classifyProfileFailure,
// Service chat-gate trial_expired, Service native-trial-budget trial_exhausted).
const trialEnd = [
  '개인 체험 시간이 끝났습니다. 작업 파일은 그대로 남아 있습니다. 다시 체험하려면 코드 발급 담당자에게 새 체험을 요청해 주세요.',
  '개인 체험 시간이 끝났습니다. 작업 파일은 그대로 보존됩니다.',
  '개인 체험의 총 요청 한도에 도달했습니다.',
];
for (const message of trialEnd) {
  assert.deepEqual(errorBannerPresentation(message), TRIAL_END, `trial end is account state: ${message}`);
  assert.notEqual(errorBannerPresentation(message).icon, '🔌', `trial end never reads as connection loss: ${message}`);
}

// A timeout now has its own title (UX W5, owner decision); it is no longer the connection frame.
for (const message of ['요청 시간이 초과되었어요. 네트워크를 확인하고 다시 보내 주세요.', 'Request timed out']) {
  assert.notDeepEqual(errorBannerPresentation(message), CONNECTION, `a timeout is not a lost connection: ${message}`);
  assert.equal(errorBannerPresentation(message).title, '응답이 너무 오래 걸렸어요. 다시 보내 주세요', message);
}

// Negative controls: real network failures keep the connection frame.
const connection = [
  '서버에 연결하지 못했어요. 인터넷 연결을 확인해주세요. 🌐',
  '네트워크 오류: fetch failed',
  'stream interrupted',
];
for (const message of connection) {
  assert.deepEqual(errorBannerPresentation(message), CONNECTION, `network failure keeps connection frame: ${message}`);
}

// Existing frames that must not move.
assert.deepEqual(
  errorBannerPresentation('이용권 기간이 끝났습니다. 만든 파일과 대화는 그대로 보존됩니다.'),
  { icon: '🎟️', title: '이용권을 더 쓸 수 없어요' },
  'a bought pass keeps the pass frame (REQ-L12)',
);
assert.deepEqual(
  errorBannerPresentation('이용권의 AI 요청 횟수를 모두 썼습니다. 만든 파일과 대화는 그대로 남아 있습니다.'),
  { icon: '🎟️', title: '이용권을 더 쓸 수 없어요' },
  'a spent pass keeps the pass frame',
);
assert.deepEqual(
  errorBannerPresentation('참여 코드가 만료되었습니다. 코드 발급 담당자에게 새 코드를 요청해 주세요.'),
  { icon: '🔒', title: '잠시 멈춰요' },
  'an expired participation code stays an authentication notice',
);
// A busy-or-exhausted notice cannot prove the trial ended, so it is not framed as an ending.
assert.notDeepEqual(
  errorBannerPresentation('체험 요청이 진행 중이거나 허용 횟수를 모두 사용했어요.'),
  TRIAL_END,
  'ambiguous busy/exhausted copy is not claimed as trial end',
);
assert.deepEqual(errorBannerPresentation('알 수 없는 오류'), { icon: '⚠️', title: '문제가 생겼어요' });

function test_tc_0014_trial_expired_sentence_is_trial_end() {
  const r = errorBannerPresentation('개인 체험 시간이 끝났습니다. 이용권을 확인해 주세요.');
  assert.equal(r.icon, '⏳');
  assert.equal(r.title, '체험이 끝났어요');
}
function test_tc_0015_trial_exhausted_sentences_are_trial_end() {
  for (const m of ['개인 체험 한도에 도달했습니다.', '개인 체험 요청을 모두 썼습니다.']) {
    const r = errorBannerPresentation(m);
    assert.equal(r.icon, '⏳', m);
    assert.equal(r.title, '체험이 끝났어요', m);
  }
}
function test_tc_0016_connection_failure_keeps_connection_frame() {
  for (const m of ['네트워크 연결이 끊겼습니다. 시간 초과', 'stream interrupted']) {
    const r = errorBannerPresentation(m);
    assert.equal(r.icon, '🔌', m);
    assert.equal(r.title, '연결이 끊겼어요', m);
  }
}
function test_tc_0017_trial_end_is_notice_and_connection_has_no_tone() {
  assert.equal(errorBannerPresentation('개인 체험 시간이 끝났습니다.').tone, 'notice');
  // The sentences the chat itself shows (passPurchase.trialEndNotice) must be notices too.
  for (const m of ['체험 시간이 끝났어요. 만든 파일과 대화는 그대로 있어요.', '체험에서 쓸 수 있는 AI 요청을 모두 썼어요. 만든 파일과 대화는 그대로 있어요.']) {
    assert.deepEqual(errorBannerPresentation(m), TRIAL_END, m);
  }
  assert.equal(errorBannerPresentation('네트워크 연결이 끊겼습니다. 시간 초과').tone, undefined);
  assert.equal(errorBannerPresentation('stream interrupted').tone, undefined);
}
test_tc_0014_trial_expired_sentence_is_trial_end();
test_tc_0015_trial_exhausted_sentences_are_trial_end();
test_tc_0016_connection_failure_keeps_connection_frame();
test_tc_0017_trial_end_is_notice_and_connection_has_no_tone();

console.log('error-banner-presentation: ok');
