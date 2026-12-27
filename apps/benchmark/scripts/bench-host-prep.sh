#!/usr/bin/env bash
set -euo pipefail

STATE_DIR="${XDG_RUNTIME_DIR:-$HOME/.cache/nextrush}"
STATE_FILE="${NEXTRUSH_HOST_STATE_FILE:-${STATE_DIR}/host-state.env}"
MODE="${1:-print}"

show_state() {
  echo "perf_event_paranoid=$(cat /proc/sys/kernel/perf_event_paranoid 2>/dev/null || echo n/a)"
  echo "unprivileged_bpf_disabled=$(cat /proc/sys/kernel/unprivileged_bpf_disabled 2>/dev/null || echo n/a)"
  echo "governor=$(cat /sys/devices/system/cpu/cpu0/cpufreq/scaling_governor 2>/dev/null || echo n/a)"
  echo "no_turbo=$(cat /sys/devices/system/cpu/intel_pstate/no_turbo 2>/dev/null || echo n/a)"
}

LEASE_FILE="${NEXTRUSH_BENCH_LEASE_FILE:-/tmp/nextrush-bench-run.lease.json}"

check_no_active_lease() {
  if [ -f "$LEASE_FILE" ]; then
    local lease_pid
    lease_pid="$(node -e "try{const j=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'));console.log(Number.isInteger(j.pid)?j.pid:'');}catch{console.log('corrupt');}" "$LEASE_FILE" 2>/dev/null || echo 'corrupt')"
    if [ "$lease_pid" = "corrupt" ]; then
      echo "Refusing host change: benchmark lease file at $LEASE_FILE is unreadable/corrupted." >&2
      exit 1
    fi
    if [ -n "$lease_pid" ] && kill -0 "$lease_pid" 2>/dev/null; then
      echo "Refusing host change: benchmark run lease held by live pid=$lease_pid ($LEASE_FILE)." >&2
      exit 1
    fi
  fi
}

read_state_value() {
  local key="$1"
  local file="$2"
  grep -E "^${key}=[A-Za-z0-9_.-]+$" "$file" | head -n 1 | cut -d= -f2-
}

case "$MODE" in
  print|--print)
    echo "=== Current host benchmark state (print-only; nothing modified) ==="
    show_state
    echo ""
    echo "To apply session-only tuning for formal >=30s verdict runs:"
    echo "  bash apps/benchmark/scripts/bench-host-prep.sh --apply"
    echo "To revert afterward:"
    echo "  bash apps/benchmark/scripts/bench-host-prep.sh --revert"
    ;;
  --apply)
    check_no_active_lease
    if [ ! -t 0 ] && [ "${2:-}" != "--i-am-human" ]; then
      echo "Refusing non-interactive --apply. Run this directly in your terminal." >&2
      exit 2
    fi
    if [ -f "$STATE_FILE" ]; then
      echo "Refusing --apply: state file already exists at $STATE_FILE (run --revert first)." >&2
      exit 1
    fi
    mkdir -p "$(dirname "$STATE_FILE")"
    chmod 700 "$(dirname "$STATE_FILE")" 2>/dev/null || true
    umask 077
    show_state > "$STATE_FILE"
    sudo sysctl -w kernel.perf_event_paranoid=1
    sudo cpupower frequency-set -g performance
    if [ -w /sys/devices/system/cpu/intel_pstate/no_turbo ] || [ -f /sys/devices/system/cpu/intel_pstate/no_turbo ]; then
      echo 1 | sudo tee /sys/devices/system/cpu/intel_pstate/no_turbo >/dev/null
    fi
    echo "Saved previous state to $STATE_FILE"
    show_state
    ;;
  --revert)
    check_no_active_lease
    if [ ! -f "$STATE_FILE" ]; then
      echo "Refusing --revert: saved state file not found at $STATE_FILE (nothing to revert safely)." >&2
      exit 1
    fi
    perf_event_paranoid="$(read_state_value perf_event_paranoid "$STATE_FILE")"
    governor="$(read_state_value governor "$STATE_FILE")"
    no_turbo="$(read_state_value no_turbo "$STATE_FILE" || true)"
    : "${perf_event_paranoid:?missing or invalid perf_event_paranoid in state file}"
    : "${governor:?missing or invalid governor in state file}"
    sudo sysctl -w "kernel.perf_event_paranoid=${perf_event_paranoid}"
    if [ "${governor:-n/a}" != "n/a" ] && [ -n "${governor:-}" ]; then
      sudo cpupower frequency-set -g "${governor}"
    fi
    if [ -f /sys/devices/system/cpu/intel_pstate/no_turbo ] && [ "${no_turbo:-n/a}" != "n/a" ] && [ -n "${no_turbo:-}" ]; then
      echo "${no_turbo}" | sudo tee /sys/devices/system/cpu/intel_pstate/no_turbo >/dev/null
    fi
    rm -f "$STATE_FILE"
    show_state
    ;;
  *)
    echo "Usage: bash bench-host-prep.sh [print|--apply|--revert]" >&2
    exit 2
    ;;
esac
