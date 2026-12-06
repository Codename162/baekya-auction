-- Phase 2: unify next-player selection and harden manual awards.
-- This migration is additive. Do not edit or replay earlier migration files.

CREATE SCHEMA IF NOT EXISTS private;

CREATE TABLE private.auction_phase2_function_backup_20261206180000 (
  function_signature text PRIMARY KEY,
  function_definition text NOT NULL,
  function_owner text NOT NULL,
  function_acl aclitem[] NOT NULL
);

INSERT INTO private.auction_phase2_function_backup_20261206180000 (
  function_signature,
  function_definition,
  function_owner,
  function_acl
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
    (p.proname = 'select_auction_player'
      AND p.oid::regprocedure::text = 'select_auction_player(uuid,uuid)')
    OR (p.proname = 'skip_current_auction_player'
      AND p.oid::regprocedure::text = 'skip_current_auction_player(uuid)')
    OR (p.proname = 'auto_finalize_auction_system'
      AND p.oid::regprocedure::text = 'auto_finalize_auction_system(uuid)')
    OR (p.proname = 'award_current_player'
      AND p.oid::regprocedure::text = 'award_current_player(uuid)')
  );

DO $assert_backup$
DECLARE
  expected_count integer;
  actual_count integer;
BEGIN
  expected_count := 4;
  SELECT count(*) INTO actual_count
  FROM private.auction_phase2_function_backup_20261206180000;

  IF actual_count <> expected_count THEN
    RAISE EXCEPTION
      'Phase 2 backup incomplete: expected % functions, captured %.',
      expected_count, actual_count;
  END IF;
END;
$assert_backup$;

REVOKE ALL ON TABLE private.auction_phase2_function_backup_20261206180000
  FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON TABLE private.auction_phase2_function_backup_20261206180000
  TO postgres;

-- Shared internal path for selecting and starting the next auction player.
-- A non-NULL player ID is an explicit admin selection.
-- A NULL player ID selects randomly, skipping invalid candidates safely.
CREATE OR REPLACE FUNCTION public.start_next_auction_player(
  p_room_id uuid,
  p_player_id uuid DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  r public.rooms%rowtype;
  candidate public.players%rowtype;
  selected_game_profile jsonb;
  selected_grade text;
  raw_price text;
  configured_price integer;
BEGIN
  SELECT * INTO r
  FROM public.rooms
  WHERE id = p_room_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION '경매 방을 찾을 수 없습니다.';
  END IF;
  IF r.room_type <> 'auction' THEN
    RAISE EXCEPTION '선수 경매방에서만 사용할 수 있습니다.';
  END IF;
  IF r.status <> 'running' THEN
    RAISE EXCEPTION '먼저 경매를 시작해 주세요.';
  END IF;
  IF r.current_player_id IS NOT NULL THEN
    RAISE EXCEPTION '현재 선수의 낙찰 또는 유찰을 먼저 처리해 주세요.';
  END IF;

  IF p_player_id IS NOT NULL THEN
    SELECT * INTO candidate
    FROM public.players
    WHERE id = p_player_id
      AND room_id = p_room_id
    FOR UPDATE;

    IF NOT FOUND
       OR candidate.status <> 'available'
       OR candidate.is_captain
       OR EXISTS (
         SELECT 1
         FROM public.teams captain_team
         WHERE captain_team.room_id = p_room_id
           AND captain_team.captain_user_id = candidate.discord_user_id
       ) THEN
      RAISE EXCEPTION '선택할 수 없는 선수입니다.';
    END IF;

    SELECT item INTO selected_game_profile
    FROM jsonb_array_elements(coalesce(candidate.game_profiles, '[]'::jsonb)) AS item
    WHERE item->>'game' = coalesce(r.game, '리그 오브 레전드')
    LIMIT 1;

    selected_grade := selected_game_profile->>'grade';
    IF selected_grade IS NULL OR selected_grade NOT IN ('S', 'A', 'B', 'C', 'D') THEN
      selected_grade := candidate.grade;
    END IF;
    IF selected_grade IS NULL OR selected_grade NOT IN ('S', 'A', 'B', 'C', 'D') THEN
      RAISE EXCEPTION '선택한 게임의 관리자 지정 등급이 없습니다. 선수 프로필에서 등급을 지정해 주세요.';
    END IF;

    raw_price := r.grade_prices->>selected_grade;
    configured_price := CASE
      WHEN raw_price IS NULL THEN
        CASE selected_grade
          WHEN 'S' THEN 8
          WHEN 'A' THEN 6
          WHEN 'B' THEN 4
          WHEN 'C' THEN 3
          WHEN 'D' THEN 1
        END
      WHEN raw_price ~ '^[0-9]{1,3}$' THEN raw_price::integer
      ELSE NULL
    END;

    IF configured_price IS NULL OR configured_price < 1 OR configured_price > 100 THEN
      RAISE EXCEPTION '선수 등급의 경매 시작가 설정이 올바르지 않습니다.';
    END IF;

    UPDATE public.players
    SET status = 'auctioning',
        grade = selected_grade,
        start_price = configured_price
    WHERE id = candidate.id
      AND room_id = p_room_id;

    UPDATE public.rooms
    SET current_player_id = candidate.id,
        current_bid = NULL,
        highest_team_id = NULL,
        auction_started_at = clock_timestamp(),
        last_bid_at = NULL,
        paused_at = NULL,
        paused_remaining_seconds = NULL
    WHERE id = p_room_id;

    RETURN candidate.name || ' 선수 경매를 시작했습니다. '
      || selected_grade || '등급 · 시작가 ' || configured_price || 'P';
  END IF;

  LOOP
    SELECT available_player.* INTO candidate
    FROM public.players available_player
    WHERE available_player.room_id = p_room_id
      AND available_player.status = 'available'
      AND NOT available_player.is_captain
      AND NOT EXISTS (
        SELECT 1
        FROM public.teams captain_team
        WHERE captain_team.room_id = p_room_id
          AND captain_team.captain_user_id = available_player.discord_user_id
      )
    ORDER BY random()
    LIMIT 1
    FOR UPDATE;

    IF NOT FOUND THEN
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

      RETURN '남은 선수가 없어 경매를 종료했습니다.';
    END IF;

    selected_game_profile := NULL;
    SELECT item INTO selected_game_profile
    FROM jsonb_array_elements(coalesce(candidate.game_profiles, '[]'::jsonb)) AS item
    WHERE item->>'game' = coalesce(r.game, '리그 오브 레전드')
    LIMIT 1;

    selected_grade := selected_game_profile->>'grade';
    IF selected_grade IS NULL OR selected_grade NOT IN ('S', 'A', 'B', 'C', 'D') THEN
      selected_grade := candidate.grade;
    END IF;

    IF selected_grade IS NULL OR selected_grade NOT IN ('S', 'A', 'B', 'C', 'D') THEN
      UPDATE public.players
      SET status = 'passed'
      WHERE id = candidate.id
        AND room_id = p_room_id;
      CONTINUE;
    END IF;

    raw_price := r.grade_prices->>selected_grade;
    configured_price := CASE
      WHEN raw_price IS NULL THEN
        CASE selected_grade
          WHEN 'S' THEN 8
          WHEN 'A' THEN 6
          WHEN 'B' THEN 4
          WHEN 'C' THEN 3
          WHEN 'D' THEN 1
        END
      WHEN raw_price ~ '^[0-9]{1,3}$' THEN raw_price::integer
      ELSE NULL
    END;

    -- A malformed or out-of-range configured price must not abort the cron
    -- worker every second. Mark this candidate passed and try another one.
    IF configured_price IS NULL OR configured_price < 1 OR configured_price > 100 THEN
      UPDATE public.players
      SET status = 'passed'
      WHERE id = candidate.id
        AND room_id = p_room_id;
      CONTINUE;
    END IF;

    UPDATE public.players
    SET status = 'auctioning',
        grade = selected_grade,
        start_price = configured_price
    WHERE id = candidate.id
      AND room_id = p_room_id;

    UPDATE public.rooms
    SET current_player_id = candidate.id,
        current_bid = NULL,
        highest_team_id = NULL,
        auction_started_at = clock_timestamp(),
        last_bid_at = NULL,
        paused_at = NULL,
        paused_remaining_seconds = NULL
    WHERE id = p_room_id;

    RETURN candidate.name || ' 선수 경매를 시작했습니다. '
      || selected_grade || '등급 · 시작가 ' || configured_price || 'P';
  END LOOP;
END;
$function$;

ALTER FUNCTION public.start_next_auction_player(uuid, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.start_next_auction_player(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.start_next_auction_player(uuid, uuid)
  TO postgres;

-- Manual selection keeps its admin check and existing Korean errors.
CREATE OR REPLACE FUNCTION public.select_auction_player(
  p_room_id uuid,
  p_player_id uuid
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  r public.rooms%rowtype;
BEGIN
  IF NOT public.is_room_admin(p_room_id) THEN
    RAISE EXCEPTION '관리자 권한이 필요합니다.';
  END IF;

  SELECT * INTO r
  FROM public.rooms
  WHERE id = p_room_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION '경매 방을 찾을 수 없습니다.';
  END IF;
  IF r.status <> 'running' THEN
    RAISE EXCEPTION '먼저 경매를 시작해 주세요.';
  END IF;
  IF r.current_player_id IS NOT NULL THEN
    RAISE EXCEPTION '현재 선수의 낙찰 또는 유찰을 먼저 처리해 주세요.';
  END IF;

  RETURN public.start_next_auction_player(p_room_id, p_player_id);
END;
$function$;

-- Skipping now uses the same random, grade-aware start path as auto-advance.
CREATE OR REPLACE FUNCTION public.skip_current_auction_player(p_room_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  r public.rooms%rowtype;
  current_p public.players%rowtype;
  next_message text;
BEGIN
  IF NOT public.has_room_part_access(p_room_id) THEN
    RAISE EXCEPTION '이 방에 접근할 권한이 없습니다. 참여 신청 후 관리자 승인을 받아 주세요.';
  END IF;
  IF auth.uid() IS NULL OR NOT public.is_room_admin(p_room_id) THEN
    RAISE EXCEPTION '관리자 권한이 필요합니다.';
  END IF;

  SELECT * INTO r
  FROM public.rooms
  WHERE id = p_room_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION '경매 방을 찾을 수 없습니다.';
  END IF;
  IF r.room_type <> 'auction' THEN
    RAISE EXCEPTION '선수 경매방에서만 사용할 수 있습니다.';
  END IF;
  IF r.status <> 'running' THEN
    RAISE EXCEPTION '경매 진행 중에만 선수를 건너뛸 수 있습니다.';
  END IF;
  IF r.current_player_id IS NULL THEN
    RAISE EXCEPTION '건너뛸 현재 경매 선수가 없습니다.';
  END IF;
  IF r.highest_team_id IS NOT NULL THEN
    RAISE EXCEPTION '이미 입찰이 있습니다. 먼저 낙찰을 확정해 주세요.';
  END IF;

  SELECT * INTO current_p
  FROM public.players
  WHERE id = r.current_player_id
    AND room_id = p_room_id
  FOR UPDATE;

  IF NOT FOUND OR current_p.is_captain OR current_p.status <> 'auctioning' THEN
    RAISE EXCEPTION '현재 경매 선수 상태를 확인할 수 없습니다.';
  END IF;

  UPDATE public.players
  SET status = 'passed'
  WHERE id = current_p.id
    AND room_id = p_room_id;

  UPDATE public.rooms
  SET current_player_id = NULL,
      current_bid = NULL,
      highest_team_id = NULL,
      auction_started_at = NULL,
      last_bid_at = NULL,
      paused_at = NULL,
      paused_remaining_seconds = NULL
  WHERE id = p_room_id;

  next_message := public.start_next_auction_player(p_room_id, NULL);

  IF next_message LIKE '남은 선수가 없어%' THEN
    RETURN current_p.name || ' 선수를 건너뛰었습니다. ' || next_message;
  END IF;

  RETURN current_p.name || ' 선수를 건너뛰고 ' || next_message;
END;
$function$;

-- Automatic finalization retains the Phase 1 bid revalidation and room lock,
-- but delegates every next-player transition to the shared internal function.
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
  candidate record;
  final_price integer;
  selected_team_id uuid;
  msg text;
  next_message text;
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
  WHERE id = r.current_player_id
    AND room_id = p_room_id
  FOR UPDATE;

  IF NOT FOUND OR p.status <> 'auctioning' THEN
    RETURN '현재 경매 선수 상태를 확인할 수 없습니다.';
  END IF;

  IF r.highest_team_id IS NOT NULL THEN
    IF r.last_bid_at IS NULL
       OR clock_timestamp() < r.last_bid_at + make_interval(secs => coalesce(r.rebid_seconds, 35)) THEN
      RETURN '아직 경매 시간이 남아 있습니다.';
    END IF;

    FOR candidate IN
      SELECT
        b.team_id,
        b.amount,
        t2.budget,
        count(roster.id)::integer AS roster_count
      FROM public.bids b
      JOIN public.teams t2
        ON t2.id = b.team_id
       AND t2.room_id = b.room_id
      LEFT JOIN public.players roster
        ON roster.room_id = b.room_id
       AND roster.team_id = t2.id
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
      WHERE id = selected_team_id
        AND room_id = p_room_id
      FOR UPDATE;

      UPDATE public.teams
      SET budget = budget - final_price
      WHERE id = t.id;

      UPDATE public.players
      SET status = 'sold',
          team_id = t.id,
          sold_price = final_price
      WHERE id = p.id
        AND room_id = p_room_id;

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
      WHERE id = p.id
        AND room_id = p_room_id;

      msg := '유효한 입찰이 없어 ' || p.name || ' 선수를 유찰 처리했습니다.';
    END IF;

  ELSIF clock_timestamp() >= r.auction_started_at
      + make_interval(secs => coalesce(r.first_bid_seconds, 50)) THEN
    UPDATE public.players
    SET status = 'passed'
    WHERE id = p.id
      AND room_id = p_room_id;

    msg := coalesce(r.first_bid_seconds, 50)
      || '초 동안 입찰이 없어 유찰 처리했습니다.';
  ELSE
    RETURN '아직 경매 시간이 남아 있습니다.';
  END IF;

  -- Clear the previous player while retaining the room row lock. A manual
  -- award and this cron path therefore serialize on the same room row.
  UPDATE public.rooms
  SET current_player_id = NULL,
      current_bid = NULL,
      highest_team_id = NULL,
      auction_started_at = NULL,
      last_bid_at = NULL,
      paused_at = NULL,
      paused_remaining_seconds = NULL
  WHERE id = p_room_id;

  next_message := public.start_next_auction_player(p_room_id, NULL);
  RETURN msg || ' ' || next_message;
END;
$function$;

-- Manual award revalidates every constraint while holding the room lock first.
CREATE OR REPLACE FUNCTION public.award_current_player(p_room_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  r public.rooms%rowtype;
  p public.players%rowtype;
  t public.teams%rowtype;
  final_price integer;
  roster_count integer;
BEGIN
  IF NOT public.has_room_part_access(p_room_id) THEN
    RAISE EXCEPTION '이 방에 접근할 권한이 없습니다. 참여 신청 후 관리자 승인을 받아 주세요.';
  END IF;
  IF NOT public.is_room_admin(p_room_id) THEN
    RAISE EXCEPTION '관리자 권한이 필요합니다.';
  END IF;

  SELECT * INTO r
  FROM public.rooms
  WHERE id = p_room_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION '경매 방을 찾을 수 없습니다.';
  END IF;
  IF r.status <> 'running' THEN
    RAISE EXCEPTION '현재 경매가 진행 중이 아닙니다.';
  END IF;
  IF r.current_player_id IS NULL
     OR r.highest_team_id IS NULL
     OR r.current_bid IS NULL THEN
    RAISE EXCEPTION '낙찰할 입찰이 없습니다.';
  END IF;

  SELECT * INTO p
  FROM public.players
  WHERE id = r.current_player_id
    AND room_id = p_room_id
  FOR UPDATE;

  IF NOT FOUND OR p.status <> 'auctioning' THEN
    RAISE EXCEPTION '선수가 현재 경매 상태가 아닙니다.';
  END IF;

  SELECT * INTO t
  FROM public.teams
  WHERE id = r.highest_team_id
    AND room_id = p_room_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION '최고 입찰 팀을 찾을 수 없습니다.';
  END IF;

  final_price := r.current_bid;
  IF t.budget < final_price THEN
    RAISE EXCEPTION '팀 예산이 부족합니다.';
  END IF;

  SELECT count(*)::integer INTO roster_count
  FROM public.players
  WHERE room_id = p_room_id
    AND team_id = t.id;

  IF roster_count >= r.team_size THEN
    RAISE EXCEPTION '팀원 정원이 가득 찼습니다.';
  END IF;
  IF t.budget - final_price < greatest(0, r.team_size - roster_count - 1) THEN
    RAISE EXCEPTION '남은 팀원 자리를 채울 최소 1P씩은 남겨야 합니다.';
  END IF;

  UPDATE public.teams
  SET budget = budget - final_price
  WHERE id = t.id
    AND room_id = p_room_id;

  UPDATE public.players
  SET status = 'sold',
      team_id = t.id,
      sold_price = final_price
  WHERE id = p.id
    AND room_id = p_room_id;

  INSERT INTO public.auction_history(
    room_id, player_id, player_name, grade, team_id, team_name, price
  )
  VALUES (
    p_room_id, p.id, p.name, p.grade, t.id, t.name, final_price
  );

  UPDATE public.rooms
  SET current_player_id = NULL,
      current_bid = NULL,
      highest_team_id = NULL,
      auction_started_at = NULL,
      last_bid_at = NULL,
      paused_at = NULL,
      paused_remaining_seconds = NULL
  WHERE id = p_room_id;

  RETURN p.name || ' 선수가 ' || t.name || ' 팀에 ' || final_price || 'P로 낙찰되었습니다.';
END;
$function$;

-- Preserve the existing owners and EXECUTE ACLs of all public entry points.
ALTER FUNCTION public.select_auction_player(uuid, uuid) OWNER TO postgres;
ALTER FUNCTION public.skip_current_auction_player(uuid) OWNER TO postgres;
ALTER FUNCTION public.auto_finalize_auction_system(uuid) OWNER TO postgres;
ALTER FUNCTION public.award_current_player(uuid) OWNER TO postgres;

-- Explicitly keep the internal helper inaccessible to API roles.
REVOKE ALL ON FUNCTION public.start_next_auction_player(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.start_next_auction_player(uuid, uuid)
  TO postgres;
