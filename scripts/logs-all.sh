#!/usr/bin/env bash
# Live-Logs aller Lambdas (Plattform, Worker und alle Apps) in einem Fenster. Ende mit Ctrl+C.
# Eine neu angelegte App erscheint erst nach einem Neustart.
set -euo pipefail
source "$(dirname "$0")/logs-env.sh"

groups=$(aws logs describe-log-groups \
  --log-group-name-prefix /aws/lambda/ssc- \
  --query 'logGroups[].logGroupName' \
  --output text | tr '\t' '\n')

if [ -z "$groups" ]; then
  echo "Keine Log-Gruppen unter /aws/lambda/ssc- gefunden." >&2
  exit 1
fi

# Beendet beim Abbruch auch alle Hintergrundprozesse.
trap 'trap - INT TERM; kill 0' INT TERM

while read -r group; do
  tail_group "$group" "$@" < /dev/null |
    awk -v name="${group#/aws/lambda/}" '{ print "[" name "] " $0; fflush() }' &
done <<< "$groups"

wait
