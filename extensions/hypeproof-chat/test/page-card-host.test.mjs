// REQ-STUDIO-PAGE-CARD / CGP-ART-R-010 — the real provider (task-workspace harness): a coach turn that changes
// a page posts one card from the turn-end folder diff; 열기 / 폴더에서 보기 reach the preview and revealFileInOS
// only for the card's own rows inside the work folder. Only VS Code APIs are fixtures.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createTaskHarness } from './task-workspace-harness.mjs';

test('a page change posts a card; buttons reach preview and revealFileInOS; outside paths are refused', async () => {
  const root = await mkdtemp(join(tmpdir(), 'page-card-host-'));
  try {
    const work = join(root, 'work');
    const outside = join(root, 'outside');
    await mkdir(work); await mkdir(outside);
    await writeFile(join(outside, 'secret.html'), '<html>secret</html>');
    const f = await createTaskHarness(root);
    f.h.resolveCoachCwd = () => work;
    const shown = [];
    const reloads = [];
    let askFromHeader;
    f.h.preview = { show: async (html, base, ask) => { askFromHeader = ask; shown.push({ html, base: base.fsPath }); }, watchForReload: (uri, read) => { reloads.push(read); } };
    const cards = () => f.posts.filter((m) => m.type === 'pageCardsState').at(-1)?.cards;

    // Negative control first: a turn that changes only a non-page file posts no card.
    let point = await f.h.beginTurnRestore('turn-css');
    await writeFile(join(work, 'style.css'), 'body{}');
    await f.h.endTurnRestore(point, 'turn-css', 'msg-css');
    assert.equal(cards(), undefined, 'no card for a non-HTML change');
    assert.ok(f.h.turnReview, 'the review bar is still offered');

    point = await f.h.beginTurnRestore('turn-page');
    await writeFile(join(work, 'index.html'), '<!doctype html><title>내 게임</title>');
    await symlink(join(outside, 'secret.html'), join(work, 'escape.html'));
    await f.h.endTurnRestore(point, 'turn-page', 'msg-page');
    assert.deepEqual(cards(), [{ turnId: 'turn-page', anchorId: 'msg-page', pages: [{ path: 'index.html', kind: 'added' }] }]);

    await f.handle(f.scoped({ type: 'pageCardOpen', turnId: 'turn-page', path: 'index.html' }));
    const real = await realpath(work);
    assert.deepEqual(shown, [{ html: '<!doctype html><title>내 게임</title>', base: real }]);
    assert.equal(typeof reloads[0], 'function', 'the reload uses the checked reader');
    assert.equal(await reloads[0](), '<!doctype html><title>내 게임</title>');
    // The trusted header binds the checked file, not a path supplied by page script.
    const asks = [];
    const originalAsk = f.h.askAboutFile;
    const originalTaskKey = f.h.turnRestoreTaskKey;
    f.h.askAboutFile = async target => { asks.push(target); };
    assert.equal(typeof askFromHeader, 'function');
    await askFromHeader();
    assert.deepEqual(asks, [join(real, 'index.html')]);
    assert.equal(f.browserState.commands.at(-1), 'hypeproof-chat.panel.focus');
    // REQ-STUDIO-PAGE-WAY-BACK: the open page is read again only in its own folder, task and activity, and again after coming back.
    const originalScope = f.h.annotationScope;
    f.h.resolveCoachCwd = () => outside;
    await askFromHeader();
    assert.equal(await reloads[0](), null, 'another folder: the former page is not read');
    await f.handle(f.scoped({ type: 'pageCardOpen', turnId: 'turn-page', path: 'index.html' }));
    assert.equal(shown.length, 1, 'another folder: the card does not open the former page');
    f.h.resolveCoachCwd = () => work;
    f.h.annotationScope = () => 'another-activity';
    assert.equal(await reloads[0](), null, 'another activity: the former page is not read');
    f.h.annotationScope = originalScope;
    f.h.turnRestoreTaskKey = () => 'another-task';
    assert.equal(await reloads[0](), null, 'another task: the former page is not read');
    await askFromHeader();
    assert.equal(asks.length, 1, 'changed root or task cannot attach the earlier card');
    f.h.turnRestoreTaskKey = originalTaskKey;
    assert.equal(await reloads[0](), '<!doctype html><title>내 게임</title>', 'back in its own task it follows again');
    f.h.askAboutFile = originalAsk;

    await f.handle(f.scoped({ type: 'pageCardReveal', turnId: 'turn-page', path: 'index.html' }));
    assert.deepEqual(f.browserState.commandArgs.at(-1), ['revealFileInOS', { fsPath: join(real, 'index.html'), scheme: 'file' }]);

    const before = f.browserState.commands.length;
    for (const path of ['../outside/secret.html', join(outside, 'secret.html'), 'escape.html']) {
      await f.handle(f.scoped({ type: 'pageCardReveal', turnId: 'turn-page', path }));
      await f.handle(f.scoped({ type: 'pageCardOpen', turnId: 'turn-page', path }));
    }
    assert.equal(f.browserState.commands.length, before, 'no reveal for a refused path');
    assert.equal(shown.length, 1, 'no preview for a refused path');
    assert.equal(cards()[0].notice, '이 페이지를 열 수 없어요. 작업 폴더 안에 그대로 있는지 확인해 주세요.');

    // F4: the click-time re-check, through the real provider. The row the card lists is swapped for a link to
    // an outside page after the turn; both buttons must refuse it (a gate that only checks "is it on the card"
    // or reads by name would pass it).
    await rm(join(work, 'index.html'));
    await symlink(join(outside, 'secret.html'), join(work, 'index.html'));
    const revealsBefore = f.browserState.commands.length;
    await f.handle(f.scoped({ type: 'pageCardOpen', turnId: 'turn-page', path: 'index.html' }));
    await f.handle(f.scoped({ type: 'pageCardReveal', turnId: 'turn-page', path: 'index.html' }));
    assert.equal(shown.length, 1, 'a listed row swapped for a link was opened');
    assert.ok(!shown.some((s) => s.html.includes('secret')), 'outside bytes reached the preview');
    assert.equal(f.browserState.commands.length, revealsBefore, 'a listed row swapped for a link was revealed');

    // A remount asks again and gets the same card back.
    await f.handle(f.scoped({ type: 'pageCardsRequest' }));
    assert.equal(cards()[0].turnId, 'turn-page');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

// #4066 round 3 (verify-r004): the record site itself. The page card's root must be recorded in canonicalFolder's form,
// because the gate re-resolves it (exactRoot). On Linux JS realpath and the native realpath agree, so this case makes
// them disagree on purpose: the bundled pageCardSeam.realpath plays a case-folding volume where the folder opened as
// `work` is `WORK` on disk (WORK is a link to work so both spellings reach the same files). Recording the raw turn root
// (`handle.root`, the round-2 bug) refuses the open and the reveal below.
test('record site: a case-folding volume still opens and reveals the card page (root recorded canonically)', async () => {
  const fs = await import('node:fs');
  const root = await realpath(await mkdtemp(join(tmpdir(), 'page-card-case-')));
  const f = await createTaskHarness(root);
  const seam = f.internals.pageCardSeam;
  try {
    const work = join(root, 'work'), WORK = join(root, 'WORK');
    await mkdir(work); await symlink(work, WORK);
    seam.realpath = (p) => { const r = fs.realpathSync.native(p); return r === work || r.startsWith(work + '/') ? WORK + r.slice(work.length) : r; };
    f.h.resolveCoachCwd = () => work;
    const shown = [];
    f.h.preview = { show: async (html, base) => { shown.push(base.fsPath); }, watchForReload: () => {} };
    const point = await f.h.beginTurnRestore('turn-case');
    await writeFile(join(work, 'index.html'), '<!doctype html><title>대소문자</title>');
    await f.h.endTurnRestore(point, 'turn-case', 'msg-case');
    const cards = f.posts.filter((m) => m.type === 'pageCardsState').at(-1)?.cards;
    assert.equal(cards?.[0]?.pages?.[0]?.path, 'index.html', 'the card was made');
    await f.handle(f.scoped({ type: 'pageCardOpen', turnId: 'turn-case', path: 'index.html' }));
    assert.deepEqual(shown, [WORK], 'opened, under the canonical spelling');
    f.browserState.commandArgs = [];
    await f.handle(f.scoped({ type: 'pageCardReveal', turnId: 'turn-case', path: 'index.html' }));
    const reveals = (f.browserState.commandArgs ?? []).filter((c) => c[0] === 'revealFileInOS');
    assert.equal(reveals.length, 1, 'revealed once');
    assert.equal(reveals[0][1].fsPath, join(WORK, 'index.html'));
  } finally { seam.realpath = null; await rm(root, { recursive: true, force: true }); }
});
