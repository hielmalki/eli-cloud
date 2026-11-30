#!/usr/bin/env bash
set -euo pipefail

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo 'Set DATABASE_URL to the PostgreSQL connection URL first.' >&2
  exit 1
fi

exec psql "$DATABASE_URL"
