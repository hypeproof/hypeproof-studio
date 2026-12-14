# I-20261209-00b263 delivery evidence

Cost attribution: FOUNDRY-IOS.

Acceptance 5, unchanged: **Mac(Designed for iPad) 실행 캡처가 PR 에 있다**

**NOT RUN / pending:** no actual Mac Designed for iPad execution capture or PR
attachment exists from this run. Per the 2026-12-11 owner decision, this remains
manual delivery evidence outside the simulator gate. Simulator attachments are
labelled `simulator-*` and must never be substituted for that capture. Development
completion does not establish overall acceptance. Mac run settings are unchanged.

Implementation rationale:

- The real `sharedSend` action calls `sendWithConsent()`, `model.send()`, then
  `retry()` and `service.reflect()`. The transcript reads the existing current
  request and sending/queued state, showing a circular animated progress view for
  local sends in flight and server pending/running requests. Terminal request state
  removes it in the same cache update that displays the reply.
- Waiting hides `sharedRetry`. Transport failures retain the existing same-ID retry.
  Recorded failures expose the cause and `sharedRetry`; that action restores the
  saved question for review before explicit Send creates a fresh ID. The original
  `입력란에 가져오기` control and protection of an existing draft remain intact.
- TC-0526 is one new UI function, driving actual typing and Send while a synthetic
  HTTP history read and then the response are held. It checks the first observed
  screen, spinner pixel changes, absent retry, and completion in one journey.
  TC-0527 and TC-0528 extend the existing recovery functions, retaining their names,
  prior markers, registrations, and unrelated assertions.
- Registration is 84 declared / 70 nightly / 14 gate. The new duration is explicitly
  estimated, not measured. Test-first commit: `88813ef6`.

Execution evidence: `git diff --check` and Python/JSON syntax inspection only.
Simulator execution, the UI registration test, and studio-contract against the
final commit archive are **NOT RUN here**: Foundry runs them on its external test
host, per the task instruction. No passing simulator or contract result is claimed.

Repair after Foundry simulator feedback (2026-12-11):

- The supplied run passed the registration contract (28 tests) and TC-0527.
  TC-0526 could not find `nativeJourneyHoldHistory`; TC-0528 failed its
  existence/hittability assertion for that same Settings control. These are
  results for the preceding commit, not proof of the repaired commit.
- The controls are below the account and conversation sections in a lazy Settings
  list. The two affected journeys now wait for Settings to open and use bounded
  real swipes to reveal the fixture row before checking and tapping it. TC-0526
  also reveals both release controls so the journey can finish the held reads.
  All existing behavioral assertions, test names, case markers and registrations
  remain intact; the real Send and draft recovery paths are unchanged.
- Repair verification: diff/whitespace inspection and comparison of the existing
  assertions and registrations. Simulator rerun and final-archive studio-contract
  remain NOT RUN here; Foundry executes them after the repair commit. The actual
  Mac Designed for iPad capture remains NOT RUN / pending manual evidence.
