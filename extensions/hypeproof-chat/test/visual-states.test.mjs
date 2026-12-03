// Intent I-20261203-423bbb (REQ-0409) — scripts/visual-states.mjs, the part that needs no browser:
// the states-file parsing, the unknown-state exit and its .unknown-states file, the fixture names.
// Every case here runs the script as the reviewer does (states file + out dir) and stops before a browser would start.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, existsSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/visual-states.mjs', import.meta.url));
const fixtureDir = fileURLToPath(new URL('./visual-states/', import.meta.url));
const FIRST_STATES = ['chat-empty', 'chat-history', 'chat-streaming', 'chat-question-card', 'chat-approval', 'task-sidebar'];
const knownStates = () => readdirSync(fixtureDir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -'.json'.length)).sort();

function run(lines) {
  const dir = mkdtempSync(join(tmpdir(), 'visual-states-'));
  const states = join(dir, 'states.txt'), out = join(dir, 'out');
  writeFileSync(states, lines);
  const r = spawnSync(process.execPath, [script, states, out], { encoding: 'utf8', timeout: 30000 });
  const listing = existsSync(out) ? readdirSync(out).sort() : [];
  const unknown = existsSync(join(out, '.unknown-states')) ? readFileSync(join(out, '.unknown-states'), 'utf8') : null;
  rmSync(dir, { recursive: true, force: true });
  return { status: r.status, stderr: r.stderr, stdout: r.stdout, listing, unknown };
}

test('test_visual_states_unknown_state_exits_nonzero_names_known_states_and_lands_in_unknown_states', () => {
  const r = run('no-such-screen 800x600\n');
  assert.notEqual(r.status, 0);
  assert.equal(r.unknown, 'no-such-screen\n');
  assert.deepEqual(r.listing, ['.unknown-states'], 'nothing but the unknown names is written');
  for (const name of knownStates()) assert.ok(r.stderr.includes(name), `stderr names the known state ${name}`);
});

test('test_visual_states_every_unknown_name_is_listed_once_per_line_in_request_order', () => {
  const r = run('zeta 320x480\nalpha 800x600\nzeta 800x600\n');
  assert.notEqual(r.status, 0);
  assert.equal(r.unknown, 'zeta\nalpha\n');
  assert.deepEqual(r.listing, ['.unknown-states']);
});

test('test_visual_states_malformed_lines_fail_naming_the_line_and_write_no_image', () => {
  for (const bad of ['chat-empty', 'chat-empty 800', 'chat-empty 800x', 'chat-empty 0x600', 'chat-empty 800x600 extra', 'chat-empty 80x60x1', '../escape 800x600', 'chat empty 800x600']) {
    const r = run(`${bad}\n`);
    assert.notEqual(r.status, 0, bad);
    assert.ok(r.stderr.includes(bad), `the failure names the line "${bad}": ${r.stderr}`);
    assert.deepEqual(r.listing, [], `no image and no .unknown-states for "${bad}"`);
  }
});

test('test_visual_states_a_malformed_line_does_not_hide_an_unknown_state', () => {
  const r = run('broken line here\nmissing-state 640x480\n\n');
  assert.notEqual(r.status, 0);
  assert.ok(r.stderr.includes('broken line here'));
  assert.equal(r.unknown, 'missing-state\n');
  assert.deepEqual(r.listing, ['.unknown-states']);
});

test('test_visual_states_missing_states_file_fails_without_writing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'visual-states-'));
  const out = join(dir, 'out');
  const r = spawnSync(process.execPath, [script, join(dir, 'absent.txt'), out], { encoding: 'utf8', timeout: 30000 });
  assert.notEqual(r.status, 0);
  assert.ok(r.stderr.length > 0);
  assert.equal(existsSync(join(out, '.unknown-states')), false);
  rmSync(dir, { recursive: true, force: true });
});

test('test_visual_states_fixture_names_use_only_letters_digits_dot_underscore_dash', () => {
  const files = readdirSync(fixtureDir);
  assert.ok(files.length > 0);
  for (const f of files) {
    assert.ok(f.endsWith('.json'), `${f} is a fixture file`);
    assert.match(f.slice(0, -'.json'.length), /^[A-Za-z0-9._-]+$/, `${f}: fixture name`);
  }
  for (const name of FIRST_STATES) assert.ok(knownStates().includes(name), `fixture for ${name}`);
});

test('test_visual_states_fixtures_are_host_messages_that_start_with_a_config', () => {
  for (const name of knownStates()) {
    const fixture = JSON.parse(readFileSync(join(fixtureDir, `${name}.json`), 'utf8'));
    assert.ok(Array.isArray(fixture.messages) && fixture.messages.length > 0, `${name}: messages`);
    assert.equal(fixture.messages[0].type, 'config', `${name}: the first host message is the config`);
    assert.equal(typeof fixture.expect, 'string', `${name}: a selector that proves the screen was reached`);
    for (const step of fixture.after ?? []) {
      assert.equal(typeof step.click, 'string', `${name}: an after step clicks a selector`);
      assert.ok(step.ifVisible === undefined || typeof step.ifVisible === 'boolean', `${name}: ifVisible is a boolean`);
    }
  }
});
