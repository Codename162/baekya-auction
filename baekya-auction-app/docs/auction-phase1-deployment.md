# Auction reliability — Phase 1 deployment

## Required deployment order

**Do not deploy the frontend first.** The new frontend calls \`get_auction_server_time()\` and reads \`rooms.first_bid_seconds\` / \`rooms.rebid_seconds\`. Those database objects do not exist until the migration has completed. Deploying the frontend before the database migration can break room loading and the auction countdown; it also removes the browser-side admin finalizer, so automatic finalization would stop until the database worker exists.

Follow this order exactly:

1. **Apply the production database migration**  
   Apply \`supabase/migrations/20261206000100_unify_auction_deadlines_and_server_finalize.sql\` to production project \`azcjdwmkwrvhkdefznrr\`. Do not run older pending migration files as part of this step.
2. **Verify the database migration**  
   Confirm both cron jobs exist and are active, the room timer columns exist, the RPCs exist, and a cron worker run succeeds. Run the verification SQL below.
3. **Deploy the frontend**  
   Only after step 2 passes, merge/deploy the frontend changes from PR #40.

## Production verification SQL

\`\`\`sql
-- Both scheduled jobs must be present and active.
SELECT jobid, jobname, schedule, active, command
FROM cron.job
WHERE jobname IN (
  'baekya-auction-timeout-worker',
  'baekya-cron-history-cleanup'
)
ORDER BY jobname;

-- Both timer columns must exist with these defaults.
SELECT column_name, data_type, column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'rooms'
  AND column_name IN ('first_bid_seconds', 'rebid_seconds')
ORDER BY column_name;

-- The worker and server clock RPCs must exist.
SELECT to_regprocedure('public.process_auction_timeouts()') AS timeout_worker,
       to_regprocedure('public.get_auction_server_time()') AS server_clock;

-- Recent worker runs should succeed.
SELECT jobid, status, start_time, end_time, return_message
FROM cron.job_run_details
WHERE jobid = (
  SELECT jobid
  FROM cron.job
  WHERE jobname = 'baekya-auction-timeout-worker'
)
ORDER BY start_time DESC
LIMIT 10;
\`\`\`

Expected schedules:
- \`baekya-auction-timeout-worker\`: \`1 second\` (migration retries with \`1 seconds\` if the singular form is rejected).
- \`baekya-cron-history-cleanup\`: \`17 * * * *\` — every hour at minute 17; deletes completed run-history rows older than 2 days.

## Rollback order

1. Redeploy the previous frontend version first.
2. Run \`supabase/rollback/20261206000100_unify_auction_deadlines_and_server_finalize.sql\`.
3. Verify both cron jobs are absent, the two timer columns are gone, and the backed-up production function signatures are restored.

The rollback script unschedules both jobs. It restores function definitions, owners, and EXECUTE ACLs from the private backup table created by the forward migration. It does not delete historical rows from \`cron.job_run_details\`.
