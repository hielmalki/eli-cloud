#!/usr/bin/env bash
# Live-Logs der Image-Builds in CodeBuild.
set -euo pipefail
source "$(dirname "$0")/logs-env.sh"

tail_group /aws/codebuild/ssc-release-build --since 30m "$@"
