// Controls for the release casebook (REQ-STUDIO-RELEASE-CASEBOOK). No network: gh is injected, git is local.
//   node --test scripts/release/test/select-cases.test.mjs
import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {CASEBOOK_DIR, appliesToTarget, caseTargets, loadCasebook, parseYaml, validateCasebook} from '../casebook.mjs';
import {RETRY_CRONS, appChanged, cutStopped, decide} from '../daily-gate.mjs';
import {idsFromDiff, isRecentEscape, linkedTouched, parseCliArgs, parseReleasePrBody, rangeForPr, renderJson, renderMarkdown, requirementIds, run, selectCases} from '../select-cases.mjs';
import {lastPublishedRelease, publishedBaseline} from '../published-baseline.mjs';
import {CLEAR, HOLD, extractRun, validateRun} from '../validate-blackbox-run.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

const kase = (id, extra = {}) => ({
  id, journey: 'CUJ-1', priority: 'P1', title: `case ${id}`, requirements: ['REQ-A1'],
  steps: ['step'], expect: ['expect'], origin: {kind: 'design'}, ...extra,
});
const book = cases => ({journeys: [{id: 'CUJ-1', title: 'J1', goal: 'g'}, {id: 'CUJ-2', title: 'J2', goal: 'g'}], cases});

// --- YAML subset parser -------------------------------------------------------------------

test('parseYaml reads the subset the casebook uses', () => {
  const doc = parseYaml([
    '# comment',
    'cases:',
    '  - id: BB-001',
    '    requirements: [REQ-STUDIO-FREE-START, "TUX-SP-14"]',
    '    title: "첫 결과물 # not a comment"',
    '    quoted: "바로 시작하기: 버튼"',
    "    single: 'it''s'",
    '    steps:',
    '      - 설치한다',
    '      - 앱에서 "참여 코드가 있어요" 를 누르지 않는다',
    '    notes: |',
    '      line one',
    '',
    '      line three',
    '    n: 3',
    '    flag: false',
    '    empty:',
    'tail: ~',
  ].join('\n'));
  assert.deepEqual(doc.cases[0], {
    id: 'BB-001', requirements: ['REQ-STUDIO-FREE-START', 'TUX-SP-14'], title: '첫 결과물 # not a comment',
    quoted: '바로 시작하기: 버튼', single: "it's", steps: ['설치한다', '앱에서 "참여 코드가 있어요" 를 누르지 않는다'],
    notes: 'line one\n\nline three\n', n: 3, flag: false, empty: null,
  });
  assert.equal(doc.tail, null);
});

test('parseYaml refuses what it does not understand instead of half-reading it', () => {
  assert.throws(() => parseYaml('a:\n\t- b'), /tab/);
  assert.throws(() => parseYaml('a: &anchor b'), /unsupported/);
  assert.throws(() => parseYaml('a: "open'), /unterminated/);
  assert.throws(() => parseYaml('a:\n  - "quoted" then text'), /unterminated/);
  assert.throws(() => parseYaml('a: 1\na: 2'), /duplicate key/);
  assert.throws(() => parseYaml('a: 1\n   b: 2'), /indentation/);
  assert.throws(() => parseYaml('a: [x, [y]]'), /nested/);
  assert.throws(() => parseYaml('ref: #2094'), /quote a value that starts with #/);
  assert.throws(() => parseYaml('date: 2026-10-20'), /quote the date/);
  assert.throws(() => parseYaml('a: b # trailing'), /quote a value containing/);
  assert.throws(() => parseYaml('a:\n  - 확인: 문구'), /quote a value containing/);
  assert.throws(() => parseYaml('a: no'), /YAML 1.1 boolean/);
});

test('the real casebook parses the same as PyYAML (cross-check when PyYAML is installed)', t => {
  const probe = spawnSync('python3', ['-c', 'import yaml'], {encoding: 'utf8'});
  if (probe.status !== 0) return t.skip('PyYAML not installed');
  for (const f of ['journeys.yaml', 'cases.yaml']) {
    const file = path.join(CASEBOOK_DIR, f);
    const py = execFileSync('python3', ['-c', 'import json,sys,yaml;print(json.dumps(yaml.safe_load(open(sys.argv[1],encoding="utf-8")),ensure_ascii=False))', file], {encoding: 'utf8'});
    assert.deepEqual(parseYaml(fs.readFileSync(file, 'utf8'), f), JSON.parse(py), f);
  }
});

// --- the real casebook ----------------------------------------------------------------------

test('the real casebook is valid, every journey has a P0 case and the three 2026-10-20 escapes are recorded', () => {
  const {journeys, cases} = loadCasebook();
  for (const j of journeys) assert.ok(cases.some(c => c.journey === j.id && c.priority === 'P0'), `${j.id} has no P0 case`);
  const escapes = cases.filter(c => c.origin.kind === 'escaped-bug' && c.origin.date === '2026-10-20');
  assert.ok(escapes.length >= 3, `expected the three escaped bugs of 2026-10-20, found ${escapes.length}`);
  assert.ok(escapes.some(c => /#2094/.test(c.origin.ref)), 'free start folder conflict (#2094) missing');
});

test('validateCasebook: a well-formed case passes; each broken field is named', () => {
  assert.deepEqual(validateCasebook(book([kase('BB-001')])), []);
  const bad = validateCasebook(book([
    kase('BB-1'),
    kase('BB-002', {journey: 'CUJ-9'}),
    kase('BB-003', {priority: 'P5'}),
    kase('BB-004', {requirements: ['ticket-12']}),
    kase('BB-005', {origin: {kind: 'escaped-bug'}}),
    kase('BB-006', {status: '자동화됨'}),
    kase('BB-007', {steps: []}),
  ]));
  for (const want of [/BB-1: id/, /unknown journey CUJ-9/, /BB-003: priority/, /ticket-12/, /BB-005: escaped-bug origin needs date/, /BB-006: 자동화됨 needs automated_by/, /BB-007: steps/]) {
    assert.ok(bad.some(p => want.test(p)), `missing problem ${want}`);
  }
});

test('case targets default only when omitted and refuse invalid scopes instead of selecting nothing', () => {
  assert.deepEqual(caseTargets(kase('BB-001')), ['desktop']);
  assert.equal(appliesToTarget(kase('BB-001'), 'ios'), false);
  assert.deepEqual(validateCasebook(book([kase('BB-001', {targets: ['ios', 'android']})])), []);
  for (const targets of [null, '', 'ios', [], [''], ['watchos'], ['ios', 'ios'], ['ios', 1], {}]) {
    const c = kase('BB-001', {targets});
    assert.match(validateCasebook(book([c])).join('\n'), /BB-001: targets/);
    assert.throws(() => selectCases(book([c]), {today: '2026-11-12'}), /targets/);
  }
  for (const target of ['', 'IOS', 'watchos', null]) {
    assert.throws(() => selectCases(book([]), {today: '2026-11-12', target}), /target must/);
    assert.throws(() => parseCliArgs(['--target', String(target)]), /target must/);
  }
  assert.deepEqual(parseCliArgs(['--target', 'ios', '--json']), {target: 'ios', json: true});
  assert.throws(() => parseCliArgs(['--target']), /argument missing/);
});

test('iPhone escaped cases stay active and link every required simulator journey without physical acceptance', () => {
  const real = loadCasebook();
  const native = real.cases.filter(c => c.journey === 'CUJ-8');
  const escaped = native.filter(c => c.origin.kind === 'escaped-bug');
  assert.equal(escaped.length, 5);
  for (const c of escaped) {
    assert.deepEqual(c.targets, ['ios']);
    assert.equal(c.status, 'active');
    assert.equal(c.origin.kind, 'escaped-bug');
    assert.match(c.origin.ref, /#3771\b/);
    assert.match(c.origin.ref, /#3784\b/);
    assert.ok(c.requirements.every(id => /^MFR-\d{2}$/.test(id)));
  }
  const root = path.resolve(here, '../../..');
  const collector = fs.readFileSync(path.join(root, 'apps/studio-native/scripts/collect-native-journeys.py'), 'utf8');
  const required = [...collector.split('REQUIRED = {')[1].split('\n}')[0].matchAll(/'([^']+)': '(test[^']+)'/g)].map(m => m[2]);
  assert.ok(required.includes('testFirstInstallSignInToFirstAnswerWithoutDesktop'), 'The collector must contain the first-use journey');
  assert.equal(new Set(required).size, required.length, 'Required journeys must not be duplicated');
  const notes = native.map(c => c.notes).join('\n');
  const documented = [...new Set(notes.match(/\btest[A-Z][A-Za-z0-9]+/g) ?? [])];
  assert.deepEqual([...required].sort(), documented.sort(), 'Every documented native journey must remain required, and every required journey must have a case');
  const readme = fs.readFileSync(path.join(CASEBOOK_DIR, 'README.md'), 'utf8');
  for (const name of required) {
    assert.ok(notes.includes(name), `${name} has no active escaped case`);
    assert.ok(readme.includes('`' + name + '`'), `${name} has no process evidence mapping`);
  }
  assert.deepEqual(selectCases(real, {today: '2026-11-12', target: 'ios'}).map(c => c.id), native.map(c => c.id));
  assert.ok(selectCases(real, {today: '2026-11-12', touched: native.flatMap(c => c.requirements)}).every(c => !escaped.some(e => e.id === c.id)));
  const entry = native.find(c => c.id === 'BB-039');
  assert.deepEqual(entry.targets, ['desktop', 'ios', 'android']);
  assert.equal(entry.origin.kind, 'design');
  for (const target of ['desktop', 'ios', 'android']) {
    assert.ok(selectCases(real, {today: '2026-11-14', target}).some(c => c.id === entry.id));
  }
});

// --- requirement id extraction ----------------------------------------------------------------

test('requirementIds finds each family once and ignores look-alikes', () => {
  assert.deepEqual(requirementIds('fix (REQ-STUDIO-FREE-START) TUX-SP-14A US-04 PRA-01 CGP-CHAT-R-012 REQ-STUDIO-FREE-START MFR-02 MENT-04'),
    ['REQ-STUDIO-FREE-START', 'TUX-SP-14A', 'US-04', 'PRA-01', 'CGP-CHAT-R-012', 'MFR-02', 'MENT-04']);
  // negative controls: lowercase, a bare prefix, an issue number
  assert.deepEqual(requirementIds('req-studio-x, REQ- alone, #2094, US-4, MFR-2, MFR-002, mfr-02, MENT-4, MENT-004, ment-04'), []);
});

test('idsFromDiff counts changed lines only, not context or file headers', () => {
  const diff = [
    'diff --git a/docs/studio-requirements.md b/docs/studio-requirements.md',
    '--- a/docs/studio-requirements.md',
    '+++ b/docs/studio-requirements.md',
    '@@ -1,3 +1,3 @@ REQ-HEADER-CONTEXT',
    ' | REQ-UNCHANGED | context |',
    '-| REQ-I14 | old |',
    '+| REQ-I14 | new, see TUX-COND-02 |',
  ].join('\n');
  assert.deepEqual(idsFromDiff(diff), ['REQ-I14', 'TUX-COND-02']);
});

test('linkedTouched: a touched child reaches its parent; a touched parent does not reach a child', () => {
  assert.deepEqual(linkedTouched(['REQ-L12'], ['REQ-L12-14']), ['REQ-L12']);
  assert.deepEqual(linkedTouched(['REQ-L12-14'], ['REQ-L12']), []);
  assert.deepEqual(linkedTouched(['REQ-L1'], ['REQ-L12']), []);
});

// --- selection --------------------------------------------------------------------------------

test('selectCases: P0 always, touched requirements, recent escapes; nothing else', () => {
  const cases = [
    kase('BB-001', {priority: 'P0'}),
    kase('BB-002', {requirements: ['REQ-TOUCHED']}),
    kase('BB-003', {origin: {kind: 'escaped-bug', date: '2026-10-20', ref: '#2094'}}),
    kase('BB-004'),                                                                  // negative: P1, untouched, design
    kase('BB-005', {origin: {kind: 'escaped-bug', date: '2026-10-06', ref: '#1'}}),  // negative: 14 days old
    kase('BB-006', {priority: 'P0', status: '자동화됨', automated_by: 'ci.yml'}),     // negative: automated
    kase('BB-007', {priority: 'P2', journey: 'CUJ-2', requirements: ['REQ-TOUCHED-SUB']}), // negative: parent touched only
  ];
  const sel = selectCases(book(cases), {touched: ['REQ-TOUCHED'], today: '2026-10-20'});
  assert.deepEqual(sel.map(c => [c.id, c.reasons]), [
    ['BB-001', ['p0']],
    ['BB-002', ['touched:REQ-TOUCHED']],
    ['BB-003', ['escaped:2026-10-20']],
  ]);
});

test('target applies before every selection reason; shared cases keep reasons and retirement rules', () => {
  const b = book([
    kase('BB-001', {priority: 'P0'}),
    kase('BB-002', {targets: ['ios'], priority: 'P0'}),
    kase('BB-003', {targets: ['ios'], requirements: ['MFR-02']}),
    kase('BB-004', {targets: ['ios'], origin: {kind: 'escaped-bug', date: '2026-11-12', ref: '#3771'}}),
    kase('BB-005', {targets: ['desktop', 'ios'], priority: 'P0'}),
    kase('BB-006', {targets: ['ios'], priority: 'P0', status: '자동화됨', automated_by: 'ci.yml'}),
    kase('BB-007', {targets: ['android'], priority: 'P0'}),
  ]);
  const meta = {today: '2026-11-12', touched: ['MFR-02']};
  assert.deepEqual(selectCases(b, meta).map(c => c.id), ['BB-001', 'BB-005']);
  assert.deepEqual(selectCases(b, {...meta, target: 'desktop'}), selectCases(b, meta));
  const selected = selectCases(b, {...meta, target: 'ios'});
  assert.deepEqual(selected.map(c => [c.id, c.reasons]), [
    ['BB-002', ['p0']], ['BB-003', ['touched:MFR-02']], ['BB-004', ['escaped:2026-11-12']], ['BB-005', ['p0']],
  ]);
  assert.deepEqual(selectCases(b, {...meta, target: 'android'}).map(c => c.id), ['BB-007']);
  const json = renderJson(selected, {...meta, target: 'ios'});
  assert.equal(json.target, 'ios');
  assert.deepEqual(json.cases.map(c => c.targets), [['ios'], ['ios'], ['ios'], ['desktop', 'ios']]);
  assert.match(renderMarkdown(b, selected, {...meta, target: 'ios'}), /대상 `ios`/);
});

test('isRecentEscape window is the last 14 days, today included, future excluded', () => {
  const esc = date => ({origin: {kind: 'escaped-bug', date, ref: 'x'}});
  assert.equal(isRecentEscape(esc('2026-10-20'), '2026-10-20'), true);
  assert.equal(isRecentEscape(esc('2026-10-07'), '2026-10-20'), true);
  assert.equal(isRecentEscape(esc('2026-10-06'), '2026-10-20'), false);
  assert.equal(isRecentEscape(esc('2026-10-21'), '2026-10-20'), false);
  assert.equal(isRecentEscape({origin: {kind: 'design', date: '2026-10-20'}}, '2026-10-20'), false);
});

test('renderMarkdown groups by journey, gives a checkbox per case and lists touched ids', () => {
  const b = book([kase('BB-001', {priority: 'P0'}), kase('BB-002', {journey: 'CUJ-2'})]);
  const md = renderMarkdown(b, selectCases(b, {touched: ['REQ-A1'], today: '2026-10-20'}), {touched: ['REQ-A1']});
  assert.match(md, /P0 하나라도 FAIL 이면 승인하지 않습니다/);
  assert.match(md, /\*\*CUJ-1 J1\*\*\n\n- \[ \] \*\*BB-001\*\* P0/);
  assert.match(md, /\*\*CUJ-2 J2\*\*\n\n- \[ \] \*\*BB-002\*\* P1 .*변경 REQ-A1/);
  assert.match(md, /`REQ-A1`/);
});

// End to end over a throwaway git repository: the range since the published release despite a newer draft tag decides.
test('run: touched ids come from commit bodies and requirement-doc diffs since the published release despite a newer draft tag', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hps-cases-'));
  const g = (...a) => execFileSync('git', ['-C', tmp, ...a], {encoding: 'utf8', env: {...process.env,
    GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@x', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@x'}});
  g('init', '-q', '-b', 'main');
  fs.mkdirSync(path.join(tmp, 'docs'), {recursive: true});
  fs.writeFileSync(path.join(tmp, 'docs/studio-requirements.md'), '| REQ-OLD | a |\n| REQ-DOC | b |\n');
  g('add', '.'); g('commit', '-q', '-m', 'feat: before the release (REQ-BEFORE)');
  g('tag', 'v1.0.0');
  g('commit', '-q', '--allow-empty', '-m', 'feat(chat): x (#1)', '-m', 'Body mentions REQ-BODY.');
  fs.writeFileSync(path.join(tmp, 'docs/studio-requirements.md'), '| REQ-OLD | a |\n| REQ-DOC | changed |\n');
  g('commit', '-q', '-am', 'docs: edit a row (#2)');
  g('tag', 'v1.0.1-rc.1');                                 // an rc tag is not a baseline
  const dir = path.join(tmp, 'book');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'journeys.yaml'), 'journeys:\n  - id: CUJ-1\n    title: J\n    goal: g\n');
  const c = (id, req, pri = 'P1') => `  - id: ${id}\n    journey: CUJ-1\n    priority: ${pri}\n    title: t\n    requirements: [${req}]\n    steps:\n      - s\n    expect:\n      - e\n    origin:\n      kind: design\n`;
  fs.writeFileSync(path.join(dir, 'cases.yaml'), `cases:\n${c('BB-001', 'REQ-BODY')}${c('BB-002', 'REQ-DOC')}${c('BB-003', 'REQ-OLD')}${c('BB-004', 'REQ-BEFORE')}${c('BB-005', 'MFR-02', 'P0')}    targets: [ios]\n`);
  g('tag', 'v1.0.1'); // Draft promotion: newer than the release users can install.
  const releaseExec = () => JSON.stringify({tag_name: 'v1.0.0', draft: false, prerelease: false, published_at: '2026-10-20T00:00:00Z'});
  const out = path.join(tmp, 'out');
  const {json, markdown} = run({root: tmp, releaseExec, candidate: 'main', today: '2026-10-20', out, dir});
  assert.equal(json.baseline, 'v1.0.0');
  assert.deepEqual(json.touched_requirements, ['REQ-BODY', 'REQ-DOC']);
  // positive: BB-001 (body), BB-002 (changed doc row); negative: BB-003 (unchanged row), BB-004 (before the tag)
  assert.deepEqual(json.cases.map(x => x.id), ['BB-001', 'BB-002']);
  assert.equal(json.target, 'desktop');
  assert.ok(fs.existsSync(path.join(out, 'cases.json')) && fs.existsSync(path.join(out, 'cases.md')));
  assert.match(markdown, /BB-001/);
  const native = run({root: tmp, baseline: 'v1.0.0', releaseExec: () => { throw new Error('offline'); }, candidate: 'main', today: '2026-10-20', dir, target: 'ios'});
  assert.equal(native.json.target, 'ios');
  assert.deepEqual(native.json.cases.map(c => c.id), ['BB-005']);
  fs.rmSync(tmp, {recursive: true, force: true});
});

// --- --pr: the range from a release PR body ----------------------------------------------------

const FULL = '7c1254eccb6d50d71083f6e5b25255f8c0428252';
const prBody = ({cand = `| Candidate commit | \`${FULL}\` |`, range = '| Range | `v2026.1020.2..7c1254ec` · 42 PRs |'} = {}) => [
  '# Release v2026.1021.0', '', '## 1. Candidate', '',
  '| Item | Value |', '|---|---|',
  cand,
  range,
  '| rc tag | `v2026.1021.0-rc.2` |',
].join('\n');

test('parseReleasePrBody: reads baseline and full candidate sha (positive control)', () => {
  assert.deepEqual(parseReleasePrBody(prBody()), {baseline: 'v2026.1020.2', candidate: FULL});
});

test('parseReleasePrBody: reads the real template rows, so template and parser cannot drift apart', () => {
  const tpl = fs.readFileSync(path.join(here, '../templates/release-pr.md'), 'utf8');
  const filled = tpl
    .replace('{{CANDIDATE_SHA}}', FULL).replace('{{BASELINE}}', 'v2026.1020.2')
    .replace('{{CANDIDATE_SHORT}}', '7c1254ec').replace('{{PR_COUNT}}', '42');
  assert.deepEqual(parseReleasePrBody(filled), {baseline: 'v2026.1020.2', candidate: FULL});
});

test('parseReleasePrBody: a missing, malformed or inconsistent row stops with a named error (negative controls)', () => {
  assert.throws(() => parseReleasePrBody(prBody({cand: '| Candidate | `' + FULL + '` |'})), /no "Candidate commit" row/);
  assert.throws(() => parseReleasePrBody(prBody({cand: '| Candidate commit | `7c1254ec` |'})), /full 40-character/);
  assert.throws(() => parseReleasePrBody(prBody({range: '| Range | `v2026.1020.2 7c1254ec` |'})), /no "Range" row/);
  assert.throws(() => parseReleasePrBody(prBody({range: '| Range | `v2026.1020.2...7c1254ec` |'})), /no "Range" row/);
  assert.throws(() => parseReleasePrBody(prBody({range: '| Range | `v2026.1020.2..deadbeef` |'})), /does not match/);
  assert.throws(() => parseReleasePrBody(''), /no "Candidate commit" row/);
});

test('parseCliArgs: --pr with --json parses; --baseline and --candidate still work alone', () => {
  assert.deepEqual(parseCliArgs(['--pr', '2210', '--json']), {pr: '2210', json: true});
  assert.deepEqual(parseCliArgs(['--baseline', 'v1', '--candidate', 'main', '--today', '2026-10-22']),
    {baseline: 'v1', candidate: 'main', today: '2026-10-22'});
  assert.deepEqual(parseCliArgs([]), {});
});

test('parseCliArgs: --pr conflicts, unknown options, stray arguments and bad numbers stop the run (negative controls)', () => {
  assert.throws(() => parseCliArgs(['--pr', '2210', '--baseline', 'v1']), /do not pass them together/);
  assert.throws(() => parseCliArgs(['--pr', '2210', '--candidate', 'main']), /do not pass them together/);
  assert.throws(() => parseCliArgs(['--prr', '2210']), /Unknown option/);
  assert.throws(() => parseCliArgs(['--baseline', 'v1', '--jsn']), /Unknown option/);
  assert.throws(() => parseCliArgs(['stray']), /positional|Unexpected argument/);
  assert.throws(() => parseCliArgs(['--pr']), /argument missing/);
  assert.throws(() => parseCliArgs(['--pr', 'abc']), /PR number/);
  assert.throws(() => parseCliArgs(['--pr', '0']), /PR number/);
});

test('rangeForPr: asks gh once for the PR and parses the body it returns; a gh failure is not swallowed', () => {
  const asked = [];
  assert.deepEqual(rangeForPr(2210, pr => { asked.push(pr); return prBody(); }), {baseline: 'v2026.1020.2', candidate: FULL});
  assert.deepEqual(asked, [2210]);
  assert.throws(() => rangeForPr(2210, () => { throw new Error('gh: HTTP 403'); }), /HTTP 403/);
  assert.throws(() => rangeForPr(2210, () => '# no table here'), /no "Candidate commit" row/);
});

// --- results schema ---------------------------------------------------------------------------

const goodRun = (over = {}) => ({
  schema: 'hps-blackbox-run/1', pr: 2140, head_sha: 'a'.repeat(40), rc_tag: 'v2026.1021.0-rc.1',
  tester: {kind: 'agent', name: 'codex-pre-tester'}, started_at: '2026-10-21T17:30:00+09:00', finished_at: '2026-10-21T18:10:00+09:00',
  cases: [
    {id: 'BB-001', priority: 'P0', result: 'PASS', attempts: 1, screenshot: 'shots/BB-001.png'},
    {id: 'BB-002', priority: 'P1', result: 'BLOCKED', attempts: 1, note: 'Google 로그인 화면에서 멈춤 (규칙)'},
  ],
  p0_verdict: CLEAR, suggested_cases: [], ...over,
});

test('validateRun: a complete run is valid (positive control)', () => {
  assert.deepEqual(validateRun(goodRun()), []);
  const failing = goodRun({p0_verdict: HOLD, cases: [{id: 'BB-001', priority: 'P0', result: 'FAIL', attempts: 2, screenshot: 's.png', note: '채팅이 열리지 않음'}]});
  assert.deepEqual(validateRun(failing), []);
});

test('validateRun: each rule has a negative control', () => {
  const p0fail = {id: 'BB-001', priority: 'P0', result: 'FAIL', attempts: 2, screenshot: 's.png', note: 'n'};
  const cases = [
    [goodRun({cases: [p0fail]}), /must be "승인 보류 권장"/],
    [goodRun({p0_verdict: HOLD}), /no P0 case failed/],
    [goodRun({cases: [{id: 'BB-001', priority: 'P0', result: 'PASS', attempts: 1}]}), /PASS needs a screenshot/],
    [goodRun({p0_verdict: HOLD, cases: [{...p0fail, attempts: 1}]}), /one retry from a clean profile/],
    [goodRun({cases: [{id: 'BB-002', priority: 'P1', result: 'BLOCKED', attempts: 1}]}), /BLOCKED needs a note/],
    [goodRun({head_sha: 'abc1234'}), /head_sha/],
    [goodRun({rc_tag: 'v2026.1021.0'}), /rc_tag/],
  ];
  for (const [r, want] of cases) assert.ok(validateRun(r).some(p => want.test(p)), `expected ${want}`);
  assert.ok(validateRun(goodRun(), {selected: {cases: [{id: 'BB-001'}, {id: 'BB-009'}]}}).some(p => /BB-009 has no row/.test(p)));
});

test('extractRun reads the JSON block out of a PR comment and refuses a comment without one', () => {
  const comment = `| 케이스 | 결과 |\n|---|---|\n\n<details><summary>결과 JSON</summary>\n\n\`\`\`json\n${JSON.stringify(goodRun())}\n\`\`\`\n</details>`;
  assert.equal(extractRun(comment).pr, 2140);
  assert.throws(() => extractRun('no json here'), /no ```json block/);
});

// --- daily schedule gate ----------------------------------------------------------------------

test('appChanged: app paths count, Service/Chalk/docs/workflows do not', () => {
  assert.deepEqual(appChanged(['extensions/hypeproof-chat/src/a.ts', 'vscodium-base', 'scripts/release/templates/install-mac.sh']).length, 3);
  assert.deepEqual(appChanged(['docs/x.md', 'worker/src/a.ts', 'chalk/a.ts', '.github/workflows/release-cut.yml', 'e2e/a.mjs', 'scripts/release/select-cases.mjs']), []);
});

test('decide: create only on schedule with an app change and no live class; everything else is dry-run or skip', () => {
  const app = ['extensions/hypeproof-chat/src/a.ts'];
  assert.deepEqual(decide({event: 'schedule', appFiles: app, live: 'proceed'}), {run: true, mode: 'create', reason: 'scheduled cut, 1 app file(s) changed, no live class, mode create'});
  assert.equal(decide({event: 'schedule', appFiles: app, live: 'proceed', dailySwitch: 'dry-run'}).mode, 'dry-run');
  // negative controls
  assert.equal(decide({event: 'schedule', appFiles: [], live: 'proceed'}).run, false);
  assert.equal(decide({event: 'schedule', appFiles: app, live: 'blocked'}).run, false);
  assert.equal(decide({event: 'schedule', appFiles: app, live: ''}).run, false);           // freeze check failed: fail closed
  assert.equal(decide({event: 'schedule', appFiles: app, live: 'override'}).run, false);   // no override on a schedule
  // A broken live check is not a quiet skip (2026-10-25..28: HTTP 401 skipped three days with a green run).
  const failed = decide({event: 'schedule', appFiles: app, live: 'blocked', liveReason: 'query_failed'});
  assert.equal(failed.run, false); assert.equal(failed.alarm, true); assert.match(failed.reason, /check failed.*query_failed/);
  assert.equal(decide({event: 'schedule', appFiles: app, live: 'blocked', liveReason: 'bad_payload'}).alarm, true);
  assert.equal(decide({event: 'schedule', appFiles: app, live: ''}).alarm, true);            // no decision written at all
  // A class that really is live stays a quiet skip, until app changes have waited too long for an rc tag.
  assert.equal(decide({event: 'schedule', appFiles: app, live: 'blocked', liveReason: 'live_session', rcAgeHours: 20}).alarm, undefined);
  assert.equal(decide({event: 'schedule', appFiles: app, live: 'blocked', liveReason: 'undecidable_session'}).alarm, undefined);
  const stale = decide({event: 'schedule', appFiles: app, live: 'blocked', liveReason: 'live_session', rcAgeHours: 73});
  assert.equal(stale.alarm, true); assert.match(stale.reason, /last rc tag is 73 h old/);
  // Expected skips and runs carry no alarm.
  assert.equal(decide({event: 'schedule', appFiles: [], live: 'blocked', liveReason: 'query_failed'}).alarm, undefined);
  assert.equal(decide({event: 'schedule', appFiles: app, live: 'proceed', dailySwitch: 'off'}).alarm, undefined);
  assert.equal(decide({event: 'schedule', appFiles: app, live: 'proceed', rcAgeHours: 99}).alarm, undefined);
  assert.equal(decide({event: 'schedule', appFiles: app, live: 'proceed', dailySwitch: 'off'}).run, false);
  assert.equal(decide({event: 'schedule', appFiles: app, live: 'proceed', dailySwitch: 'yes'}).run, false);
  // manual dispatch keeps its input; absent input is a dry run
  assert.equal(decide({event: 'workflow_dispatch', inputMode: 'create'}).mode, 'create');
  assert.equal(decide({event: 'workflow_dispatch'}).mode, 'dry-run');
  assert.equal(decide({event: ''}).mode, 'dry-run');
});

test('a second try cuts only after a cut that stopped, with every check of the first try', () => {
  const app = ['extensions/hypeproof-chat/src/a.ts'];
  const cron = [...RETRY_CRONS][0];
  const retry = over => decide({event: 'schedule', appFiles: app, live: 'proceed', cron, stopped: true, ...over});
  assert.equal(retry().run, true); assert.equal(retry().mode, 'create');
  assert.equal(retry({stopped: false}).run, false);
  // unreadable issues must not switch the second tries off without a sign
  for (const stopped of [null, undefined]) {
    const blind = retry({stopped});
    assert.equal(blind.run, false); assert.equal(blind.alarm, true); assert.match(blind.reason, /could not be read/);
  }
  assert.equal(retry({stopped: false}).alarm, undefined);
  assert.equal(retry({live: 'blocked', liveReason: 'live_session'}).run, false);
  assert.equal(retry({live: ''}).alarm, true);
  assert.equal(retry({appFiles: []}).run, false);
  assert.equal(retry({dailySwitch: 'off'}).run, false);
  assert.equal(retry({dailySwitch: 'dry-run'}).mode, 'dry-run');
  // a release PR that was just opened is not replaced, by the daily cut or a second try
  for (const c of ['0 8 * * *', cron]) assert.equal(retry({cron: c, rcAgeHours: 1.5}).run, false);
  assert.equal(retry({rcAgeHours: 6}).run, true);
  // the daily cut itself does not ask
  assert.equal(decide({event: 'schedule', appFiles: app, live: 'proceed', cron: '0 8 * * *', stopped: false}).run, true);
});

test('cutStopped: only the cut\'s own open issue, newer than the newest rc tag', () => {
  const bot = {login: 'app/github-actions'};
  const issue = (over = {}) => ({title: 'Smoke failed — release v2026.1225.0 stopped', createdAt: '2026-12-24T15:29:59Z', author: bot, ...over});
  const rc = Date.parse('2026-12-22T15:38:00Z');
  assert.equal(cutStopped([issue()], rc), true);
  assert.equal(cutStopped([issue()], null), true);
  assert.equal(cutStopped([issue()], Date.parse('2026-12-25T00:00:00Z')), false);
  assert.equal(cutStopped([issue({title: '[P0] Smoke failed — release v2026.1205.0 stopped'})], rc), false);
  assert.equal(cutStopped([issue({author: {login: 'someone'}})], rc), false);
  assert.equal(cutStopped([issue({createdAt: 'x'})], rc), false);
  assert.equal(cutStopped([], rc), false);
});

test('release-cut.yml: one daily cut, and the second tries the gate knows', () => {
  const workflow = fs.readFileSync(path.resolve(here, '../../../.github/workflows/release-cut.yml'), 'utf8');
  const crons = [...workflow.matchAll(/- cron: "([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(crons.filter(c => !RETRY_CRONS.has(c)), ['0 8 * * *']);
  assert.deepEqual(new Set(crons.filter(c => RETRY_CRONS.has(c))), RETRY_CRONS);
  assert.match(workflow, /SCHEDULE: \$\{\{ github\.event\.schedule \}\}/);
  assert.match(workflow, /daily-gate\.mjs --cron "\$\{SCHEDULE:-\}"/);
});

test('the release PR template puts the rc one-liner first and carries the case checklist', () => {
  const tpl = fs.readFileSync(path.join(here, '../templates/release-pr.md'), 'utf8');
  assert.ok(tpl.indexOf('{{INSTALL_ONELINER}}') < tpl.indexOf('## 1. Candidate'));
  assert.ok(tpl.indexOf('{{INSTALL_WINDOWS}}') < tpl.indexOf('## 1. Candidate'), 'the Windows rc command sits next to the Mac one');
  for (const k of ['{{BLACKBOX_CASES}}', '{{CHANGED_REQUIREMENTS}}']) assert.ok(tpl.includes(k), k);
});

// The latest-release API excludes drafts and prereleases; still validate its response.
test('published baseline uses the release API and rejects unavailable or invalid metadata', () => {
  const valid = {tag_name: 'v2026.1109.0', draft: false, prerelease: false, published_at: '2026-11-09T00:00:00Z'};
  assert.equal(lastPublishedRelease((command, args) => {
    assert.equal(command, 'gh');
    assert.deepEqual(args, ['api', 'repos/hypeproof/hypeproof-studio/releases/latest']);
    return JSON.stringify(valid);
  }), valid.tag_name);
  for (const bad of [null, {}, {...valid, draft: true}, {...valid, prerelease: true},
    {...valid, published_at: null}, {...valid, tag_name: 'v2026.1113.0-rc.1'}, {...valid, tag_name: '../main'}]) {
    assert.throws(() => lastPublishedRelease(() => JSON.stringify(bad)), /not a published stable/);
  }
  assert.throws(() => lastPublishedRelease(() => { throw new Error('HTTP 404'); }), /refusing a tag fallback/);
  assert.throws(() => lastPublishedRelease(() => 'bad json'), /refusing a tag fallback/);
  assert.throws(() => publishedBaseline(() => { throw new Error('missing or divergent tag'); }, 'candidate', () => JSON.stringify(valid)),
    /missing locally or is not an ancestor/);
});

test('the gate job may read the issues that a second try asks for', () => {
  const workflow = fs.readFileSync(path.resolve(here, '../../../.github/workflows/release-cut.yml'), 'utf8');
  const [head, jobs] = workflow.split('\njobs:\n');
  assert.match(head, /^permissions:\n(?: {2}\S.*\n)* {2}issues: read$/m);
  const gate = jobs.split('\n  alarm:')[0];
  assert.doesNotMatch(gate, /permissions:/, 'a block of its own would drop issues: read');
  const decide = gate.slice(gate.indexOf('      - name: Decide'));
  assert.match(decide, /GH_TOKEN: \$\{\{ github\.token \}\}/);
  assert.doesNotMatch(decide, /continue-on-error/);
});

test('scheduled gate receives read authentication for published-release lookup', () => {
  const workflow = fs.readFileSync(path.resolve(here, '../../../.github/workflows/release-cut.yml'), 'utf8');
  const gate = workflow.split('\n  gate:')[1].split('\n  alarm:')[0];
  const decisionStep = gate.slice(gate.indexOf('      - name: Decide'));
  assert.match(decisionStep, /GH_TOKEN: \$\{\{ github.token \}\}/);
  assert.match(decisionStep, /run: node scripts\/release\/daily-gate\.mjs/);
});
