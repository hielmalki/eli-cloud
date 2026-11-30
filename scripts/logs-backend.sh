#!/usr/bin/env bash
# Live-Logs des Plattform-Backends. Dort stehen auch die Aufrufe statischer Apps.
set -euo pipefail
source "$(dirname "$0")/logs-env.sh"

tail_group /aws/lambda/ssc-platform-backend "$@"
