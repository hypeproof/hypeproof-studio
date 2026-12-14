// A stand-in for the Service on 127.0.0.1, for mas-sandbox-smoke.mjs: one free seat, and an "AI"
// that always answers with a whole page. It lets the packaged store app run its free start up to a
// saved page without a production seat or an AI cost. It is no evidence about the real Service.
// extensions/hypeproof-chat/test/mas-stand-in-service.smoke.mjs runs the app's own client against
// it, so a change of the app's requests shows in a PR and not first at a store upload.
import http from 'node:http';

const HOUR = 3600e3;
const TOKEN = 'stand-in-seat-token-000000000000000000';
export const pageTitle = answer => `STAND-IN PAGE ${answer}`;

// The fields of a free seat's profile that the store app reads.
const PROFILE = {
  activity_id: '5a'.repeat(32), activity_kind: 'trial', profile_id: 'studio-open-trial', display_name: 'Studio · 내 삶에 AI 더하기', language: 'ko',
  series_index: 1, series_total: 1, minor_cohort: false, coach_runtime: 'agent-sdk',
  model_selection: {revision: 'hps-model-selection/1', runtime: 'agent-sdk', provider: 'anthropic', default: 'claude-haiku-5-5', source: 'profile',
    choices: [{alias: 'claude-haiku-5-5', id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', effort: {default: 'medium', allowed: ['low', 'medium']}}]},
  module: {version: 'stand-in', source: 'compiled', fallback: null},
  welcome: {greeting_md: '지금 해결하거나 더 낫게 만들고 싶은 일이 있나요?', example_prompts: []},
  ux: {coach: {naming_mode: 'fixed', fallback_name: '코치', naming_prompt_md: '', personality_prompt_md: '', revisit_on_entry: false},
    suggestions: {initial: [], follow_up: []}, retry_button: {enabled: true, show_counter: false},
    hints: {short_input: {enabled: false, min_chars: 1, message_md: ''}, roll_input_button: {enabled: false, label: '', probe_md: ''}}},
  publishing: {enabled: false, strategy: 'local_only'}, analytics: {upload_session_logs: false}, preview: {type: 'live_server', auto_start: false},
  workspace_root: '~/HypeProofTrial', workspace_start: 'empty', input: {page_context: true, image_paste: true},
  tools: {web_search: true}, sdk_tools: {read: true, write: true, browser: true, subagents: false, shell: true},
};

/** Starts it. `seen` counts the claims and lists the edition each chat request named. */
export async function standInService(port = 0) {
  const seen = {claims: 0, chats: []};
  const server = http.createServer((request, response) => {
    request.resume().on('end', () => {
      const route = `${request.method} ${request.url.split('?')[0]}`, resets = Date.now() + 8 * HOUR;
      const json = (status, value) => { response.writeHead(status, {'content-type': 'application/json'}); response.end(JSON.stringify(value)); };
      const missing = () => json(404, {error: {type: 'not_found', message: 'not found'}});
      if (route === 'GET /v1/health') return json(200, {ok: true}); // without it Studio shows its "server trouble" line
      if (route === 'GET /v1/trial/offer') return json(200, {entry: 'open', duration_hours: 24, unit: 'turn', bound: 'cost', claim: '/v1/free/claim',
        min_app_version: '2026.1020.2', available: true, refills: 'daily_kst_midnight'});
      if (route === 'POST /v1/free/claim') { seen.claims++; return json(200, {outcome: 'granted', code: TOKEN, profile: PROFILE.profile_id, expires_at: resets, refills_at: resets}); }
      if (request.headers.authorization !== `Bearer ${TOKEN}`) return missing();
      if (route === 'GET /v1/activity') return json(200, {activity_id: PROFILE.activity_id});
      if (route === 'GET /v1/access') return json(200, {schema: 'hps-access-view/1', configured: false, as_of: new Date().toISOString(), choices: []});
      if (route === 'GET /v1/profile') return json(200, {...PROFILE, trial: {state: 'active', ends_at: new Date(resets).toISOString(), request_limit: 10,
        requests_used: seen.chats.length, bound: 'cost', refills_at: resets}});
      if (route !== 'POST /v1/chat/completions') return missing();
      seen.chats.push(request.headers['x-hps-distribution'] ?? null);
      const title = pageTitle(seen.chats.length);
      const look = 'body{margin:0;font:18px/1.7 -apple-system,sans-serif;color:#1c2a21;background:#f6f4ec}main{max-width:720px;margin:0 auto;padding:72px 32px}h1{font-size:44px;line-height:1.25;margin:0 0 16px}.lead{font-size:21px;color:#46594c}section{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin:40px 0}article{background:#fff;border-radius:16px;padding:22px}h2{font-size:19px;margin:0 0 6px}a{display:inline-block;background:#1f5c3a;color:#fff;border-radius:999px;padding:12px 26px;text-decoration:none}';
      const body = '<main><h1>안녕하세요,<br>동네 빵집을 준비하고 있어요</h1><p class="lead">매일 아침 굽는 작은 빵집. 내년 봄, 골목 안쪽에서 문을 엽니다.</p><section><article><h2>천천히 굽는 빵</h2>하루 전에 반죽하고 아침에 구워요.</article><article><h2>골목 손님 먼저</h2>예약하면 따로 챙겨 둘게요.</article><article><h2>남기지 않는 가게</h2>그날 굽는 양을 미리 알려요.</article><article><h2>준비 일기</h2>가게를 여는 과정을 적어요.</article></section><a href="#mail">소식 받기</a></main>';
      const answer0 = `소개 홈페이지 첫 화면을 만들었어요. 지금은 준비 중인 가게라는 점이 먼저 보이게 했어요.\n\n\`\`\`html\n<!doctype html>\n<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>동네 빵집 준비 일기</title><style>${look}</style></head><!-- ${title} --><body>${body}</body></html>\n\`\`\`\n\n바꾸고 싶은 문장이 있으면 그대로 적어 주세요. 예를 들어 여는 날짜나 가게 이름부터 정해 볼까요?\n`;
      const answer = answer0 ?? `페이지를 만들었어요.\n\n\`\`\`html\n<!doctype html>\n<html lang="ko"><head><meta charset="utf-8"><title>${title}</title></head><body><h1>${title}</h1></body></html>\n\`\`\`\n`;
      const chunk = (delta, finish_reason = null) => response.write(`data: ${JSON.stringify({id: 'stand-in', object: 'chat.completion.chunk', model: 'claude-haiku-5-5', choices: [{index: 0, delta, finish_reason}]})}\n\n`);
      response.writeHead(200, {'content-type': 'text/event-stream'});
      for (const content of answer.match(/[\s\S]{1,60}/g)) chunk({content});
      chunk({}, 'stop');
      setTimeout(() => response.end('data: [DONE]\n\n'), 6000);
    });
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
  return {seen, url: `http://127.0.0.1:${server.address().port}/v1`, close: () => { server.closeAllConnections(); server.close(); }};
}
