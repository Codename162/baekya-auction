-- Auction worker observability and failure reporting.
-- Safe additive migration: preserves existing cron schedule and auction data.

CREATE TABLE IF NOT EXISTS public.auction_worker_runs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  finished_at timestamptz,
  rooms_checked integer NOT NULL DEFAULT 0,
  rooms_succeeded integer NOT NULL DEFAULT 0,
  rooms_failed integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'succeeded', 'partial_failure', 'failed'))
);

CREATE TABLE IF NOT EXISTS public.auction_worker_failures (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id bigint REFERENCES public.auction_worker_runs(id) ON DELETE SET NULL,
  room_id uuid REFERENCES public.rooms(id) ON DELETE SET NULL,
  error_code text,
  error_message text NOT NULL,
  failed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  resolved_at timestamptz,
  resolved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS auction_worker_runs_started_at_idx
  ON public.auction_worker_runs (started_at DESC);
CREATE INDEX IF NOT EXISTS auction_worker_failures_room_failed_idx
  ON public.auction_worker_failures (room_id, failed_at DESC)
  WHERE resolved_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS auction_worker_failures_dedupe_idx
  ON public.auction_worker_failures (room_id, error_code, md5(error_message))
  WHERE resolved_at IS NULL;

ALTER TABLE public.auction_worker_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auction_worker_failures ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.auction_worker_runs FROM anon, authenticated;
REVOKE ALL ON public.auction_worker_failures FROM anon, authenticated;
REVOKE ALL ON SEQUENCE public.auction_worker_runs_id_seq FROM anon, authenticated;
REVOKE ALL ON SEQUENCE public.auction_worker_failures_id_seq FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.process_auction_timeouts()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  room_row record;
  v_run_id bigint;
  v_checked integer := 0;
  v_succeeded integer := 0;
  v_failed integer := 0;
  v_error_code text;
  v_error_message text;
  v_failure_id bigint;
BEGIN
  FOR room_row IN
    SELECT id
    FROM public.rooms
    WHERE room_type = 'auction'
      AND status = 'running'
      AND current_player_id IS NOT NULL
  LOOP
    v_checked := v_checked + 1;
    BEGIN
      PERFORM public.auto_finalize_auction_system(room_row.id);
      v_succeeded := v_succeeded + 1;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS
        v_error_code = RETURNED_SQLSTATE,
        v_error_message = MESSAGE_TEXT;

      v_failed := v_failed + 1;
      INSERT INTO public.auction_worker_failures(
        run_id, room_id, error_code, error_message
      )
      VALUES (
        NULL, room_row.id, v_error_code,
        left(coalesce(v_error_message, 'Unknown worker error'), 2000)
      )
      ON CONFLICT DO NOTHING
      RETURNING id INTO v_failure_id;

      IF v_failure_id IS NOT NULL THEN
        IF v_run_id IS NULL THEN
          INSERT INTO public.auction_worker_runs(started_at, status)
          VALUES (clock_timestamp(), 'running')
          RETURNING id INTO v_run_id;
        END IF;
        UPDATE public.auction_worker_failures
        SET run_id = v_run_id
        WHERE id = v_failure_id;
      END IF;
      RAISE WARNING 'BAEKYA auction timeout failed for room % [%]: %',
        room_row.id, v_error_code, v_error_message;
    END;
  END LOOP;

  IF v_run_id IS NOT NULL THEN
    UPDATE public.auction_worker_runs
    SET finished_at = clock_timestamp(),
        rooms_checked = v_checked,
        rooms_succeeded = v_succeeded,
        rooms_failed = v_failed,
        status = CASE
          WHEN v_succeeded > 0 THEN 'partial_failure'
          ELSE 'failed'
        END
    WHERE id = v_run_id;
  END IF;
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS
    v_error_code = RETURNED_SQLSTATE,
    v_error_message = MESSAGE_TEXT;

  IF v_run_id IS NOT NULL THEN
    UPDATE public.auction_worker_runs
    SET finished_at = clock_timestamp(),
        rooms_checked = v_checked,
        rooms_succeeded = v_succeeded,
        rooms_failed = v_failed + 1,
        status = 'failed'
    WHERE id = v_run_id;
  END IF;

  RAISE;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_auction_worker_health(p_room_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'cron', 'pg_temp'
AS $function$
DECLARE
  v_result jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_room_admin(p_room_id) THEN
    RAISE EXCEPTION '해당 경매방 관리자만 워커 상태를 조회할 수 있습니다.';
  END IF;

  SELECT jsonb_build_object(
    'cron_jobs', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'job_id', j.jobid,
        'schedule', j.schedule,
        'active', j.active,
        'last_status', d.status,
        'last_start', d.start_time,
        'last_end', d.end_time,
        'last_message', d.return_message
      ))
      FROM cron.job j
      LEFT JOIN LATERAL (
        SELECT status, start_time, end_time, return_message
        FROM cron.job_run_details
        WHERE jobid = j.jobid
        ORDER BY start_time DESC
        LIMIT 1
      ) d ON true
      WHERE j.command ILIKE '%process_auction_timeouts%'
    ), '[]'::jsonb),
    'last_run', (
      SELECT to_jsonb(r)
      FROM public.auction_worker_runs r
      ORDER BY r.started_at DESC
      LIMIT 1
    ),
    'recent_failures', COALESCE((
      SELECT jsonb_agg(to_jsonb(f))
      FROM (
        SELECT id, room_id, error_code, error_message, failed_at
        FROM public.auction_worker_failures
        WHERE room_id = p_room_id AND resolved_at IS NULL
        ORDER BY failed_at DESC
        LIMIT 20
      ) f
    ), '[]'::jsonb)
  ) INTO v_result;

  RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_auction_worker_health(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_auction_worker_health(uuid) TO authenticated;


CREATE OR REPLACE FUNCTION public.resolve_auction_worker_failure(p_failure_id bigint)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_room_id uuid;
BEGIN
  SELECT room_id INTO v_room_id
  FROM public.auction_worker_failures
  WHERE id = p_failure_id AND resolved_at IS NULL;

  IF NOT FOUND THEN
    RETURN false;
  END IF;
  IF auth.uid() IS NULL OR NOT public.is_room_admin(v_room_id) THEN
    RAISE EXCEPTION '해당 경매방 관리자만 오류를 확인 처리할 수 있습니다.';
  END IF;

  UPDATE public.auction_worker_failures
  SET resolved_at = clock_timestamp(), resolved_by = auth.uid()
  WHERE id = p_failure_id AND room_id = v_room_id AND resolved_at IS NULL;

  RETURN FOUND;
END;
$function$;

REVOKE ALL ON FUNCTION public.resolve_auction_worker_failure(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_auction_worker_failure(bigint) TO authenticated;
