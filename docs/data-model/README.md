# PostgreSQL schema

`schema.json` and `relationships.json` describe the current schema: 19 tables and 33 foreign
keys after migration 014. They are **derived from `database/migrations/*.sql`**, not exported from
a database:

```sh
/usr/bin/python3 docs/data-model/build_schema.py              # rewrite both files
/usr/bin/python3 docs/data-model/build_schema.py --compare-db # also compare with the local dev database (read-only)
```

The script applies the migrations in order to an in-memory model (CREATE TABLE, ALTER TABLE,
RENAME, indexes). It stops with an error unless it finds exactly 19 tables and 33 foreign keys.
Update `EXPECTED_TABLES` and `EXPECTED_FOREIGN_KEYS` in the script when a migration adds or
removes either.

Use `/usr/bin/python3`: the Homebrew Python on this machine has a broken `pyexpat`.

The entity-relationship diagrams are pages 10 to 12 of the architecture atlas
(`docs/architecture/ssc-architecture-v1.drawio`). They are built from `schema.json`; see
`docs/architecture/build.py`. There is no separate draw.io file for the data model any more.

The platform database is RDS PostgreSQL in the VPC (`ssc-platform-db`). Locally it is
`small_software_cloud_dev` on `127.0.0.1:5432`. Apply migrations with `database/manage.py`.

## Things worth knowing

- `mcp_pairing_requests` (migration 004) is unused: migration 007 replaced it with
  `mcp_connection_keys`. Migrations never drop it automatically.
- `platform_sessions`, `waitlist_signups`, `legacy_project_workspaces` and `schema_migrations`
  have no foreign keys at all.
- The three `legacy_*` tables are read-only by trigger and never grant permissions.
- The local SQLite table `sessions` (used only by `backend/index.mjs`) is not part of this schema.

`notion-section.md` and `build_notes.py` still describe the state after migration 003 and were
not regenerated. `legacy-001/` holds PNGs of the schema before migration 002. Both are historical.
