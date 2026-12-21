// Real composer -> App bridge -> streamed tool/answer -> completion -> ChatPanel.
// No component stubs, private helpers, source matching, or manual completion scroll.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync } from 'node:fs';
import { THEMES } from './lib/vscode-default-themes.mjs';
import { findChromium, launch } from './lib/headless-chromium.mjs';

const bin = findChromium();
assert.ok(bin, 'Chromium is required for turn-result-first-line-in-viewport');
const dir = fileURLToPath(new URL('../webview-ui/', import.meta.url));
const built = await build({ entryPoints: [dir + 'src/main.tsx'], bundle: true, write: false,
  outdir: 'turn-result-assets', format: 'iife', platform: 'browser', loader: { '.svg': 'dataurl' }, logLevel: 'silent' });
const css = built.outputFiles.find(f => f.path.endsWith('.css')).text;
const script = built.outputFiles.find(f => f.path.endsWith('.js')).text;
const b = await launch(bin);
const settle = (ms = 100) => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(expression) {
  for (const deadline = Date.now() + 5000; Date.now() < deadline;) {
    assert.deepEqual(await b.evaluate('window.errors ?? []'), [], `browser errors while waiting for ${expression}`);
    if (await b.evaluate(expression)) return;
    await settle(25);
  }
  const state = await b.evaluate(`({online:navigator.onLine, errors:window.errors,
    posted:window.sent?.map(m=>m.type), draft:document.querySelector('.hps-input textarea')?.value,
    notice:document.querySelector('.hps-input-area')?.innerText})`);
  assert.fail(`UI did not settle: ${expression}; ${JSON.stringify(state)}`);
}
async function send(data) {
  await b.evaluate(`window.dispatchEvent(new MessageEvent('message', {data:${JSON.stringify(data)}}))`);
  await settle();
}
const config = {
  proxyUrl: 'https://synthetic.invalid/v1', model: 'sonnet', hasToken: true,
  coach: { name: '코치', personality: '', configured: true },
  activity: { id: 'synthetic-activity', name: '연습 작업', kind: 'personal', workspace: '/synthetic', verified: true },
  taskWorkspace: { scope: 'synthetic', revision: 1, activeTaskId: 'task', sourceSelection: null,
    tasks: [{ id: 'task', title: '페이지 연습', createdAt: 1, updatedAt: 1, messageCount: 0 }] },
  profile: { profile_id: 'synthetic', activity_kind: 'personal', observation: null, lesson: null, rehearsal: null,
    welcome: { greeting_md: '안녕하세요' }, model_selection: null,
    ux: { coach: { naming_mode: 'fixed', fallback_name: '코치' }, suggestions: { initial: [], follow_up: [] },
      hints: { short_input: { enabled: false }, roll_input_button: { enabled: false } }, retry_button: { enabled: true } } },
  textSize: 'base', reduceMotion: true,
};
const earlier = Array.from({ length: 30 }, (_, i) => ({ id: `old-${i}`, role: i % 2 ? 'assistant' : 'user',
  content: `이전 대화 ${i + 1}`, createdAt: i + 1 }));
const longAnswer = ['페이지 작성을 마쳤어요.', ...Array.from({ length: 99 }, (_, i) => `확인할 내용 ${i + 2}`)].join('\n\n');
const shortAnswer = '페이지 작성을 마쳤어요.\n\n만든 내용을 확인해 주세요.';
const version = 'sha256:abcdef0123456789';
const addresses = ['http://localhost:3000', 'http://127.0.0.1:3000', 'http://[::1]:3000'];
function card(turnId, anchorId) {
  return { turnId, anchorId, pages: [{ path: 'index.html', kind: 'added',
    presentation: { versionId: version, title: '연습 페이지', status: 'unchecked', thumbnail: { state: 'failed' } } }] };
}
function review(turnId) {
  return { turnId, state: 'open', added: ['index.html'], changed: [], deleted: [], notCovered: [],
    files: [{ path: 'index.html', added: 1, removed: 0, lines: [{ kind: 'added', text: '<h1>연습</h1>' }] }] };
}
async function load(dark = false, compact = false, nameCoach = false) {
  await b.send('Page.navigate', { url: 'about:blank' });
  const vars = Object.entries(THEMES[dark ? 'Dark+' : 'Light+'])
    .filter(([k, v]) => typeof v === 'string' && !['kind', 'file'].includes(k))
    .map(([k, v]) => `--vscode-${k.replaceAll('.', '-')}:${v}`).join(';');
  await b.load(`<!doctype html><html style="${vars}"><head><style>${css}</style></head>
    <body class="${dark ? 'vscode-dark' : 'vscode-light'}"><div id="root"></div><script>
    // Host replies are simulated; the gate jail's network interfaces must not decide whether the composer can send.
    window.fixtureOnline=true;Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>window.fixtureOnline});
    window.sent=[];window.errors=[];window.addEventListener('error',e=>errors.push(e.message));
    window.addEventListener('unhandledrejection',e=>errors.push(String(e.reason)));
    if(!crypto.randomUUID){let n=0;crypto.randomUUID=()=>'00000000-0000-4000-8000-'+String(++n).padStart(12,'0');}
    window.acquireVsCodeApi=()=>({postMessage:m=>sent.push(m),getState:()=>undefined,setState:()=>{}});
    </script><script>${script.replaceAll('</script', '<\\/script')}</script></body></html>`,
    { width: 1440, height: 900, dark, appReady: true });
  if (nameCoach) {
    // The same ChatPanel must survive both directions through its early naming return.
    await send({ type: 'config', config });
    await waitFor("!!document.querySelector('.hps-input textarea')");
    await send({ type: 'config', config: { ...config, coach: { ...config.coach, configured: false },
      profile: { ...config.profile, ux: { ...config.profile.ux, coach: { ...config.profile.ux.coach,
        naming_mode: 'user_names_it', naming_prompt_md: '코치 이름을 정해 주세요', personality_prompt_md: '' } } } } });
    await waitFor("!!document.querySelector('.hps-naming-input')");
    await b.evaluate("document.querySelector('.hps-naming-input').focus()");
    await b.send('Input.insertText', { text: '연습 코치' });
    await b.evaluate("document.querySelector('.hps-naming-btn').click()");
    await waitFor("sent.some(m=>m.type==='saveCoach' && m.name==='연습 코치')");
  }
  await send({ type: 'config', config: { ...config, profile: { ...config.profile,
    ux: { ...config.profile.ux, ...(compact ? { coach_layout: 'compact' } : {}) } } } });
  await send({ type: 'history', messages: earlier });
  await waitFor("!!document.querySelector('.hps-input textarea')");
  // Preview is a separate host panel; no preview-open action is sent in this fixture.
  assert.equal(await b.evaluate("sent.some(m=>m.type==='pageCardOpen')"), false);
}
async function start(turnId, answer = longAnswer, reconnect = false) {
  const before = await b.evaluate("sent.filter(m=>m.type==='sendMessage').length");
  await b.evaluate("document.querySelector('.hps-input textarea').focus()");
  await b.send('Input.insertText', { text: '연습 페이지를 만들어 줘' });
  await waitFor("!document.querySelector('.hps-btn-send').disabled");
  assert.equal(await b.evaluate("document.querySelector('.hps-input textarea').value"), '연습 페이지를 만들어 줘');
  if (reconnect) {
    // Keep the real offline guard in the user path: refusal preserves the draft, and reconnect
    // alone never sends. Only the next explicit send click may start this successful write turn.
    await b.evaluate("window.fixtureOnline=false;window.dispatchEvent(new Event('offline'))");
    await waitFor("!!document.querySelector('[data-testid=offline-banner]')");
    await b.evaluate("document.querySelector('.hps-btn-send').click()");
    await settle();
    assert.equal(await b.evaluate("sent.filter(m=>m.type==='sendMessage').length"), before);
    assert.equal(await b.evaluate("document.querySelector('.hps-input textarea').value"), '연습 페이지를 만들어 줘');
    assert.ok((await b.evaluate("document.querySelector('.hps-input-area').innerText")).includes('지금은 인터넷이 끊겨서 보내지 않았어요.'));
    await b.evaluate("window.fixtureOnline=true;window.dispatchEvent(new Event('online'))");
    await waitFor("!document.querySelector('[data-testid=offline-banner]')");
    assert.equal(await b.evaluate("sent.filter(m=>m.type==='sendMessage').length"), before, 'reconnecting does not send automatically');
  }
  assert.equal(await b.evaluate('navigator.onLine'), true, 'successful write fixture is online');
  await b.evaluate("document.querySelector('.hps-btn-send').click()");
  await waitFor(`sent.filter(m=>m.type==='sendMessage').length===${before + 1}`);
  const request = await b.evaluate("sent.filter(m=>m.type==='sendMessage').at(-1)");
  assert.equal(request.text, '연습 페이지를 만들어 줘');
  await send({ type: 'streamStart', streamId: turnId, messageId: `${turnId}-answer`, userMessageId: request.userMessageId });
  await send({ type: 'toolLog', streamId: turnId, id: `${turnId}-write`, icon: 'file', label: '파일 쓰기 index.html', state: 'done' });
  await send({ type: 'streamChunk', streamId: turnId, delta: answer });
  const answerId = await b.evaluate("[...document.querySelectorAll('.hps-msg-assistant')].at(-1).dataset.messageId");
  return { turnId, answerId, request };
}
async function finish(turn) {
  // Sample the first rendered completion frame, before delayed host result updates.
  await b.evaluate(`window.firstReplyFrame=null;requestAnimationFrame(function sample(){
    if(!document.querySelector('[data-message-id="${turn.answerId}"] .hps-answer-actions')){requestAnimationFrame(sample);return;}
    window.firstReplyFrame=${lineProbe(turn)};
  })`);
  await send({ type: 'streamEnd', streamId: turn.turnId });
  await waitFor(`!!document.querySelector('[data-message-id="${turn.answerId}"] .hps-answer-actions')`);
  await waitFor('!!window.firstReplyFrame');
  await settle(250); // Allow ResizeObserver and catch-up layout to run too.
}
async function results(turn, order = ['page', 'review']) {
  for (const kind of order) await send(kind === 'page'
    ? { type: 'pageCardsState', cards: [card(turn.turnId, turn.answerId)] }
    : { type: 'turnReviewState', view: review(turn.turnId) });
}
const lineProbe = turn => `(()=>{
  const list=document.querySelector('.hps-messages'), body=document.querySelector('[data-message-id="${turn.answerId}"] .hps-msg-body');
  const walker=document.createTreeWalker(body,NodeFilter.SHOW_TEXT); let n;
  while((n=walker.nextNode())&&!n.textContent.trim()){}
  const range=document.createRange();range.selectNodeContents(n);
  const line=[...range.getClientRects()].find(r=>r.height>0&&r.width>0), v=list.getBoundingClientRect();
  const composer=document.querySelector('.hps-input-area').getBoundingClientRect();
  return {top:line.top,bottom:line.bottom,viewTop:Math.max(0,v.top),viewBottom:Math.min(v.bottom,composer.top,innerHeight),
    text:n.textContent,width:innerWidth,height:innerHeight};
})()`;
async function firstLine(turn) {
  for (const g of [await b.evaluate('window.firstReplyFrame'), await b.evaluate(lineProbe(turn))]) {
    assert.ok(g, 'the first completed animation frame was sampled');
    assert.equal(g.width, 1440); assert.equal(g.height, 900);
    assert.equal(g.text, '페이지 작성을 마쳤어요.');
    assert.ok(g.top >= g.viewTop && g.bottom <= g.viewBottom,
      `turn-result-first-line-in-viewport: the ENTIRE line must be visible on first paint and after settling: ${JSON.stringify(g)}`);
  }
}
async function oneCollapsed(turn) {
  const state = await b.evaluate(`(()=>{
    const blocks=[...document.querySelectorAll('[data-testid="turn-result"]')];
    const block=blocks.at(-1), actions=document.querySelector('[data-message-id="${turn.answerId}"] .hps-answer-actions');
    const children=[...document.querySelectorAll('[data-testid="page-card"], [data-testid="turn-review"]')];
    return {count:blocks.length,tag:block?.tagName,open:block?.open,top:block?.getBoundingClientRect().top,
      actionsBottom:actions?.getBoundingClientRect().bottom,
      stray:children.filter(e=>!e.closest('[data-testid="turn-result"]')).length,
      visibleDetails:children.filter(e=>e.checkVisibility()).length};
  })()`);
  assert.equal(state.count, 1, 'one top-level result contains both outputs');
  assert.equal(state.tag, 'DETAILS');
  assert.equal(state.open, false, 'result defaults to collapsed');
  assert.equal(state.stray, 0, 'no separate page/review block');
  assert.equal(state.visibleDetails, 0, 'details are not painted');
  assert.ok(state.top >= state.actionsBottom, `result follows action row: ${JSON.stringify(state)}`);
}
async function openResult() {
  await b.evaluate("document.querySelector('[data-testid=turn-result] > summary').click()");
  await waitFor("!!document.querySelector('[data-testid=page-card]') && !!document.querySelector('[data-testid=turn-review]')");
  assert.equal(await b.evaluate("document.querySelector('[data-testid=turn-result]').open"), true);
  assert.equal(await b.evaluate("!!document.querySelector('[data-testid=page-card]') && !!document.querySelector('[data-testid=turn-review]')"), true);
}
async function hiddenInternals() {
  const text = await b.evaluate('document.body.innerText');
  const ax = await b.send('Accessibility.getFullAXTree');
  const names = ax.nodes.filter(n => !n.ignored).map(n => [n.name?.value, n.description?.value, n.value?.value].join(' ')).join('\n');
  for (const secret of [version, 'abcdef01', ...addresses, ...addresses.map(a => a.slice(7))]) {
    assert.ok(!text.includes(secret), `default screen hides ${secret}`);
    assert.ok(!names.includes(secret), `default accessibility tree hides ${secret}`);
  }
}

try {
  await test('tc_0854 turn-result-first-line-in-viewport after write completion and failure/stop retries', async () => {
    for (const prior of [null, 'streamError', 'streamStopped', 'failedEnd']) {
      await load(false, false, prior === null);
      if (prior) {
        const failed = await start('failed');
        await send(prior === 'failedEnd' ? { type: 'streamEnd', streamId: failed.turnId, failed: true }
          : { type: prior, streamId: failed.turnId, error: '연습 요청을 완료하지 못했어요.' });
      }
      const turn = await start('success', longAnswer, prior === null);
      await results(turn);
      await finish(turn);
      await firstLine(turn);
      await oneCollapsed(turn);
      await results(turn, ['review', 'page', 'page']);
      await settle(250);
      await firstLine(turn);
      await oneCollapsed(turn);
      assert.deepEqual(await b.evaluate('errors'), []);
    }
  });

  await test('tc_0855 one collapsed result below actions with delayed duplicate results and reopened history', async () => {
    for (const order of [['page', 'review'], ['review', 'page']]) {
      await load();
      const turn = await start('write', shortAnswer);
      await finish(turn);
      await results(turn, [order[0]]);
      await oneCollapsed(turn);
      await results(turn, [order[1], ...order]);
      await oneCollapsed(turn);
      await openResult();
      await b.evaluate("document.querySelector('[data-testid=page-card] button').click()");
      assert.equal(await b.evaluate("sent.filter(m=>m.type==='pageCardOpen').at(-1)?.path"), 'index.html');
      await b.evaluate("[...document.querySelectorAll('[data-testid=turn-review] button')].find(b=>b.textContent==='이대로 둘게요').click()");
      assert.equal(await b.evaluate("sent.filter(m=>m.type==='turnKeep').at(-1)?.turnId"), turn.turnId);
      // Remount the actual App with persisted transcript and a card anchored to a final tool row.
      await load();
      await send({ type: 'history', messages: [...earlier,
        { id: 'saved-user', role: 'user', content: '페이지를 만들어 줘', createdAt: 40 },
        { id: turn.answerId, role: 'assistant', content: shortAnswer, createdAt: 41 },
        { id: 'saved-tool', role: 'tool', content: '', createdAt: 42, tool: { icon: 'file', label: '파일 쓰기 index.html', state: 'done' } }] });
      const restoredGroup = await b.evaluate(`(()=>{
        const groups=[...document.querySelectorAll('details.hps-tool-group')], group=groups[0];
        const answer=document.querySelector('[data-message-id="${turn.answerId}"]');
        const copies=[...answer.querySelectorAll('button.hps-copy-answer')], copy=copies[0];
        return {count:groups.length,open:group?.open,
          beforeAnswer:!!group && !!(group.compareDocumentPosition(answer)&Node.DOCUMENT_POSITION_FOLLOWING),
          aboveAnswer:!!group && group.getBoundingClientRect().bottom<=answer.getBoundingClientRect().top,
          copies:copies.length,copyVisible:copy?.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}),
          copyOpacity:copy && getComputedStyle(copy).opacity};
      })()`);
      assert.deepEqual(restoredGroup, {count:1,open:false,beforeAnswer:true,aboveAnswer:true,
        copies:1,copyVisible:true,copyOpacity:'1'}, 'a trailing saved tool stays above the completed answer and its one copy');
      await b.evaluate("document.querySelector('.hps-tool-group > summary').click()");
      assert.deepEqual(await b.evaluate(`([...document.querySelectorAll('.hps-tool-group .hps-tool-log-line')].map(e=>({
        label:e.querySelector('.hps-tool-label').textContent,visible:e.checkVisibility()})))`),
        [{label:'파일 쓰기 index.html',visible:true}], 'opening the restored group reveals its saved step once');
      await b.evaluate("document.querySelector('.hps-tool-group > summary').click()");
      await send({ type: 'pageCardsState', cards: [card(turn.turnId, 'saved-tool')] });
      await send({ type: 'turnReviewState', view: review(turn.turnId) });
      await oneCollapsed(turn);
      await hiddenInternals();
      await openResult();
      await send({ type: 'pageCardsState', cards: [] });
      const next = await start('next', shortAnswer);
      // Older answers reveal their retained actions on focus, including while the next turn streams.
      assert.deepEqual(await b.evaluate(`(()=>{
        const copies=[...document.querySelectorAll('[data-message-id="${turn.answerId}"] button.hps-copy-answer')];
        copies[0]?.focus({preventScroll:true});
        return {count:copies.length,visible:copies[0]?.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})};
      })()`), {count:1,visible:true}, 'a later streaming turn keeps the restored answer copy reachable');
      await finish(next);
      const placement = await b.evaluate(`(()=>{
        const block=document.querySelector('[data-testid=turn-result]');
        const old=document.querySelector('[data-message-id="${turn.answerId}"]');
        const latest=document.querySelector('[data-message-id="${next.answerId}"]');
        return {count:document.querySelectorAll('[data-testid=turn-result]').length,
          afterOld:!!(old.compareDocumentPosition(block)&Node.DOCUMENT_POSITION_FOLLOWING),
          beforeLatest:!!(block.compareDocumentPosition(latest)&Node.DOCUMENT_POSITION_FOLLOWING)};
      })()`);
      assert.deepEqual(placement, { count: 1, afterOld: true, beforeLatest: true }, 'restored review stays with its original answer');
    }
    // The host can restore the review before any transcript. Its existing save/diff actions
    // remain usable, then move under the answer as a single collapsed result when history arrives.
    await load();
    await send({ type: 'history', messages: [] });
    const restored = { turnId: 'restored', answerId: 'restored-answer' };
    const restoredReview = { ...review(restored.turnId), checkpoint: {
      suggestion: '연습 페이지를 저장했어요.', source: 'ai', history: [] } };
    await send({ type: 'turnReviewState', view: restoredReview });
    assert.equal(await b.evaluate("document.querySelectorAll('[data-testid=turn-result]').length"), 0);
    assert.equal(await b.evaluate("document.querySelector('[data-testid=turn-review]').checkVisibility()"), true,
      'a review restored before its answer is still reachable');
    await b.evaluate("[...document.querySelectorAll('.hps-checkpoint button')].find(e=>e.textContent==='저장 지점 남기기').click()");
    await waitFor("document.activeElement?.id==='hps-checkpoint-message'");
    assert.deepEqual(await b.evaluate(`(()=>{const field=document.querySelector('#hps-checkpoint-message');
      return [field.value,field.selectionStart,field.selectionEnd]})()`),
      [restoredReview.checkpoint.suggestion, 0, restoredReview.checkpoint.suggestion.length]);
    await b.send('Input.insertText', { text: '연습 페이지 저장' });
    await b.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, modifiers: 2 });
    await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, modifiers: 2 });
    await waitFor("sent.some(m=>m.type==='checkpointSave')");
    assert.deepEqual(await b.evaluate("sent.filter(m=>m.type==='checkpointSave').map(m=>[m.turnId,m.message])"),
      [[restored.turnId, '연습 페이지 저장']]);
    await send({ type: 'history', messages: [
      { id: 'restored-user', role: 'user', content: '연습 페이지를 만들어 줘', createdAt: 40 },
      { id: restored.answerId, role: 'assistant', content: shortAnswer, createdAt: 41 }] });
    await send({ type: 'pageCardsState', cards: [card(restored.turnId, restored.answerId)] });
    await oneCollapsed(restored);
    await openResult();
    await b.evaluate("[...document.querySelectorAll('.hps-checkpoint button')].find(e=>e.textContent==='저장 지점 남기기').click()");
    await waitFor("document.activeElement?.id==='hps-checkpoint-message'");
    assert.equal(await b.evaluate("document.querySelector('#hps-checkpoint-message').checkVisibility()"), true);
    assert.deepEqual(await b.evaluate('errors'), []);
  });

  await test('tc_0856 completed answer without artifacts or review has zero result blocks', async () => {
    await load();
    const turn = await start('no-results', shortAnswer);
    await finish(turn);
    await send({ type: 'pageCardsState', cards: [] });
    await send({ type: 'turnReviewState', view: null });
    assert.equal(await b.evaluate("document.querySelectorAll('[data-testid=turn-result], [data-testid=page-card], [data-testid=turn-review]').length"), 0);
    await send({ type: 'pageCardsState', cards: [{ ...card(turn.turnId, turn.answerId), pages: [] }] });
    await send({ type: 'turnReviewState', view: { ...review(turn.turnId), added: [], files: [] } });
    assert.equal(await b.evaluate("document.querySelectorAll('[data-testid=turn-result]').length"), 0, 'empty payloads are not results');
  });

  await test('tc_0857 version and loopback addresses hidden from default screen and accessibility names', async () => {
    for (const compact of [false, true]) {
      await load(false, compact);
      const turn = await start('private-details', shortAnswer);
      await results(turn);
      await finish(turn);
      await send({ type: 'runningProcesses', entries: addresses.map((address, i) => ({
        id: `preview-${i}`, kind: 'preview', purpose: '미리보기', folder: '.', address, state: 'running' })) });
      await oneCollapsed(turn);
      await hiddenInternals();
      await openResult();
      // Page metadata must also hide the internal version until its own details are opened.
      await hiddenInternals();
      await b.evaluate("document.querySelector('.hps-page-result-meta details > summary').click();document.querySelector('.hps-process-text details > summary').click()");
      await settle();
      const detailsText = await b.evaluate('document.body.innerText');
      assert.ok(detailsText.includes(version) && detailsText.includes(addresses[0]), 'explicit detail disclosures retain diagnostic information');
      await b.evaluate("document.querySelector('.hps-process-actions button').click()");
      assert.equal(await b.evaluate("sent.filter(m=>m.type==='stopRunningProcess').at(-1)?.id"), 'preview-0');
    }
  });

  await test('tc_0858 light and dark turn layout has no overlaps or horizontal overflow and captures screens', async () => {
    const evidence = process.env.TURN_RESULT_EVIDENCE ?? fileURLToPath(new URL('./.turn-result-evidence/', import.meta.url));
    mkdirSync(evidence, { recursive: true });
    for (const dark of [false, true]) {
      await load(dark);
      const turn = await start('visual', shortAnswer);
      await results(turn);
      await finish(turn);
      await firstLine(turn);
      await oneCollapsed(turn);
      const g = await b.evaluate(`(()=>{
        const r=e=>{const q=e.getBoundingClientRect();return {top:q.top,bottom:q.bottom,left:q.left,right:q.right,width:q.width,height:q.height}};
        const row=document.querySelector('[data-message-id="${turn.answerId}"]');
        return {boxes:[r(row.querySelector('.hps-msg-body p')),r(row.querySelector('.hps-answer-actions')),r(document.querySelector('[data-testid=turn-result] > summary'))],
          overflow:document.documentElement.scrollWidth-innerWidth,viewport:r(document.querySelector('.hps-messages'))};
      })()`);
      assert.equal(g.overflow, 0);
      for (const box of g.boxes) {
        assert.ok(box.width > 0 && box.height > 0);
        assert.ok(box.top >= g.viewport.top && box.bottom <= g.viewport.bottom, 'short answer, actions and summary all visible');
        assert.ok(box.left >= 0 && box.right <= 1440);
      }
      for (let i = 0; i < g.boxes.length; i++) for (let j = i + 1; j < g.boxes.length; j++) {
        const a = g.boxes[i], c = g.boxes[j];
        assert.equal(Math.max(0, Math.min(a.right, c.right) - Math.max(a.left, c.left)) *
          Math.max(0, Math.min(a.bottom, c.bottom) - Math.max(a.top, c.top)), 0, 'regions do not overlap');
      }
      const shot = await b.send('Page.captureScreenshot', { format: 'png' });
      const png = Buffer.from(shot.data, 'base64');
      assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
      writeFileSync(`${evidence}/${dark ? 'dark' : 'light'}.png`, png);
      writeFileSync(`${evidence}/${dark ? 'dark' : 'light'}.json`, JSON.stringify(g, null, 2));
    }
    console.log(`Turn layout screenshots: ${evidence}`);
  });
} finally { await b.close(); }
