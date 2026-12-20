#!/usr/bin/env bash
set -euo pipefail

STATE_FILE="${NEXTRUSH_HOST_STATE_FILE:-/tmp/nextrush-host-state.env}"
MODE="${1:-print}"

show_state() {
  echo "perf_event_paranoid=$(cat /proc/sys/kernel/perf_event_paranoid 2>/dev/null || echo n/a)"
  echo "unprivileged_bpf_disabled=$(cat /proc/sys/kernel/unprivileged_bpf_disabled 2>/dev/null || echo n/a)"
  echo "governor=$(cat /sys/devices/system/cpu/cpu0/cpufreq/scaling_governor 2>/dev/null || echo n/a)"
  echo "no_turbo=$(cat /sys/devices/system/cpu/intel_pstate/no_turbo 2>/dev/null || echo n/a)"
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
    if [ ! -t 0 ] && [ "${2:-}" != "--i-am-human" ]; then
      echo "Refusing non-interactive --apply. Run this directly in your terminal." >&2
      exit 2
    fi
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
    if [ ! -f "$STATE_FILE" ]; then
      echo "Refusing --revert: saved state file not found at $STATE_FILE (nothing to revert safely)." >&2
      exit 1
    fi
    source "$STATE_FILE"
    sudo sysctl -w "kernel.perf_event_paranoid=${perf_event_paranoid:?missing perf_event_paranoid in state file}"
    sudo cpupower frequency-set -g "${governor:?missing governor in state file}"
    if [ -f /sys/devices/system/cpu/intel_pstate/no_turbo ] && [ "${no_turbo:-n/a}" != "n/a" ]; then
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
