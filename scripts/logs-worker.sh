#!/usr/bin/env bash
# Live-Logs des Release-Workers.
set -euo pipefail
source "$(dirname "$0")/logs-env.sh"

tail_group /aws/lambda/ssc-release-worker "$@"
