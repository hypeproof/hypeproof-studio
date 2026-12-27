// REQ-0851 — the release casebook has no pass-purchase case and one case for the invited person's first run.
// Reads docs/operations/release-casebook/cases.yaml as a person running the checklist would.
//
// Run: node --experimental-strip-types --test test/release-casebook-no-purchase.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const file = new URL('../../../docs/operations/release-casebook/cases.yaml', import.meta.url);
const blocks = fs.readFileSync(file, 'utf8').split(/^  - id: /m).slice(1).map((b) => ({ id: b.split('\n', 1)[0].trim(), text: b, title: /^    title: (.*)$/m.exec(b)?.[1] ?? '' }));

// TC-0903
test('test_tc_0903_casebook_has_no_pass_purchase_case_and_one_invite_google_first_answer_case', () => {
  assert.ok(blocks.length > 10, 'the casebook is read');
  const purchase = blocks.filter((b) => /이용권 (살펴보기|목록)|결제하러 가기|결제를 기다리|이용권으로 (시작하기|바로 연결)|이용권 이어서 보기|구매/.test(b.text.replace(/^\s*notes:.*$/gm, '')));
  assert.deepEqual(purchase.map((b) => b.id), [], 'no case walks a pass purchase');
  assert.ok(!blocks.some((b) => /이용권 구매|이용권은 사람이 열게/.test(b.title)));
  const firstRun = blocks.filter((b) => /초대.*Google 로그인.*첫 답변/.test(b.title));
  assert.equal(firstRun.length, 1, 'exactly one invite, Google sign-in, first answer case');
  assert.match(firstRun[0].title, /^초대, Google 로그인, 첫 답변$/);
  const ids = blocks.map((b) => b.id);
  assert.equal(new Set(ids).size, ids.length, 'case ids stay unique');
});
