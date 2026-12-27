// #4463 — the layout guard that the 1440x900 smoke uses to judge the rehearsal transcript height.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertRehearsalTranscriptHeight, assertLastLineAboveComposer, assertVisibleLineAboveComposer, assertLearnerTranscriptHeight } from './lib/rehearsal-transcript-guard.mjs';

// TC-1033
test('test_tc_1033_layout_guard_fails_at_130px_and_passes_at_300px', () => {
  assert.throws(() => assertRehearsalTranscriptHeight(130), /130px.*at least 300px/);
  assert.throws(() => assertRehearsalTranscriptHeight(299));
  assert.throws(() => assertRehearsalTranscriptHeight(NaN));
  assert.doesNotThrow(() => assertRehearsalTranscriptHeight(300));
  assert.doesNotThrow(() => assertRehearsalTranscriptHeight(412.5));
});

test('visibility guard: bottom at the composer top passes, 1px under it fails', () => {
  assert.doesNotThrow(() => assertLastLineAboveComposer(700, 700));
  assert.doesNotThrow(() => assertLastLineAboveComposer(650, 700));
  assert.throws(() => assertLastLineAboveComposer(701, 700), /covered by the composer area/);
  assert.throws(() => assertLastLineAboveComposer(NaN, 700));
});

test('scroll 0 guard: a line under the composer fails, a line below the fold or above the composer passes', () => {
  assert.doesNotThrow(() => assertVisibleLineAboveComposer(600, 650, 655, 900));
  assert.doesNotThrow(() => assertVisibleLineAboveComposer(1660, 1972, 655, 900));
  assert.throws(() => assertVisibleLineAboveComposer(600, 656, 655, 900), /covered by the composer area/);
  assert.throws(() => assertVisibleLineAboveComposer(700, 760, 655, 900), /covered by the composer area/);
});

test('learner baseline guard: H passes, H+1 and H-1 fail', () => {
  assert.doesNotThrow(() => assertLearnerTranscriptHeight(500, 500));
  assert.throws(() => assertLearnerTranscriptHeight(501, 500), /fixed baseline/);
  assert.throws(() => assertLearnerTranscriptHeight(499, 500), /fixed baseline/);
});
