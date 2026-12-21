-- Auction read-path indexes.
-- Add an index only when an equivalent valid, non-partial btree index with the
-- same leading key columns is not already present. Safe to execute repeatedly.
-- This migration does not change existing indexes, tables, or row data.

DO $indexes$
DECLARE
  has_equivalent boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1
    FROM pg_index i
    JOIN pg_class tbl ON tbl.oid = i.indrelid
    JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
    JOIN pg_am am ON am.oid = (
      SELECT c.relam FROM pg_class c WHERE c.oid = i.indexrelid
    )
    WHERE ns.nspname = 'public'
      AND tbl.relname = 'players'
      AND am.amname = 'btree'
      AND i.indisvalid
      AND i.indisready
      AND i.indpred IS NULL
      AND (
        SELECT array_agg(att.attname::text ORDER BY key_col.ordinality)
        FROM unnest(i.indkey) WITH ORDINALITY AS key_col(attnum, ordinality)
        JOIN pg_attribute att
          ON att.attrelid = tbl.oid AND att.attnum = key_col.attnum
        WHERE key_col.ordinality <= i.indnkeyatts
      ) = ARRAY['room_id', 'status', 'created_at']::text[]
  ) INTO has_equivalent;

  IF NOT has_equivalent THEN
    CREATE INDEX players_room_status_created_at_idx
      ON public.players (room_id, status, created_at);
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM pg_index i
    JOIN pg_class tbl ON tbl.oid = i.indrelid
    JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
    JOIN pg_am am ON am.oid = (
      SELECT c.relam FROM pg_class c WHERE c.oid = i.indexrelid
    )
    WHERE ns.nspname = 'public'
      AND tbl.relname = 'auction_history'
      AND am.amname = 'btree'
      AND i.indisvalid
      AND i.indisready
      AND i.indpred IS NULL
      AND (
        SELECT array_agg(att.attname::text ORDER BY key_col.ordinality)
        FROM unnest(i.indkey) WITH ORDINALITY AS key_col(attnum, ordinality)
        JOIN pg_attribute att
          ON att.attrelid = tbl.oid AND att.attnum = key_col.attnum
        WHERE key_col.ordinality <= i.indnkeyatts
      ) = ARRAY['room_id', 'created_at']::text[]
  ) INTO has_equivalent;

  IF NOT has_equivalent THEN
    CREATE INDEX auction_history_room_created_at_idx
      ON public.auction_history (room_id, created_at DESC);
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM pg_index i
    JOIN pg_class tbl ON tbl.oid = i.indrelid
    JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
    JOIN pg_am am ON am.oid = (
      SELECT c.relam FROM pg_class c WHERE c.oid = i.indexrelid
    )
    WHERE ns.nspname = 'public'
      AND tbl.relname = 'room_access_requests'
      AND am.amname = 'btree'
      AND i.indisvalid
      AND i.indisready
      AND i.indpred IS NULL
      AND (
        SELECT array_agg(att.attname::text ORDER BY key_col.ordinality)
        FROM unnest(i.indkey) WITH ORDINALITY AS key_col(attnum, ordinality)
        JOIN pg_attribute att
          ON att.attrelid = tbl.oid AND att.attnum = key_col.attnum
        WHERE key_col.ordinality <= i.indnkeyatts
      ) = ARRAY['room_id', 'user_id', 'status']::text[]
  ) INTO has_equivalent;

  IF NOT has_equivalent THEN
    CREATE INDEX room_access_requests_room_user_status_idx
      ON public.room_access_requests (room_id, user_id, status);
  END IF;
END;
$indexes$;
