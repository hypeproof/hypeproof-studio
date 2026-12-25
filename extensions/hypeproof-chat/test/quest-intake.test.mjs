// REQ-QUEST-* (#4283) — a stated work intent gets at most N key questions, then a "퀘스트 생성하기" offer; the
// click's one structured answer becomes an ordered quest whose steps only the learner completes.
//   node --experimental-strip-types --test test/quest-intake.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { QuestIntakeSession, questIntakePolicy, parseGoalSummary, questFromModel, questGenerationPrompt, questChoicesAllowed } from '../src/questIntake.ts';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTaskHarness } from './task-workspace-harness.mjs';
import { renderQuestHtml, LEARNER_QUEST_COPY } from '../src/automationQuest.ts';

let ids = 0;
const session = () => new QuestIntakeSession({ newId: () => `offer-${++ids}` });
const seat = (over = {}) => ({ eligible: true, firstTurn: false, fresh: true, maxQuestions: 2, ...over });
const QUESTION = '어떤 메일을 주로 보내시나요?\n아래에서 골라 주세요.\n1. 서류 제출 요청\n2. 일정 안내\n3. 미응답자 재안내';
const SUMMARY = '좋아요. 정리해 볼게요.\n\n**목표 정리:** 명단의 사람마다 서류 제출 요청 메일을 정중하게 보내기';
const STEPS = JSON.stringify({ title: '서류 요청 메일 자동화', steps: [
  { title: '업무 정리', description: '보낼 메일의 목적과 받는 사람을 정해요.' },
  { title: 'Google 연결', description: '내 계정으로 메일을 보낼 준비를 해요.' },
  { title: '명단 연결', description: '시트의 이름과 마감일을 불러와요.' },
  { title: '미리보기·수정', description: '세 명에게 갈 메일을 보고 고쳐요.' },
  { title: '저장·완료', description: '다음에도 쓰도록 저장해요.' },
] });

test('policy: absent means two questions; explicit false turns it off; the cap is clamped', () => {
  assert.deepEqual(questIntakePolicy(null), { enabled: true, maxQuestions: 2 });
  assert.deepEqual(questIntakePolicy({ ux: {} }), { enabled: true, maxQuestions: 2 });
  assert.deepEqual(questIntakePolicy({ ux: { quest_intake: { enabled: false } } }), { enabled: false, maxQuestions: 2 });
  assert.equal(questIntakePolicy({ ux: { quest_intake: { max_questions: 1 } } }).maxQuestions, 1);
  assert.equal(questIntakePolicy({ ux: { quest_intake: { max_questions: 9 } } }).maxQuestions, 3);
  assert.equal(questIntakePolicy({ ux: { quest_intake: { max_questions: -1 } } }).maxQuestions, 0);
});

test('two questions, then the host forces the offer even when the coach keeps asking', () => {
  const s = session();
  const first = s.beginTurn('t', '매번 비슷한 메일을 보내는데, 좀 편하게 할 수 있을까?', seat({ firstTurn: true }));
  assert.match(first, /2개까지, 지금 2개 남음/);
  assert.equal(s.afterReply('t', QUESTION), false);
  assert.match(s.beginTurn('t', '서류 제출 요청', seat()), /지금 1개 남음/);
  assert.equal(s.afterReply('t', QUESTION), false);
  assert.equal(s.viewFor('t').phase, 'clarifying');
  // The third coach turn is told to stop asking; if it asks anyway, the offer still appears.
  assert.match(s.beginTurn('t', '정중하고 짧게', seat()), /질문은 여기까지/);
  assert.equal(s.afterReply('t', QUESTION), true);
  const view = s.viewFor('t');
  assert.equal(view.phase, 'offered');
  assert.match(view.summary, /메일을 보내는데.*서류 제출 요청.*정중하고 짧게/);
});

test('a clear intent may get fewer questions: a summary line offers at once', () => {
  const s = session();
  s.beginTurn('t', '명단 사람들에게 서류 제출 요청 메일을 정중하게 보내고 싶어', seat({ firstTurn: true }));
  assert.equal(s.afterReply('t', SUMMARY), true);
  assert.deepEqual({ phase: s.viewFor('t').phase, summary: s.viewFor('t').summary }, { phase: 'offered', summary: '명단의 사람마다 서류 제출 요청 메일을 정중하게 보내기' });
});

test('a one-off request that is answered directly leaves the task alone', () => {
  const s = session();
  s.beginTurn('t', '오늘 날짜 알려 줘', seat({ firstTurn: true }));
  assert.equal(s.afterReply('t', '오늘은 2026년 11월 16일이에요.'), false);
  assert.equal(s.viewFor('t').phase, null);
  assert.equal(s.beginTurn('t', '고마워', seat()), null);
});

test('a coach that stops asking and simply answers ends the flow without an offer', () => {
  const s = session();
  s.beginTurn('t', '이 파일 요약해 줘', seat({ firstTurn: true }));
  s.afterReply('t', '어떤 파일인가요?');
  s.beginTurn('t', 'report.pdf', seat());
  assert.equal(s.afterReply('t', '요약했어요. 핵심은 세 가지예요.'), false);
  assert.equal(s.viewFor('t').phase, null);
});

test('only a fresh first turn on an eligible seat starts; retries record no answer', () => {
  const s = session();
  assert.equal(s.beginTurn('t', '메일 자동화', seat({ eligible: false, firstTurn: true })), null);
  assert.equal(s.beginTurn('t', '메일 자동화', seat({ firstTurn: false })), null);
  assert.equal(s.beginTurn(null, '메일 자동화', seat({ firstTurn: true })), null);
  s.beginTurn('t', '메일 자동화', seat({ firstTurn: true }));
  s.afterReply('t', QUESTION);
  s.beginTurn('t', '서류 제출 요청', seat({ fresh: false }));
  s.afterReply('t', SUMMARY);
  assert.match(s.startGeneration('t', s.viewFor('t').offerId), /처음 요청: 메일 자동화$/);
});

test('max_questions 0 offers on the first reply, even when the coach asks', () => {
  const s = session();
  assert.match(s.beginTurn('t', '보고서 정리 자동화', seat({ firstTurn: true, maxQuestions: 0 })), /질문은 여기까지/);
  assert.equal(s.afterReply('t', QUESTION), true, 'a question beyond the cap still ends in the offer');
  assert.equal(s.viewFor('t').phase, 'offered');
});

test('max_questions 0 still leaves an ordinary first request alone', () => {
  const s = session();
  s.beginTurn('t', '오늘 날짜 알려 줘', seat({ firstTurn: true, maxQuestions: 0 }));
  assert.equal(s.afterReply('t', '오늘은 2026년 11월 16일이에요.'), false);
  assert.equal(s.viewFor('t').phase, null);
});

test('the click makes one prompt, a stale or repeated click makes none, and the quest starts on step 1', () => {
  const s = session();
  s.beginTurn('t', '메일 자동화', seat({ firstTurn: true }));
  s.afterReply('t', SUMMARY);
  const { offerId } = s.viewFor('t');
  assert.equal(s.startGeneration('t', 'stale'), null);
  const prompt = s.startGeneration('t', offerId);
  assert.match(prompt, /JSON 객체 하나만/);
  assert.match(prompt, /목표: 명단의 사람마다/);
  assert.equal(s.startGeneration('t', offerId), null, 'a second click while generating sends nothing');
  const made = s.finishGeneration('t', offerId, STEPS);
  assert.equal(made.first, '업무 정리');
  const view = s.viewFor('t');
  assert.equal(view.phase, 'quest');
  assert.deepEqual(view.quest.steps.map(step => [step.id, step.status]), [['step-1', 'current'], ['step-2', 'pending'], ['step-3', 'pending'], ['step-4', 'pending'], ['step-5', 'pending']]);
  assert.match(s.beginTurn('t', '시작할게요', seat()), /0\/5 완료 · 지금 단계 1\. 업무 정리/);
});

test('an unusable answer brings the offer back with a retry line', () => {
  const s = session();
  s.beginTurn('t', '메일 자동화', seat({ firstTurn: true }));
  s.afterReply('t', SUMMARY);
  const { offerId } = s.viewFor('t');
  s.startGeneration('t', offerId);
  assert.equal(s.finishGeneration('t', offerId, '죄송해요, 만들 수 없어요.'), null);
  assert.deepEqual([s.viewFor('t').phase, s.viewFor('t').error], ['offered', '퀘스트를 만들지 못했어요. 다시 눌러 주세요.']);
  assert.ok(s.startGeneration('t', offerId), 'the same offer can be clicked again');
});

test('only the learner check completes a step, in order; ids stay stable', () => {
  const s = session();
  s.beginTurn('t', '메일 자동화', seat({ firstTurn: true }));
  s.afterReply('t', SUMMARY);
  const { offerId } = s.viewFor('t');
  s.startGeneration('t', offerId);
  s.finishGeneration('t', offerId, STEPS);
  assert.equal(s.completeStep('t', 'step-2'), null, 'a pending step cannot be checked');
  const quest = s.completeStep('t', 'step-1');
  assert.deepEqual(quest.nodes.slice(0, 2).map(node => node.status), ['succeeded', 'current']);
  assert.equal(s.completeStep('t', 'step-1'), null, 'a completed step stays completed');
  assert.deepEqual(s.viewFor('t').quest.steps.map(step => step.id), ['step-1', 'step-2', 'step-3', 'step-4', 'step-5']);
  // The coach is told the learner completes steps; the reply never changes them.
  s.beginTurn('t', '다 했어요', seat());
  assert.equal(s.afterReply('t', '좋아요! 2단계도 완료로 표시할게요.'), false);
  assert.equal(s.viewFor('t').quest.steps[1].status, 'current');
});

test('dismiss ends the flow; the state survives a reload except an in-flight click', () => {
  let saved;
  const s = new QuestIntakeSession({ newId: () => 'o1', onChange: snapshot => { saved = JSON.parse(JSON.stringify(snapshot)); } });
  s.beginTurn('t', '메일 자동화', seat({ firstTurn: true }));
  s.afterReply('t', SUMMARY);
  s.startGeneration('t', 'o1');
  const reloaded = new QuestIntakeSession({ newId: () => 'o2', restore: saved });
  assert.equal(reloaded.viewFor('t').phase, 'offered');
  assert.equal(reloaded.dismiss('t', 'o1'), true);
  assert.equal(reloaded.viewFor('t').phase, null);
});

test('model text is cleaned instead of failing; nothing usable means no quest', () => {
  const quest = questFromModel('```json\n{"title":"보고서 <정리>","steps":[{"title":"자료 모으기 https://x.example","description":"me@example.com 에게 물어요"},{"title":"","description":"빈 제목"},{"title":"초안 쓰기"}]}\n```', '대체 제목');
  assert.deepEqual(quest.nodes.map(node => [node.id, node.label, node.dependsOn]), [['step-1', '자료 모으기', []], ['step-2', '초안 쓰기', ['step-1']]]);
  assert.equal(quest.title, '보고서 정리');
  assert.equal(questFromModel('{"steps":[]}', 'x'), null);
  assert.equal(questFromModel('not json', 'x'), null);
  assert.equal(questFromModel(JSON.stringify({ steps: Array.from({ length: 20 }, (_, i) => ({ title: `단계 ${i + 1}` })) }), 'x').nodes.length, 12);
});

test('goal summary line: bold or plain, the last one wins', () => {
  assert.equal(parseGoalSummary('목표 정리: 주간 보고서 초안을 자동으로 만들기'), '주간 보고서 초안을 자동으로 만들기');
  assert.equal(parseGoalSummary('**목표 정리**: A\n\n**목표 정리:** B'), 'B');
  assert.equal(parseGoalSummary('목표를 정리하면 좋겠어요.'), null);
  assert.ok(questGenerationPrompt({ summary: 's', intent: 'i', answers: [] }).length < 700, 'the structured call stays small');
});

test('the quest canvas uses quest copy, not the automation wording', () => {
  const s = session();
  s.beginTurn('t', '메일 자동화', seat({ firstTurn: true }));
  s.afterReply('t', SUMMARY);
  const { offerId } = s.viewFor('t');
  s.startGeneration('t', offerId);
  const { quest } = s.finishGeneration('t', offerId, STEPS);
  const html = renderQuestHtml(quest, LEARNER_QUEST_COPY);
  assert.match(html, /<div class="eyebrow">QUEST<\/div>/);
  assert.match(html, /data-node-id="step-1"[^>]*aria-current="step"/);
  assert.doesNotMatch(html, /AUTOMATION WORKFLOW/);
  assert.match(renderQuestHtml(quest), /AUTOMATION WORKFLOW/, 'existing callers keep their copy');
});

test('a retry gives back the question its reply counted; an edit replaces the latest answer', () => {
  const s = session();
  s.beginTurn('t', '메일 자동화', seat({ firstTurn: true }));
  s.afterReply('t', QUESTION);
  // "다시 받기" of question 1: still two questions in total.
  assert.match(s.beginTurn('t', '메일 자동화', seat({ fresh: false })), /지금 2개 남음/);
  s.afterReply('t', QUESTION);
  assert.match(s.beginTurn('t', '일정 안내', seat()), /지금 1개 남음/);
  s.afterReply('t', QUESTION);
  // The learner edits that answer: the question is given back and the edited words replace the old ones.
  assert.match(s.beginTurn('t', '서류 제출 요청', seat({ fresh: false, edited: true })), /지금 1개 남음/);
  s.afterReply('t', SUMMARY);
  const prompt = s.startGeneration('t', s.viewFor('t').offerId);
  assert.match(prompt, /- 서류 제출 요청/);
  assert.doesNotMatch(prompt, /일정 안내/);
});

test('the numbered-answer UI is not drawn while the offer waits or the quest is being made', () => {
  assert.equal(questChoicesAllowed({ phase: 'offered' }), false);
  assert.equal(questChoicesAllowed({ phase: 'generating' }), false);
  assert.equal(questChoicesAllowed({ phase: 'clarifying' }), true);
  assert.equal(questChoicesAllowed({ phase: 'quest' }), true);
  assert.equal(questChoicesAllowed({ phase: null }), true);
});

test('a bare scheme without slashes is cleaned instead of failing the quest', () => {
  const quest = questFromModel(JSON.stringify({ steps: [{ title: '자료 모으기 https:example', description: 'mailto:x 참고' }, { title: '초안' }] }), 'x');
  assert.deepEqual(quest.nodes.map(node => node.label), ['자료 모으기', '초안']);
});

test('a retry of a stopped answer turn gives back nothing: the cap holds', () => {
  const s = session();
  s.beginTurn('t', '메일 자동화', seat({ firstTurn: true }));
  s.afterReply('t', QUESTION); // question 1 counted
  s.beginTurn('t', '서류 제출 요청', seat()); // its answer; the reply is stopped, so afterReply never runs
  assert.match(s.beginTurn('t', '서류 제출 요청', seat({ fresh: false })), /지금 1개 남음/);
  s.afterReply('t', QUESTION); // question 2
  assert.match(s.beginTurn('t', '정중하게', seat()), /질문은 여기까지/);
  assert.equal(s.afterReply('t', QUESTION), true, 'a third question still ends in the offer');
});

// ---- The real click: the provider's own message handler, profile and routing. Only the Service is a stand-in. ----

/** One finished `/v1/messages` answer as the Service sends it. */
const message = (over = {}) => ({ id: 'msg_synthetic', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', stop_reason: 'end_turn', stop_sequence: null,
  usage: { input_tokens: 600, output_tokens: 400 }, content: [{ type: 'thinking', thinking: 'x', signature: 's' }, { type: 'text', text: STEPS }], ...over });
const PASS = { request_limit: 200, requests_used: 3, expires_at: Date.UTC(2027, 0, 31) };

/** Presses "퀘스트 생성하기" on a seat. The stand-in Service refuses native grants on the chat route, as the real one does. */
async function click(profile, { answer = message(), nativeGrant = false, distribution = 'direct', consent = true } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'quest-click-'));
  const calls = [], realFetch = globalThis.fetch;
  try {
    // The harness hands its bundle the fetch of this moment, so the stand-in goes in first.
    globalThis.fetch = async (url, init) => {
      const path = new URL(url).pathname, body = JSON.parse(init.body);
      calls.push({ path, body });
      const send = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'x-hps-model': 'claude-haiku-5-5' } });
      if (path === '/v1/chat/completions') return nativeGrant ? send({ error: { code: 'trial_requires_sdk' } }, 409)
        : send({ choices: [{ message: { content: STEPS }, finish_reason: 'stop' }] });
      return body.max_tokens ? send(answer) : send({ error: { type: 'invalid_request_error' } }, 400);
    };
    const f = await createTaskHarness(root);
    f.internals.configureDistribution(distribution);
    f.internals.configureAiConsent({ stored: () => consent ? f.internals.AI_CONSENT_VERSION : undefined, ask: async () => false, save: async () => {} });
    const task = f.store.getView().activeTaskId;
    const seatProfile = { profile_id: 'synthetic', activity_id: 'synthetic', game: { template_tier: 'website' }, ...profile };
    f.activity.kind = profile.activity_kind;
    // A class seat gets no task list, and with it no quest: the provider's own rule decides that here too.
    if (profile.activity_kind === 'classroom') await f.h.prepareTaskWorkspace(false);
    Object.assign(f.h, { cachedProfile: seatProfile, _instructorMode: { isInstructor: false }, preview: { showAutomation: async () => {} },
      ensureProfile: async () => seatProfile, folderAiRefusal: async () => null, proxyUrl: () => 'https://api.test/v1' });
    f.h.context.secrets.get = async () => 'synthetic-token';
    const intake = f.h.questIntake;
    intake.beginTurn(task, '환자에게 전화할 날을 놓치고 싶지 않아요', { eligible: true, firstTurn: true, fresh: true, maxQuestions: 2 });
    assert.equal(intake.afterReply(task, SUMMARY), true, 'the offer is on screen');
    await f.handle(f.scoped({ type: 'questIntakeCreate', offerId: intake.viewFor(task).offerId }));
    const states = f.posts.filter(m => m.type === 'questIntakeState');
    return { calls, view: intake.viewFor(task), steps: intake.questFor(task)?.nodes.length ?? 0, started: states.some(m => m.view.start) };
  } finally { globalThis.fetch = realFetch; await rm(root, { recursive: true, force: true }); }
}

test('the click makes a plan on every seat, each on the route the Service serves it on', async () => {
  for (const [name, profile, path, opts] of [
    ['invitation', { activity_kind: 'personal', pass: { ...PASS, grant: 'invite' } }, '/v1/messages', { nativeGrant: true }],
    ['paid pass', { activity_kind: 'personal', pass: PASS }, '/v1/messages', { nativeGrant: true }],
    ['trial', { activity_kind: 'trial', trial: { state: 'active', ends_at: null, request_limit: 20, requests_used: 1 } }, '/v1/messages', { nativeGrant: true }],
    ['personal account', { activity_kind: 'personal' }, '/v1/chat/completions'],
    ['Mac App Store free seat', { activity_kind: 'trial' }, '/v1/chat/completions', { distribution: 'mas' }],
  ]) {
    const r = await click(profile, opts);
    assert.deepEqual(r.calls.map(c => c.path), [path], `${name}: one call, on its route`);
    assert.deepEqual(['model' in r.calls[0].body, r.calls[0].body.stream], [false, false], `${name}: no model id, not streaming`);
    assert.deepEqual([r.view.phase, r.steps, r.started], ['quest', 5, true], name);
  }
  const unasked = await click({ activity_kind: 'trial' }, { distribution: 'mas', consent: false });
  assert.deepEqual([unasked.calls.length, unasked.view.phase], [0, 'offered'], 'a store seat that has not agreed sends nothing');
  const classroom = await click({ activity_kind: 'classroom' });
  assert.deepEqual([classroom.calls.length, classroom.steps], [0, 0], 'a class seat has no quest, so a stray press costs nothing');
});

test('a refused, cut or empty answer never becomes a plan, even when its text parses', async () => {
  const invited = { activity_kind: 'personal', pass: { ...PASS, grant: 'invite' } };
  for (const [name, answer] of [
    ['refusal', message({ stop_reason: 'refusal' })],
    ['cut at the limit', message({ stop_reason: 'max_tokens' })],
    ['no reason given', message({ stop_reason: null })],
    ['no text', message({ content: [] })],
  ]) {
    const r = await click(invited, { answer, nativeGrant: true });
    assert.equal(r.calls.length, 1, `${name}: no second paid call`);
    assert.deepEqual([r.view.phase, r.steps, r.started], ['offered', 0, false], `${name}: the offer comes back, nothing starts`);
    assert.ok(r.view.error, `${name}: with its retry line`);
  }
});
