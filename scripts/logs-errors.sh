#!/usr/bin/env bash
# Nur Warnungen und Fehler von Backend und Worker.
set -euo pipefail
source "$(dirname "$0")/logs-env.sh"

trap 'trap - INT TERM; kill 0' INT TERM

for name in ssc-platform-backend ssc-release-worker; do
  tail_group "/aws/lambda/$name" --since 1h --filter-pattern '?ERROR ?WARN' "$@" < /dev/null |
    awk -v name="$name" '{ print "[" name "] " $0; fflush() }' &
done

wait
