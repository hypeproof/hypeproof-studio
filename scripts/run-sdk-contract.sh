#!/usr/bin/env bash
# SDK request-shape contract against the LIVE gateway (#406, tests/rehearsal R7).
#
# The check itself is tests/rehearsal/07-sdk-request-shape.test.mjs. This script
# is the part that makes it runnable unattended: the gateway's chat gate needs
# an open session + a rostered user, so we open a short session on the CANARY
# cohort (empty roster, hidden from the console — worker/src/profiles/
# canary-sdk-contract.ts), run the tests, and close it again. The real classroom
# cohorts are never touched.
#
# Why it must run against prod and not a mock: the failure it guards (#406) was
# an UPSTREAM 400 — the gateway pinned the model but forwarded the client's
# model-generation params. A mocked upstream answers 200 to any body, which is
# exactly why the unit suite stayed green for weeks while every agent-sdk turn
# in the classroom died silently (#403).
#
# Usage:
#   HPS_CANARY_ISSUER=… bash scripts/run-sdk-contract.sh     # preferred
#   HPS_ADMIN_PASSWORD=… bash scripts/run-sdk-contract.sh    # also works
# Env — EITHER credential opens the canary session; neither present → SKIP:
#   HPS_CANARY_ISSUER   PREFERRED. An issuer token scoped to ONLY
#                       (canary-internal, canary-sdk-contract) with
#                       can_start_session. Least privilege: it cannot touch a
#                       real cohort even if the runner leaks it. Mint per
#                       worker/scripts/issue-issuer-token.ts.
#   HPS_ADMIN_PASSWORD  Fallback. Admin Basic is full admin over every cohort —
#                       works, but it is a much bigger credential to hand a CI
#                       runner for the sake of one canary session.
#   PROD                default https://api.hypeproof-ai.xyz
#   CANARY_COHORT       default canary-internal
#   CANARY_PROFILE      default canary-sdk-contract

set -uo pipefail

PROD="${PROD:-https://api.hypeproof-ai.xyz}"
COHORT="${CANARY_COHORT:-canary-internal}"
PROFILE="${CANARY_PROFILE:-canary-sdk-contract}"
USER_ID="ci-sdk-contract"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

ok()   { printf '\033[32m✓ %s\033[0m\n' "$*"; }
note() { printf '\033[36m▸ %s\033[0m\n' "$*"; }
die()  { printf '\033[31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

if [[ -n "${HPS_CANARY_ISSUER:-}" ]]; then
  AUTH="Bearer $HPS_CANARY_ISSUER"
  note "auth: canary-scoped issuer token"
elif [[ -n "${HPS_ADMIN_PASSWORD:-}" ]]; then
  AUTH="Basic $(printf ':%s' "$HPS_ADMIN_PASSWORD" | base64)"
  note "auth: admin Basic (broader than needed — prefer HPS_CANARY_ISSUER)"
else
  printf '\033[33m! neither HPS_CANARY_ISSUER nor HPS_ADMIN_PASSWORD is set — skipping the SDK contract check\033[0m\n'
  printf '\033[33m  (mint a canary-scoped issuer per scripts/run-sdk-contract.sh header, then add it as a repo secret)\033[0m\n'
  exit 0
fi
JTI=""

# Always close the canary session, even when tests fail or the script exits unexpectedly.
# A session left open is NOT harmless: check-live-sessions.mjs counts canary-internal as
# a live class and blocks stable-tag builds and publication until the 1 h window expires.
# The close endpoint accepts a call without a jti and ends any open session on the cohort,
# so we always call it — even when the open response was unparseable and JTI is empty.
cleanup() {
  trap - EXIT INT TERM  # prevent re-entry if INT/TERM fires while we are in the trap
  note "closing canary session"
  local body="{}"
  [[ -n "$JTI" ]] && body="{\"jti\":\"$JTI\"}"
  if CLOSE_HTTP="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 10 \
    -X POST "$PROD/admin/cohorts/$COHORT/session/close" \
    -H "Authorization: $AUTH" -H 'content-type: application/json' \
    -d "$body" 2>/dev/null)" &&
    [[ "$CLOSE_HTTP" == "200" ]]; then
    ok "canary session closed + token revoked"
  else
    printf '\033[31m✗ canary session close failed (HTTP %s) — the live-session freeze will count it until the 1 h window expires\033[0m\n' "$CLOSE_HTTP" >&2
    exit 1
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

note "opening a 1h canary session ($COHORT / $PROFILE)"
# force:true — a previous run that was hard-killed before its trap could leave a
# live session behind. Clobbering is safe HERE and only here: nobody is on this
# cohort's roster. Never pass force on a real cohort (#291).
OPEN="$(curl -sS --max-time 30 -X POST "$PROD/admin/cohorts/$COHORT/session/open" \
  -H "Authorization: $AUTH" -H 'content-type: application/json' \
  -d "{\"profile_id\":\"$PROFILE\",\"user\":\"$USER_ID\",\"session_hours\":1,\"token_hours\":1,\"force\":true}")" \
  || die "session/open request failed"

TOKEN="$(printf '%s' "$OPEN" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("token",""))' 2>/dev/null)"
JTI="$(printf '%s' "$OPEN" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("jti",""))' 2>/dev/null)"
[[ -n "$TOKEN" && -n "$JTI" ]] || die "session/open did not return a token and session identifier"
ok "canary session open"

# 세션 개시가 200 을 줘도 **게이트가 바로 그것을 읽지는 못한다.** KV 는 최종 일관성이고
# 이 레포의 관측값은 쓰기→읽기 지연 약 1~2초다. 그래서 개시 직후 바로 때리면
# `403 session_inactive` 가 난다 — 2026-09-10 배포에서 실제로 그렇게 실패했다:
# "✓ canary session open" 0.82초 뒤 여섯 하위 테스트가 전부 session_inactive.
#
# 고정 `sleep` 을 쓰지 않는다. 지연은 런마다 다르고, 짧으면 여전히 깨지고 길면 매 배포가
# 느려진다. 대신 **게이트가 통과하는 것을 직접 확인**한다 — 토큰으로 `/v1/profile` 을
# 폴링한다(verification.md 가 토큰을 의심할 때 쓰라고 적어둔 그 경로다).
note "waiting for the session to become readable (KV is eventually consistent)"
# Charge requests and pauses to one monotonic deadline. Select once so a
# failed native check can never open a second readiness window.
wait_for_profile() {
  local crate="$REPO_ROOT/scripts/studio-build-health" helper source
  helper="$crate/target/release/studio-build-health"
  unset HPS_CANARY_ISSUER HPS_ADMIN_PASSWORD TOKEN AUTH OPEN
  if [[ -f "$helper" && -x "$helper" && ! -L "$helper" ]]; then
    for source in "$crate"/{Cargo.toml,Cargo.lock,src/main.rs,src/readiness.rs}; do
      if [[ ! -f "$source" || ! "$helper" -nt "$source" ]]; then
        helper=""
        break
      fi
    done
    if [[ -n "$helper" ]]; then
      "$helper" wait-profile "$PROD/v1/profile"
      return $?
    fi
  fi
  python3 -I -S "$crate/readiness.py" "$PROD/v1/profile"
}
READY="$(printf '%s' "$TOKEN" | wait_for_profile)" || die "canary readiness check failed"
[[ "$READY" =~ ^[0-9]+[.][0-9]{3}$ ]] || die "invalid readiness result"
ok "session readable after ${READY}s"

note "R7 — SDK request shape vs the live gateway"
cd "$REPO_ROOT/tests/rehearsal" || die "rehearsal tests not found"
TOKEN="$TOKEN" WORKER_URL="$PROD/v1" node --test 07-sdk-request-shape.test.mjs
STATUS=$?

if [[ $STATUS -ne 0 ]]; then
  # 원인을 **단정하지 않는다.** 이전 문구는 "게이트웨이가 SDK 본문을 거부한다 · 모든
  # agent-sdk 턴이 400 이다 · MODEL_GATED_PARAMS 를 보라" 고 적었는데, 2026-09-10 의
  # 실제 실패는 `403 session_inactive` 였다. 단정하는 문구는 다음 사람을 틀린 파일로
  # 보낸다 — 이 레포는 그 비용을 이미 치렀다("토큰 만료" 배너가 이틀을 태웠다).
  die "SDK request-shape contract FAILED (exit $STATUS). Read the TAP output above before concluding anything: a 400 points at the request shape the gateway accepts (worker/src/routes/messages.ts MODEL_GATED_PARAMS) and means agent-sdk turns are failing behind the SDK's retry loop, so students see an endless spinner; a 403 session_inactive instead means the canary session was not readable and this is a harness problem, not the contract."
fi
ok "SDK request-shape contract passed"
