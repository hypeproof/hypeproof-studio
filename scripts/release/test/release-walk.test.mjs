// The parts of the release walk that need no Mac: the invented class and the arguments of walk.sh.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COHORT, FOLDER, WORDS, instructorSide, reply, standIn } from '../walk/stand-in.mjs';

const folder = fileURLToPath(new URL('../walk/', import.meta.url));
const ask = (text, tools = ['Write', 'Bash']) => ({ model: 'm', tools: tools.map((name) => ({ name })), messages: [{ role: 'user', content: text }] });

test('the scripted AI answers, writes one page, runs one command, and ends after a result', () => {
  assert.match(reply(ask('hello'), '/h').stream, new RegExp(WORDS.answer));
  const page = reply(ask('MAKE-PAGE'), '/h').stream;
  assert.match(page, /"name":"Write"/); assert.ok(page.includes(`/h/${FOLDER}/index.html`));
  assert.match(reply(ask('RUN-CMD python3 --version'), '/h').stream, /python3 --version/);
  // A child's seat has no command tool: the request is answered in words.
  assert.match(reply(ask('RUN-CMD python3 --version', ['Write']), '/h').stream, new RegExp(WORDS.answer));
  assert.match(reply(ask('earlier: MAKE-PAGE, RUN-CMD ls\nSAY-HELLO\na note of the app'), '/h').stream, new RegExp(WORDS.answer), 'the last order counts');
  const after = ask('MAKE-PAGE'); after.messages.push({ role: 'assistant', content: 'x' }, { role: 'user', content: [{ type: 'tool_result', content: 'done' }] });
  assert.equal(reply(after, '/h').results.length, 1); assert.match(reply(after, '/h').stream, new RegExp(WORDS.page));
});

test('a child has a lesson and no command tool; an ended class refuses', async () => {
  const service = await standIn();
  try {
    const get = async (path, seat) => { const r = await fetch(service.url + path, { headers: { authorization: `Bearer ${seat}` } }); return [r.status, await r.json()]; };
    const [, child] = await get('/v1/profile', 'walk-child-1'), [, adult] = await get('/v1/profile', 'walk-adult-1');
    assert.equal(child.minor_cohort, true); assert.equal(child.sdk_tools.shell, false); assert.equal(child.lesson.content.steps.length, 2);
    assert.equal(adult.minor_cohort, false); assert.equal(adult.sdk_tools.shell, true); assert.equal(adult.lesson, undefined);
    assert.equal((await get('/v1/activity', 'walk-child-1'))[0], 200);
    await fetch(`${service.url}/walk/session/session_inactive`, { method: 'POST' });
    const [status, refusal] = await get('/v1/activity', 'walk-child-1');
    assert.equal(status, 403); assert.equal(refusal.error.type, 'session_inactive');
    assert.equal((await fetch(`${service.url}/admin/chalk/whoami`)).status, 401);
  } finally { service.close(); }
});

test("the instructor's side opens a class, and a report is approved only at its own revision", () => {
  const states = [], answer = instructorSide((state) => states.push(state)), cohort = `/admin/cohorts/${COHORT}`;
  assert.equal(answer('GET', `${cohort}/classroom/runs/none/status`)[0], 404);
  assert.equal(answer('POST', `${cohort}/session`, {})[0], 200);
  const run = `${cohort}/classroom/runs/${answer('GET', `/admin/chalk/cohorts/${COHORT}/state`)[1].session.session_id}`;
  const { batch } = answer('POST', `${run}/report-batches`, { dry_run: false })[1], reports = `${run}/report-batches/${batch.id}`;
  answer('POST', `${reports}/jobs`, {}); answer('POST', `${reports}/advance`, {});
  const [job] = answer('GET', `${reports}/reports`)[1].jobs; assert.equal(job.state, 'review_required');
  const review = (revision) => answer('PUT', `${reports}/reports/${job.id}/review`, { decision: 'approve', expected_revision: revision, draft_digest: job.draft_digest });
  assert.equal(review(99)[0], 409); assert.equal(review(1)[1].state, 'approved');
  answer('DELETE', `${cohort}/session`); assert.deepEqual(states, ['open', 'session_inactive']);
});

test('walk.sh refuses a wrong call before it makes a machine, and leaves a foreign reservation alone', () => {
  const here = mkdtempSync(join(tmpdir(), 'release-walk-'));
  try {
    const run = (args, env = {}) => spawnSync('bash', [join(folder, 'walk.sh'), ...args], { encoding: 'utf8', cwd: here, env: { PATH: process.env.PATH, HOME: here, ...env } });
    assert.equal(run([]).status, 64);
    assert.equal(run(['missing.zip', 'abc']).status, 64);
    writeFileSync(join(here, 'app.zip'), 'x'); assert.equal(run(['app.zip']).status, 64);
    const reserve = join(here, 'reserved'); writeFileSync(reserve, 'somebody else\n');
    const taken = run(['2026.1228.0'], { WALK_TART_HOME: here, WALK_KEY: 'none', WALK_TART: 'false', WALK_OUT: join(here, 'out'), WALK_RESERVE: reserve });
    assert.equal(taken.status, 1); assert.match(taken.stdout, /reserved: somebody else/); assert.equal(readFileSync(reserve, 'utf8'), 'somebody else\n');
  } finally { rmSync(here, { recursive: true, force: true }); }
});

// walk.sh itself, with invented tart, ssh, lsof and seats: which program it touches, and what it counts.
function rehearse(fault = '') {
  const here = mkdtempSync(join(tmpdir(), 'release-walk-')), bin = join(here, 'bin'); mkdirSync(bin); mkdirSync(join(here, 'vms'));
  const tool = (name, body) => writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  tool('sleep', '[ "$1" = 600 ] && exec /bin/sleep 600; exec /bin/sleep 0.02');
  tool('df', 'printf "x\\nx x x 99\\n"');
  tool('tart', `echo "$*" >> ${here}/tart.txt; case $1 in clone) [ "$FAULT" = clone ] && exit 1; mkdir ${here}/vms/$3;; ip) echo 10.0.0.1;; delete) rm -r ${here}/vms/$2;; esac; exit 0`);
  tool('lsof', `[[ "$*" == *@127.0.0.1:19333* ]] && { [ "$FAULT" = port ] || [ -e ${here}/lost ]; } && exit 1; [ "$FAULT" = service ] && exit 1; echo "$4"`);
  tool('ssh', `[[ "$*" == *" -N "* ]] && { echo "$*" >> ${here}/ways.txt; exec sleep 600; }; c="\${@: -1}"; case $c in *"cat > "*settings.json*) [ "$FAULT" = settings ] || cat > ${here}/settings;; "cat "*settings.json*) cat ${here}/settings;; *"defaults read"*) echo 2026.1228.0;; "ps -axo"*) exit 1;; esac; exit 0`);
  tool('curl', 'exit 0');
  tool('node', `[[ $1 == *stand-in.mjs ]] && exec sleep 600; echo "$2" >> ${here}/seats.txt; [ "$FAULT" = crash ] && [ "$2" = child ] && kill -9 $$; [ "$FAULT" = lost ] && [ "$2" = adult ] && touch ${here}/lost; echo "ok     $2"`);
  try {
    const run = spawnSync('bash', [join(folder, 'walk.sh'), '2026.1228.0'], { encoding: 'utf8', cwd: here, timeout: 60000, env: { PATH: `${bin}:${process.env.PATH}`, HOME: here, FAULT: fault, WALK_TART_HOME: here, WALK_KEY: 'none', WALK_OUT: join(here, 'out') } });
    const lines = (name) => existsSync(join(here, name)) ? readFileSync(join(here, name), 'utf8').trim().split('\n') : [];
    return { status: run.status, text: run.stdout, seats: lines('seats.txt'), tart: lines('tart.txt'), ways: lines('ways.txt') };
  } finally { rmSync(here, { recursive: true, force: true }); }
}

test('walk.sh goes through every seat and removes each machine it made', () => {
  const walk = rehearse(); assert.equal(walk.status, 0, walk.text);
  assert.deepEqual(walk.seats, ['start', 'child', 'child-end', 'adult', 'quit', 'adult-again', 'leader', 'quit', 'leader-again']);
  // Without the address ssh would take ::1 when another program holds 127.0.0.1, and the seats would go to that program.
  assert.equal(walk.ways.length, 6); assert.ok(walk.ways.every((way) => way.includes('-L 127.0.0.1:19333:127.0.0.1:9333')), walk.ways.join());
  const names = (verb) => walk.tart.filter((l) => l.startsWith(verb)).map((l) => l.split(' ').at(-1)).sort();
  assert.deepEqual(names('delete'), names('clone')); assert.equal(names('clone').length, 5);
});

test('walk.sh presses nothing and closes nothing when the way does not lead to its own machine', () => {
  const taken = rehearse('port'); assert.equal(taken.status, 1); assert.deepEqual(taken.seats, []); assert.match(taken.text, /NOT OK port 19333/);
  const lost = rehearse('lost'); assert.equal(lost.status, 1); assert.deepEqual(lost.seats.slice(-1), ['adult'], 'no quit is sent to whoever holds the port now');
  const service = rehearse('service'); assert.equal(service.status, 1); assert.deepEqual(service.tart, [], 'a foreign program on the port of the invented class: no machine is made');
});

test('walk.sh opens the app for the invented class only with its settings in place', () => {
  const walk = rehearse('settings'); assert.equal(walk.status, 1); assert.deepEqual(walk.seats, ['start']); assert.match(walk.text, /NOT OK the settings/);
});

test('walk.sh counts a part that broke off, and leaves a machine alone that it did not make', () => {
  const crash = rehearse('crash'); assert.equal(crash.status, 1); assert.match(crash.text, /NOT OK the part "child" broke off/); assert.ok(crash.seats.includes('leader-again'));
  const clone = rehearse('clone'); assert.equal(clone.status, 1); assert.ok(!clone.tart.some((l) => /^(stop|delete)/.test(l)), clone.tart.join());
});
