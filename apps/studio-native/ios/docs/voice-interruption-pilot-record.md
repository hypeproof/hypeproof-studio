# iPhone voice interruption: physical pilot record (#4312)

Status: **NOT_RUN**. No physical device, microphone, speaker or headset test has been run for this change.
Simulator journeys use synthetic recognition events; they make no claim about interruption, echo,
first-syllable retention or voice preference on a real iPhone.

The signed internal pilot build is provided as separate work. Fill one block per turn on that build.
Record each item on its own; do not combine them into a single pass or fail. Use synthetic test speech only.

## Build and device

| Field | Value |
| --- | --- |
| Build (version / build number) | NOT_RUN |
| Source commit | NOT_RUN |
| iPhone model / iOS version | NOT_RUN |
| Installed Korean voice (identifier, quality) | NOT_RUN |
| Tester (role only, no name) | NOT_RUN |
| Date | NOT_RUN |

## Five Korean turns per route

Routes: `speaker` (built-in mic and speaker), `headset` (wired or Bluetooth HFP). Run five turns on each route.
For each turn, speak a correction while the answer is still playing.

| Route | Turn | Interruption: answer paused then stopped by speech (yes/no, delay) | Echo: answer audio recognized as user speech (yes/no, text kind) | First syllable kept in the sent text (yes/no) | Backchannel ("네", "음") left the answer playing, no message (yes/no) | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| speaker | 1 | NOT_RUN | NOT_RUN | NOT_RUN | NOT_RUN | |
| speaker | 2 | NOT_RUN | NOT_RUN | NOT_RUN | NOT_RUN | |
| speaker | 3 | NOT_RUN | NOT_RUN | NOT_RUN | NOT_RUN | |
| speaker | 4 | NOT_RUN | NOT_RUN | NOT_RUN | NOT_RUN | |
| speaker | 5 | NOT_RUN | NOT_RUN | NOT_RUN | NOT_RUN | |
| headset | 1 | NOT_RUN | NOT_RUN | NOT_RUN | NOT_RUN | |
| headset | 2 | NOT_RUN | NOT_RUN | NOT_RUN | NOT_RUN | |
| headset | 3 | NOT_RUN | NOT_RUN | NOT_RUN | NOT_RUN | |
| headset | 4 | NOT_RUN | NOT_RUN | NOT_RUN | NOT_RUN | |
| headset | 5 | NOT_RUN | NOT_RUN | NOT_RUN | NOT_RUN | |

## Voice preference

| Route | Preferred: owned PCM answer voice vs. earlier system playback (which, why) |
| --- | --- |
| speaker | NOT_RUN |
| headset | NOT_RUN |

## Attachments

Attach the exported voice timeline (`hps-voice-timeline/1`) of each route. It holds events only, no audio or text.
Keep failed turns visible; do not rerun a turn to replace its result.
