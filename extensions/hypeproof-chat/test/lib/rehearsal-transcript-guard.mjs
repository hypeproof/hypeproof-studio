// #4463 — the rehearsal seat keeps its transcript at least this tall (CSS px) at 1440x900. 300 passes, 299 fails.
export const REHEARSAL_TRANSCRIPT_MIN_PX = 300;
export function assertRehearsalTranscriptHeight(heightPx, label = 'rehearsal transcript') {
  if (!(Number.isFinite(heightPx) && heightPx >= REHEARSAL_TRANSCRIPT_MIN_PX)) {
    throw new Error(`${label} is ${heightPx}px at 1440x900, expected at least ${REHEARSAL_TRANSCRIPT_MIN_PX}px`);
  }
}
// The last transcript line's bottom must not go below the composer area's top: 0 px overlap allowed.
export function assertLastLineAboveComposer(lineBottomPx, composerTopPx, label = 'last transcript line') {
  if (!(Number.isFinite(lineBottomPx) && Number.isFinite(composerTopPx) && lineBottomPx <= composerTopPx)) {
    throw new Error(`${label} bottom ${lineBottomPx}px is covered by the composer area, whose top is ${composerTopPx}px (overlap ${lineBottomPx - composerTopPx}px)`);
  }
}
// At shell scroll 0 the composer area is stuck to the viewport's bottom edge. A transcript line that is on screen (its top is above the
// viewport bottom) must end at or above the composer's top; a line still below the fold is not covered, it is reached by scrolling the shell.
export function assertVisibleLineAboveComposer(lineTopPx, lineBottomPx, composerTopPx, viewportHeightPx, label = 'last transcript line') {
  const onScreen = lineTopPx < viewportHeightPx;
  if (!(Number.isFinite(lineTopPx) && Number.isFinite(lineBottomPx) && Number.isFinite(composerTopPx) && (!onScreen || lineBottomPx <= composerTopPx))) {
    throw new Error(`${label} (${lineTopPx}px to ${lineBottomPx}px) is on screen under the composer area, whose top is ${composerTopPx}px (covered by the composer area)`);
  }
}
// The learner seat's transcript height is compared with a fixed baseline recorded from the pre-change build: equal passes, 1px off fails.
export function assertLearnerTranscriptHeight(heightPx, baselinePx) {
  if (!(Number.isFinite(heightPx) && heightPx === baselinePx)) {
    throw new Error(`learner transcript is ${heightPx}px, the fixed baseline is ${baselinePx}px`);
  }
}
