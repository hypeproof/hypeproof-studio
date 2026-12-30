#!/bin/bash
# The release walk: one packaged Studio, installed in fresh virtual Macs, seen from every seat.
#
#   walk.sh 2026.1228.0                        a published version, by its public install command
#   walk.sh path/to/app.zip <sha256>           a test build
#
# Prints "ok" or "NOT OK" for each expectation, keeps pictures, removes its machines, and ends with
# exit 0 only when nothing is NOT OK. About 10 minutes. README.md says what it needs and what it cannot show.
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
what=${1:-}; sum=${2:-}
case $what in '') sed -n '2,8p' "$0"; exit 64;; *.zip) [ -f "$what" ] && [ -n "$sum" ] || { echo "a test build needs its file and its sha256"; exit 64; };; *) what=${what#v};; esac

export TART_HOME=${WALK_TART_HOME:?folder of the virtual Macs}
tart=${WALK_TART:-tart}; key=${WALK_KEY:?ssh key that the machine accepts}; base=${WALK_BASE:-clean}
[ "${what%.zip}" = "$what" ] || export WALK_TEST_BUILD=1
port=${WALK_PORT:-8920}; debug=${WALK_DEBUG_PORT:-19333}; least=${WALK_MIN_DISK_GB:-25}
out=${WALK_OUT:-$PWD/walk-$(date +%m%d-%H%M)}; mkdir -p "$out"; out=$(cd "$out" && pwd); log=$out/walk.txt; : > "$log"
app='$HOME/Applications/HypeProof Studio.app'; releases=https://github.com/hypeproof/hypeproof-studio/releases
ssh_options=(-i "$key" -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o ConnectTimeout=8 -o BatchMode=yes)

say() { echo "$*" | tee -a "$log"; }
free() { df -g "$TART_HOME" | tail -1 | awk '{print $4}'; }
vm=; installed=; address=; tunnel=; service=; made=()
inside() { ssh "${ssh_options[@]}" "admin@$address" "$@"; }

close_tunnel() { [ -n "$tunnel" ] && kill "$tunnel" 2>/dev/null; tunnel=; }
halt() { # a machine that nobody copies again goes at once, so the disk stays free
  close_tunnel; [ -n "$vm" ] && "$tart" stop "$vm" >/dev/null 2>&1; [ -n "$vm" ] && [ "$vm" != "$installed" ] && "$tart" delete "$vm" >/dev/null 2>&1; vm=
}
finish() { # only what this run made
  halt; [ -n "$service" ] && kill "$service" 2>/dev/null
  for m in "${made[@]:-}"; do [ -n "$m" ] && [ -d "$TART_HOME/vms/$m" ] && "$tart" delete "$m" >/dev/null 2>&1; done
  [ -n "${WALK_RESERVE:-}" ] && [ "$(cat "$WALK_RESERVE" 2>/dev/null)" = "${mark:-none}" ] && rm "$WALK_RESERVE"
  bad=$(grep -c '^NOT OK' "$log"); good=$(grep -c '^ok' "$log")
  say "== $good ok, $bad NOT OK, $(free) GB free, pictures in $out"
  [ "${complete:-}" = yes ] && [ "$bad" = 0 ] && exit 0; [ "${complete:-}" = yes ] || say "== STOPPED before the end"; exit 1
}
trap finish EXIT; trap 'exit 1' INT TERM

begin() { # begin <copy of> : a new machine, started without a window
  [ "$(free)" -ge "$least" ] || { say "NOT OK only $(free) GB free, $least wanted"; exit 1; }
  local new=walk-$$-$((${#made[@]} + 1)) # known as ours only once it is made: an older machine of that name stays
  "$tart" clone "$1" "$new" || { say "NOT OK no new machine $new"; exit 1; }; vm=$new; made+=("$vm")
  nohup "$tart" run --no-graphics --no-audio "$vm" > "$out/$vm.log" 2>&1 < /dev/null &
  address=$("$tart" ip "$vm" --wait 90) || { say "NOT OK the machine has no address"; exit 1; }
  for _ in $(seq 40); do inside true 2>/dev/null && break; sleep 3; done
  inside 'for i in $(seq 60); do pgrep -x Dock >/dev/null && break; sleep 2; done; nohup caffeinate -d -i -t 3600 >/dev/null 2>&1 &' < /dev/null || { say "NOT OK the machine does not answer"; exit 1; }
}
listens() { [ -n "$1" ] && [ "$(lsof -nP -a -p "$1" -iTCP@127.0.0.1:"$2" -sTCP:LISTEN -t 2>/dev/null)" = "$1" ]; } # process, port; 127.0.0.1 because a foreign program can hold that one alone
own_way() { listens "$tunnel" "$debug" || { say "NOT OK port $debug does not lead to this run's machine: $(tail -1 "$out/tunnel.log" 2>/dev/null)"; exit 1; }; } # else the keys go to a foreign program
open_app() { # open_app live|walk : live = the real Service, untouched settings; walk = the invented class of this run
  close_tunnel
  if [ "$1" = walk ]; then
    local file='"$HOME/Library/Application Support/HypeProof Studio/User/settings.json"'
    local settings="{\"update.mode\":\"none\",\"extensions.autoUpdate\":false,\"window.dialogStyle\":\"custom\",\"hypeproofChat.autoUpdate\":false,\"hypeproofChat.proxyUrl\":\"http://127.0.0.1:$port/v1\",\"hypeproofChat.siteBase\":\"http://127.0.0.1:9\"}"
    inside "mkdir -p \"\$HOME/Library/Application Support/HypeProof Studio/User\"; cat > $file" <<< "$settings"
    # Without this file the app would talk to the real Service.
    [ "$(inside "cat $file" < /dev/null)" = "$settings" ] || { say 'NOT OK the settings for the invented class are not in place'; exit 1; }
  fi
  ssh "${ssh_options[@]}" -o ExitOnForwardFailure=yes -N -L "127.0.0.1:$debug:127.0.0.1:9333" -R "$port:127.0.0.1:$port" "admin@$address" < /dev/null > "$out/tunnel.log" 2>&1 & tunnel=$!
  for _ in $(seq 15); do listens "$tunnel" "$debug" && break; sleep 1; done; own_way
  inside "open -a \"$app\" --args --remote-debugging-port=9333 --lang=ko" < /dev/null
}
seat() {
  own_way; local before code; before=$(grep -c '^NOT OK' "$log")
  node "$here/seats.mjs" "$1" "$debug" "$out" 2>&1 | tee -a "$log"; code=${PIPESTATUS[0]}
  [ "$code" = 0 ] || [ "$(grep -c '^NOT OK' "$log")" -gt "$before" ] || say "NOT OK the part \"$1\" broke off, exit code $code"
}
part() { say "-- $1 ($(date +%H:%M))"; }
wanted() { case " ${WALK_ONLY:-$1} " in *" $1 "*) return 0;; esac; return 1; }
quit_app() { seat quit; for _ in $(seq 15); do inside 'ps -axo comm= | grep -q "MacOS/HypeProof Studio$"' < /dev/null || return 0; sleep 1; done; say "NOT OK the app does not close"; }

if [ -n "${WALK_RESERVE:-}" ]; then
  [ -e "$WALK_RESERVE" ] && { say "NOT OK this Mac is reserved: $(cat "$WALK_RESERVE")"; WALK_RESERVE=; exit 1; }
  mark="release walk of $what, process $$, from $(date +%H:%M), about 10 minutes"; echo "$mark" > "$WALK_RESERVE"
fi
say "== release walk of $what, $(date '+%Y-%m-%d %H:%M')"
node "$here/stand-in.mjs" "$port" /Users/admin > "$out/stand-in.log" 2>&1 & service=$!
for _ in $(seq 10); do listens "$service" "$port" && break; sleep 1; done
listens "$service" "$port" && curl -fs -m 2 "http://127.0.0.1:$port/walk/seen" > /dev/null || { say "NOT OK the invented class did not start: $(cat "$out/stand-in.log")"; exit 1; }

part 'install'; begin "$base"; installed=$vm
case $what in *.zip) command="$releases/latest/download/install-mac.sh";; *) command="$releases/download/v$what/install-mac.sh";; esac
inside "HPS_NO_INSTALL_PING=1 LANG=ko_KR.UTF-8 /bin/bash -c 'set -o pipefail; curl -fsSL $command | bash'" < /dev/null > "$out/install.txt" 2>&1 \
  && say 'ok     the install command ends well' || { say "NOT OK the install command: $(tail -2 "$out/install.txt" | tr '\n' ' ')"; exit 1; }
if [ "${what%.zip}" != "$what" ]; then
  inside "set -e; cat > /tmp/walk.zip; echo '$sum  /tmp/walk.zip' | shasum -a 256 -c - >/dev/null; mkdir /tmp/walk; ditto -x -k /tmp/walk.zip /tmp/walk; rm -r \"$app\"; mv /tmp/walk/*.app \"$app\"; rm /tmp/walk.zip" < "$what" \
    && say 'ok     the test build is in place, its sum is right' || { say 'NOT OK the test build could not be put in place'; exit 1; }
fi
version=$(inside "defaults read \"$app/Contents/Info.plist\" CFBundleShortVersionString" < /dev/null)
commit=$(inside "/usr/bin/plutil -extract commit raw -o - \"$app/Contents/Resources/app/product.json\"" < /dev/null)
say "note   version $version, commit $commit"
[ "${what%.zip}" != "$what" ] || { [ "$version" = "$what" ] && say 'ok     the version is the wished one' || say "NOT OK the version is $version"; }
inside "codesign --verify --deep --strict \"$app\" && spctl -a -t exec \"$app\"" < /dev/null > "$out/signature.txt" 2>&1 && say 'ok     macOS accepts the signature' || say "NOT OK signature: $(tail -1 "$out/signature.txt")"
halt; sleep 2

if wanted start; then
part 'start screen, real Service, only looked at'; begin "$installed"; open_app live; seat start; halt
fi

if wanted child; then
part "child's seat, invented class"; begin "$installed"; open_app walk; seat child
inside "grep -q FIRST-PAGE ~/HypeProofWalkClass/index.html" < /dev/null && say "ok     the page is a file in the class folder" || say 'NOT OK no page in the class folder'
curl -fs -X POST "http://127.0.0.1:$port/walk/session/session_inactive" > /dev/null; seat child-end; curl -fs -X POST "http://127.0.0.1:$port/walk/session/open" > /dev/null; halt
fi

if wanted adult; then
part "adult's seat, invented class"; begin "$installed"; open_app walk; seat adult
# A Mac without Apple's developer tools offers to install them when a program calls python3 or git.
inside 'ps -axo comm= | grep -q "Install Command Line Developer Tools$"' < /dev/null && say "NOT OK a window for Apple's developer tools is open" || say "ok     no window for Apple's developer tools"
quit_app; open_app walk; seat adult-again; halt
fi

if wanted leader; then
part "instructor's panel, invented class, invented rights"; begin "$installed"; open_app walk; seat leader; quit_app; open_app walk; seat leader-again
inside 'ls ~/Library/Logs/DiagnosticReports 2>/dev/null | grep -i hypeproof' < /dev/null > "$out/crashes.txt"; [ -s "$out/crashes.txt" ] && say "NOT OK crash reports: $(tr '\n' ' ' < "$out/crashes.txt")" || say 'ok     no crash report'
curl -fs "http://127.0.0.1:$port/walk/seen" > "$out/seen.json"; halt
fi
[ -n "${WALK_ONLY:-}" ] || complete=yes
