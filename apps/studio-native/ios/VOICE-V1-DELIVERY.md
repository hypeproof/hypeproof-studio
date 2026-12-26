# I-20261209-b15752 delivery evidence: #898 Voice V1 (for parent #896)

Cost attribution: FOUNDRY-IOS.

This file is the result for the parent issue #896 that the owner decision of
2026-12-18 [acceptance 4] (1) asks for. Foundry writes nothing to GitHub; updating
#896 is the owner's separate step. Only the scope listed under "Done" below may be
reflected there. Mock or synthetic success here is not real microphone, network,
installed-app or human-rating success.

Branch: `foundry-ios/i-20261209-b15752-898-voice-v1-r3`, based on `845c2138`.
Implementation commits: `12597b3d` (tests first), `57424264`, `b550c9d8`,
`24d1d100`, `2cf0cebf`.

## Done (unit, contract and simulator scope)

| Req | Case | Kind | Test | What it proves |
| --- | --- | --- | --- | --- |
| VO-06 / VO-09, REQ-0815 | TC-0827 | StudioCore unit | `VoiceSessionTests.test_tc_0827_double_start_leaves_one_session_and_capture_is_zero_before_start_and_after_end` | No capture before start or after end; two start taps and a duplicate connect leave one session; exactly one state of connecting/listening/preparing/speaking/muted/ended/error; mute, stop, background, screen exit and failure each release capture, connection and session once. |
| VO-07, REQ-0816 | TC-0828 | StudioCore unit | `VoiceSessionTests.test_tc_0828_barge_in_cancels_playing_and_queued_parts_and_context_has_only_the_heard_sentence` | Barge-in during sentence 2 of 5 cancels the playing and queued parts; follow-up context has sentence 1 only; barge-in before playback starts keeps nothing as heard; consecutive barge-ins never replay or count the cancelled remainder. |
| VO-08, REQ-0817 | TC-0829 | StudioCore unit | `VoiceSessionTests.test_tc_0829_a_pause_inside_an_utterance_submits_once_and_noise_silence_echo_submit_nothing` | A 0.4 s pause inside a Korean utterance stays one utterance, submitted once; silence, noise, background talk, speaker echo and filler submit nothing. Synthetic input only. |
| VO-10, REQ-0818 | TC-0830 | StudioCore unit | `VoiceSessionTests.test_tc_0830_english_name_correction_reaches_follow_up_and_uncertain_or_unconfirmed_is_not_sent` | An unknown-speaker question is held until confirmed; the model's uncertain reading is never stored as a confirmed fact; "Norton이 아니라 Notion이야" makes `Notion` replace the misrecognized name in the follow-up request. |
| REQ-0819 | TC-0831 | StudioCore unit | `VoiceSubmissionRecoveryTests.test_tc_0831_q1_refused_with_409_reflection_changed_then_refresh_and_new_send_succeed` | Q1 refused with 409 `reflection_changed`: the words return to the draft, no local request blocks, refresh runs, a new send succeeds. |
| REQ-0819 | TC-0832 | StudioCore unit | `VoiceSubmissionRecoveryTests.test_tc_0832_connection_failure_then_relaunch_syncs_and_new_send_succeeds` | Connection failure, then relaunch: the local request with no server Q1 is retried once, then a new send succeeds. |
| REQ-0819 | TC-0833 | StudioCore unit | `VoiceSubmissionRecoveryTests.test_tc_0833_stop_after_error_leaves_no_block_and_retry_and_new_send_work` | Stopping after an error releases the local request (words back to the draft), leaves no block; a server-held request is not discarded. |
| VO-06/07/08/09/10, REQ-0820 | TC-0834 | Simulator UI journey | `StudioJourneyTests.testVoiceV1SessionLifecycleAndCorrection` (`UITests/StudioShellTests.swift`) | Real buttons `sharedVoice`, `sharedVoiceConfirm`, `sharedVoiceMute`, `sharedVoiceStop`, `sharedSend`; phase labels 연결 중/듣는 중/응답 준비/말하는 중/음소거/오류/종료; nothing in `submitted_texts` before confirmation; barge-in keeps only sentence 1; capture and queued playback 0 after mute and stop; after an injected send refusal the words return and a new send succeeds. |

Product path: `VoiceController` (App) owns one `VoiceSession` (StudioCore) for the
conversation mode; `SharedConversationView` shows `sharedVoicePhase`, the
confirmation row and mute; `SharedConversationModel.stopReflection()` (App) releases
a local request the server never accepted via `releaseLocalRequest()`.

Registration: the journey is in `scripts/ios-ui-sets.json` (gate set) and
`tests/test_ios_ui_sets.py`; its duration 115.88 s in
`scripts/ios-ui-durations.json` is the largest passing time printed by this run's
fast tests (113.854 s earlier, 115.880 s on 2026-12-25 with the StudioCore suite
425/0 failures and the registration contract 61 tests OK).
The authoritative execution evidence is the Foundry fast-test and gate logs for the
submitted commit, not this file.

## NOT RUN, with reasons (follow-up acceptance)

Per the owner decision of 2026-12-18 (2), this run's scope is unit, contract and
simulator acceptance. The following are **NOT RUN** and must not be reported as
PASS on #896:

- **VO-T06 real audio round trip** — NOT RUN. Needs a physical iPhone with a real
  microphone, the real speech service and network. The simulator journey drives the
  microphone and the connection through a synthetic fixture port; its phase labels
  and capture counts are not a real-device observation.
- **VO-T08 audio comparison** — NOT RUN. Korean pause/sentence-end/background/
  speaker fixtures against a real headset and the built-in speaker need a physical
  device and recorded audio. No false-positive/false-negative rates or tuning
  conditions are measured; TC-0829 uses synthetic levels and labels only.
- **VO-T09 sleep/wake** — NOT RUN. Device sleep and resume cannot be reproduced on
  the simulator fast test. Double start, stop during an answer, mute, background and
  screen exit are covered by TC-0827/TC-0834; a real window close on Mac (Designed
  for iPad) and app termination on a device were not executed.
- **VO-T10 human correction rating** — NOT RUN. Needs consented participants, Korean
  test sentences and several microphones, with per-participant/sentence/microphone
  results. TC-0830 and TC-0834 use one synthetic sentence and are not a human
  rating; no INCONCLUSIVE or statistical claim is made.
- **VO-T07 on a device** — the contract part is covered by TC-0828/TC-0834; the
  real-playback part (long answer on the device speaker) is NOT RUN.

## Known remaining defects and limits

- **Real playback is one segment.** Outside the fixture, `VoiceController.reply`
  plays the whole answer as a single segment. A barge-in during real playback
  therefore cannot tell which sentence was heard: the cut answer is recorded as
  heard-position unknown and is never claimed as heard. Sentence-level heard
  context on a real device needs per-sentence synthesis callbacks (follow-up).
- **Speaker identity.** Speech.framework results carry no speaker identity, so every
  real recognized question is treated as unknown-speaker and needs the
  `sharedVoiceConfirm` tap before it is sent. Removing that step needs a real speaker
  or echo signal (follow-up).
- **Endpointing thresholds** are proposals, not agreed defaults or SLA; they must be
  fixed with VO-T08 before a pilot.
- Dependencies V0 contract and V4 auth/budget boundaries are not part of this run;
  the session was developed against synthetic ports.
