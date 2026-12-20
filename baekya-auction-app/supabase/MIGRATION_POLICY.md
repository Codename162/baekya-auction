# Database migration policy

## Canonical path

New migrations for the application must be added only under:

`baekya-auction-app/supabase/migrations/`

The repository-root `supabase/migrations/` directory is a legacy archive of earlier SQL snapshots. It is not the active migration source for this Vite app. Do not add new files there, move historical files, edit them, or replay them against production.

## Why historical files stay where they are

The live Supabase project already contains migration versions that do not map one-to-one to every filename in the repository. Some historical files are duplicated across the two directories, and several live function definitions were changed through later migrations. Moving or renaming old files could make the CLI attempt to replay changes against a populated database.

## Before adding a migration

1. Read the current production definition of every function, trigger, policy, and constraint being changed.
2. Check `supabase_migrations.schema_migrations` and the repository tree for duplicate versions.
3. Use a new timestamped filename. Never edit or rerun a migration already recorded in production.
4. Keep schema changes additive where possible. Preserve existing data and grants.
5. Add an explicit rollback section to the PR description and a verification query or test.
6. Test SQL in a disposable database or a transaction that is rolled back. Never use production data as a test fixture.

## Production function baseline procedure

For a controlled baseline snapshot, use a read-only database connection and capture:

- schema-only DDL for application-owned `public` objects;
- `pg_get_functiondef(oid)` for every application function and overload;
- `pg_policies` for RLS policies;
- `pg_trigger` / `pg_get_triggerdef()` for triggers;
- constraints, indexes, grants, and extension versions;
- the production migration history.

Do not blindly apply a schema dump as a new migration. Compare it with the checked-in migration history first, exclude Supabase-managed schemas and extension-owned objects, and use the result as a reviewed baseline for a fresh disposable database.

## CI status

`.github/workflows/app-quality.yml` runs install, lint, unit tests, and Vite production build. A full empty-Postgres replay gate is intentionally separate: this repository currently has no Supabase CLI project configuration and the historical migration sources are split. Add that gate only after a disposable-database baseline and a deterministic migration chain have been established.
