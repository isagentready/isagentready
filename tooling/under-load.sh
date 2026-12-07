#!/usr/bin/env bash
# Runs a command while busy loops hold the CPU, to check that a test suite
# does not fail by chance on a loaded machine.
#
#   tooling/under-load.sh [--loops N] [--minutes M] -- <command> [args...]
#
# Defaults: one loop per core, at most 30 minutes. Each loop is a Node
# process that ends by itself after the time limit, so an interrupted run
# cannot leave a loop behind. The exit trap also stops every loop when the
# command ends, fails or is interrupted. The script exits with the code of
# the command.
set -euo pipefail

cores=$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 4)
loops=$cores
minutes=30

while [[ $# -gt 0 ]]; do
  case "$1" in
    --loops) loops="$2"; shift 2 ;;
    --minutes) minutes="$2"; shift 2 ;;
    --) shift; break ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

if [[ $# -eq 0 ]]; then
  echo "Usage: tooling/under-load.sh [--loops N] [--minutes M] -- <command> [args...]" >&2
  exit 2
fi
if (( loops > cores )); then
  echo "At most one loop per core: $cores." >&2
  exit 2
fi

pids=()
command_pid=""
stop_loops() {
  if [[ -n "$command_pid" ]]; then
    pkill -TERM -P "$command_pid" 2>/dev/null || true
    kill "$command_pid" 2>/dev/null || true
  fi
  if (( ${#pids[@]} > 0 )); then
    kill "${pids[@]}" 2>/dev/null || true
    wait "${pids[@]}" 2>/dev/null || true
  fi
}
# Bash runs a trap only after the foreground command ends, so the command
# runs in the background and the script waits for it: a signal then stops the
# loops and the command at once.
trap stop_loops EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

limit_ms=$(( minutes * 60 * 1000 ))
for _ in $(seq 1 "$loops"); do
  node -e "const end = Date.now() + ${limit_ms}; while (Date.now() < end) {}" &
  pids+=("$!")
done

"$@" &
command_pid=$!
wait "$command_pid"
