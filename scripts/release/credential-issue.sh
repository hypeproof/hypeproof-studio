#!/usr/bin/env bash
# Keeps the renewal issue of release-credential-expiry.yml. Only an issue this workflow opened counts: author
# github-actions[bot] and MARKER as the first line of its body. Another issue with the same title is never touched.
#   STATUS=warn: comment on that issue, or open it; a second one of ours is closed as a duplicate of the oldest.
#   STATUS=ok:   close ours. Only this explicit result closes it.
#   anything else (no result): leave it, and say so on the run.
#   STATUS=… REPORT=… REPO=owner/name RUN_URL=… GH_TOKEN=… bash scripts/release/credential-issue.sh
set -euo pipefail
MARKER='<!-- hps-release-credential-expiry -->'
TITLE='Release credentials need renewal'
owned="$(gh api --paginate "repos/$REPO/issues?state=open&per_page=100" \
  --jq ".[] | select(.pull_request == null and .user.login == \"github-actions[bot]\" and ((.body // \"\") | startswith(\"$MARKER\"))) | .number" | sort -n)"
first="$(printf '%s\n' "$owned" | sed -n '1p')"
case "${STATUS:-}" in
  warn)
    body="$(date -u +%F)"$'\n\n'"${REPORT:-}"$'\n\n'"Renew with Service's \`worker/scripts/issue-issuer-token.ts\` (it needs the production signing secret), then \`gh secret set <name> --repo ${REPO}\`. Run: ${RUN_URL:-}"
    if [ -n "$first" ]; then
      gh issue comment "$first" --repo "$REPO" --body "$body"
      for n in $(printf '%s\n' "$owned" | sed '1d'); do gh issue close "$n" --repo "$REPO" --comment "Duplicate of #$first."; done
    else
      gh issue create --repo "$REPO" --title "$TITLE" --body "$MARKER"$'\n'"$body"
    fi
    ;;
  ok)
    for n in $owned; do gh issue close "$n" --repo "$REPO" --comment "Both reported expiry dates are more than 7 days away. ${RUN_URL:-}"; done
    ;;
  *)
    echo "::warning::the credential check gave no result (status '${STATUS:-}'); the renewal issue was left as it is"
    ;;
esac
