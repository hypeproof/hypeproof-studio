// #5401 — the safety item's time text must not depend on the runtime locale. Runs safety-signal.test.mjs (which
// asserts the exact HH:MM:SS of the block) under two locales. A control first proves the locale setting really reaches
// Intl here, so the two runs cannot pass only because the locale was ignored.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const node = (args, lang) => spawnSync(process.execPath, args, {encoding: 'utf8', env: {...process.env, LANG: lang, LC_ALL: lang}});
const probe = (lang) => node(['-e', 'process.stdout.write(new Date(Date.UTC(2026,9,21,5,0,0)).toLocaleTimeString([], {hour12:false}))'], lang).stdout;

// Control: the default locale follows LANG/LC_ALL in this runtime (Korean text under ko_KR, digits under en_US).
assert.match(probe('ko_KR.UTF-8'), /시/, 'ko_KR reaches Intl: the default time text is Korean');
assert.match(probe('en_US.UTF-8'), /^\d{2}:\d{2}:\d{2}$/, 'en_US reaches Intl: the default time text is HH:MM:SS');

const test = fileURLToPath(new URL('./safety-signal.test.mjs', import.meta.url));
for (const lang of ['ko_KR.UTF-8', 'en_US.UTF-8']) {
  const r = node(['--experimental-strip-types', test], lang);
  assert.equal(r.status, 0, `safety-signal under ${lang}:\n${(r.stdout + r.stderr).slice(-1500)}`);
}
console.log('PASS safety-signal-locale: control + 2 locales');
