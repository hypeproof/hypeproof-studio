# Prepare a shared project before a pair class

Scope: Studio #4755; instructor Surface. Domain ownership follows the existing
classroom administration requirements (JeHyeong2). The scoped product choice was
delegated by Jay; this document does not change upstream intent approval status.
Service #679 / PR #680 owns the participant state and authorization contract.

## Requirements

- ADM-PAIR-01: An authenticated instructor can prepare a named empty project for
  2–12 exact roster IDs, including Korean, before students have made a project or
  an active class run exists. Both students select the same project to continue.
- ADM-PAIR-02: Only the instructor's cohort and profile scopes appear. Service
  revalidates scopes, current roster, revoked credentials and runtime eligibility.
  No student impersonation or automatic merging of existing projects is allowed.
- ADM-PAIR-03: An uncertain response keeps the same operation and input for an
  explicit retry across refusal, reconnect, authentication loss, navigation and
  reload. Persist the operation before sending it; do not replace its key until a
  confirmed outcome. A different instructor or class cannot replay it or view its
  retained student IDs. Unavailable persistence must prevent the first write.
- ADM-PAIR-04: Existing team members stay unless explicitly removed and confirmed.
  Korean roster input and inline missing-run setup remain usable.

## Design

Reuse the sealed Lab connection and exact forwarder allowlist. Chalk stores no
participant state. POST /v1/curriculum/director/projects carries a random request
ID and selected cohort/profile, title and members; Service returns the current
project on replay. `project-preparation.ts` is the only owner of the creation
intent: read, snapshot ticket, locked claim/send, and conditional settlement.
Every UI path delegates to it; the page never allocates, replaces or clears a key.
A submitted ticket captures the displayed revision and request ID BEFORE any
await. Under the browser lock, claim compares that immutable ticket before and
after connection preflight. A changed/missing operation returns stale without a
POST. It cannot become a new creation, even if a storage notification is delayed.
Settlement removes member/title data but retains a bounded revision tombstone;
this also fences fresh forms opened before another tab completed the intent.
A new explicit form can claim the current settled revision. Existing v1 pending
records migrate without changing their instructor, request ID or body.

Browser persistence contains no token or credential. Storage or lock failure
prevents dispatch. Unknown replies and unsuccessful retries retain the original
operation; only confirmed success or a definite first refusal settles it.
Recovery, reload and another tab read the same owner state. Current instructor
and scope are checked before exposing inputs or replaying. The forwarding
boundary also refuses a cookie identity change after preflight. Its encoded
identity metadata grants no authority and is not forwarded to Service.
The instructor explicitly retries; navigation never sends automatically.
No automatic retry, model call, new credentials, or native App change is added.
Deploy the reviewed Service endpoint before this Chalk Surface.

## Tests

`chalk/test/project-preparation.test.mjs` runs the actual owner against an
independent server model keyed by user intent. 256 deterministic random seeds
schedule 200 actions each across two tabs: click, preflight, server commit,
lost/refused/confirmed reply, recovery, reload and delayed storage notification.
Each intent may create at most one server project. Coverage counters require
all outcome/recovery classes. Deterministic cases fence both stale retries and
stale fresh forms, preserve v1 records, and fail closed on identity/storage errors.
A mutation control omitting the ticket comparisons must fail the random model.

`chalk/test/team-members.test.mjs` covers forwarding and exact Unicode IDs,
invalid counts, control characters and duplicates. A transport regression proves
a late cookie identity change cannot reach Service, while a matching identity
forwards the original body without the binding header. `team-members.browser.mjs`
starts with no project and no active run, prepares Korean roster members, loses
the first response after the server applies it, and checks identical retry input,
one project and selected result. Separate cases cover refused replay, disconnect/
reconnect, actual page reload, an in-flight write interrupted by reset, another
tab, lock contention, unavailable storage and instructor/cohort isolation. The
browser suite also delays storage-event delivery while another tab settles, then
clicks the stale retry and requires zero new POSTs. The server fixture keys projects by instructor and request ID, so a new key creates
a second row and cannot silently pass. It also checks inline missing-run guidance and
preserves the existing membership-removal/concurrency scenarios.

Service PR #680 tests both students listing and uploading v1/v2 to the same ID,
nonmember refusal, atomic concurrent retries and the bounded creation quota on
SQLite and local workerd D1. A local integrated preview exercises actual Chalk
and Service over HTTP with a synthetic sealed-login fixture. These are local
acceptance evidence, not production, real Lab SSO or installed-App acceptance.


The full classroom browser suite exposed an existing mobile card regression on
both the base and candidate: the 390px layout retained a fourth action column
after that action moved to its own row, narrowing learner names and leaving only
one complete learner visible. The phone grid now uses three columns; existing
G1 controls still require two complete learners, 14px text and no overflow.
The same pinned Linux Chromium image passes all seven G1 layout/behavior checks.
No acceptance threshold or touch target was reduced.

Cost: one small browser record; pending inputs are cleared on confirmation and
a bounded revision fence remains, plus an authenticated connection-status read per explicit
attempt. No model calls; Service retains its existing 50-project cohort cap.
