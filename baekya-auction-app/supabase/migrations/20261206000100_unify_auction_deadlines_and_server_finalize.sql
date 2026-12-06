-- Unify auction timing and move timeout finalization to PostgreSQL cron.
-- Existing migration files are intentionally left untouched.

CREATE SCHEMA IF NOT EXISTS private;

CREATE TABLE private.auction_timer_migration_backup_20261206000100 (
  function_signature text PRIMARY KEY,
  function_definition text NOT NULL,
  function_owner text NOT NULL,
  function_acl aclitem[] NOT NULL
);

INSERT INTO private.auction_timer_migration_backup_20261206000100 (
  function_signature, function_definition, function_owner, function_acl
)
SELECT
  p.oid::regprocedure::text,
  pg_get_functiondef(p.oid),
  pg_get_userbyid(p.proowner),
  coalesce(p.proacl, acldefault('f', p.proowner))
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND (
    (p.proname = 'place_bid' AND p.oid::regprocedure::text IN (
      'place_bid(uuid,uuid)',
      'place_bid(uuid,uuid,integer,integer)'
    ))
    OR (p.proname = 'auto_finalize_auction' AND p.oid::regprocedure::text = 'auto_finalize_auction(uuid)')
    OR (p.proname = 'set_auction_status' AND p.oid::regprocedure::text = 'set_auction_status(uuid,text)')
    OR (p.proname = 'undo_last_auction' AND p.oid::regprocedure::text = 'undo_last_auction(uuid)')
  );

REVOKE ALL ON TABLE private.auction_timer_migration_backup_20261206000100
  FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public.rooms
  ADD COLUMN first_bid_seconds integer NOT NULL DEFAULT 50
    CHECK (first_bid_seconds BETWEEN 5 AND 120),
  ADD COLUMN rebid_seconds integer NOT NULL DEFAULT 35
    CHECK (rebid_seconds BETWEEN 5 AND 120);

-- The 2-argument overload is removed so PostgREST cannot select a stale wrapper.
DROP FUNCTION IF EXISTS public.place_bid(uuid, uuid);

CREATE OR REPLACE FUNCTION public.place_bid(
  p_room_id uuid,
  p_team_id uuid,
  p_expected_amount integer DEFAULT NULL,
  p_bid_increment integer DEFAULT 1
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  r public.rooms%rowtype;
  t public.teams%rowtype;
  p public.players%rowtype;
  next_amount integer;
  roster_count integer;
  deadline_at timestamptz;
BEGIN
  IF NOT public.has_room_part_access(p_room_id) THEN
    RAISE EXCEPTION '이 방에 접근할 권한이 없습니다. 참여 신청 후 관리자 승인을 받아 주세요.';
  END IF;
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION '먼저 로그인해 주세요.';
  END IF;
  IF p_bid_increment IS NULL OR p_bid_increment < 1 OR p_bid_increment > 5 THEN
    RAISE EXCEPTION '입찰 상승 폭은 1~5P 사이로 선택해 주세요.';
  END IF;

  SELECT * INTO r FROM public.rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '경매 방을 찾을 수 없습니다.'; END IF;
  IF r.status <> 'running' THEN RAISE EXCEPTION '현재 경매가 진행 중이 아닙니다.'; END IF;
  IF r.current_player_id IS NULL THEN RAISE EXCEPTION '현재 경매 선수가 없습니다.'; END IF;

  IF r.highest_team_id IS NOT NULL AND r.last_bid_at IS NOT NULL THEN
    deadline_at := r.last_bid_at + make_interval(secs => coalesce(r.rebid_seconds, 35));
  ELSE
    deadline_at := r.auction_started_at + make_interval(secs => coalesce(r.first_bid_seconds, 50));
  END IF;
  IF deadline_at IS NULL OR clock_timestamp() >= deadline_at THEN
    RAISE EXCEPTION '입찰 시간이 종료되었습니다.';
  END IF;

  SELECT * INTO t
  FROM public.teams
  WHERE id = p_team_id AND room_id = p_room_id
  FOR UPDATE;
  IF NOT FOUND OR t.captain_user_id <> auth.uid() THEN
    RAISE EXCEPTION '해당 팀장 계정만 입찰할 수 있습니다.';
  END IF;

  SELECT * INTO p
  FROM public.players
  WHERE id = r.current_player_id AND room_id = p_room_id
  FOR UPDATE;
  IF NOT FOUND OR p.status <> 'auctioning' THEN
    RAISE EXCEPTION '선수가 현재 경매 상태가 아닙니다.';
  END IF;
  IF r.highest_team_id = p_team_id THEN
    RAISE EXCEPTION '이미 최고 입찰 팀입니다.';
  END IF;

  next_amount := CASE
    WHEN r.current_bid IS NULL THEN p.start_price
    ELSE r.current_bid + p_bid_increment
  END;
  IF p_expected_amount IS NOT NULL AND p_expected_amount <> next_amount THEN
    RAISE EXCEPTION '다른 팀이 먼저 입찰해 가격이 바뀌었습니다. 화면을 확인하고 다시 입찰해 주세요.';
  END IF;
  IF t.budget < next_amount THEN RAISE EXCEPTION '잔여 예산이 부족합니다.'; END IF;

  SELECT count(*) INTO roster_count
  FROM public.players
  WHERE room_id = p_room_id AND team_id = p_team_id;

  IF roster_count >= r.team_size THEN RAISE EXCEPTION '팀원 정원이 가득 찼습니다.'; END IF;
  IF t.budget - next_amount < greatest(0, r.team_size - roster_count - 1) THEN
    RAISE EXCEPTION '남은 팀원 자리를 채울 최소 1P씩은 남겨야 합니다.';
  END IF;

  INSERT INTO public.bids(room_id, player_id, team_id, bidder_user_id, amount)
  VALUES (p_room_id, p.id, t.id, auth.uid(), next_amount);

  UPDATE public.rooms
  SET current_bid = next_amount,
      highest_team_id = t.id,
      last_bid_at = clock_timestamp()
  WHERE id = p_room_id;

  RETURN t.name || ' 팀이 ' || p.name || ' 선수에게 ' || next_amount
    || 'P 입찰했습니다. 추가 입찰이 '
    || coalesce(r.rebid_seconds, 35) || '초간 없으면 자동 낙찰됩니다.';
END;
$function$;

CREATE OR REPLACE FUNCTION public.set_auction_status(p_room_id uuid, p_status text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  r public.rooms%rowtype;
  remaining integer;
  active_duration integer;
BEGIN
  IF NOT public.has_room_part_access(p_room_id) THEN
    RAISE EXCEPTION '이 방에 접근할 권한이 없습니다. 참여 신청 후 관리자 승인을 받아 주세요.';
  END IF;
  IF NOT public.is_room_admin(p_room_id) THEN RAISE EXCEPTION '관리자 권한이 필요합니다.'; END IF;
  IF p_status NOT IN ('setup', 'running', 'paused', 'finished') THEN
    RAISE EXCEPTION '잘못된 경매 상태입니다.';
  END IF;

  SELECT * INTO r FROM public.rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '경매 방을 찾을 수 없습니다.'; END IF;

  IF p_status = 'paused' AND r.status = 'running' THEN
    remaining := NULL;
    IF r.current_player_id IS NOT NULL THEN
      IF r.highest_team_id IS NOT NULL AND r.last_bid_at IS NOT NULL THEN
        active_duration := coalesce(r.rebid_seconds, 35);
        remaining := greatest(
          0,
          ceil(extract(epoch FROM (
            r.last_bid_at + make_interval(secs => active_duration) - clock_timestamp()
          )))::integer
        );
      ELSIF r.auction_started_at IS NOT NULL THEN
        active_duration := coalesce(r.first_bid_seconds, 50);
        remaining := greatest(
          0,
          ceil(extract(epoch FROM (
            r.auction_started_at + make_interval(secs => active_duration) - clock_timestamp()
          )))::integer
        );
      END IF;
    END IF;

    UPDATE public.rooms
    SET status = 'paused',
        paused_at = clock_timestamp(),
        paused_remaining_seconds = remaining
    WHERE id = p_room_id;

  ELSIF p_status = 'running' AND r.status = 'paused' THEN
    IF r.current_player_id IS NOT NULL AND r.paused_remaining_seconds IS NOT NULL THEN
      remaining := greatest(0, r.paused_remaining_seconds);
      IF r.highest_team_id IS NOT NULL THEN
        active_duration := coalesce(r.rebid_seconds, 35);
        remaining := least(active_duration, remaining);
        UPDATE public.rooms
        SET status = 'running',
            last_bid_at = clock_timestamp()
              - ((active_duration - remaining) * interval '1 second'),
            paused_at = NULL,
            paused_remaining_seconds = NULL
        WHERE id = p_room_id;
      ELSE
        active_duration := coalesce(r.first_bid_seconds, 50);
        remaining := least(active_duration, remaining);
        UPDATE public.rooms
        SET status = 'running',
            auction_started_at = clock_timestamp()
              - ((active_duration - remaining) * interval '1 second'),
            paused_at = NULL,
            paused_remaining_seconds = NULL
        WHERE id = p_room_id;
      END IF;
    ELSE
      UPDATE public.rooms
      SET status = 'running',
          paused_at = NULL,
          paused_remaining_seconds = NULL
      WHERE id = p_room_id;
    END IF;
  ELSE
    UPDATE public.rooms
    SET status = p_status,
        paused_at = NULL,
        paused_remaining_seconds = NULL
    WHERE id = p_room_id;
  END IF;

  RETURN '경매 상태: ' || p_status;
END;
$function$;

CREATE OR REPLACE FUNCTION public.auto_finalize_auction_system(p_room_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  r public.rooms%rowtype;
  p public.players%rowtype;
  t public.teams%rowtype;
  next_p public.players%rowtype;
  candidate record;
  selected_game_profile jsonb;
  selected_grade text;
  configured_price integer;
  final_price integer;
  selected_team_id uuid;
  msg text;
BEGIN
  SELECT * INTO r
  FROM public.rooms
  WHERE id = p_room_id
  FOR UPDATE;

  IF NOT FOUND OR r.room_type <> 'auction' OR r.status <> 'running'
     OR r.current_player_id IS NULL OR r.auction_started_at IS NULL THEN
    RETURN '경매 대기 중';
  END IF;

  SELECT * INTO p
  FROM public.players
  WHERE id = r.current_player_id AND room_id = p_room_id
  FOR UPDATE;

  IF NOT FOUND OR p.status <> 'auctioning' THEN
    RETURN '현재 경매 선수 상태를 확인할 수 없습니다.';
  END IF;

  IF r.highest_team_id IS NOT NULL THEN
    IF r.last_bid_at IS NULL
       OR clock_timestamp() < r.last_bid_at + make_interval(secs => coalesce(r.rebid_seconds, 35)) THEN
      RETURN '아직 경매 시간이 남아 있습니다.';
    END IF;

    -- Re-evaluate every bid at finalization time. If the leading team no
    -- longer has enough budget or roster capacity, fall back to the next
    -- highest bid that still satisfies the exact bidding constraints.
    FOR candidate IN
      SELECT
        b.team_id,
        b.amount,
        t2.budget,
        count(roster.id)::integer AS roster_count
      FROM public.bids b
      JOIN public.teams t2
        ON t2.id = b.team_id AND t2.room_id = b.room_id
      LEFT JOIN public.players roster
        ON roster.room_id = b.room_id AND roster.team_id = t2.id
      WHERE b.room_id = p_room_id
        AND b.player_id = r.current_player_id
      GROUP BY b.id, t2.id
      ORDER BY b.amount DESC, b.created_at DESC, b.id DESC
    LOOP
      IF candidate.budget >= candidate.amount
         AND candidate.roster_count < r.team_size
         AND candidate.budget - candidate.amount >= greatest(
           0,
           r.team_size - candidate.roster_count - 1
         ) THEN
        selected_team_id := candidate.team_id;
        final_price := candidate.amount;
        EXIT;
      END IF;
    END LOOP;

    IF selected_team_id IS NOT NULL THEN
      SELECT * INTO t
      FROM public.teams
      WHERE id = selected_team_id AND room_id = p_room_id
      FOR UPDATE;

      UPDATE public.teams
      SET budget = budget - final_price
      WHERE id = t.id;

      UPDATE public.players
      SET status = 'sold',
          team_id = t.id,
          sold_price = final_price
      WHERE id = p.id;

      INSERT INTO public.auction_history(
        room_id, player_id, player_name, grade, team_id, team_name, price
      )
      VALUES (
        p_room_id, p.id, p.name, p.grade, t.id, t.name, final_price
      );

      IF t.id = r.highest_team_id THEN
        msg := p.name || ' 선수가 ' || t.name || ' 팀에 ' || final_price || 'P로 자동 낙찰되었습니다.';
      ELSE
        msg := '최고 입찰 팀의 예산 또는 정원 조건을 충족하지 못해 유효한 이전 입찰로 변경했습니다. '
          || p.name || ' 선수가 ' || t.name || ' 팀에 ' || final_price || 'P로 낙찰되었습니다.';
      END IF;
    ELSE
      UPDATE public.players
      SET status = 'passed'
      WHERE id = p.id AND room_id = p_room_id;

      msg := '유효한 입찰이 없어 ' || p.name || ' 선수를 유찰 처리했습니다.';
    END IF;

  ELSIF clock_timestamp() >= r.auction_started_at
      + make_interval(secs => coalesce(r.first_bid_seconds, 50)) THEN
    UPDATE public.players
    SET status = 'passed'
    WHERE id = p.id AND room_id = p_room_id;

    msg := coalesce(r.first_bid_seconds, 50)
      || '초 동안 입찰이 없어 유찰 처리했습니다.';
  ELSE
    RETURN '아직 경매 시간이 남아 있습니다.';
  END IF;

  SELECT * INTO next_p
  FROM public.players next_player
  WHERE next_player.room_id = p_room_id
    AND next_player.status = 'available'
    AND NOT next_player.is_captain
    AND NOT EXISTS (
      SELECT 1
      FROM public.teams c
      WHERE c.room_id = p_room_id
        AND c.captain_user_id = next_player.discord_user_id
    )
    AND coalesce(
      (
        SELECT item->>'grade'
        FROM jsonb_array_elements(coalesce(next_player.game_profiles, '[]'::jsonb)) AS item
        WHERE item->>'game' = coalesce(r.game, '리그 오브 레전드')
        LIMIT 1
      ),
      next_player.grade
    ) IN ('S', 'A', 'B', 'C', 'D')
  ORDER BY random()
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    SELECT item INTO selected_game_profile
    FROM jsonb_array_elements(coalesce(next_p.game_profiles, '[]'::jsonb)) AS item
    WHERE item->>'game' = coalesce(r.game, '리그 오브 레전드')
    LIMIT 1;

    selected_grade := selected_game_profile->>'grade';
    IF selected_grade IS NULL OR selected_grade NOT IN ('S', 'A', 'B', 'C', 'D') THEN
      selected_grade := next_p.grade;
    END IF;

    configured_price := CASE selected_grade
      WHEN 'S' THEN coalesce((r.grade_prices->>'S')::integer, 8)
      WHEN 'A' THEN coalesce((r.grade_prices->>'A')::integer, 6)
      WHEN 'B' THEN coalesce((r.grade_prices->>'B')::integer, 4)
      WHEN 'C' THEN coalesce((r.grade_prices->>'C')::integer, 3)
      WHEN 'D' THEN coalesce((r.grade_prices->>'D')::integer, 1)
      ELSE NULL
    END;

    IF configured_price IS NULL OR configured_price < 1 OR configured_price > 100 THEN
      RAISE EXCEPTION '다음 선수의 등급별 경매 시작가 설정이 올바르지 않습니다.';
    END IF;

    UPDATE public.players
    SET status = 'auctioning',
        grade = selected_grade,
        start_price = configured_price
    WHERE id = next_p.id;

    UPDATE public.rooms
    SET current_player_id = next_p.id,
        current_bid = NULL,
        highest_team_id = NULL,
        auction_started_at = clock_timestamp(),
        last_bid_at = NULL,
        paused_at = NULL,
        paused_remaining_seconds = NULL
    WHERE id = p_room_id;

    RETURN msg || ' 다음 선수 ' || next_p.name || ' 경매를 시작했습니다. '
      || selected_grade || '등급 · 시작가 ' || configured_price || 'P';
  ELSE
    UPDATE public.rooms
    SET current_player_id = NULL,
        current_bid = NULL,
        highest_team_id = NULL,
        auction_started_at = NULL,
        last_bid_at = NULL,
        paused_at = NULL,
        paused_remaining_seconds = NULL,
        status = 'finished'
    WHERE id = p_room_id;

    RETURN msg || ' 남은 선수가 없어 경매를 종료했습니다.';
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.auto_finalize_auction(p_room_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NOT public.has_room_part_access(p_room_id) THEN
    RAISE EXCEPTION '이 방에 접근할 권한이 없습니다. 참여 신청 후 관리자 승인을 받아 주세요.';
  END IF;
  IF auth.uid() IS NULL OR NOT public.is_room_admin(p_room_id) THEN
    RAISE EXCEPTION '관리자 권한이 필요합니다.';
  END IF;

  RETURN public.auto_finalize_auction_system(p_room_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.process_auction_timeouts()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  room_row record;
BEGIN
  FOR room_row IN
    SELECT id
    FROM public.rooms
    WHERE room_type = 'auction'
      AND status = 'running'
      AND current_player_id IS NOT NULL
  LOOP
    BEGIN
      PERFORM public.auto_finalize_auction_system(room_row.id);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'BAEKYA auction timeout failed for room %: %', room_row.id, SQLERRM;
    END;
  END LOOP;
END;
$function$;

CREATE OR REPLACE FUNCTION public.undo_last_auction(p_room_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  h public.auction_history%rowtype;
  r public.rooms%rowtype;
  p public.players%rowtype;
BEGIN
  IF NOT public.has_room_part_access(p_room_id) THEN
    RAISE EXCEPTION '이 방에 접근할 권한이 없습니다. 참여 신청 후 관리자 승인을 받아 주세요.';
  END IF;
  IF NOT public.is_room_admin(p_room_id) THEN
    RAISE EXCEPTION '관리자 권한이 필요합니다.';
  END IF;

  SELECT * INTO r FROM public.rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '경매 방을 찾을 수 없습니다.'; END IF;
  IF r.room_type = 'balance' THEN
    RAISE EXCEPTION '점수 팀배정방에서는 경매 낙찰을 되돌릴 수 없습니다.';
  END IF;
  IF r.current_player_id IS NOT NULL THEN
    RAISE EXCEPTION '현재 경매 중인 선수가 있습니다. 현재 선수의 낙찰 또는 유찰을 먼저 처리해 주세요.';
  END IF;

  SELECT * INTO h
  FROM public.auction_history
  WHERE room_id = p_room_id
  ORDER BY created_at DESC, id DESC
  LIMIT 1
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '되돌릴 낙찰 기록이 없습니다.'; END IF;

  SELECT * INTO p
  FROM public.players
  WHERE id = h.player_id AND room_id = p_room_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '낙찰된 선수를 찾을 수 없습니다.'; END IF;

  UPDATE public.teams
  SET budget = budget + h.price
  WHERE id = h.team_id AND room_id = p_room_id;

  UPDATE public.players
  SET status = 'available',
      team_id = NULL,
      sold_price = NULL
  WHERE id = h.player_id AND room_id = p_room_id;

  DELETE FROM public.bids
  WHERE room_id = p_room_id AND player_id = h.player_id;
  DELETE FROM public.auction_history WHERE id = h.id;

  -- A paused room stays paused. An active auction player was rejected above.
  UPDATE public.rooms
  SET status = CASE WHEN r.status = 'paused' THEN 'paused' ELSE 'running' END,
      current_player_id = NULL,
      current_bid = NULL,
      highest_team_id = NULL,
      auction_started_at = NULL,
      last_bid_at = NULL
  WHERE id = p_room_id;

  RETURN h.player_name
    || ' 선수의 직전 낙찰을 취소했습니다. 팀 예산을 복구하고 선수를 경매 대기 명단으로 되돌렸습니다.';
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_auction_server_time()
RETURNS timestamptz
LANGUAGE sql
VOLATILE
SECURITY INVOKER
AS $function$
  SELECT clock_timestamp();
$function$;

REVOKE EXECUTE ON FUNCTION public.auto_finalize_auction_system(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.auto_finalize_auction_system(uuid) TO postgres;

REVOKE EXECUTE ON FUNCTION public.process_auction_timeouts()
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.process_auction_timeouts() TO postgres;

REVOKE EXECUTE ON FUNCTION public.auto_finalize_auction(uuid)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.auto_finalize_auction(uuid) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.place_bid(uuid, uuid, integer, integer)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.place_bid(uuid, uuid, integer, integer) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.set_auction_status(uuid, text)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.set_auction_status(uuid, text) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.undo_last_auction(uuid)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.undo_last_auction(uuid) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.get_auction_server_time()
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.get_auction_server_time() TO authenticated;

DO $schedule$
DECLARE
  existing_job_id bigint;
BEGIN
  SELECT jobid INTO existing_job_id
  FROM cron.job
  WHERE jobname = 'baekya-auction-timeout-worker';

  IF existing_job_id IS NOT NULL THEN
    PERFORM cron.unschedule(existing_job_id);
  END IF;

  -- Supabase pg_cron supports sub-minute intervals. Fall back to the
  -- plural spelling for installations whose interval parser requires it.
  BEGIN
    PERFORM cron.schedule(
      'baekya-auction-timeout-worker',
      '1 second',
      'SELECT public.process_auction_timeouts();'
    );
  EXCEPTION WHEN invalid_parameter_value THEN
    PERFORM cron.schedule(
      'baekya-auction-timeout-worker',
      '1 seconds',
      'SELECT public.process_auction_timeouts();'
    );
  END;
END;
$schedule$;

-- pg_cron does not purge its run history automatically.
-- Keep only the last 2 days; run this cleanup every hour at minute 17.
DO $schedule_cleanup$
DECLARE
  existing_job_id bigint;
BEGIN
  SELECT jobid INTO existing_job_id
  FROM cron.job
  WHERE jobname = 'baekya-cron-history-cleanup';

  IF existing_job_id IS NOT NULL THEN
    PERFORM cron.unschedule(existing_job_id);
  END IF;

  PERFORM cron.schedule(
    'baekya-cron-history-cleanup',
    '17 * * * *',
    $cleanup$
      DELETE FROM cron.job_run_details
      WHERE end_time < now() - interval '2 days';
    $cleanup$
  );
END;
$schedule_cleanup$;
