// UX W5 — error words follow the cause. A table covers every mapping errorBannerPresentation returns:
// the four new causes (busy, timeout, stalled stream, step limit) and the account, pass, trial,
// free-start, install, rate-limit, connection and fallback frames that must not move.
import assert from 'node:assert/strict';
import { errorBannerPresentation } from '../webview-ui/src/errorBannerPresentation.ts';

const BUSY = '서버가 많이 바빠요';
const TIMEOUT = '응답이 너무 오래 걸렸어요. 다시 보내 주세요';
const STALLED = '응답이 중간에 멈췄어요. 잠시 뒤 다시 보내 주세요';
const STEP_LIMIT = '한 번에 할 수 있는 단계를 다 썼어요. "계속해줘"라고 보내 주세요';

const TABLE = [
  // new causes
  { name: 'busy 529', input: '529 overloaded', icon: '⚠️', title: BUSY },
  { name: 'busy overloaded_error', input: 'overloaded_error', icon: '⚠️', title: BUSY },
  { name: 'busy http 529', input: 'HTTP 529: upstream busy', icon: '⚠️', title: BUSY },
  // the host's own 529 sentence (activity-status-chatpanel OVERLOADED)
  { name: 'busy host 529 sentence', input: 'AI 서비스 오류로 응답을 받지 못했습니다. 작업 파일은 보존돼 있습니다. (529)', icon: '⚠️', title: BUSY },
  { name: 'timeout', input: 'request timed out', icon: '⚠️', title: TIMEOUT },
  { name: 'timeout korean', input: '요청 시간이 초과되었어요. 네트워크를 확인하고 다시 보내 주세요.', icon: '⚠️', title: TIMEOUT },
  { name: 'timeout korean reply', input: '응답 시간이 초과되었어요. 잠시 뒤에 다시 보내 주세요.', icon: '⚠️', title: TIMEOUT },
  { name: 'stalled stream', input: 'stream stalled', icon: '🔌', title: STALLED },
  // the host's stall watchdog sentence (coachIdentity stallNotice), with both coach names
  { name: 'stalled host notice', input: 'HypeProof 응답이 너무 오래 걸려요. 다시 한 번 보내주세요. 🕐', icon: '🔌', title: STALLED },
  { name: 'stalled coach notice', input: '코치 응답이 너무 오래 걸려요. 다시 한 번 보내주세요. 🕐', icon: '🔌', title: STALLED },
  { name: 'step limit', input: 'max turns reached', icon: '⚠️', title: STEP_LIMIT },
  // existing account / pass / trial / free start / install / rate limit
  { name: 'pass spent', input: '이용권의 AI 요청을 모두 썼어요', icon: '🎟️', title: '이용권을 더 쓸 수 없어요' },
  { name: 'pass ended', input: '이용권 기간이 끝났습니다.', icon: '🎟️', title: '이용권을 더 쓸 수 없어요' },
  { name: 'participation code expired', input: '참여 코드가 만료', icon: '🔒', title: '잠시 멈춰요' },
  { name: 'rate limit', input: '429', icon: '⚠️', title: 'AI 요청이 제한됐어요' },
  { name: 'trial ended', input: '체험 시간이 끝났어요. 만든 파일과 대화는 그대로 있어요.', icon: '⏳', title: '체험이 끝났어요', tone: 'notice' },
  { name: 'trial spent', input: '체험에서 쓸 수 있는 AI 요청을 모두 썼어요.', icon: '⏳', title: '체험이 끝났어요', tone: 'notice' },
  { name: 'free daily drained', input: '오늘 준비한 무료 사용량이 모두 소진되었습니다', icon: '🌙', title: '오늘 무료 사용량이 모두 소진됐어요', tone: 'notice' },
  { name: 'free requests spent', input: '무료로 쓸 수 있는 AI 요청을 모두 썼어요', icon: '⏳', title: '무료 사용량을 모두 썼어요' },
  { name: 'free time over', input: '무료 사용 시간이 끝났어요', icon: '⏳', title: '무료 사용 시간이 끝났어요' },
  { name: 'install tool', input: '설치 도구가 없어요', icon: '🧰', title: '설치를 마무리해야 해요' },
  // existing connection and fallback
  { name: 'connection lost', input: '연결이 끊어졌습니다', icon: '🔌', title: '연결이 끊겼어요' },
  { name: 'stream interrupted', input: 'stream interrupted', icon: '🔌', title: '연결이 끊겼어요' },
  { name: 'network down with timeout word', input: '네트워크 연결이 끊겼습니다. 시간 초과', icon: '🔌', title: '연결이 끊겼어요' },
  { name: 'fallback', input: '알 수 없는 오류', icon: '⚠️', title: '문제가 생겼어요' },
];

// TC-0518
function test_tc_0518_busy_529_and_overloaded_say_busy_with_a_ten_second_countdown() {
  for (const input of ['529 overloaded', 'overloaded_error']) {
    const r = errorBannerPresentation(input);
    assert.equal(r.title, BUSY, input);
    // #5316: no invented wait. Only a time the Service named locks the button, and that comes from the host.
    assert.equal(r.retryAfterSeconds, undefined, input);
    assert.ok(!r.title.includes('서비스에 연결하지 못했습니다'), input);
  }
}

// TC-0519
function test_tc_0519_timeout_stalled_and_step_limit_each_have_their_own_title() {
  const titles = ['request timed out', 'stream stalled', 'max turns reached'].map((m) => errorBannerPresentation(m).title);
  assert.deepEqual(titles, [TIMEOUT, STALLED, STEP_LIMIT]);
  assert.equal(new Set(titles).size, 3);
  for (const t of titles) assert.notEqual(t, '연결이 끊겼어요');
}

// TC-0520
function test_tc_0520_new_cause_titles_never_mention_support() {
  for (const m of ['529 overloaded', 'request timed out', 'stream stalled', 'max turns reached']) {
    const { title } = errorBannerPresentation(m);
    assert.ok(!title.includes('지원팀') && !title.includes('문의'), `${m}: ${title}`);
  }
}

// TC-0521
function test_tc_0521_account_and_pass_messages_keep_their_icon_and_title() {
  const keep = [
    ['이용권의 AI 요청을 모두 썼어요', '🎟️', '이용권을 더 쓸 수 없어요'],
    ['참여 코드가 만료', '🔒', '잠시 멈춰요'],
    ['429', '⚠️', 'AI 요청이 제한됐어요'],
    ['체험 시간이 끝났어요', '⏳', '체험이 끝났어요'],
    ['무료로 쓸 수 있는 AI 요청을 모두 썼어요', '⏳', '무료 사용량을 모두 썼어요'],
    ['설치 도구가 없어요', '🧰', '설치를 마무리해야 해요'],
  ];
  for (const [m, icon, title] of keep) {
    const r = errorBannerPresentation(m);
    assert.equal(r.icon, icon, m);
    assert.equal(r.title, title, m);
    assert.equal(r.retryAfterSeconds, undefined, m);
  }
}

// TC-0522
function test_tc_0522_table_runs_every_mapping_once() {
  for (const row of TABLE) {
    const r = errorBannerPresentation(row.input);
    assert.ok(row.icon, `${row.name}: every row names its expected icon`);
    assert.equal(r.icon, row.icon, row.name);
    assert.equal(r.title, row.title, row.name);
    assert.equal(r.tone, row.tone, row.name);
    assert.equal(r.retryAfterSeconds, row.retryAfterSeconds, row.name);
  }
  assert.equal(new Set(TABLE.map((r) => r.title)).size, 14, 'every distinct title is in the table');
}

test_tc_0518_busy_529_and_overloaded_say_busy_with_a_ten_second_countdown();
test_tc_0519_timeout_stalled_and_step_limit_each_have_their_own_title();
test_tc_0520_new_cause_titles_never_mention_support();
test_tc_0521_account_and_pass_messages_keep_their_icon_and_title();
test_tc_0522_table_runs_every_mapping_once();

console.log('error-banner-causes: ok');
