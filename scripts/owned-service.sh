#!/usr/bin/env bash
# Source from a launcher. Only this shell's private run directory can stop it.
SERVICE_RUN=
SERVER_PID=
service_start() {
  local root="$1" work="$2" port="$3" mode="$4" crate runner state input
  shift 4
  crate="$root/scripts/studio-quiet"
  runner="$crate/target/release/studio-quiet"
  for input in "$crate/Cargo.toml" "$crate/Cargo.lock" "$crate/src/main.rs"; do
    if [[ ! -x "$runner" || -L "$runner" || ! -f "$input" || "$input" -nt "$runner" ]]; then
      echo "Build the local Service supervisor first: cargo build --locked --release --manifest-path $crate/Cargo.toml" >&2
      return 2
    fi
  done
  state="$HOME/.local/state/hypeproof-studio/services"
  mkdir -p "$state" || return 1
  SERVICE_RUN="$(mktemp -d "$state/run.XXXXXXXX")" || return 1
  echo "Service log: $SERVICE_RUN/service.log"
  (
    cd "$work" || exit 1
    if [[ "$mode" == stack ]]; then trap '' HUP; fi
    exec "$runner" --local-service "$SERVICE_RUN" "$$" "$port" "$mode" "$@"
  ) </dev/null >"$SERVICE_RUN/service.log" 2>&1 &
  SERVER_PID=$!
}

service_stop() {
  if [[ -n "$SERVICE_RUN" && -n "$SERVER_PID" ]]; then
    : >"$SERVICE_RUN/stop" || return 1
    wait "$SERVER_PID" 2>/dev/null || true
    SERVER_PID=
    SERVICE_RUN=
  fi
}

service_ready() {
  local port="$1" seconds="$2" endpoint deadline
  shift 2
  deadline=$((SECONDS + seconds))
  while (( SECONDS < deadline )); do
    kill -0 "$SERVER_PID" 2>/dev/null || break
    if [[ -f "$SERVICE_RUN/running" ]]; then
      for endpoint in "$@"; do
        (( SECONDS < deadline )) || break
        if curl --noproxy '*' -fsS --max-time 1 "http://127.0.0.1:$port$endpoint" >/dev/null 2>&1 &&
           [[ -f "$SERVICE_RUN/running" ]] && kill -0 "$SERVER_PID" 2>/dev/null; then
          return 0
        fi
      done
    fi
    sleep 0.5
  done
  echo "Local Service unavailable on port $port. Check $SERVICE_RUN/service.log" >&2
  return 1
}
