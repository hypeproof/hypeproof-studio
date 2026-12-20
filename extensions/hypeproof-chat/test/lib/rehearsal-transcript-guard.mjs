// #4463 — the rehearsal seat keeps its transcript at least this tall (CSS px) at 1440x900. 300 passes, 299 fails.
export const REHEARSAL_TRANSCRIPT_MIN_PX = 300;
export function assertRehearsalTranscriptHeight(heightPx, label = 'rehearsal transcript') {
  if (!(Number.isFinite(heightPx) && heightPx >= REHEARSAL_TRANSCRIPT_MIN_PX)) {
    throw new Error(`${label} is ${heightPx}px at 1440x900, expected at least ${REHEARSAL_TRANSCRIPT_MIN_PX}px`);
  }
}
