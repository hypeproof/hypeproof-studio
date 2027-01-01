// The invented class for the release walk (walk.sh): a class seat, a scripted "AI" and an instructor's
// class on 127.0.0.1. No real Service, no model, no mail, invented names only. It shows that the
// packaged app works from the code to a saved page; it is no evidence about the real Service.
//
//   node stand-in.mjs <port> <home folder inside the virtual Mac>
//
// A code that starts with "walk-child" is a child's seat, any other code an adult's.
import http from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const WORDS = { answer: 'ANSWER-FORTYTWO', page: 'PAGE-READY', title: 'FIRST-PAGE' };
export const FOLDER = 'HypeProofWalkClass';
export const COHORT = 'invented-class-1';
const MODEL = 'claude-haiku-5-5';
const sha = (text) => createHash('sha256').update(text).digest('hex');

const step = (id, title) => ({ id, title, instructions: `Invented step: ${title}`, hint: 'Invented hint', acceptance: 'Invented goal', help: { default: 'hint', allowed: ['hint', 'independent'] } });
const lesson = { schema: 'hps-session-design/1', title: 'Walk lesson', audience: 'invented', duration_minutes: 60, objective: 'Invented objective', prerequisites: '', starter: '',
  steps: [step('first', 'First step'), step('second', 'Second step')], assistant: { display_name: '코치' } };

const profile = (seat, child) => ({
  // A children's class has a lesson: its steps stand above the conversation, and a notice opens first.
  ...(child ? { lesson: { course_id: 'walk-lesson', version: 'walk-1', sha256: sha(JSON.stringify(lesson)), content: lesson } } : {}),
  activity_id: sha(seat), activity_kind: 'classroom', profile_id: 'walk-class', display_name: 'Walk class', language: 'ko',
  series_index: 1, series_total: 1, minor_cohort: child, coach_runtime: 'agent-sdk',
  model_selection: { revision: 'hps-model-selection/1', runtime: 'agent-sdk', provider: 'anthropic', default: MODEL, source: 'profile',
    choices: [{ alias: MODEL, id: MODEL, label: 'Claude Haiku 5.5', effort: { default: 'medium', allowed: ['low', 'medium'] } }] },
  module: { version: 'walk', source: 'compiled', fallback: null }, welcome: { greeting_md: 'Walk', example_prompts: [] },
  ux: { coach: { naming_mode: 'fixed', fallback_name: '코치', naming_prompt_md: '', personality_prompt_md: '', revisit_on_entry: false },
    suggestions: { initial: [], follow_up: [] }, retry_button: { enabled: true, show_counter: false },
    hints: { short_input: { enabled: false, min_chars: 1, message_md: '' }, roll_input_button: { enabled: false, label: '', probe_md: '' } } },
  publishing: { enabled: false, strategy: 'local_only' }, analytics: { upload_session_logs: false }, preview: { type: 'live_server', auto_start: true },
  browser: { mode: 'safe', allowlist: [] }, workspace_root: `~/${FOLDER}`, workspace_start: 'empty', input: { page_context: true, image_paste: true },
  tools: { web_search: false }, sdk_tools: { read: true, write: true, browser: true, subagents: false, shell: !child },
});

const event = (type, data) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
const message = (model, block, delta, stop) => [
  event('message_start', { message: { id: `msg_${randomUUID()}`, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 11, output_tokens: 0 } } }),
  event('content_block_start', { index: 0, content_block: block }), event('content_block_delta', { index: 0, delta }), event('content_block_stop', { index: 0 }),
  event('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 9 } }), event('message_stop', {}),
].join('');
const say = (model, text) => message(model, { type: 'text', text: '' }, { type: 'text_delta', text }, 'end_turn');
const use = (model, name, input) => message(model, { type: 'tool_use', id: `toolu_${randomUUID().replaceAll('-', '')}`, name, input: {} }, { type: 'input_json_delta', partial_json: JSON.stringify(input) }, 'tool_use');

/** What the scripted "AI" does with one request: MAKE-PAGE writes a page, RUN-CMD runs one command, all else gets one fixed answer. */
export function reply(body, home) {
  // Everything since the last answer: the app may add notes of its own after the person's words.
  const turn = body.messages.slice(body.messages.findLastIndex((m) => m.role === 'assistant') + 1);
  const parts = turn.flatMap((m) => (typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content));
  const results = parts.filter((part) => part.type === 'tool_result');
  const text = parts.filter((part) => part.type === 'text').map((part) => part.text).join('\n');
  const has = (name) => (body.tools ?? []).some((tool) => tool.name === name);
  if (results.length) return { stream: say(body.model, WORDS.page), results };
  // After a restart the app sends the earlier conversation along in the same turn: the last order counts.
  const order = [...text.matchAll(/MAKE-PAGE|RUN-CMD |SAY-HELLO/g)].at(-1)?.[0];
  if (order === 'MAKE-PAGE' && has('Write')) {
    return { stream: use(body.model, 'Write', { file_path: `${home}/${FOLDER}/index.html`, content: `<!doctype html><meta charset=utf-8><title>walk</title><h1>${WORDS.title}</h1>` }), results };
  }
  if (order === 'RUN-CMD ' && has('Bash')) {
    return { stream: use(body.model, 'Bash', { command: text.split('RUN-CMD ').pop().split('\n')[0].trim(), description: 'walk' }), results };
  }
  return { stream: say(body.model, WORDS.answer), results };
}

/** The instructor's side of one invented class, in memory. Returns [status, body]. */
export function instructorSide(onSession = () => {}) {
  const roster = ['invented-one', 'invented-two'];
  const contents = [], distributions = [];
  let session = null, freeze = null, batch = null, jobs = [], counter = 0;
  const id = (prefix) => `${prefix}-${++counter}`, ok = (value = {}) => [200, value], no = (status, reason) => [status, { error: reason, reason }];
  const seats = () => roster.map((user, i) => ({ seat_id: `seat-${i + 1}`, student_id: user, user_id: user, state: 'quiet', severity: 'ok', calls_in_window: 0, failures_in_window: 0, idle_ms: null }));
  const job = (j) => ({ id: j.id, student_id: j.user, state: j.state, revision: j.revision, draft_digest: j.state === 'queued' ? null : sha(j.id + j.revision) });
  const cohort = `/admin/cohorts/${COHORT}`, chalk = `/admin/chalk/cohorts/${COHORT}`;
  return function answer(method, path, body) {
    let match;
    switch (`${method} ${path}`) {
      case 'GET /admin/chalk/whoami': return ok({ ok: true, cohorts: [COHORT] });
      case 'GET /admin/chalk/instructor-brief': return ok({ id: 'brief', version: 1, text: 'Invented brief.' });
      case `GET ${chalk}/state`: return ok({ scope: { can_start_session: true, max_session_hours: 4, max_hours: 24 }, paused: false, roster_size: roster.length, profiles: [{ id: 'invented-track', display_name: 'Invented track' }], session, update_freeze: freeze });
      case `GET ${chalk}/courses`: return ok({ courses: [{ course_id: 'invented-course', title: 'Invented lesson', revision: 1, updated_at: '2026-12-29T00:00:00Z', independent: false, confirmed: true, version_count: 1 }] });
      case `GET ${chalk}/board`: return ok({ roster: { complete: true }, seats: seats(), session });
      case `POST ${cohort}/session`: session = { session_id: id('run'), ...body }; batch = null; jobs = []; onSession('open'); return ok({ ok: true, roster_size: roster.length });
      case `DELETE ${cohort}/session`: session = null; onSession('session_inactive'); return ok({ ok: true });
      case `PUT ${cohort}/update-freeze`: freeze = { from: body.from, until: body.until, ends_at: new Date(Date.parse(body.until) + 15 * 3600e3).toISOString() }; return ok({ ok: true });
      case `DELETE ${cohort}/update-freeze`: freeze = null; return ok({ ok: true });
    }
    const run = `${cohort}/classroom/runs/${session?.session_id}/`;
    if (!session || !path.startsWith(run)) return no(404, 'not_found');
    const route = `${method} ${path.slice(run.length)}`;
    if (route === 'GET status') return ok({ run: { ended: false, roster_revision: roster.length, flags: { ops_collect: true, ops_reports: true, ops_delivery: true } }, collection: { enabled: true, held: true }, distribution: { enabled: true, held: true }, seats: seats() });
    if (route === 'GET setting-options') return ok({ options: [] });
    if (route === 'GET contents') return ok({ contents: contents.map(({ body: _, ...rest }) => rest) });
    if (route === 'POST contents') { const item = { object_id: id('obj'), kind: body.kind, title: body.title, body: body.body, latest_revision: 1, retired: false }; contents.push(item); return ok({ object_id: item.object_id, revision: 1 }); }
    if ((match = /^POST contents\/([^/]+)\/retire$/.exec(route))) { contents.find((c) => c.object_id === match[1]).retired = true; return ok(); }
    if ((match = /^GET contents\/([^/]+)\/revisions\/1$/.exec(route))) { const found = contents.find((c) => c.object_id === match[1]); return found ? ok(found) : no(404, 'not_found'); }
    if (route === 'GET distributions') return ok({ distributions });
    if (route === 'POST distributions') { const item = { id: id('dist'), object_id: body.object_id, revision: body.revision, revoked_at: null, row_revision: 1 }; distributions.push(item); return ok(item); }
    if ((match = /^GET distributions\/([^/]+)$/.exec(route))) return ok({ targets: [{ seat_id: 'seat-1', status: null }] });
    if ((match = /^POST distributions\/([^/]+)\/revoke$/.exec(route))) { distributions.find((d) => d.id === match[1]).revoked_at = new Date().toISOString(); return ok(); }
    if (route === 'POST report-batches') { batch = { id: id('batch'), dry_run: body.dry_run === true }; jobs = []; return ok({ batch }); }
    const reports = `report-batches/${batch?.id}/`;
    if (!batch || !path.slice(run.length).startsWith(reports)) return no(404, 'not_found');
    const step = `${method} ${path.slice(run.length + reports.length)}`;
    if (step === 'POST jobs' || step === 'POST advance') {
      if (!jobs.length) jobs = roster.map((user) => ({ id: id('job'), user, state: 'queued', revision: 1 }));
      if (step === 'POST advance') jobs.forEach((j) => { if (j.state === 'queued') j.state = 'review_required'; });
      return ok();
    }
    if (step === 'GET reports') return ok({ summary: {}, jobs: jobs.map(job) });
    if ((match = /^GET reports\/([^/]+)$/.exec(step))) return ok({ ...job(jobs.find((j) => j.id === match[1])), report: { method: 'invented', sections: [{ title: '관찰', note: '점수나 미달이 아닙니다', items: [{ label: '규칙 정하기', text: 'Invented observation.' }] }] } });
    if ((match = /^PUT reports\/([^/]+)\/review$/.exec(step))) {
      const found = jobs.find((j) => j.id === match[1]);
      if (body.expected_revision !== found.revision || body.draft_digest !== job(found).draft_digest) return no(409, 'stale');
      found.state = body.decision === 'approve' ? 'approved' : 'partial'; found.revision++; return ok(job(found));
    }
    return no(404, 'not_found');
  };
}

/** Starts the stand-in. GET /walk/seen tells what arrived; POST /walk/session/<open|session_inactive> opens or ends the class. */
export async function standIn({ port = 0, home = '/Users/admin' } = {}) {
  const seen = { messages: 0, results: [], instructor: [] };
  let session = 'open';
  const instructor = instructorSide((state) => { session = state; });
  const server = http.createServer((request, response) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk)).on('end', () => {
      const path = decodeURIComponent(request.url.split('?')[0]), route = `${request.method} ${path}`, raw = Buffer.concat(chunks);
      const json = (status, value) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(value)); };
      const seat = String(request.headers.authorization ?? '').replace(/^Bearer /, '');
      try {
        if (route === 'GET /walk/seen') return json(200, seen);
        if (path.startsWith('/walk/session/')) { session = path.split('/').pop(); return json(200, { session }); }
        if (path.startsWith('/admin/')) {
          const [status, value] = seat ? instructor(request.method, path, raw.length ? JSON.parse(raw) : {}) : [401, { error: 'auth' }];
          if (request.method !== 'GET') seen.instructor.push(`${request.method} ${path.replace(/^.*\/runs\/[^/]+\//, '')} ${status}`);
          return json(status, value);
        }
        if (route === 'GET /v1/health') return json(200, { ok: true });
        if (route === 'GET /v1/profile') return json(200, profile(seat, seat.startsWith('walk-child')));
        if (route === 'GET /v1/activity') return session === 'open' ? json(200, { activity_id: sha(seat) }) : json(403, { error: { type: session, message: 'no open class' } });
        if (route === 'GET /v1/access') return json(200, { schema: 'hps-access-view/1', configured: false, as_of: new Date().toISOString(), choices: [] });
        if (route === 'POST /v1/messages/count_tokens') return json(200, { input_tokens: 11 });
        if (route !== 'POST /v1/messages') return json(404, { error: { type: 'not_found', message: 'not found' } });
        const { stream, results } = reply(JSON.parse(raw), home);
        seen.messages++; seen.results.push(...results.map((part) => ({ error: part.is_error === true, text: JSON.stringify(part.content).slice(0, 300) })));
        response.writeHead(200, { 'content-type': 'text/event-stream' }); response.end(stream);
      } catch (error) { json(500, { error: String(error.message).slice(0, 120) }); }
    });
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
  return { seen, url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { url } = await standIn({ port: Number(process.argv[2] ?? 0), home: process.argv[3] });
  console.log(`stand-in ready ${url}`);
}
