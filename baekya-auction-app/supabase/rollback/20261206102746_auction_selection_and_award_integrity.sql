-- Rollback for 20261206180000_auction_selection_and_award_integrity.sql
-- Restore the original function definitions, owners, and EXECUTE ACLs captured
-- by the forward migration before removing the internal helper.

DO $rollback$
DECLARE
  backup_row record;
  restored_function regprocedure;
  current_acl aclitem[];
  acl_row record;
  grantee_name text;
  owner_oid oid;
BEGIN
  IF to_regclass('private.auction_phase2_function_backup_20261206180000') IS NULL THEN
    RAISE EXCEPTION
      'Phase 2 function backup is missing; refusing to continue rollback.';
  END IF;

  FOR backup_row IN
    SELECT *
    FROM private.auction_phase2_function_backup_20261206180000
    ORDER BY function_signature
  LOOP
    EXECUTE backup_row.function_definition;

    restored_function := to_regprocedure(backup_row.function_signature);
    IF restored_function IS NULL THEN
      RAISE EXCEPTION 'Function restore failed: %', backup_row.function_signature;
    END IF;

    EXECUTE format(
      'ALTER FUNCTION %s OWNER TO %I',
      restored_function,
      backup_row.function_owner
    );

    SELECT oid INTO owner_oid
    FROM pg_roles
    WHERE rolname = backup_row.function_owner;

    SELECT coalesce(p.proacl, acldefault('f', p.proowner))
    INTO current_acl
    FROM pg_proc p
    WHERE p.oid = restored_function;

    -- Remove every explicit current grant except the owner's implicit rights.
    FOR acl_row IN
      SELECT DISTINCT grantee
      FROM aclexplode(current_acl)
      WHERE grantee <> owner_oid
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
          'REVOKE ALL ON FUNCTION %s FROM %s',
          restored_function,
          grantee_name
        );
      END IF;
    END LOOP;

    -- Reapply the captured ACL entries (the owner retains implicit rights).
    FOR acl_row IN
      SELECT *
      FROM aclexplode(backup_row.function_acl)
      WHERE privilege_type = 'EXECUTE'
        AND grantee <> owner_oid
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
            WHEN acl_row.is_grantable THEN ' WITH GRANT OPTION'
            ELSE ''
          END
        );
      END IF;
    END LOOP;
  END LOOP;

  DROP FUNCTION IF EXISTS public.start_next_auction_player(uuid, uuid);

  DROP TABLE private.auction_phase2_function_backup_20261206180000;
END;
$rollback$;
