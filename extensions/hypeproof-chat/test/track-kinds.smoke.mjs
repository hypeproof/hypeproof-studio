// REQ-STUDIO-TRACK-START / -BUILD / -LEDGER — the track UI is generic over the four builder tracks. Against
// the real packs' shapes (test/fixtures/track-kinds.json, exported from hypeproof-service worker/src/tracks/):
// each kind's `files` rule collects exactly its own template and refuses everything else, each ledger section
// parses as a ledger response, and the track state carries the kind's words. A unit or shape drift in a pack
// fails here. Every positive case has a negative control.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, realpath, symlink } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TrackGameError, allowedSourcePath, collectGameFiles, compileFileRule, trackErrorMessage } from '../src/trackGame.ts';
import { LEDGER_UNITS, fieldsFor, parseLedger } from '../src/trackLedger.ts';
import { GAME_FILE_RULE, TRACK_KINDS, objectParticle, parseTrack } from '../src/trackState.ts';

const { tracks } = JSON.parse(readFileSync(new URL('./fixtures/track-kinds.json', import.meta.url), 'utf8'));
const ruleOf = t => ({ allowed: t.files.allowed, required: t.files.required, maxFiles: t.files.max_files, maxBytes: t.files.max_bytes });
const refused = code => e => e instanceof TrackGameError && e.code === code;
async function folder(files) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'studio-track-kind-')));
  for (const [rel, content] of Object.entries(files)) { await mkdir(join(root, rel, '..'), { recursive: true }); await writeFile(join(root, rel), content); }
  return root;
}
/** A path each kind's rule rejects although it looks like the kind's own files. */
const LOOKALIKE = { 'game-love2d': ['sim/run.lua', 'game/Core2.lua', 'game/notes.txt'], 'static-site': ['img/logo.png', 'Home.html', 'pages/about.html'],
  'agent-spec': ['examples/x.md', 'notes.md', 'examples/01-a.txt'], 'knowledge-dashboard': ['data/cases.json', 'README.md', 'lib/a.js'] };
/** One more allowed path than the limit, for each kind. */
const TOO_MANY = { 'game-love2d': n => `game/m/f${n}.lua`, 'static-site': n => `p${n}.html`, 'agent-spec': n => `examples/${String(n).padStart(2, '0')}-x.md`, 'knowledge-dashboard': n => `p${n}.js` };

test('the fixture holds the four tracks, one per kind', () => {
  assert.deepEqual(tracks.map(t => [t.id, t.kind]), [['dental-homepage', 'static-site'], ['dental-promo-agent', 'agent-spec'], ['game-love2d', 'game-love2d'], ['lawyer-knowledge-dashboard', 'knowledge-dashboard']]);
  assert.deepEqual([...TRACK_KINDS].sort(), tracks.map(t => t.kind).sort());
  const game = tracks.find(t => t.kind === 'game-love2d');
  assert.equal(game.files.allowed, GAME_FILE_RULE.allowed, "Studio's default rule is the game pack's");
  assert.deepEqual(game.files.required, GAME_FILE_RULE.required);
});

for (const t of tracks) {
  test(`${t.id}: the files rule collects the pack's own template and nothing else`, async () => {
    const rule = compileFileRule(ruleOf(t));
    for (const p of t.template_paths) assert.equal(allowedSourcePath(p, rule), true, p);
    for (const p of [...LOOKALIKE[t.kind], 'track.json', '../x.html', '/abs.html', '.git/config', 'a\\b.html', 'game/../main.lua', '']) assert.equal(allowedSourcePath(p, rule), false, JSON.stringify(p));
    const outside = await folder({ 'secret.html': 'outside', 'secret.md': 'outside' });
    const files = Object.fromEntries(t.template_paths.map(p => [p, `${p}\n`]));
    const root = await folder({ ...files, ...Object.fromEntries(LOOKALIKE[t.kind].map(p => [p, 'x'])), 'track.json': '{}', '.git/config': '[core]', 'node_modules/a.js': 'x', 'dist/a.html': 'x' });
    await symlink(join(outside, 'secret.html'), join(root, 'linked.html'));
    const collected = await collectGameFiles(root, ruleOf(t));
    assert.deepEqual(Object.keys(collected.files), [...t.template_paths].sort());
    assert.equal(Object.values(collected.files).some(c => c === 'outside'), false, 'a link is never followed');
  });

  test(`${t.id}: missing required, too many files and too many bytes are refused`, async () => {
    const files = Object.fromEntries(t.template_paths.map(p => [p, 'x']));
    for (const req of t.files.required) {
      const { [req]: _gone, ...rest } = files;
      await assert.rejects(collectGameFiles(await folder(rest), ruleOf(t)), refused('missing_game_files'), `without ${req}`);
    }
    const many = { ...files };
    for (let n = 1; Object.keys(many).length <= t.files.max_files; n++) many[TOO_MANY[t.kind](n)] = 'x';
    await assert.rejects(collectGameFiles(await folder(many), ruleOf(t)), refused('too_many_files'));
    const big = { ...files, [t.files.required[0]]: 'a'.repeat(t.files.max_bytes) };
    await assert.rejects(collectGameFiles(await folder(big), ruleOf(t)), refused('source_too_large'));
    assert.ok(Object.keys((await collectGameFiles(await folder(files), ruleOf(t))).files).length >= t.files.required.length);
  });

  test(`${t.id}: the ledger section parses as a ledger response; a drift fails`, () => {
    const response = { ledger: { schema: 'track-ledger/1', pack: { id: t.id, title: t.title }, model: null, current_week: '2026-W48', ...t.ledger, entries: [] } };
    const l = parseLedger(structuredClone(response));
    // The Service sends `formula` and `digits` on derived items; the fixture leaves them out (pack logic stays private).
    const withFormula = structuredClone(response);
    withFormula.ledger.derived[0] = { ...withFormula.ledger.derived[0], formula: 'a + b', digits: 1 };
    assert.deepEqual(parseLedger(withFormula).derived, l.derived, 'formula and digits are read past');
    assert.equal(l.fields.length, t.ledger.fields.length); assert.equal(l.derived.length, t.ledger.derived.length); assert.equal(l.models.length, t.ledger.models.length);
    for (const u of [...t.ledger.fields, ...t.ledger.derived].map(x => x.unit)) assert.ok(LEDGER_UNITS.includes(u), `unit ${u}`);
    for (const m of l.models) assert.ok(fieldsFor(l, m.id).length > 0, `model ${m.id} has fields`);
    // An entry naming every required field of the first model, the derived numbers not computable yet.
    const m = l.models[0].id, values = Object.fromEntries(fieldsFor(l, m).filter(f => f.required).map(f => [f.id, 1]));
    const withEntry = structuredClone(response);
    withEntry.ledger.model = m;
    withEntry.ledger.entries = [{ week: '2026-W48', model: m, values, derived: Object.fromEntries(t.ledger.derived.map(d => [d.id, null])), signals: [] }];
    assert.equal(parseLedger(withEntry).entries[0].model, m);
    const unit = structuredClone(response); unit.ledger.fields[0].unit = 'kg';
    assert.throws(() => parseLedger(unit), /Invalid ledger/, 'an unknown unit');
    const undeclared = structuredClone(response); undeclared.ledger.fields[0].models = ['nobody'];
    assert.throws(() => parseLedger(undeclared), /Invalid ledger/, 'a field naming a model the ledger does not declare');
    const derivedUnit = structuredClone(response); derivedUnit.ledger.derived[0].unit = '점';
    assert.throws(() => parseLedger(derivedUnit), /Invalid ledger/);
  });

  test(`${t.id}: the track state carries the kind's words and files rule`, () => {
    const state = { schema: 'track-state/1', pack: { id: t.id, version: t.version, title: t.title, digest: 'd' }, kind: t.kind, labels: t.labels, files: t.files,
      stage: 'S1', stage_name: null, level: 1, hook: null, slots: [{ slot: 'any_slot', question: '무엇부터?', card: null, name: null, reason: null, fixed: false }], complete: false, builds: [] };
    const view = parseTrack({ track: state });
    assert.equal(view.kind, t.kind); assert.deepEqual(view.labels, t.labels);
    assert.deepEqual(view.files, ruleOf(t));
    assert.equal(view.labels.package !== null, t.kind === 'game-love2d', 'only the game track packages a demo');
    for (const bad of [{ labels: { ...t.labels, thing: '' } }, { labels: undefined }, { files: { ...t.files, allowed: 7 } }, { kind: 'Game Love' }, { files: { ...t.files, max_files: 0 } }])
      assert.throws(() => parseTrack({ track: { ...state, ...bad } }), /Invalid track/, JSON.stringify(bad));
    const msg = trackErrorMessage('missing_game_files', { thing: t.labels.thing, start: t.labels.start, required: t.files.required });
    assert.ok(msg.includes(t.files.required.join(', ')) && msg.includes(`"${t.labels.start}"으로`), msg);
    assert.match(trackErrorMessage('too_many_files', { thing: t.labels.thing, maxFiles: t.files.max_files }), new RegExp(`${t.labels.thing} 파일은 ${t.files.max_files}개까지`));
  });
}

test('a track state from before kinds is the game track', () => {
  const view = parseTrack({ track: { schema: 'track-state/1', pack: { title: '슬롯 디펜스' }, stage: 'S1', complete: false, slots: [] } });
  assert.equal(view.kind, 'game-love2d'); assert.equal(view.labels.thing, '게임'); assert.equal(view.labels.package, '데모 패키지 만들기'); assert.deepEqual(view.files, GAME_FILE_RULE);
});

test('the Service regex is used only when anchored and compiling, and always as a whole-path match', () => {
  for (const allowed of ['index\\.html', '^index\\.html', 'index\\.html$', '^index\\.html\\$', '^(index\\.html$', '^' + 'a'.repeat(600) + '$', 7, null])
    assert.throws(() => compileFileRule({ allowed, required: [], maxFiles: 64, maxBytes: 1024 }), refused('invalid_rule'), String(allowed).slice(0, 40));
  assert.throws(() => compileFileRule({ allowed: '^a\\.html$', required: ['b.html'], maxFiles: 64, maxBytes: 1024 }), refused('invalid_rule'), 'a required path the rule rejects');
  assert.throws(() => compileFileRule({ allowed: '^a\\.html$', required: [], maxFiles: 0, maxBytes: 1024 }), refused('invalid_rule'));
  const alt = compileFileRule({ allowed: '^a\\.html|b\\.html$', required: [], maxFiles: 64, maxBytes: 1024 });
  assert.equal(alt.test('a.html'), true); assert.equal(alt.test('b.html'), true);
  assert.equal(alt.test('a.htmlx'), false, 'a top-level alternation cannot match a prefix'); assert.equal(alt.test('xb.html'), false, '…or a suffix');
  const loose = compileFileRule({ allowed: '^.*$', required: [], maxFiles: 64, maxBytes: 1024 });
  for (const p of ['../x', '/x', '.env', 'a/.git/x', 'a\\b', 'a//b']) assert.equal(loose.test(p), false, `${p}: refused whatever the regex allows`);
});

test('Korean object particle', () => {
  for (const [word, particle] of [['게임', '을'], ['홈페이지', '를'], ['홍보 에이전트', '를'], ['대시보드', '를'], ['남는 돈', '을'], ['문의 전환율', '을'], ['운영 방식', '을'], ['판매 방식', '을']])
    assert.equal(objectParticle(word), particle, word);
});
