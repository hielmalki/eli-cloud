#!/usr/bin/env bash
# Live-Logs einer veröffentlichten App. Aufruf: scripts/logs-app.sh <Projekt-ID>
set -euo pipefail

if [ $# -lt 1 ]; then
  echo "Aufruf: $0 <Projekt-ID> [Optionen für aws logs tail]" >&2
  exit 1
fi
project_id="$1"
shift

source "$(dirname "$0")/logs-env.sh"

tail_group "/aws/lambda/ssc-app-$project_id" "$@"
