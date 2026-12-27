#!/bin/bash
# CI only: install Android SDK packages with sdkmanager; retry once when a download arrived truncated or corrupt.
#   usage: sdk-install-retry.sh <package>...    (sdkmanager --install <package>... --channel=0)
#   env:   ANDROID_HOME (required); SDKMANAGER (default $ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager)
# This file sits in scripts/ci/ so that no deploy or upload workflow's paths filter matches it
# (studio-android-play.yml watches scripts/android-*).
#
# A truncated download shows as
#   Warning: An error occurred while preparing SDK package <name>: Error on ZipFile unknown archive.
# with a non-zero exit (run 49865308430 attempt 2; tests/fixtures/sdk-install-retry). The one retry runs only
# when that is the only kind of error in the output: every "Warning:"/"Error:" line is that archive error and
# no exception is printed. Before it, the partial download is removed: sdkmanager keeps its package
# operations in <sdk>/.temp and its downloads in <sdk>/.downloadIntermediates (the names in its own
# AbstractPackageOperation), and a later run can pick that state up again. Any other failure, a failure next
# to the archive error, an output copy that could not be written, and a failure of the retry all exit with
# sdkmanager's own status (fail closed).
set -euo pipefail
usage() { echo "usage: sdk-install-retry.sh <package>..." >&2; exit 2; }
[ "$#" -gt 0 ] || usage
valid='^[A-Za-z0-9][A-Za-z0-9._;-]*$'
for package in "$@"; do
  [[ "$package" =~ $valid ]] || usage
done
sdk=${ANDROID_HOME:?ANDROID_HOME is not set}
sdkmanager=${SDKMANAGER:-$sdk/cmdline-tools/latest/bin/sdkmanager}
output=$(mktemp "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/sdkmanager-install.XXXXXX")
trap 'rm -f "$output"' EXIT
archive='An error occurred while preparing SDK package .*: Error on ZipFile'

# Sets status (sdkmanager's own exit status, never tee's) and copied (tee's exit status).
install() {
  set +e
  "$sdkmanager" --install "$@" --channel=0 2>&1 | tee "$output"
  local codes=("${PIPESTATUS[@]}")
  set -e
  status=${codes[0]}
  copied=${codes[1]}
}

install "$@"
if [ "$copied" -ne 0 ]; then
  echo "::warning title=sdkmanager::could not keep a copy of sdkmanager's output (tee exit $copied); a failure is not retried"
fi
[ "$status" -eq 0 ] && exit 0
if [ "$copied" -ne 0 ]; then
  echo "::error title=sdkmanager::sdkmanager --install failed (exit $status) and its output could not be read back; not retried"
  exit "$status"
fi
# sdkmanager reports failures on "Warning:" or "Error:" lines (after any progress text it overwrote with \r)
# and Java failures as exceptions.
problems=$(tr '\r' '\n' < "$output" | grep -E '^[[:space:]]*(Warning|Error):|Exception' || true)
archives=$(printf '%s\n' "$problems" | grep -c -E "$archive" || true)
others=$(printf '%s\n' "$problems" | grep -v -E "$archive" | grep -c -v '^$' || true)
if [ "$archives" -eq 0 ]; then
  echo "::error title=sdkmanager::sdkmanager --install failed (exit $status) without a download or archive error; not retried"
  exit "$status"
fi
if [ "$others" -ne 0 ]; then
  echo "::error title=sdkmanager::sdkmanager --install failed (exit $status) with $others other error line(s) next to the archive error; not retried"
  exit "$status"
fi
# The name goes into a workflow command, so only plain characters are kept.
failed=$(sed -n -E 's/.*An error occurred while preparing SDK package (.*): Error on ZipFile.*/\1/p' "$output" | head -n 1 | tr -cd 'A-Za-z0-9 ._()-')
echo "::warning title=sdkmanager retry::${failed:-a package} arrived truncated or corrupt (Error on ZipFile); removing the partial download and retrying the install once"
for state in "$sdk/.temp" "$sdk/.downloadIntermediates"; do
  if [ -e "$state" ]; then
    echo "sdkmanager retry: removing $state"
    rm -rf -- "$state"
  fi
done
install "$@"
if [ "$status" -ne 0 ]; then
  echo "::error title=sdkmanager retry::the one retry of sdkmanager --install failed too (exit $status); not retried again"
  exit "$status"
fi
echo "sdkmanager retry: the retry installed every package"
