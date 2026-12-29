// /manage, the open seat detail: a question written for one student is never sent when the seat's holder changed since the page
// last loaded. The REAL served page in headless Chromium; fetch is a recorder, so "no command sent" is counted, not assumed.
// Without a browser this prints NOT RUN; with FOCUS_REQUIRE_BROWSER=1 (CI) a missing browser fails.
import assert from 'node:assert/strict';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { findChromium, launch } from '../../extensions/hypeproof-chat/test/lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER) { console.error('manage-question-stale.browser: no headless Chromium and FOCUS_REQUIRE_BROWSER=1'); process.exit(1); }
  console.log('  NOT RUN  manage-question-stale.browser (no headless Chromium)');
  process.exit(0);
}
const { default: app } = await import('../src/index.ts');
const raw = await (await app.fetch(new Request('https://chalk.test/manage'), { ENVIRONMENT: 'test' })).text();
const page = raw.replace(/<head\b[^>]*>/i.test(raw) ? /<head\b[^>]*>/i : /<html\b[^>]*>/i, (m) => m + '<script>window.fetch = async () => new Response("{}");</script>');

// Scenario: the instructor wrote a question for A2 (student-l); the page's state says A2 now belongs to student-x; pressing 질문 보내기 sends nothing.
// TC-0370
async function test_tc_0370_question_is_refused_when_the_seat_holder_changed() {
  const b = await launch(bin);
  try {
    await b.load(page, { width: 1200, height: 900 });
    const out = await b.evaluate(`(() => {
      window.__posts = 0;
      window.fetch = async (path, init) => { if (init && init.method === 'POST') window.__posts++; return new Response('{}', { status: 500 }); };
      opsData = {
        run: { class_run_id: 'run-synthetic', roster_revision: 1 },
        seats: [{ seat_id: 'A2', student_id: 'student-l', connection: { state: 'active', epoch: 1 } }],
        actions: [{ action: 'send_question', kind: 'coaching', capability: 'coach', enabled: true, held: true }],
      };
      openSeat('A2');
      const q = document.getElementById('ops-question');
      q.value = '[합성] L에게 쓰는 질문'; q.dispatchEvent(new Event('input'));
      const send = [...document.querySelectorAll('#ops-actions button')].find((x) => x.textContent === '질문 보내기');
      // the page's own state goes stale on purpose; set and press in one task so no refresh can redraw between them
      opsData.seats.find((x) => x.seat_id === 'A2').student_id = 'student-x';
      const before = window.__posts;
      send.click();
      return { before, after: window.__posts, status: document.getElementById('ops-detail-status').textContent };
    })()`);
    assert.match(out.status, /학생 또는 수업이 바뀌어 이 질문을 보내지 않았습니다/);
    assert.equal(out.after, out.before, 'no command was sent');
  } finally { await b.close(); }
}

console.log('  run  chalk/test/manage-question-stale.browser.mjs#test_tc_0370_question_is_refused_when_the_seat_holder_changed');
await test_tc_0370_question_is_refused_when_the_seat_holder_changed();
console.log('  ok  test_tc_0370_question_is_refused_when_the_seat_holder_changed');
