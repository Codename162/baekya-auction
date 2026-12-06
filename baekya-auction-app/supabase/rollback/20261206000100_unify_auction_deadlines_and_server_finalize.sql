-- Rollback for 20261206000100_unify_auction_deadlines_and_server_finalize.sql
-- Run only after deploying the previous frontend version.
-- Restores production function definitions, owners, and EXECUTE ACLs captured
-- by the forward migration before dropping its added schema objects.

DO $rollback$
DECLARE
  job_id bigint;
  backup_row record;
  restored_function regprocedure;
  acl_row record;
  grantee_name text;
BEGIN
  -- Stop both scheduled jobs first. Their historical run rows are retained.
  SELECT jobid INTO job_id
  FROM cron.job
  WHERE jobname = 'baekya-auction-timeout-worker';

  IF job_id IS NOT NULL THEN
    PERFORM cron.unschedule(job_id);
  END IF;

  SELECT jobid INTO job_id
  FROM cron.job
  WHERE jobname = 'baekya-cron-history-cleanup';

  IF job_id IS NOT NULL THEN
    PERFORM cron.unschedule(job_id);
  END IF;

  IF to_regclass('private.auction_timer_migration_backup_20261206000100') IS NULL THEN
    RAISE EXCEPTION
      'Function backup table is missing; refusing to continue rollback.';
  END IF;

  FOR backup_row IN
    SELECT *
    FROM private.auction_timer_migration_backup_20261206000100
    ORDER BY function_signature
  LOOP
    EXECUTE backup_row.function_definition;

    restored_function := to_regprocedure(backup_row.function_signature);
    IF restored_function IS NULL THEN
      RAISE EXCEPTION
        'Function restore failed: %',
        backup_row.function_signature;
    END IF;

    EXECUTE format(
      'ALTER FUNCTION %s OWNER TO %I',
      restored_function,
      backup_row.function_owner
    );

    EXECUTE format(
      'REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role',
      restored_function
    );

    FOR acl_row IN
      SELECT *
      FROM aclexplode(backup_row.function_acl)
      WHERE privilege_type = 'EXECUTE'
    LOOP
      IF acl_row.grantee = 0 THEN
        grantee_name := 'PUBLIC';
      ELSE
        SELECT quote_ident(rolname)
        INTO grantee_name
        FROM pg_roles
        WHERE oid = acl_row.grantee;
      END IF;

      IF grantee_name IS NOT NULL THEN
        EXECUTE format(
          'GRANT EXECUTE ON FUNCTION %s TO %s%s',
          restored_function,
          grantee_name,
          CASE
            WHEN acl_row.is_grantable
              THEN ' WITH GRANT OPTION'
            ELSE ''
          END
        );
      END IF;
    END LOOP;
  END LOOP;

  DROP FUNCTION IF EXISTS public.process_auction_timeouts();
  DROP FUNCTION IF EXISTS public.auto_finalize_auction_system(uuid);
  DROP FUNCTION IF EXISTS public.get_auction_server_time();

  ALTER TABLE public.rooms
    DROP COLUMN IF EXISTS first_bid_seconds,
    DROP COLUMN IF EXISTS rebid_seconds;

  DROP TABLE IF EXISTS
    private.auction_timer_migration_backup_20261206000100;
END;
$rollback$;
