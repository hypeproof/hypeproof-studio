// REQ-STUDIO-PAGE-FILE — one html file from the learner's page: what goes in, what is reported, the file name, the keys.
//   node --experimental-strip-types test/page-file.smoke.mjs
import assert from 'node:assert/strict';
import { numbered, pageFileName, singlePage } from '../src/pageFile.ts';
import { carriesCredential, carriesServiceKey } from '../src/workExport.ts';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const folder = (files) => ({ read: (rel) => (rel in files ? Buffer.from(files[rel]) : null), files: () => Object.keys(files) });
const make = (html, files = {}, rel = 'index.html', limit) => singlePage({ rel, html }, folder({ [rel]: html, ...files }), limit);
/** The text behind the first data: address of a type. */
const inside = (html, type) => Buffer.from(new RegExp(`data:${type}(?:;charset=utf-8)?;base64,([A-Za-z0-9+/=]*)`).exec(html)[1], 'base64').toString('utf8');
let checks = 0;
const check = (what, fn) => { try { fn(); checks++; } catch (e) { e.message = `${what}: ${e.message}`; throw e; } };

check('a page without files beside it stays as it is, with the UTF-8 mark in front', () => {
  const html = '<!doctype html><title>가</title><script>const KEY="best"; if (a < b) go("<img src=x>")</script><!-- <script src="old.js"></script> -->';
  assert.deepEqual({ ...make(html), sources: null }, { html: '\uFEFF' + html, sources: null, leftOut: [], online: false, keeps: false });
  assert.equal(make('\uFEFF' + html).html, '\uFEFF' + html, 'one mark, not two');
});
check('scripts, styles, pictures and sounds go in where their name stood', () => {
  const one = make('<link rel=stylesheet href=css/a.css><script defer src="./engine.js?v=2"></script><img alt="x" src=\'img/%EA%B3%A0%EC%96%91%EC%9D%B4.png\'><audio src="s.mp3"></audio>',
    { 'css/a.css': 'body{background:url("../img/고양이.png")}', 'engine.js': 'new Audio("s.mp3").play()', 'img/고양이.png': PNG, 's.mp3': 'ID3' });
  assert.deepEqual(one.leftOut, []);
  assert.match(one.html, /<script defer src="data:text\/javascript;charset=utf-8;base64,/, 'defer keeps its meaning');
  assert.match(one.html, /<img alt="x" src='data:image\/png;base64,/);
  assert.match(inside(one.html, 'text/css'), /url\(data:image\/png;base64,/, 'read from the folder of the stylesheet');
  assert.match(inside(one.html, 'text/javascript'), /new Audio\("data:audio\/mpeg;base64,/);
  assert.equal(one.sources.length, 5, 'the page and four files, each once');
});
check('srcset, style, on-handlers and a checksum', () => {
  const one = make('<img srcset="a.png 1x, b.png 2x"><div style="background:url(a.png)" onclick="show(\'b.png\')"></div><script src="e.js" integrity="sha256-old"></script>', { 'a.png': PNG, 'b.png': PNG, 'e.js': '1' });
  assert.doesNotMatch(one.html, /[ab]\.png/);
  assert.match(one.html, / 1x, data:image\/png;base64,[^ ]+ 2x"/);
  assert.match(one.html, /integrity=""/);
  assert.deepEqual(one.leftOut, []);
});
check('what cannot go in is named, a script as code', () => {
  const left = (html, files) => make(html, files).leftOut;
  assert.deepEqual(left('<a href="two.html">다음</a>', { 'two.html': 'x' }), [{ name: 'two.html', code: false }]);
  assert.deepEqual(left('<script type="module">import {a} from "./a.js"</script>', { 'a.js': 'export const a=1' }), [{ name: 'a.js', code: true }]);
  assert.deepEqual(left('<script>new Worker("w.js")</script>', { 'w.js': '1' }), [{ name: 'w.js', code: true }]);
  assert.deepEqual(left('<script>img.src = "img/" + n + ".png"</script>', { 'img/1.png': PNG, 'notes.txt': 'x' }), [{ name: '1.png', code: false }]);
  assert.deepEqual(left('<script>img.src = `img/${n}.png`</script>', { 'img/1.png': PNG }), [{ name: '1.png', code: false }]);
  assert.deepEqual(left('<img src="big.png">', {}), [], 'a file that is not there is missing in Studio too');
  assert.deepEqual(make('<img src="big.png">', { 'big.png': Buffer.alloc(50) }, 'index.html', 40).leftOut, [{ name: 'big.png', code: false }], 'too large');
  assert.deepEqual(left('<p>my a.png story</p>', { 'aa.png': PNG }), [], 'part of a name is not the name');
  assert.deepEqual(left('<meta http-equiv="Content-Security-Policy" content="script-src \'self\'"><script src="e.js"></script>', { 'e.js': '1' }), [{ name: 'e.js', code: true }]);
});
check('a stylesheet that imports itself ends', () => assert.ok(make('<link rel="stylesheet" href="a.css">', { 'a.css': '@import "a.css"; b{}' }).html));
check('a page in a folder reads from its own folder and never above the work folder', () => {
  const one = make('<img src="../a.png"><img src="../../a.png">', { 'a.png': PNG }, 'game/index.html');
  assert.match(one.html, /<img src="data:image\/png[^>]*><img src="\.\.\/\.\.\/a\.png">/);
});
check('a page that needs the internet says so', () => {
  assert.equal(make('<script src="https://cdn.example/x.js"></script>').online, true);
  assert.equal(make('<script>fetch("https://api.example/x")</script>').online, true);
  assert.equal(make('<a href="https://example.org">link</a><svg xmlns="http://www.w3.org/2000/svg"></svg>').online, false);
});
check('a page that writes into the browser\'s storage is known, one that only reads or names it is not', () => {
  const keeps = (js, files) => make(`<title>a</title><script>${js}</script>`, files).keeps;
  for (const js of ["localStorage.setItem('best', 3)", "sessionStorage.setItem(KEY, x)", "const s = window.localStorage; s.setItem('a', 1)", "localStorage.best = 3", "localStorage['best'] = 3", "indexedDB.open('notes', 1)"]) assert.equal(keeps(js), true, js);
  for (const js of ["best = 3", "show(localStorage.getItem('best'))", "// localStorage.setItem('best', 3)", "/* localStorage.setItem('best', 3) */ go()", "if (localStorage.best == 3) go()", "map.setItem('a', 1)"]) assert.equal(keeps(js), false, js);
  assert.equal(make('<p>localStorage.setItem("a", 1)</p>').keeps, false, 'a text on the page is no script');
  assert.equal(make('<button onclick="localStorage.setItem(\'a\', 1)">').keeps, true);
  assert.equal(make('<script src="engine.js"></script>', { 'engine.js': 'localStorage.setItem("a", 1)' }).keeps, true, 'a script that went in');
  assert.equal(make('<title>a</title>', { 'other.js': 'localStorage.setItem("a", 1)' }).keeps, false, 'a file the page does not use');
});
check('the file name', () => {
  const name = (title, avoid) => pageFileName(`<title>${title}</title>`, avoid);
  assert.equal(name('용암 뛰기'), '용암 뛰기.html');
  assert.equal(name('나의 게임: 1/2 "끝"?'), '나의 게임 1 2 끝.html');
  assert.equal(name('a &amp; b'), 'a & b.html');
  assert.equal(name('  ..숨은.. '), '숨은.html');
  assert.equal(name('../../x'), 'x.html');
  for (const t of ['', '...', 'CON', 'nul.txt', '\u202e']) assert.equal(name(t), '내가 만든 화면.html', JSON.stringify(t));
  assert.equal(pageFileName('<h1>no title</h1>'), '내가 만든 화면.html');
  assert.equal(name('Dog-Rabbit-07의 게임', ['dog-rabbit-07']), '내가 만든 화면.html', 'the seat code never stands in a file name');
  assert.equal(name('김하늘의 우주 게임', ['김하늘']), '내가 만든 화면.html', 'nor the name Studio knows');
  assert.equal(name('별 잡기', ['별', '']), '별 잡기.html', 'one letter is no name');
  assert.ok([...name('가'.repeat(300))].length <= 45);
  assert.equal(name('가'.normalize('NFD')), '가.html'.normalize('NFC'), 'one form of 가 for macOS and Windows');
  assert.deepEqual([1, 2, 11].map((n) => numbered('용암 뛰기.html', n)), ['용암 뛰기.html', '용암 뛰기 2.html', '용암 뛰기 11.html']);
});
// Made up at run time, so no key shape stands in the repository.
const j = (...parts) => parts.join('');
check('a real key is found by its form, a name is not', () => {
  const found = (text, secrets = []) => carriesServiceKey(Buffer.from(text), secrets);
  for (const key of [j('sk-', 'ant-api03-', 'Ab1'.repeat(8)), j('sk-', 'proj-', 'Ab1'.repeat(8)), j('AI', 'za', 'Ab1'.repeat(12)), j('gh', 'p_', 'Ab1'.repeat(12)), j('-----BEGIN ', 'PRIVATE KEY-----\nabc')])
    assert.ok(found(`const a = "${key}"`), key.slice(0, 8));
  for (const page of ["const KEY = 'my-game-best-score'", 'const STORAGE_KEY="lava_jump_best_v2"', 'let password = "열려라참깨12"', '<div class="sk-folding-cube-item-2">', 'hpx_bar_player_number_2'])
    assert.ok(!found(page), page);
  assert.ok(carriesCredential(Buffer.from("const KEY = 'my-game-best-score'"), []), 'the export of the whole folder keeps its wide rule');
  assert.ok(found('x my-held-secret-value y', ['my-held-secret-value']), 'what Studio itself holds');
});
console.log(`page file: ${checks} checks passed`);
