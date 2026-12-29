# JY dev 검수: 명령 한 줄로 PR 확인하기

화면이 들어가는 PR을 머지하기 전에 Dev 앱에서 직접 확인하는 절차 (PRD UX-05).

## 사용법

```bash
bash scripts/review-pr.sh <PR번호-또는-브랜치> [--provider claude|codex|service] [--vault <경로>]
```

- `<PR번호-또는-브랜치>`: GitHub PR 번호 (예: `1302`) 또는 브랜치 이름
- `--provider`: Dev 앱의 AI 백엔드 연결 방식
  - `service` (기본값): 로컬 wrangler 서버(포트 8787)를 경유
  - `claude`: 로컬 Claude Code 구독 사용
  - `codex`: 로컬 Codex 구독 사용
- `--vault <경로>`: Chalk 제품 지식을 가져올 `curriculum_wiki` 볼트 경로.
  생략 시 `CHALK_VAULT_PATH` 환경 변수 → 자동 탐색 순으로 시도합니다.
  볼트가 없으면 모형 추천·brief 엔드포인트가 409를 반환하지만 나머지는 정상 동작합니다.

## 동작 단계

| 단계 | 내용 | 전형적 소요 |
|---|---|---|
| 1 | PR 브랜치를 임시 worktree로 체크아웃 | ~3초 |
| 2 | 확장·webview-ui `npm ci` | ~3–5초(캐시 있음) / ~40–60초(첫 실행) |
| 3 | 임의 로컬 `.dev.vars` 생성 후 D1 초기화, 마이그레이션 적용 | ~5초 |
| 3.5 | Chalk 제품 지식 적재 (PR에 `scripts/chalk-knowledge-import/`가 있을 때만) | ~2초 |
| 4 | `wrangler dev --port 8787` 기동 + 강사 토큰 발급 및 클립보드 복사 | ~25초(cold) |
| 5 | `studio-dev.py run` — 확장 빌드·base app 패치·Dev 앱 실행 | ~15–30초 |
| 6 | 인앱 안내 출력 | — |

**Ctrl+C** 를 누르면 앱·서버·worktree를 자동 정리합니다.

The review app runs with the in-memory secret store (`--inmemory-secrets`), so macOS shows no keychain prompt. The store is emptied when the app closes, and each review launches a fresh app. To keep the Dev copy's secrets on disk across window reopen (for flows that restart the app), set `HPS_REVIEW_PERSIST_SECRETS=1`. The Dev copy then reads the same `HypeProof Studio Safe Storage` keychain key as the release app, so it creates no new item. Do not delete that item: deleting it stops the release app from reading its saved secrets. When macOS asks, choose "Allow" once, not "Always Allow"; a person enters the login password.

## Review profile and cohort

The cohort and profile appear on screen (cohort picker, course setting picker, status bar) and in the log, so every capture carries them. By default a review runs on one of the Service's reviewed, institution-neutral execution templates, not on a customer profile (#5394). `scripts/review-pr-profiles.mjs` chooses it by traits from the PR worktree's pinned Service package: the default role is `adult`, the adult website template. Since Service testkit 0.1.17 a children's template does not seat a learner in its own cohort (only a class opened from it does), so the `kids` role cannot run the student side of a review. The review instructor ID is `review-instructor-<pid>`. `--profile <id>` and `--cohort <id>` still select any other profile; a customer profile then appears in captures again.

`--profile` also takes a role name (#5395). The role gives the profile and, unless `--cohort` is given, its cohort:

| Role | Profile kind | What it can exercise | What it cannot |
|---|---|---|---|
| `adult` (default) | adult website template | learner seats (a learner token is issued); sharing; the `--ops` help seed and the help list, opening a request and saving an answer; the instructor seat and the `--ops` run setup | minor-only rules |
| `kids` | kids quest template, grades 3–4, minor | instructor surfaces only: the instructor seat, the `--ops` run setup and the lesson setting picker | any learner seat in the template's own cohort (403 `template_not_reviewed` since testkit 0.1.17; a class opened from the template is needed, #5410); sharing and help requests (the `--ops` help seed is SKIPPED); class participation consent |

```bash
bash scripts/review-pr.sh <PR> --with-chalk --chalk-ref <branch> --provider claude --student-session --ops --profile adult
```

## Instructor seat

Step 4 issues a local instructor token and writes it to a file in the review worktree. The Dev app stores it at startup, so the app opens on the instructor seat with every `--provider` value, the default `service` included (#5347). The seed runs only in the Dev app, against a loopback `http` Service, outside e2e runs and outside a Mac App Store build. Use `--student-session` when the review needs a started class session. The token value is never printed.

## Instructor ops surfaces (`--ops`)

`--ops` (with `--student-session`) prepares the local Service for instructor surfaces that need classroom operations: the seat board, pause, pairing and join codes, class wrap-up, materials, and the live board sections (#5355). It is off by default; without it nothing below happens.

1. The local `.dev.vars` gets `HPS_CLASSROOM_OPS="enabled"` and `HPS_LESSON_BINDINGS="enforce"`. Without the second line, the local Service refuses lesson settings with 503 `lesson_bindings_not_enforced` (#5380).
2. After `schema.sql`, the local D1 gets the classroom migrations that the Service test harness applies (`CLASSROOM_MIGRATIONS_AFTER_SCHEMA`). The local D1 keeps a record of the migrations applied here (`review_pr_migrations`), and only unrecorded ones are applied, so a re-run on the same D1 succeeds even for a migration that cannot be applied twice (#5402).
3. The review instructor token also carries the ops scopes that Studio's classroom e2e gives an instructor. The scope, cohort, profile and lifetime are otherwise unchanged.
4. Before the Dev app starts, the script opens the review session, adds two synthetic seats to the roster, freezes a two-step synthetic lesson and configures the class run with every ops flag. Then it freezes a second version of the same lesson. The run keeps the first version; the lesson setting picker offers the second one. Last, it leaves one open help request for the help list and the answer form (#5383): the first seat connects from a synthetic device, gets a learner token that is used for this one request and never stored or printed, and asks a synthetic question. The Service accepts a help request only from a connected seat. That device never polls, so the first seat's signal on the seat board turns stale. It prints one line: `Ops: class run <id> configured (2 synthetic seats); ops scopes active; help seed: OK (1 open help request).`

   The Service turns sharing off for a minor profile, such as the `kids` role. There the help seed is skipped before any help step, so no seat is connected and no learner token is issued, and the line ends with `help seed: SKIPPED (minor_profile: …)`. The default `adult` role seeds it. Any other help seed problem ends the line with `help seed: FAILED (<step> failed: HTTP <status>)`. In both cases the review goes on, and the same text is also printed as a warning (#5392).

```bash
bash scripts/review-pr.sh <PR> --with-chalk --chalk-ref <branch> --provider claude --student-session --ops
```

Everything stays in the review worktree and the local testkit database. The ops helper refuses any Service address that is not `http` on a loopback host. Tokens are never printed. The local Service has no mail provider, so delivery reaches no one; real delivery stays an rc check.

The helpers work from a worktree under a symlinked directory, such as macOS `/var` (#5378). If the instructor token step ends without a token, the review stops there with `ERROR: instructor token issue exited 0 but wrote no token JSON`, not at a later 401.

## 사전 조건

- `/Applications/HypeProof Studio.app` 설치돼 있어야 함 (base app)
- `node`, `npm`, `npx wrangler`, `python3` 가 PATH에 있어야 함
- `gh` 로그인 돼 있어야 함 (PR 번호 모드 사용 시)

## 모델 연결

`--provider service`(기본값)로 실행하면 채팅이 로컬 wrangler 서버(포트 8787)를 경유합니다.
스크립트는 `.dev.vars`에 `ANTHROPIC_API_KEY`나 `ANTHROPIC_PROXY_URL`을 넣지 않습니다.
키가 없으면 실제 LLM 호출 시 502를 반환합니다 — 로컬 검수에서는 정상 동작입니다.

모의 모델로 채팅 흐름을 끝까지 돌리려면 서버를 띄우기 전에 `.dev.vars`의 `ANTHROPIC_PROXY_URL`을 로컬 가짜 서버로 둔다(T0-e 방식).

## 보안

- 매 실행마다 임의 서명 값(32자 hex)을 새로 생성 — 운영 `.dev.vars`를 복사하거나 심링크하지 않습니다.
- 포트 8787이 이미 점유돼 있으면 점유 프로세스 PID를 출력하고 즉시 종료합니다.
- 환경 변수에 운영 URL(`hypeproof-ai.xyz`)이 있으면 즉시 종료합니다.
- The Dev app runs with `--no-workspace-trust`: the review copy's state workspace does not ask the workspace trust question. Only the Dev copy changes; the official app, user settings and the official build are not affected.

## 문제 해결

| 증상 | 조치 |
|---|---|
| `port 8787 already in use` | 표시된 PID를 종료하거나 다른 세션을 닫는다 |
| 앱에서 `profile not permitted` | 자동 감지된 profile이 해당 PR의 cohort와 다를 수 있음 — `worker/src/profiles/` 직접 확인 |
| `Dependencies missing` | `npm ci`가 조용히 실패한 것 — 스크립트 재실행 |
| 토큰이 클립보드에 없음 | stdout에 출력된 토큰을 수동 복사 |
