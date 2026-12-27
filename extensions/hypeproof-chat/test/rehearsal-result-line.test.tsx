// #4463 — the rehearsal result sentence drawn above the input area (outside the transcript scroll), for a sent result.
import { mountPoint } from './fixtures/mini-dom.mjs';
import React from 'react';
import assert from 'node:assert/strict';
import { createRoot } from 'react-dom/client';
import { RehearsalResultLine } from '../webview-ui/src/ChatPanel';
const act = (React as any).act;
for (const name of ['Node', 'Element', 'HTMLElement']) (globalThis as any)[name] ??= (globalThis.window as any).Element;

async function render(props: any) {
  const host = mountPoint(); const root = createRoot(host as any);
  await act(async () => root.render(<RehearsalResultLine {...props} />));
  return host;
}

async function test_sent_rehearsal_result_is_drawn_in_the_fixed_line_outside_the_transcript() {
  const passed = await render({ seat: true, result: { state: 'sent', verdict: 'passed', reasons: [] } });
  const line = passed.findAll((e: any) => e.getAttribute?.('data-rehearsal-result-line') !== null && e.getAttribute?.('data-rehearsal-result-line') !== undefined)[0];
  assert.ok(line, 'a fixed result line is drawn');
  assert.equal(line.getAttribute('role'), 'status');
  assert.ok(line.textContent.includes('통과'), 'the passed sentence is drawn');

  const failed = await render({ seat: true, result: { state: 'sent', verdict: 'failed', reasons: ['no_ask'] } });
  assert.ok(failed.textContent.includes('통과하지 못함'), 'the failed sentence is drawn');
  const unsupported = await render({ seat: true, result: { state: 'sent', verdict: 'unsupported', reasons: [] } });
  assert.ok(unsupported.textContent.includes('지원 안 됨'), 'the unsupported sentence is drawn');

  // Controls: not the rehearsal seat, sending, error (the reject line owns it) and no result draw nothing.
  assert.equal((await render({ seat: false, result: { state: 'sent', verdict: 'passed', reasons: [] } })).textContent.trim(), '');
  assert.equal((await render({ seat: true, result: { state: 'sending' } })).textContent.trim(), '');
  assert.equal((await render({ seat: true, result: { state: 'error', message: '오류' } })).textContent.trim(), '');
  assert.equal((await render({ seat: true, result: null })).textContent.trim(), '');
}

test_sent_rehearsal_result_is_drawn_in_the_fixed_line_outside_the_transcript().then(() => { console.log('PASS test_sent_rehearsal_result_is_drawn_in_the_fixed_line_outside_the_transcript'); process.exit(0); }, (e) => { console.error(e); process.exit(1); });
