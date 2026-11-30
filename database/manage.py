#!/usr/bin/env python3
"""Local schema tools using Python's standard library and the installed psql."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import uuid
from urllib.parse import parse_qs, unquote, urlsplit

ROOT = Path(__file__).resolve().parent.parent
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('command', choices=['migrate', 'test', 'test-isolated', 'verify'])
args = parser.parse_args()
url = os.environ.get('DATABASE_URL')
if not url:
    for line in (ROOT / '.env.local').read_text().splitlines():
        if line.startswith('DATABASE_URL='):
            url = line.split('=', 1)[1].strip().strip('\"\'')
            break
if not url:
    raise SystemExit('DATABASE_URL is missing')
parts = urlsplit(url)
if parts.scheme not in ('postgres', 'postgresql'):
    raise SystemExit('DATABASE_URL must be a PostgreSQL URL')
env = os.environ.copy()
env.update(PGHOST=parts.hostname or '127.0.0.1', PGPORT=str(parts.port or 5432),
           PGDATABASE=unquote(parts.path.lstrip('/')), PGUSER=unquote(parts.username or ''),
           PGPASSWORD=unquote(parts.password or ''),
           PGSSLMODE=parse_qs(parts.query).get('sslmode', ['verify-full'])[0])
psql = os.environ.get('PSQL') or shutil.which('psql')
if not psql:
    candidate = Path('/opt/homebrew/opt/postgresql@16/bin/psql')
    psql = str(candidate) if candidate.exists() else None
if not psql:
    raise SystemExit('Install psql or set PSQL to its executable path')

def run(sql):
    return subprocess.run([psql, '-X', '-v', 'ON_ERROR_STOP=1'], input=sql, text=True, env=env).returncode

migrations = sorted((ROOT / 'database/migrations').glob('*.sql'))
migration = '\n'.join(path.read_text() for path in migrations)
tests = (ROOT / 'database/tests/platform.sql').read_text()
if args.command == 'migrate':
    history = subprocess.run([psql, '-X', '-Atc', "SELECT version FROM public.schema_migrations"], text=True, env=env, capture_output=True)
    if history.returncode:
        exists = subprocess.run([psql, '-X', '-Atc', "SELECT to_regclass('public.schema_migrations') IS NULL"], text=True, env=env, capture_output=True)
        if exists.returncode or exists.stdout.strip() != 't':
            raise SystemExit('Cannot read migration history; database was not changed')
    applied = set(history.stdout.splitlines()) if not history.returncode else set()
    for path in migrations:
        if path.stem in applied:
            print('Already applied:', path.stem)
            continue
        result = run(path.read_text())
        if result:
            raise SystemExit(result)
        print('Applied:', path.stem)
    raise SystemExit(0)
if args.command == 'test':
    raise SystemExit(run(tests))
if args.command == 'verify':
    raise SystemExit(run("""
SELECT version, applied_at FROM public.schema_migrations;
SELECT conrelid::regclass AS table_name, conname FROM pg_constraint
WHERE connamespace='public'::regnamespace AND NOT convalidated;
SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename;
"""))
# A separate disposable schema tests installation from zero without touching public.
schema = 'platform_test_' + uuid.uuid4().hex

def isolate(sql):
    return (sql.replace('public.', schema + '.')
            .replace("'public'::regnamespace", "'" + schema + "'::regnamespace")
            .replace("table_schema='public'", "table_schema='" + schema + "'"))

try:
    result = run(f'CREATE SCHEMA {schema};\nSET search_path TO {schema},public;\n'
                 + isolate(migration) + '\n' + isolate(tests))
finally:
    cleanup = run(f'DROP SCHEMA IF EXISTS {schema} CASCADE;')
raise SystemExit(result or cleanup)
