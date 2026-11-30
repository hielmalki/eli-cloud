#!/usr/bin/env bash
# Live-Zugriffslogs des API Gateway.
set -euo pipefail
source "$(dirname "$0")/logs-env.sh"

tail_group /aws/apigateway/ssc-platform-api "$@"
