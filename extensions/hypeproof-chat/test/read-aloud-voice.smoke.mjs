// Read-aloud Korean voice choice (Jay, 2026-11-16). No DOM.
//   node --experimental-strip-types test/read-aloud-voice.smoke.mjs
// Evidence (Jay's Mac, `say -v '?'`, ko_KR): Eddy, Flo, Grandma, Grandpa, Reed, Rocko, Sandy, Shelley (Eloquence) and the
// compact Yuna. Chromium lists them sorted by name, so "the first local Korean voice" was Eddy: the strange voice.
// - ranking by voiceURI, matching the iPhone (#4309): premium > enhanced > default quality (compact Yuna before any other,
//   e.g. Windows Heami); Eloquence and novelty voices are never chosen and never listed; compact and premium Yuna sharing a
//   name never confuse it; the default wins ties; a server voice is never chosen;
// - the learner's choice (읽어 주기 목소리) wins while the device has it; a gone choice falls back to the recommended voice and
//   says so; the choice list hides novelty voices and puts the recommended voice first;
// - the real ReadAloud reads with the pick and reports it once per change; a preview reads with one voice and reports nothing;
// - the host's report check, the choice check, the one diagnostic line and the per-computer store.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ReadAloud, chooseKoreanVoice, displayVoiceName, koreanVoiceChoices, koreanVoiceTier, pickKoreanVoice } from '../src/voiceReadAloud.ts';
import { READ_ALOUD_VOICE_HINT_KEY, READ_ALOUD_VOICE_KEY, acceptVoiceChoice, acceptVoicePick, readStoredVoiceUri, voicePickLine } from '../src/readAloudVoicePrefs.ts';

const ko = (name, uri, extra = {}) => ({ name, lang: 'ko-KR', localService: true, voiceURI: uri, ...extra });
// Jay's Mac (ko_KR), in Chromium's order (by name); a few English voices around them.
const JAYS_MAC = [
  { name: 'Albert', lang: 'en-US', localService: true, voiceURI: 'com.apple.speech.synthesis.voice.Albert' },
  ...['Eddy', 'Flo', 'Grandma', 'Grandpa', 'Reed', 'Rocko', 'Sandy', 'Shelley'].map((n) => ko(`${n} (Korean (South Korea))`, `com.apple.eloquence.ko-KR.${n}`)),
  { name: 'Samantha', lang: 'en-US', localService: true, voiceURI: 'com.apple.voice.compact.en-US.Samantha', default: true },
  ko('Yuna', 'com.apple.voice.compact.ko-KR.Yuna'),
];

// ---- the evidence: the old rule read with Eddy ----
const oldRule = (voices) => voices.find((v) => v.localService && /^ko([-_]|$)/i.test(v.lang)) ?? null;
assert.equal(oldRule(JAYS_MAC).name, 'Eddy (Korean (South Korea))', 'red: the first local Korean voice on Jay\'s Mac is Eloquence Eddy');
const jay = chooseKoreanVoice(JAYS_MAC);
assert.deepEqual([jay.voice.voiceURI, jay.tier, jay.candidates], ['com.apple.voice.compact.ko-KR.Yuna', 'compact', 9], 'now: the compact Yuna, never an Eloquence voice');

// ---- the shared cases (config/korean-voice-cases.json): the same file the iOS and Android tests read ----
const CASES = JSON.parse(readFileSync(new URL('../../../config/korean-voice-cases.json', import.meta.url), 'utf8'));
assert.equal(CASES.schema, 'hps-korean-voice-cases/1');
assert.ok(CASES.apple.length >= 5, 'control: the Apple cases are there');
for (const c of CASES.apple) {
  const voices = c.voices.map((v) => ({ name: v.name, lang: v.lang, localService: true, voiceURI: v.identifier }));
  const pick = chooseKoreanVoice(voices);
  assert.equal(pick.voice?.voiceURI ?? null, c.expect, `${c.case}: the pick`);
  assert.equal(pick.tier, c.expect_tier, `${c.case}: the tier`);
  if (c.first_match_was) assert.equal(oldRule(voices).voiceURI, c.first_match_was, `${c.case}: the old first-match rule`);
}
for (const name of CASES.novelty_names) assert.equal(koreanVoiceTier(ko(`${name} (Korean (South Korea))`, 'unknown')), 'novelty', `novelty name ${name}`);

// ---- tiers ----
assert.equal(koreanVoiceTier(ko('Yuna', 'com.apple.voice.premium.ko-KR.Yuna')), 'premium');
assert.equal(koreanVoiceTier(ko('Yuna', 'com.apple.voice.enhanced.ko-KR.Yuna')), 'enhanced');
assert.equal(koreanVoiceTier(ko('Yuna', 'com.apple.voice.compact.ko-KR.Yuna')), 'compact');
assert.equal(koreanVoiceTier(ko('Eddy', 'com.apple.eloquence.ko-KR.Eddy')), 'novelty');
assert.equal(koreanVoiceTier(ko('Grandma (Korean (South Korea))', 'x-unknown')), 'novelty', 'an Eloquence name without its URI');
assert.equal(koreanVoiceTier(ko('Microsoft Heami - Korean (Korean)', 'Microsoft Heami - Korean (Korean)')), 'other', 'Windows Heami');

// ---- choice ----
const ALL_YUNA = [ko('Yuna', 'com.apple.voice.compact.ko-KR.Yuna'), ko('Yuna', 'com.apple.voice.premium.ko-KR.Yuna'), ko('Yuna', 'com.apple.voice.enhanced.ko-KR.Yuna')];
assert.equal(pickKoreanVoice(ALL_YUNA).voiceURI, 'com.apple.voice.premium.ko-KR.Yuna', 'premium wins although all three are named Yuna');
assert.equal(pickKoreanVoice(ALL_YUNA.filter((v) => !v.voiceURI.includes('premium'))).voiceURI, 'com.apple.voice.enhanced.ko-KR.Yuna', 'then enhanced');
assert.equal(pickKoreanVoice([ko('Microsoft Heami - Korean (Korean)', 'Heami')]).name, 'Microsoft Heami - Korean (Korean)', 'Windows: Heami');
assert.deepEqual(chooseKoreanVoice([ko('Eddy', 'com.apple.eloquence.ko-KR.Eddy'), ko('Flo', 'com.apple.eloquence.ko-KR.Flo')]), { voice: null, tier: null, candidates: 2, chosenMissing: false }, 'only Eloquence left: none is chosen, as on iOS (#4309)');
assert.deepEqual(chooseKoreanVoice([]), { voice: null, tier: null, candidates: 0, chosenMissing: false }, 'no Korean voice');
assert.equal(pickKoreanVoice([{ ...ko('Yuna', 'com.apple.voice.premium.ko-KR.Yuna'), localService: false }, ko('Yuna', 'c')]).voiceURI, 'c', 'a server voice is never chosen');
const TWO = [ko('A', 'u-a'), ko('B', 'u-b', { default: true })];
assert.equal(pickKoreanVoice(TWO).voiceURI, 'u-b', 'among equals the default wins');
assert.equal(pickKoreanVoice([ko('A', 'u-a'), ko('B', 'u-b')]).voiceURI, 'u-a', 'then list order (stable, as on iOS)');

// ---- the learner's choice (읽어 주기 목소리) ----
{
  const chose = chooseKoreanVoice(ALL_YUNA, 'com.apple.voice.compact.ko-KR.Yuna');
  assert.deepEqual([chose.voice.voiceURI, chose.tier, chose.chosenMissing], ['com.apple.voice.compact.ko-KR.Yuna', 'compact', false], 'a chosen voice reads although a better one exists');
  const gone = chooseKoreanVoice(ALL_YUNA, 'com.apple.voice.compact.ko-KR.Sora');
  assert.deepEqual([gone.voice.voiceURI, gone.tier, gone.chosenMissing], ['com.apple.voice.premium.ko-KR.Yuna', 'premium', true], 'a gone choice: the recommended voice reads, and the pick says so');
  const eddy = chooseKoreanVoice(JAYS_MAC, 'com.apple.eloquence.ko-KR.Eddy');
  assert.deepEqual([eddy.voice.voiceURI, eddy.chosenMissing], ['com.apple.voice.compact.ko-KR.Yuna', true], 'a novelty voice is never honoured, even as a stored choice');
  const server = chooseKoreanVoice([{ ...ko('Yuna', 'srv'), localService: false }, ko('Yuna', 'com.apple.voice.compact.ko-KR.Yuna')], 'srv');
  assert.equal(server.voice.voiceURI, 'com.apple.voice.compact.ko-KR.Yuna', 'a server voice is never honoured either');
  assert.equal(chooseKoreanVoice(ALL_YUNA, null).chosenMissing, false, 'no choice is not a missing choice');
}

// ---- the choice list: novelty hidden, best first, one entry per voiceURI ----
{
  const jays = koreanVoiceChoices(JAYS_MAC);
  assert.deepEqual(jays.map((c) => [c.uri, c.tier, c.recommended]), [['com.apple.voice.compact.ko-KR.Yuna', 'compact', true]], "Jay's Mac: only the compact Yuna is offered; Eddy, Flo, Grandma and the rest are hidden");
  const all = koreanVoiceChoices([...ALL_YUNA, ko('Yuna', 'com.apple.voice.premium.ko-KR.Yuna'), ko('Microsoft Heami - Korean (Korean)', 'Heami'), ko('Grandma (Korean (South Korea))', 'com.apple.eloquence.ko-KR.Grandma')]);
  assert.deepEqual(all.map((c) => c.tier), ['premium', 'enhanced', 'compact', 'other'], 'best first; the duplicate premium is listed once; Grandma is not listed');
  assert.deepEqual(all.map((c) => c.recommended), [true, false, false, false], 'only the first is recommended');
  assert.equal(all[0].uri, chooseKoreanVoice(all.map((c) => c.voice)).voice.voiceURI, 'the recommended entry is the voice the reading picks');
  assert.equal(displayVoiceName(ko('Microsoft Heami - Korean (Korean)', 'h')), 'Microsoft Heami', 'Windows name without its language suffix');
  assert.equal(displayVoiceName(ko('Yuna (Korean (South Korea))', 'y')), 'Yuna');
}

// ---- the real ReadAloud ----
{
  const spoken = [], reports = [];
  let voices = JAYS_MAC;
  const env = {
    synth: { getVoices: () => voices, cancel() {}, speak: (u) => spoken.push(u) },
    makeUtterance: (text) => ({ text, onend: null, onerror: null, lang: '', rate: 1, voice: null }),
    chosenVoiceUri: () => null,
    onVoicePicked: (p) => reports.push([p.voice?.voiceURI, p.tier, p.candidates]),
  };
  const r = new ReadAloud(env);
  r.play('a1', '안녕하세요.');
  assert.equal(spoken[0].voice.voiceURI, 'com.apple.voice.compact.ko-KR.Yuna', 'it reads with Yuna');
  assert.equal(spoken[0].lang, 'ko-KR');
  assert.deepEqual(r.lastPick.tier, 'compact');
  r.stop(); r.play('a2', '두 번째 답이에요.'); r.stop();
  assert.deepEqual(reports, [['com.apple.voice.compact.ko-KR.Yuna', 'compact', 9]], 'reported once while the pick is the same');
  voices = [...JAYS_MAC, ko('Yuna', 'com.apple.voice.premium.ko-KR.Yuna')];
  r.play('a3', '세 번째.'); r.stop();
  assert.deepEqual(reports.at(-1), ['com.apple.voice.premium.ko-KR.Yuna', 'premium', 10], 'a new pick is reported again');
  // 들어 보기: one voice, the pick is neither changed nor reported; a voice the device does not have starts nothing.
  const before = reports.length;
  const started = r.play('voice-preview:x', '안녕하세요.', undefined, 'com.apple.voice.compact.ko-KR.Yuna');
  assert.equal(started.started, true);
  assert.equal(spoken.at(-1).voice.voiceURI, 'com.apple.voice.compact.ko-KR.Yuna', 'the preview reads with the voice asked for, not the recommended premium');
  assert.equal(r.lastPick.voice.voiceURI, 'com.apple.voice.premium.ko-KR.Yuna', 'the reading pick is untouched');
  r.stop();
  const n = spoken.length;
  assert.equal(r.play('voice-preview:y', '안녕하세요.', undefined, 'com.apple.eloquence.ko-KR.Eddy').started, false, 'a novelty voice cannot be previewed');
  assert.equal(r.play('voice-preview:z', '안녕하세요.', undefined, 'gone').started, false, 'nor a voice the device does not have');
  assert.equal(spoken.length, n, 'nothing spoken for them');
  assert.equal(reports.length, before, 'a preview reports nothing');
}

// ---- the host half ----
assert.equal(readStoredVoiceUri('com.apple.voice.premium.ko-KR.Yuna'), 'com.apple.voice.premium.ko-KR.Yuna');
for (const junk of [undefined, null, 3, '', 'x'.repeat(300)]) assert.equal(readStoredVoiceUri(junk), null, `junk ${String(junk).slice(0, 10)}`);
assert.deepEqual(acceptVoicePick({ uri: 'com.apple.voice.compact.ko-KR.Yuna', name: 'Yuna', tier: 'compact', candidates: 9 }), { uri: 'com.apple.voice.compact.ko-KR.Yuna', name: 'Yuna', tier: 'compact', candidates: 9 });
assert.equal(acceptVoicePick({ uri: null, name: '', tier: null, candidates: 0 }).tier, 'none');
for (const junk of [{}, { tier: 'great', candidates: 1 }, { tier: 'compact', candidates: -1 }, { tier: 'compact', candidates: 1.5 }]) assert.equal(acceptVoicePick(junk), null, JSON.stringify(junk));
assert.equal(acceptVoicePick({ uri: 'u', name: 'Yu\nna\u202e', tier: 'compact', candidates: 1 }).name, 'Yu na', 'control and bidi characters never reach the log');
assert.equal(voicePickLine({ uri: 'u', name: 'Yuna', tier: 'compact', candidates: 9 }), '[voice] read-aloud voice: compact "Yuna", 9 Korean voices on this device');
assert.equal(voicePickLine({ uri: null, name: '', tier: 'none', candidates: 0 }), '[voice] read-aloud: no Korean voice on this device (0 of 0)');
assert.equal(READ_ALOUD_VOICE_KEY, 'hypeproofChat.readAloudVoice');
assert.equal(READ_ALOUD_VOICE_HINT_KEY, 'hypeproofChat.readAloudVoiceHint');
const src = readFileSync(new URL('../src/chatPanelProvider.ts', import.meta.url), 'utf8');
const at = src.indexOf('case "readAloudVoicePicked":');
assert.ok(at > 0, 'the provider handles the report');
const body = src.slice(at, src.indexOf('case "setReadAloudVoice":', at));
assert.ok(body.length > 0 && body.length < 600, 'the report case is read on its own');
assert.match(body, /const pick = acceptVoicePick\(msg\);\s*if \(!pick\) return;/, 'junk is dropped');
assert.match(body, /this\.coachLine\(voicePickLine\(pick\)\)/, 'one diagnostic line, kept for a problem report');
assert.doesNotMatch(body, /globalState\.update/, 'the automatic pick is not stored: only an explicit choice is');
const setAt = src.indexOf('case "setReadAloudVoice":');
assert.ok(setAt > 0, 'the provider handles the choice');
const setBody = src.slice(setAt, src.indexOf('return;\n      }', setAt));
assert.match(setBody, /const uri = acceptVoiceChoice\(msg\.uri\);\s*if \(uri === undefined\) return;/, 'a refused choice changes nothing');
assert.match(setBody, /globalState\.update\(READ_ALOUD_VOICE_KEY, uri \?\? undefined\)/, 'kept per computer; null clears it');
assert.match(setBody, /this\.postConfig\(\)/, 'the webview hears it back');
assert.equal(acceptVoiceChoice('com.apple.voice.enhanced.ko-KR.Yuna'), 'com.apple.voice.enhanced.ko-KR.Yuna');
assert.equal(acceptVoiceChoice(null), null, 'null: back to the recommended voice');
for (const junk of [undefined, 3, '', 'x'.repeat(300), 'a\nb', 'Yu\u202ena', '  padded ']) assert.equal(acceptVoiceChoice(junk), undefined, `refused ${JSON.stringify(junk)}`);
assert.equal(voicePickLine({ uri: 'u', name: 'Yuna', tier: 'premium', candidates: 3, chosenMissing: true }), '[voice] read-aloud voice: premium "Yuna", 3 Korean voices on this device (the chosen voice is gone; reading with the recommended one)');
assert.equal(acceptVoicePick({ uri: 'u', name: 'Yuna', tier: 'premium', candidates: 3, chosenMissing: true }).chosenMissing, true);
assert.equal(acceptVoicePick({ uri: 'u', name: 'Eddy', tier: 'novelty', candidates: 3 }), null, 'a novelty pick is not a report this build can make');
assert.match(src, /\.\.\.\(readAloudVoice \? \{ readAloudVoice \} : \{\}\)/, 'the config carries it only once set');
assert.doesNotMatch(src, /setKeysForSync\s*(\?\.)?\s*\([^)]*READ_ALOUD_VOICE/, 'never synced');
console.log('PASS: Korean voice ranking (Jay\'s Mac evidence, iOS parity), the choice and its list, ReadAloud pick, preview and report, host store and diagnostic line');
