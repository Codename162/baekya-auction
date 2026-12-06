# Auction Phase 2 — deployment and verification

## Scope

- Frontend A1–A6: auction-history INSERT-only celebration/notice, delete confirmation line breaks, settings save function rename, room-state bid source, expired-timer button disablement, and a 10-color team palette.
- Database B1–B4: one shared next-player selection/start function, random skip selection, manual-award validation, and safe handling of invalid next-player start prices.
- Existing Korean UI copy, React/Vite/Supabase stack, and prior migration files remain unchanged.

## Mandatory deployment order

**Production DB migration → DB verification → frontend deployment.**

1. Review the complete migration and rollback SQL with the production impact analysis.
2. After explicit approval, apply only `supabase/migrations/20261206102746_auction_selection_and_award_integrity.sql` to production project `azcjdwmkwrvhkdefznrr`.
3. Run the verification queries below and the rollback-safe scenario script `supabase/tests/20261206102746_auction_phase2_scenarios.sql`.
4. Only after the DB checks pass, merge/deploy this PR's frontend changes.

The frontend A1/A4/A5 changes do not introduce new DB objects, but the deployment sequence remains DB-first because this release also changes the production auction RPC definitions. Do not deploy the frontend while the database functions are still on the previous implementation.

## Production verification SQL

```sql
-- The shared function must exist and be executable only by postgres.
SELECT
  to_regprocedure('public.start_next_auction_player(uuid,uuid)') AS internal_function,
  has_function_privilege('anon', 'public.start_next_auction_player(uuid,uuid)', 'EXECUTE') AS anon_can_execute,
  has_function_privilege('authenticated', 'public.start_next_auction_player(uuid,uuid)', 'EXECUTE') AS authenticated_can_execute,
  has_function_privilege('postgres', 'public.start_next_auction_player(uuid,uuid)', 'EXECUTE') AS postgres_can_execute;

-- The four public functions must exist.
SELECT
  to_regprocedure('public.select_auction_player(uuid,uuid)') AS select_player,
  to_regprocedure('public.skip_current_auction_player(uuid)') AS skip_player,
  to_regprocedure('public.auto_finalize_auction_system(uuid)') AS auto_finalize,
  to_regprocedure('public.award_current_player(uuid)') AS manual_award;

-- Confirm ownership and EXECUTE ACLs were preserved.
SELECT
  p.oid::regprocedure AS signature,
  pg_get_userbyid(p.proowner) AS owner,
  coalesce(p.proacl::text, '<default>') AS acl
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'start_next_auction_player',
    'select_auction_player',
    'skip_current_auction_player',
    'auto_finalize_auction_system',
    'award_current_player'
  )
ORDER BY p.proname;

-- The private backup must contain exactly the four original function records.
SELECT count(*) AS backed_up_function_count
FROM private.auction_phase2_function_backup_20261206180000;
```

Expected:
- backup count = 4
- helper owner = `postgres`
- helper EXECUTE: postgres = true; anon = false; authenticated = false
- existing public function owners and ACLs remain the same as before the migration

## Rollback order

1. Redeploy the previous frontend version.
2. Apply `supabase/rollback/20261206102746_auction_selection_and_award_integrity.sql`.
3. Confirm the four original definitions, owners, and ACLs are restored and the internal helper/backup table are absent.

## Tests

- Frontend pure functions: `npm test` (existing auction clock tests plus auction-history INSERT predicate tests).
- Frontend build: `npm run build`.
- DB scenarios: run the SQL scenario script; it wraps fixture creation and all function calls in one transaction and ends with `ROLLBACK`.
- A true two-session lock race is documented at the end of the scenario script. Use only a disposable test room, never an active production auction.
