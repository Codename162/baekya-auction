# GOD grade, 100P defaults, and passed-player reauction

## Scope

- New rooms and teams default to 100P. Existing room and team budgets are not rewritten.
- GOD is supported in profile grade editing, auction pricing, team-balance defaults, and grade badges.
- GOD's default auction start price is 10P. Administrators can override it in room settings.
- Passed players are returned to the waiting pool for a new auction round only when at least one team still has roster capacity. A round is not repeated forever without a sale.
- The admin can manually start a passed-player reauction if automatic advancement did not start it.
- The browser requests a server-side timeout check after the deadline as a fallback to the existing pg_cron worker.

## Production database notes

The production project is `azcjdwmkwrvhkdefznrr`. Its recorded Phase 1 migration version is `20261206095128`, while the repository contains a similarly scoped migration file named `20261206000100_unify_auction_deadlines_and_server_finalize.sql`. Do not replay or rename either historical migration. The new migration has a preflight assertion for the live 50s/35s timer columns and Phase 2 RPCs.

## Deployment order

1. Review and apply `supabase/migrations/20261207010000_god_grade_100p_reauction_browser_timeout.sql` to the production database.
2. Verify:
   - `rooms.budget_per_team` and `teams.budget` defaults are 100.
   - `players.grade_check` allows GOD.
   - `public.start_passed_reauction(uuid)` and `public.request_auction_timeout_check(uuid)` exist with the expected grants.
   - `public.start_next_auction_player(uuid,uuid)` is executable only by postgres.
   - The existing `baekya-auction-timeout-worker` cron job remains active.
3. Run the auction scenarios in a disposable test room: GOD profile grade, GOD starting price, manual and automatic player selection, a no-bid pass, reauction after a sale, no reauction after all teams fill, and timeout fallback.
4. Only after database verification, merge/deploy the frontend changes.

## Data safety

No existing room/team budget is updated. No player, profile, bid, or auction-history row is deleted. Existing migration files are not edited or replayed.
