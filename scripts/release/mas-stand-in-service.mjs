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
  activity_id: '5a'.repeat(32), activity_kind: 'trial', profile_id: 'studio-open-trial', display_name: 'Studio', language: 'ko',
  series_index: 1, series_total: 1, minor_cohort: false, coach_runtime: 'agent-sdk',
  model_selection: {revision: 'hps-model-selection/1', runtime: 'agent-sdk', provider: 'anthropic', default: 'claude-haiku-5-5', source: 'profile',
    choices: [{alias: 'claude-haiku-5-5', id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', effort: {default: 'medium', allowed: ['low', 'medium']}}]},
  module: {version: 'stand-in', source: 'compiled', fallback: null},
  welcome: {greeting_md: 'Stand-in Service', example_prompts: []},
  ux: {coach: {naming_mode: 'fixed', fallback_name: '코치', naming_prompt_md: '', personality_prompt_md: '', revisit_on_entry: false},
    suggestions: {initial: [], follow_up: []}, retry_button: {enabled: true, show_counter: false},
    hints: {short_input: {enabled: false, min_chars: 1, message_md: ''}, roll_input_button: {enabled: false, label: '', probe_md: ''}}},
  publishing: {enabled: false, strategy: 'local_only'}, analytics: {upload_session_logs: false}, preview: {type: 'live_server', auto_start: false},
  workspace_root: '~/HypeProofTrial', workspace_start: 'empty', input: {page_context: true, image_paste: true},
  tools: {web_search: true}, sdk_tools: {read: true, write: true, browser: true, subagents: false, shell: true},
};

/** Starts it. `seen` keeps the time of each claim, and the time and the named edition of each chat request. */
export async function standInService(port = 0) {
  const seen = {claims: [], chats: []};
  const server = http.createServer((request, response) => {
    request.resume().on('end', () => {
      const route = `${request.method} ${request.url.split('?')[0]}`, resets = Date.now() + 8 * HOUR;
      const json = (status, value) => { response.writeHead(status, {'content-type': 'application/json'}); response.end(JSON.stringify(value)); };
      const missing = () => json(404, {error: {type: 'not_found', message: 'not found'}});
      if (route === 'GET /v1/health') return json(200, {ok: true}); // without it Studio shows its "server trouble" line
      if (route === 'GET /v1/trial/offer') return json(200, {entry: 'open', duration_hours: 24, unit: 'turn', bound: 'cost', claim: '/v1/free/claim',
        min_app_version: '2026.1020.2', available: true, refills: 'daily_kst_midnight'});
      if (route === 'POST /v1/free/claim') { seen.claims.push(Date.now()); return json(200, {outcome: 'granted', code: TOKEN, profile: PROFILE.profile_id, expires_at: resets, refills_at: resets}); }
      if (request.headers.authorization !== `Bearer ${TOKEN}`) return missing();
      if (route === 'GET /v1/activity') return json(200, {activity_id: PROFILE.activity_id});
      if (route === 'GET /v1/access') return json(200, {schema: 'hps-access-view/1', configured: false, as_of: new Date().toISOString(), choices: []});
      if (route === 'GET /v1/profile') return json(200, {...PROFILE, trial: {state: 'active', ends_at: new Date(resets).toISOString(), request_limit: 10,
        requests_used: seen.chats.length, bound: 'cost', refills_at: resets}});
      if (route !== 'POST /v1/chat/completions') return missing();
      seen.chats.push({at: Date.now(), edition: request.headers['x-hps-distribution'] ?? null});
      const title = pageTitle(seen.chats.length);
      const answer = `페이지를 만들었어요.\n\n\`\`\`html\n<!doctype html>\n<html lang="ko"><head><meta charset="utf-8"><title>${title}</title></head><body><h1>${title}</h1></body></html>\n\`\`\`\n`;
      const chunk = (delta, finish_reason = null) => response.write(`data: ${JSON.stringify({id: 'stand-in', object: 'chat.completion.chunk', model: 'claude-haiku-5-5', choices: [{index: 0, delta, finish_reason}]})}\n\n`);
      response.writeHead(200, {'content-type': 'text/event-stream'});
      for (const content of answer.match(/[\s\S]{1,60}/g)) chunk({content});
      chunk({}, 'stop');
      response.end('data: [DONE]\n\n');
    });
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
  return {seen, url: `http://127.0.0.1:${server.address().port}/v1`, close: () => { server.closeAllConnections(); server.close(); }};
}
