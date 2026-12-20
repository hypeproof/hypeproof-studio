// #4463 — the layout guard that the 1440x900 smoke uses to judge the rehearsal transcript height.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertRehearsalTranscriptHeight } from './lib/rehearsal-transcript-guard.mjs';

// TC-1033
test('test_tc_1033_layout_guard_fails_at_130px_and_passes_at_300px', () => {
  assert.throws(() => assertRehearsalTranscriptHeight(130), /130px.*at least 300px/);
  assert.throws(() => assertRehearsalTranscriptHeight(299));
  assert.throws(() => assertRehearsalTranscriptHeight(NaN));
  assert.doesNotThrow(() => assertRehearsalTranscriptHeight(300));
  assert.doesNotThrow(() => assertRehearsalTranscriptHeight(412.5));
});
