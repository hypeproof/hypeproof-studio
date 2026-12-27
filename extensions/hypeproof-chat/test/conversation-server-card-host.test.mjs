// REQ-0715..REQ-0719 — the real provider (task-workspace harness): Studio's hps-card/1 question card inside an
// open conversation. Saving is two steps (the server accepts, then this device records the confirmed bubble in the
// card's own conversation); every failure keeps the card with its value, and nothing is sent or recorded twice.
// Only VS Code APIs and the Service (a fake account session) are fixtures.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createTaskHarness } from './task-workspace-harness.mjs';

const ERROR_LINE = '답변을 저장하지 못했어요. 다시 시도해 주세요.';
const CARD = {
  schema: 'hps-card/1', key: 'qe:question:one', kind: 'qe:question', attempt: 1, urgency: 'normal', expires_at: null, deliver_via: ['in_app'],
  title: null, preface: null, prompt: '요즘 가장 신경 쓰는 일이 뭐예요?', segments: [{ kind: 'own_words', label: '지난번 내 말', text: '발표가 걱정돼요' }],
  choices: [], select: 'pick', text: { label: '내 생각', placeholder: '짧게 적어도 좋아요', max: 2000, value: null },
  actions: [{ id: 'continue', label: '답하기', primary: true, needs_answer: true }], skip: '나중에', note: null,
};

/** The Service: offers one card until it takes an answer or skip. `mode` decides how the next write behaves. */
function fakeService() {
  const s = { card: CARD, mode: 'ok', listOffline: false, calls: [], gate: null, onAccept: () => {},
    accounts: {
      approvalIdentity: async () => ({ accountID: 'acct-a', sessionID: 'session-1' }),
      questionCardRequest: async (_identity, key, action, answer) => {
        s.calls.push({ key, action, answer });
        if (key === undefined) { if (s.listOffline) throw new Error('network down'); return { card: s.card }; }
        if (s.gate) await s.gate;
        if (s.mode === 'refuse') return { ok: false };
        if (s.mode === 'offline') throw new Error('network down');
        if (s.mode === 'lost') { s.mode = 'ok'; throw new Error('response lost'); }
        s.card = null; s.onAccept();
        return { ok: true, thanks: '고마워요', message: '알겠어요' };
      },
    },
    writes: () => s.calls.filter(c => c.key !== undefined) };
  return s;
}

async function launch(root, service, from) {
  const f = await createTaskHarness(root);
  if (from) for (const key of from.h.context.globalState.keys()) await f.h.context.globalState.update(key, structuredClone(from.h.context.globalState.get(key)));
  f.h.setReflectionAccount(service.accounts);
  return f;
}
const taskOf = f => f.store.getView().activeTaskId;
const view = f => f.posts.filter(m => m.type === 'serverCardState').at(-1)?.view;
const request = f => f.handle(f.scoped({ type: 'serverCardRequest' }));
const act = (f, action, answer) => f.handle(f.scoped({ type: 'serverCardAct', binding: view(f).binding, key: CARD.key, action, ...(answer ? { answer } : {}) }));
// The store lives in the harness's vm context: copy into this realm so deepEqual compares plain arrays.
const bubbles = (f, task = taskOf(f)) => [...f.store.getHistory(task).filter(m => m.role === 'user').map(m => m.content)];
const open = async (f, expectedTask) => { await f.store.select(expectedTask, { taskId: taskOf(f), revision: f.store.getView().revision }); await request(f); };
const newTask = async f => { const first = taskOf(f); await f.store.create('둘째 대화', { taskId: first, revision: f.store.getView().revision }); return first; };
async function inRoot(body) {
  const root = await mkdtemp(join(tmpdir(), 'conversation-server-card-'));
  try { await body(root); } finally { await rm(root, { recursive: true, force: true }); }
}
const failWrites = (f, applies) => {
  const state = f.h.context.globalState, update = state.update;
  state.update = async (key, value) => { if (applies(key)) throw new Error('disk full'); return update(key, value); };
};
const failAppendOnce = f => { const append = f.store.append.bind(f.store); let failed = false; f.store.append = async (...args) => { if (!failed) { failed = true; throw new Error('device storage full'); } return append(...args); }; };

// TC-0806
test('test_tc_0753_answer_and_skip_become_the_persons_message_only_after_server_and_device_both_succeed', async () => {
  await inRoot(async root => {
    const service = fakeService(), f = await launch(root, service);
    await request(f);
    assert.equal(view(f).card.prompt, CARD.prompt, 'the server card is offered in the open conversation');
    assert.deepEqual(bubbles(f), []);
    await act(f, 'answer', { action: 'continue', text: '첫 답변' });
    assert.equal(view(f), null, 'the card closes after both steps');
    assert.deepEqual(bubbles(f), ['첫 답변']);
    assert.equal(service.writes().length, 1);
  });
  await inRoot(async root => {
    const service = fakeService(), f = await launch(root, service);
    await request(f);
    await act(f, 'skip');
    assert.equal(view(f), null);
    assert.deepEqual(bubbles(f), ['나중에'], 'the skip stays in the chat as the person\'s message');
  });
  await inRoot(async root => {
    // The server took the answer but this device could not record it: the card stays and no bubble is shown.
    const service = fakeService(), f = await launch(root, service);
    await request(f);
    failAppendOnce(f);
    await act(f, 'answer', { action: 'continue', text: '첫 답변' });
    assert.equal(view(f).card.key, CARD.key);
    assert.equal(view(f).error, ERROR_LINE);
    assert.deepEqual(bubbles(f), []);
  });
});

for (const [name, prepare] of [
  ['server refusal', service => { service.mode = 'refuse'; }],
  ['no network', service => { service.mode = 'offline'; }],
]) {
  test(`test_tc_0754_${name.replace(' ', '_')}_keeps_the_value_and_retry_sends_the_edited_value`, async () => {
    await inRoot(async root => {
      const service = fakeService(), f = await launch(root, service);
      await request(f);
      prepare(service);
      await act(f, 'answer', { action: 'continue', text: '첫 답변' });
      assert.equal(view(f).card.key, CARD.key, 'the card stays open');
      assert.equal(view(f).error, ERROR_LINE);
      assert.equal(view(f).value.text, '첫 답변', 'the card keeps the current value');
      assert.deepEqual(bubbles(f), []);
      service.mode = 'ok';
      await act(f, 'answer', { action: 'continue', text: '수정 답변' });
      assert.deepEqual(service.writes().map(c => c.answer.text), ['첫 답변', '수정 답변'], 'retry sends what the card shows at that moment');
      assert.equal(view(f), null);
      assert.deepEqual(bubbles(f), ['수정 답변']);
    });
  });
}
// TC-0808
test('test_tc_0754_device_write_failure_keeps_the_card_and_retry_records_once_without_asking_the_server_again', async () => {
  await inRoot(async root => {
    const service = fakeService(), f = await launch(root, service);
    await request(f);
    service.mode = 'refuse';
    await act(f, 'answer', { action: 'continue', text: '첫 답변' });
    service.mode = 'ok';
    await act(f, 'answer', { action: 'continue', text: '수정 답변' });
    assert.deepEqual(service.writes().map(c => c.answer.text), ['첫 답변', '수정 답변']);
    assert.deepEqual(bubbles(f), ['수정 답변']);
  });
  await inRoot(async root => {
    const service = fakeService(), f = await launch(root, service);
    await request(f);
    failAppendOnce(f);
    await act(f, 'answer', { action: 'continue', text: '첫 답변' });
    assert.equal(view(f).error, ERROR_LINE);
    assert.equal(view(f).value.text, '첫 답변');
    await act(f, 'answer', { action: 'continue', text: '수정 답변' });
    assert.equal(service.writes().length, 1, 'the server already took the answer: it is not sent again');
    assert.equal(view(f), null);
    assert.deepEqual(bubbles(f), ['첫 답변'], 'the bubble is the answer the server accepted, recorded once');
  });
});

// TC-0808
// Scenario review:23372:REQ-0770:1
test('test_tc_0808_accepted_answer_retried_with_cleared_input_confirms_the_accepted_answer_once_without_resending', async () => {
  await inRoot(async root => {
    const service = fakeService(), f = await launch(root, service);
    await request(f);
    const task = taskOf(f);
    failAppendOnce(f);
    await act(f, 'answer', { action: 'continue', text: '첫 답변' });
    assert.equal(view(f).error, ERROR_LINE);
    assert.deepEqual(bubbles(f, task), []);
    // The person clears the required text, then presses 다시 시도: the card posts the empty value it now shows.
    await act(f, 'answer', { action: 'continue', text: '' });
    assert.equal(service.writes().length, 1, 'not sent to the server again');
    assert.equal(view(f), null, 'the card closes');
    assert.deepEqual(bubbles(f, task), ['첫 답변'], 'the accepted answer is recorded once in the original conversation');
    await request(f);
    assert.equal(view(f), null, 'never asked again');
    assert.deepEqual(bubbles(f, task), ['첫 답변']);
  });
});

// TC-0807
// Scenario review:23372:REQ-0769:1
test('test_tc_0807_accepted_answer_with_failed_device_write_relaunched_offline_restores_the_bubble_or_shows_card_and_error', async () => {
  for (const deviceFailsAgain of [false, true]) await inRoot(async root => {
    const service = fakeService(), f = await launch(root, service);
    await request(f);
    const task = taskOf(f);
    failAppendOnce(f);
    await act(f, 'answer', { action: 'continue', text: '첫 답변' });
    assert.equal(view(f).error, ERROR_LINE);
    assert.deepEqual(bubbles(f, task), []);
    service.listOffline = true;
    const again = await launch(root, service, f);
    if (deviceFailsAgain) failAppendOnce(again);
    await request(again);
    assert.ok(service.calls.at(-1).key === undefined, 'the relaunch asked the Service, which could not be reached');
    if (deviceFailsAgain) {
      assert.equal(view(again).card.key, CARD.key, 'the card stays');
      assert.equal(view(again).value.text, '첫 답변', 'with the accepted value');
      assert.equal(view(again).error, ERROR_LINE, 'with the error line and 다시 시도');
      assert.deepEqual(bubbles(again, task), []);
      await act(again, 'answer', { action: 'continue', text: '첫 답변' });
    }
    assert.equal(view(again), null, 'the card closes once the device recorded it');
    assert.deepEqual(bubbles(again, task), ['첫 답변'], 'the confirmed bubble of the accepted answer, once');
    assert.equal(service.writes().length, 1, 'the answer is never sent twice');
    service.listOffline = false;
    await request(again);
    assert.equal(view(again), null, 'never asked again once back online');
    assert.deepEqual(bubbles(again, task), ['첫 답변']);
  });
});

test('test_tc_0755_accepted_answer_with_failed_device_write_is_restored_once_after_relaunch_from_the_fallback_record', async () => {
  await inRoot(async root => {
    const service = fakeService(), f = await launch(root, service);
    await request(f);
    const task = taskOf(f);
    failAppendOnce(f);
    // The primary record cannot be written once the server accepted; the fallback record can.
    service.onAccept = () => failWrites(f, key => key.startsWith('hypeproof.conversationCard.v1.'));
    await act(f, 'answer', { action: 'continue', text: '첫 답변' });
    assert.equal(view(f).error, ERROR_LINE);
    assert.deepEqual(bubbles(f), []);
    const again = await launch(root, service, f);
    await request(again);
    assert.deepEqual(bubbles(again, task), ['첫 답변'], 'one confirmed bubble after relaunch');
    assert.equal(view(again), null, 'a card the server already answered is never asked again');
    assert.equal(service.writes().length, 1);
    await request(again);
    assert.deepEqual(bubbles(again, task), ['첫 답변'], 'a second launch does not record it twice');
  });
});

test('test_tc_0756_lost_response_with_card_still_offered_keeps_the_card_value_and_error_after_relaunch', async () => {
  await inRoot(async root => {
    const service = fakeService(), f = await launch(root, service);
    await request(f);
    service.mode = 'lost';
    await act(f, 'answer', { action: 'continue', text: '첫 답변' });
    assert.equal(view(f).error, ERROR_LINE);
    const again = await launch(root, service, f);
    await request(again);
    assert.equal(view(again).card.key, CARD.key, 'the card is offered, so the answer was not taken');
    assert.equal(view(again).value.text, '첫 답변');
    assert.equal(view(again).error, ERROR_LINE);
    assert.deepEqual(bubbles(again), []);
  });
});
test('test_tc_0756_lost_response_with_card_no_longer_offered_drops_the_value_and_shows_nothing', async () => {
  await inRoot(async root => {
    const service = fakeService(), f = await launch(root, service);
    await request(f);
    service.mode = 'lost';
    await act(f, 'answer', { action: 'continue', text: '첫 답변' });
    service.card = null;
    const again = await launch(root, service, f);
    await request(again);
    assert.equal(view(again), null, 'no card');
    assert.deepEqual(bubbles(again), [], 'no bubble: the outcome is unknown');
    await request(again);
    assert.equal(view(again), null);
  });
});
for (const offered of [true, false]) {
  test(`test_tc_0756_both_records_failed_after_acceptance_${offered ? 'card_offered_shows_card_without_bubble' : 'card_gone_shows_nothing'}`, async () => {
    await inRoot(async root => {
      const service = fakeService(), f = await launch(root, service);
      await request(f);
      failAppendOnce(f);
      service.onAccept = () => failWrites(f, key => key.startsWith('hypeproof.conversationCard'));
      await act(f, 'answer', { action: 'continue', text: '첫 답변' });
      assert.equal(view(f).error, ERROR_LINE);
      service.card = offered ? CARD : null;
      const again = await launch(root, service, f);
      await request(again);
      assert.deepEqual(bubbles(again), [], 'a confirmed bubble only shows an answer the client saw accepted and recorded');
      if (offered) {
        assert.equal(view(again).card.key, CARD.key);
        assert.equal(view(again).error, ERROR_LINE);
        assert.equal(view(again).value.text, '첫 답변', 'the value that survived');
      } else assert.equal(view(again), null);
    });
  });
}

// TC-0810
test('test_tc_0757_save_pending_while_switching_conversation_finishes_in_the_original_conversation', async () => {
  await inRoot(async root => {
    const service = fakeService(), f = await launch(root, service);
    await request(f);
    const original = taskOf(f);
    let release; service.gate = new Promise(resolve => { release = resolve; });
    const saving = act(f, 'answer', { action: 'continue', text: '첫 답변' });
    const other = await newTask(f);
    assert.equal(other, original);
    const second = taskOf(f);
    assert.notEqual(second, original);
    await request(f);
    assert.equal(view(f), null, 'the second conversation does not show the card that is being saved in the first');
    release(); await saving;
    assert.deepEqual(bubbles(f, original), ['첫 답변'], 'the bubble is in the conversation the card was in');
    assert.deepEqual(bubbles(f, second), [], 'never in the other conversation');
    assert.equal(view(f), null);
    await open(f, original);
    assert.equal(view(f), null);
    assert.deepEqual(bubbles(f, original), ['첫 답변']);
  });
});
test('test_tc_0757_failed_save_while_switching_waits_with_card_and_error_in_the_original_conversation', async () => {
  await inRoot(async root => {
    const service = fakeService(), f = await launch(root, service);
    await request(f);
    const original = taskOf(f);
    service.mode = 'offline';
    let release; service.gate = new Promise(resolve => { release = resolve; });
    const saving = act(f, 'answer', { action: 'continue', text: '첫 답변' });
    await newTask(f);
    const second = taskOf(f);
    release(); await saving;
    await request(f);
    assert.equal(view(f), null, 'no error line in the other conversation');
    assert.deepEqual(bubbles(f, second), []);
    await open(f, original);
    assert.equal(view(f).card.key, CARD.key);
    assert.equal(view(f).error, ERROR_LINE);
    assert.equal(view(f).value.text, '첫 답변');
    assert.deepEqual(bubbles(f, original), []);
  });
});
test('test_tc_0757_value_edited_after_a_failed_save_comes_back_as_the_last_value_tried_with_the_error_and_no_bubble', async () => {
  await inRoot(async root => {
    const service = fakeService(), f = await launch(root, service);
    await request(f);
    const original = taskOf(f);
    service.mode = 'offline';
    await act(f, 'answer', { action: 'continue', text: '첫 답변' });
    // The person edits to 수정 답변 in the card, then leaves without 다시 시도: the host never saw that edit.
    await newTask(f);
    await request(f);
    assert.equal(view(f), null);
    await open(f, original);
    assert.equal(view(f).value.text, '첫 답변', 'the last value tried');
    assert.equal(view(f).error, ERROR_LINE);
    assert.deepEqual(bubbles(f, original), []);
    assert.equal(service.writes().length, 1, 'nothing is sent on its own');
  });
});

// TC-0807
test('server refusal and network failure survive relaunch with the last attempted value', async () => {
  for (const mode of ['refuse', 'offline']) await inRoot(async root => {
    const service = fakeService(), f = await launch(root, service);
    await request(f);
    service.mode = mode;
    await act(f, 'answer', { action: 'continue', text: '첫 답변' });
    const again = await launch(root, service, f);
    service.mode = 'ok';
    await request(again);
    assert.equal(view(again).value.text, '첫 답변');
    assert.equal(view(again).error, ERROR_LINE);
    assert.deepEqual(bubbles(again), []);
    await act(again, 'answer', { action: 'continue', text: '수정 답변' });
    assert.deepEqual(bubbles(again), ['수정 답변']);
  });
});

// TC-0809
test('unknown outcome after relaunch follows whether the server still offers the card', async () => {
  for (const offered of [true, false]) await inRoot(async root => {
    const service = fakeService(), f = await launch(root, service);
    await request(f);
    service.mode = 'lost';
    await act(f, 'answer', { action: 'continue', text: '첫 답변' });
    service.card = offered ? CARD : null;
    const again = await launch(root, service, f);
    await request(again);
    assert.deepEqual(bubbles(again), []);
    if (offered) {
      assert.equal(view(again).value.text, '첫 답변');
      assert.equal(view(again).error, ERROR_LINE);
    } else assert.equal(view(again), null);
  });
});

test('skip pending during a switch is saved only to the original conversation', async () => {
  await inRoot(async root => {
    const service = fakeService(), f = await launch(root, service);
    await request(f);
    const original = taskOf(f);
    let release; service.gate = new Promise(resolve => { release = resolve; });
    const saving = act(f, 'skip');
    await newTask(f);
    const other = taskOf(f);
    release(); await saving;
    assert.deepEqual(bubbles(f, original), ['나중에']);
    assert.deepEqual(bubbles(f, other), []);
    await open(f, original);
    assert.equal(view(f), null);
  });
});
