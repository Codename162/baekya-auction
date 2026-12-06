-- 1) 기본 팀 예산 100P / GOD 등급 / 유찰 재경매 라운드 / 화면 기반 타임아웃 확인
-- 기존 마이그레이션은 수정하지 않고 신규 파일로만 추가합니다.
-- 운영 DB의 선행 구조(50초/35초 타이머 및 Phase 2 경매 무결성 함수)를 확인한 뒤 적용합니다.
-- 기존 마이그레이션은 수정하거나 재실행하지 않습니다.

DO $preflight$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'rooms'
      AND column_name = 'first_bid_seconds'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'rooms'
      AND column_name = 'rebid_seconds'
  ) OR to_regprocedure('public.auto_finalize_auction_system(uuid)') IS NULL
    OR to_regprocedure('public.start_next_auction_player(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION
      '선행 경매 타이머/Phase 2 구조가 확인되지 않습니다. 운영 DB 마이그레이션 상태를 먼저 점검하세요.';
  END IF;
END;
$preflight$;

-- ───────────────────────────────────────────────
-- 1. 기본 포인트 100P (새로 만드는 방/팀의 기본값. 기존 방은 그대로 유지)
-- ───────────────────────────────────────────────
ALTER TABLE public.rooms ALTER COLUMN budget_per_team SET DEFAULT 100;
ALTER TABLE public.teams ALTER COLUMN budget SET DEFAULT 100;
 
-- 신규 경매방 생성 RPC 기본값도 100P로 맞춘다.
CREATE OR REPLACE FUNCTION public.create_auction_room(
  p_name text, p_budget integer DEFAULT 100, p_team_size integer DEFAULT 5,
  p_team_count integer DEFAULT 3, p_room_type text DEFAULT 'auction'::text,
  p_game text DEFAULT NULL::text
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_room_id uuid; v_user_id uuid := auth.uid(); i integer;
BEGIN
  IF v_user_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = v_user_id AND role = 'admin'
  ) THEN RAISE EXCEPTION '관리자 권한이 필요합니다.'; END IF;
  IF length(trim(coalesce(p_name, ''))) < 2 OR length(trim(p_name)) > 60 THEN
    RAISE EXCEPTION '방 이름은 2~60자로 입력해 주세요.';
  END IF;
  IF p_budget < 1 OR p_budget > 500 THEN RAISE EXCEPTION '팀 예산은 1~500P 사이여야 합니다.'; END IF;
  IF p_team_size < 1 OR p_team_size > 10 THEN RAISE EXCEPTION '팀당 인원은 1~10명 사이여야 합니다.'; END IF;
  IF p_team_count < 2 OR p_team_count > 10 THEN RAISE EXCEPTION '팀 수는 2~10개 사이여야 합니다.'; END IF;
  IF p_room_type NOT IN ('auction', 'balance') THEN RAISE EXCEPTION '방 종류가 올바르지 않습니다.'; END IF;
  IF p_room_type = 'auction' AND nullif(trim(coalesce(p_game, '')), '') IS NULL THEN
    RAISE EXCEPTION '경매 게임을 선택해 주세요.';
  END IF;
  IF p_room_type = 'balance' THEN p_game := NULL; END IF;
  INSERT INTO public.rooms(name,status,budget_per_team,team_size,admin_user_id,grade_prices,room_type,game)
  VALUES (trim(p_name),'setup',p_budget,p_team_size,v_user_id,
    '{"GOD":10,"S":8,"A":6,"B":4,"C":3,"D":1}'::jsonb,p_room_type,p_game)
  RETURNING id INTO v_room_id;
  FOR i IN 1..p_team_count LOOP
    INSERT INTO public.teams(room_id,team_number,name,budget)
    VALUES(v_room_id,i,i||'팀',p_budget);
  END LOOP;
  RETURN v_room_id;
END;
$function$;
ALTER FUNCTION public.create_auction_room(text,integer,integer,integer,text,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.create_auction_room(text,integer,integer,integer,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_auction_room(text,integer,integer,integer,text,text) TO authenticated, service_role;

-- ───────────────────────────────────────────────
-- 2. 재경매 라운드 추적
-- ───────────────────────────────────────────────
ALTER TABLE public.rooms
  ADD COLUMN IF NOT EXISTS auction_round integer NOT NULL DEFAULT 1 CHECK (auction_round >= 1),
  ADD COLUMN IF NOT EXISTS round_started_at timestamptz;

-- ───────────────────────────────────────────────
-- 3. players.grade 에 GOD 허용
-- ───────────────────────────────────────────────
DO $grade$
DECLARE
  c record;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.players'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%grade%'
      AND pg_get_constraintdef(oid) NOT ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE public.players DROP CONSTRAINT %I', c.conname);
  END LOOP;

  ALTER TABLE public.players
    ADD CONSTRAINT players_grade_check CHECK (grade IN ('S', 'A', 'B', 'C', 'D', 'GOD'));
END;
$grade$;

-- ───────────────────────────────────────────────
-- 4. 등급 / 시작가 공용 헬퍼
-- ───────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.effective_player_grade(
  p_game_profiles jsonb,
  p_fallback_grade text,
  p_game text
)
RETURNS text
LANGUAGE sql
STABLE
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT coalesce(
    (
      SELECT item->>'grade'
      FROM jsonb_array_elements(coalesce(p_game_profiles, '[]'::jsonb)) AS item
      WHERE item->>'game' = coalesce(p_game, '리그 오브 레전드')
        AND item->>'grade' IN ('S', 'A', 'B', 'C', 'D', 'GOD')
      LIMIT 1
    ),
    CASE WHEN p_fallback_grade IN ('S', 'A', 'B', 'C', 'D', 'GOD') THEN p_fallback_grade END
  );
$function$;

CREATE OR REPLACE FUNCTION public.auction_grade_start_price(p_grade_prices jsonb, p_grade text)
RETURNS integer
LANGUAGE sql
STABLE
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE
    WHEN (p_grade_prices ->> p_grade) IS NULL THEN
      CASE p_grade
        WHEN 'GOD' THEN 10
        WHEN 'S' THEN 8
        WHEN 'A' THEN 6
        WHEN 'B' THEN 4
        WHEN 'C' THEN 3
        WHEN 'D' THEN 1
      END
    WHEN (p_grade_prices ->> p_grade) ~ '^[0-9]{1,3}$' THEN (p_grade_prices ->> p_grade)::integer
    ELSE NULL
  END;
$function$;

-- ───────────────────────────────────────────────
-- 5. 유찰 선수 재경매: 유찰자를 다시 대기 상태로 돌리고 라운드를 올린다
--    - 정원이 남은 팀이 없으면 하지 않음
--    - 직전 라운드에 낙찰이 한 건도 없으면 하지 않음 (무한 반복 방지, force=true 는 이 조건만 건너뜀)
-- ───────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.revive_passed_auction_players(
  p_room_id uuid,
  p_force boolean DEFAULT false
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  r public.rooms%rowtype;
  revived integer := 0;
BEGIN
  SELECT * INTO r
  FROM public.rooms
  WHERE id = p_room_id
  FOR UPDATE;

  IF NOT FOUND OR r.room_type <> 'auction' THEN
    RETURN 0;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.teams t
    WHERE t.room_id = p_room_id
      AND (
        SELECT count(*)
        FROM public.players x
        WHERE x.room_id = p_room_id AND x.team_id = t.id
      ) < r.team_size
  ) THEN
    RETURN 0;
  END IF;

  IF NOT p_force AND NOT EXISTS (
    SELECT 1
    FROM public.auction_history h
    WHERE h.room_id = p_room_id
      AND (r.round_started_at IS NULL OR h.created_at >= r.round_started_at)
  ) THEN
    RETURN 0;
  END IF;

  UPDATE public.players pl
  SET status = 'available'
  WHERE pl.room_id = p_room_id
    AND pl.status = 'passed'
    AND NOT pl.is_captain
    AND NOT EXISTS (
      SELECT 1
      FROM public.teams c
      WHERE c.room_id = p_room_id
        AND c.captain_user_id = pl.discord_user_id
    )
    AND public.effective_player_grade(pl.game_profiles, pl.grade, r.game) IS NOT NULL
    AND coalesce(
      public.auction_grade_start_price(
        r.grade_prices,
        public.effective_player_grade(pl.game_profiles, pl.grade, r.game)
      ),
      0
    ) BETWEEN 1 AND 100;
  GET DIAGNOSTICS revived = ROW_COUNT;

  IF revived > 0 THEN
    UPDATE public.rooms
    SET auction_round = auction_round + 1,
        round_started_at = clock_timestamp()
    WHERE id = p_room_id;
  END IF;

  RETURN revived;
END;
$function$;

REVOKE ALL ON FUNCTION public.revive_passed_auction_players(uuid, boolean)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.revive_passed_auction_players(uuid, boolean) TO postgres;

-- ───────────────────────────────────────────────
-- 6. 다음 선수 시작: GOD 지원 + 대기 선수가 없으면 유찰자 재경매 라운드 자동 시작
--    (자동 낙찰/유찰, 건너뛰기, 크론 모두 이 함수를 거친다)
-- ───────────────────────────────────────────────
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
  selected_grade text;
  configured_price integer;
  revived integer;
  round_note text := '';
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
  IF NOT EXISTS (
    SELECT 1 FROM public.teams t
    WHERE t.room_id = p_room_id
      AND (SELECT count(*) FROM public.players x
           WHERE x.room_id = p_room_id AND x.team_id = t.id) < r.team_size
  ) THEN
    RAISE EXCEPTION '모든 팀 정원이 가득 찼습니다.';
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

    selected_grade := public.effective_player_grade(candidate.game_profiles, candidate.grade, r.game);
    IF selected_grade IS NULL THEN
      RAISE EXCEPTION '선택한 게임의 관리자 지정 등급이 없습니다. 선수 프로필에서 등급을 지정해 주세요.';
    END IF;

    configured_price := public.auction_grade_start_price(r.grade_prices, selected_grade);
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
    IF NOT EXISTS (
      SELECT 1 FROM public.teams t
      WHERE t.room_id = p_room_id
        AND (SELECT count(*) FROM public.players x
             WHERE x.room_id = p_room_id AND x.team_id = t.id) < r.team_size
    ) THEN
      UPDATE public.rooms
      SET current_player_id = NULL, current_bid = NULL, highest_team_id = NULL,
          auction_started_at = NULL, last_bid_at = NULL, paused_at = NULL,
          paused_remaining_seconds = NULL, status = 'finished'
      WHERE id = p_room_id;
      RETURN '모든 팀 정원이 가득 차 경매를 종료했습니다.';
    END IF;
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
      -- 대기 선수가 없으면 유찰된 선수들끼리 재경매 라운드를 시도한다.
      revived := public.revive_passed_auction_players(p_room_id, false);
      IF revived > 0 THEN
        SELECT * INTO r FROM public.rooms WHERE id = p_room_id;
        round_note := '유찰 선수 ' || revived || '명으로 재경매 '
          || (r.auction_round - 1) || '차를 시작합니다. ';
        CONTINUE;
      END IF;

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

    selected_grade := public.effective_player_grade(candidate.game_profiles, candidate.grade, r.game);
    IF selected_grade IS NULL THEN
      UPDATE public.players
      SET status = 'passed'
      WHERE id = candidate.id
        AND room_id = p_room_id;
      CONTINUE;
    END IF;

    configured_price := public.auction_grade_start_price(r.grade_prices, selected_grade);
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

    RETURN round_note || candidate.name || ' 선수 경매를 시작했습니다. '
      || selected_grade || '등급 · 시작가 ' || configured_price || 'P';
  END LOOP;
END;
$function$;

ALTER FUNCTION public.start_next_auction_player(uuid, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.start_next_auction_player(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.start_next_auction_player(uuid, uuid) TO postgres;

-- ───────────────────────────────────────────────
-- 7. 관리자 수동 재경매 (마지막 선수를 수동 낙찰한 뒤 등 자동 진행이 안 걸리는 경우용)
-- ───────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.start_passed_reauction(p_room_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  r public.rooms%rowtype;
  revived integer;
  msg text;
BEGIN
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
    RAISE EXCEPTION '경매 진행 중에만 재경매를 시작할 수 있습니다.';
  END IF;
  IF r.current_player_id IS NOT NULL THEN
    RAISE EXCEPTION '현재 선수의 낙찰 또는 유찰을 먼저 처리해 주세요.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.players available_player
    WHERE available_player.room_id = p_room_id
      AND available_player.status = 'available'
      AND NOT available_player.is_captain
      AND NOT EXISTS (
        SELECT 1 FROM public.teams captain_team
        WHERE captain_team.room_id = p_room_id
          AND captain_team.captain_user_id = available_player.discord_user_id
      )
  ) THEN
    RAISE EXCEPTION '아직 경매 대기 중인 선수가 있습니다. 대기 선수 경매를 먼저 진행해 주세요.';
  END IF;

  revived := public.revive_passed_auction_players(p_room_id, true);
  IF revived = 0 THEN
    RAISE EXCEPTION '재경매할 유찰 선수가 없거나 모든 팀의 정원이 찼습니다.';
  END IF;

  msg := public.start_next_auction_player(p_room_id, NULL);
  RETURN '유찰 선수 ' || revived || '명으로 재경매를 시작합니다. ' || msg;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.start_passed_reauction(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.start_passed_reauction(uuid) TO authenticated;

-- ───────────────────────────────────────────────
-- 8. 화면에서도 낙찰/유찰 시간 만료를 확인할 수 있게 하는 RPC
--    크론이 멈춰 있어도 경매 화면을 연 참가자 브라우저가 대신 진행시킨다.
--    시간 검증은 서버가 하므로 일찍 호출해도 아무 일도 일어나지 않는다.
-- ───────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.request_auction_timeout_check(p_room_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION '먼저 로그인해 주세요.';
  END IF;
  IF NOT public.has_room_part_access(p_room_id) THEN
    RAISE EXCEPTION '이 방에 접근할 권한이 없습니다. 참여 신청 후 관리자 승인을 받아 주세요.';
  END IF;

  RETURN public.auto_finalize_auction_system(p_room_id);
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.request_auction_timeout_check(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.request_auction_timeout_check(uuid) TO authenticated;

-- ───────────────────────────────────────────────
-- 9. 서버 크론 워커 점검/재등록 (pg_cron 이 꺼져 있으면 안내만 남기고 넘어감)
-- ───────────────────────────────────────────────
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

REVOKE EXECUTE ON FUNCTION public.process_auction_timeouts()
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.process_auction_timeouts() TO postgres;

DO $cron$
DECLARE
  existing_job_id bigint;
BEGIN
  BEGIN
    CREATE EXTENSION IF NOT EXISTS pg_cron;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'pg_cron 확장을 켜지 못했습니다: %', SQLERRM;
  END;

  IF to_regclass('cron.job') IS NULL THEN
    RAISE NOTICE 'pg_cron 이 꺼져 있어 서버 크론을 등록하지 못했습니다. Dashboard > Database > Extensions 에서 pg_cron 을 켠 뒤 이 블록을 다시 실행하세요. 그 전까지는 화면 기반 자동 진행으로 동작합니다.';
    RETURN;
  END IF;

  SELECT jobid INTO existing_job_id
  FROM cron.job
  WHERE jobname = 'baekya-auction-timeout-worker';

  IF existing_job_id IS NULL THEN
    BEGIN
      PERFORM cron.schedule(
        'baekya-auction-timeout-worker',
        '1 second',
        'SELECT public.process_auction_timeouts();'
      );
    EXCEPTION WHEN OTHERS THEN
      PERFORM cron.schedule(
        'baekya-auction-timeout-worker',
        '1 seconds',
        'SELECT public.process_auction_timeouts();'
      );
    END;
  END IF;
END;
$cron$;

-- ───────────────────────────────────────────────
-- 10. 프로필 저장 RPC: GOD 등급이 지워지지 않도록 허용 목록 확장
--     (라이엇 ID·부라인은 game_profiles JSON 에 그대로 저장되므로 DB 변경 불필요)
-- ───────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.save_my_game_profiles(p_game_profiles jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth', 'pg_temp'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_user auth.users%rowtype;
  v_name text;
  v_existing_profiles jsonb := '[]'::jsonb;
  v_profiles_to_save jsonb;
  v_is_admin boolean := false;
  v_lol jsonb;
  v_favorites text[] := array[]::text[];
  v_updated integer := 0;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION '디스코드 로그인이 필요합니다.';
  END IF;
  IF p_game_profiles IS NULL OR jsonb_typeof(p_game_profiles) <> 'array' THEN
    RAISE EXCEPTION '게임 프로필 형식이 올바르지 않습니다.';
  END IF;
  IF jsonb_array_length(p_game_profiles) > 20 THEN
    RAISE EXCEPTION '게임 프로필은 최대 20개까지 등록할 수 있습니다.';
  END IF;

  SELECT coalesce(game_profiles, '[]'::jsonb), coalesce(role = 'admin', false)
    INTO v_existing_profiles, v_is_admin
  FROM public.profiles WHERE id = v_user_id;

  v_profiles_to_save := p_game_profiles;
  IF v_is_admin THEN
    SELECT coalesce(jsonb_agg(
      CASE WHEN item->>'grade' IN ('S','A','B','C','D','GOD') THEN item ELSE item - 'grade' END
    ), '[]'::jsonb)
    INTO v_profiles_to_save
    FROM jsonb_array_elements(p_game_profiles) AS incoming(item);
  ELSE
    SELECT coalesce(jsonb_agg(
      CASE
        WHEN existing.old_item->>'grade' IN ('S','A','B','C','D','GOD')
          THEN incoming.item || jsonb_build_object('grade', existing.old_item->'grade')
        ELSE incoming.item - 'grade'
      END
    ), '[]'::jsonb)
    INTO v_profiles_to_save
    FROM jsonb_array_elements(p_game_profiles) AS incoming(item)
    LEFT JOIN LATERAL (
      SELECT old_item
      FROM jsonb_array_elements(v_existing_profiles) AS saved(old_item)
      WHERE old_item->>'game' = incoming.item->>'game'
      LIMIT 1
    ) AS existing ON true;
  END IF;

  SELECT * INTO v_user FROM auth.users WHERE id = v_user_id;
  v_name := coalesce(
    nullif(trim(v_user.raw_user_meta_data->>'user_name'), ''),
    nullif(trim(v_user.raw_user_meta_data->>'preferred_username'), ''),
    nullif(trim(v_user.raw_user_meta_data->>'full_name'), ''),
    nullif(trim(v_user.raw_user_meta_data->>'name'), ''),
    nullif(trim(v_user.raw_user_meta_data->'custom_claims'->>'global_name'), ''),
    nullif(trim(v_user.email), ''),
    'Discord 사용자'
  );

  INSERT INTO public.profiles (id, discord_username, avatar_url, game_profiles)
  VALUES (
    v_user_id,
    v_name,
    coalesce(v_user.raw_user_meta_data->>'avatar_url', v_user.raw_user_meta_data->>'picture'),
    v_profiles_to_save
  )
  ON CONFLICT (id) DO UPDATE SET
    discord_username = excluded.discord_username,
    avatar_url = coalesce(excluded.avatar_url, public.profiles.avatar_url),
    game_profiles = excluded.game_profiles;

  v_lol := (
    SELECT item FROM jsonb_array_elements(v_profiles_to_save) item
    WHERE item->>'game' = '리그 오브 레전드' LIMIT 1
  );
  IF v_lol IS NOT NULL AND jsonb_typeof(v_lol->'favorites') = 'array' THEN
    SELECT coalesce(array_agg(value), array[]::text[])
    INTO v_favorites
    FROM jsonb_array_elements_text(v_lol->'favorites') AS value;
  END IF;

  UPDATE public.players
  SET game_profiles = v_profiles_to_save,
      main_position = coalesce(v_lol->>'position', ''),
      tier = coalesce(v_lol->>'tier', ''),
      favorite_champions = v_favorites
  WHERE discord_user_id = v_user_id;
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  RETURN jsonb_build_object(
    'success', true,
    'game_count', jsonb_array_length(v_profiles_to_save),
    'room_profiles_updated', v_updated
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.save_member_game_profiles(
  p_user_id uuid,
  p_room_id uuid,
  p_game_profiles jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_lol jsonb;
  v_existing_profiles jsonb := '[]'::jsonb;
  v_profiles_to_save jsonb;
  v_actor_is_admin boolean := false;
  v_favorites text[] := array[]::text[];
  v_updated integer := 0;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION '로그인이 필요합니다.';
  END IF;

  IF p_user_id IS NULL OR p_room_id IS NULL THEN
    RAISE EXCEPTION '선수 또는 방 정보가 올바르지 않습니다.';
  END IF;

  IF NOT public.is_room_admin(p_room_id) THEN
    RAISE EXCEPTION '해당 방의 관리자만 다른 선수의 프로필을 수정할 수 있습니다.';
  END IF;

  IF p_game_profiles IS NULL OR jsonb_typeof(p_game_profiles) <> 'array' THEN
    RAISE EXCEPTION '게임 프로필 형식이 올바르지 않습니다.';
  END IF;

  IF jsonb_array_length(p_game_profiles) > 20 THEN
    RAISE EXCEPTION '게임 프로필은 최대 20개까지 등록할 수 있습니다.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.players
    WHERE room_id = p_room_id AND discord_user_id = p_user_id
  ) THEN
    RAISE EXCEPTION '해당 선수는 현재 방에 등록되어 있지 않습니다.';
  END IF;

  SELECT coalesce(role = 'admin', false)
    INTO v_actor_is_admin
  FROM public.profiles WHERE id = auth.uid();

  SELECT coalesce(game_profiles, '[]'::jsonb)
    INTO v_existing_profiles
  FROM public.profiles WHERE id = p_user_id;

  v_profiles_to_save := p_game_profiles;
  IF v_actor_is_admin THEN
    SELECT coalesce(jsonb_agg(
      CASE WHEN item->>'grade' IN ('S','A','B','C','D','GOD') THEN item ELSE item - 'grade' END
    ), '[]'::jsonb)
    INTO v_profiles_to_save
    FROM jsonb_array_elements(p_game_profiles) AS incoming(item);
  ELSE
    SELECT coalesce(jsonb_agg(
      CASE
        WHEN existing.old_item->>'grade' IN ('S','A','B','C','D','GOD')
          THEN incoming.item || jsonb_build_object('grade', existing.old_item->'grade')
        ELSE incoming.item - 'grade'
      END
    ), '[]'::jsonb)
    INTO v_profiles_to_save
    FROM jsonb_array_elements(p_game_profiles) AS incoming(item)
    LEFT JOIN LATERAL (
      SELECT old_item
      FROM jsonb_array_elements(v_existing_profiles) AS saved(old_item)
      WHERE old_item->>'game' = incoming.item->>'game'
      LIMIT 1
    ) AS existing ON true;
  END IF;

  UPDATE public.profiles
  SET game_profiles = v_profiles_to_save
  WHERE id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION '해당 사용자의 프로필을 찾을 수 없습니다.';
  END IF;

  v_lol := (
    SELECT item
    FROM jsonb_array_elements(v_profiles_to_save) item
    WHERE item->>'game' = '리그 오브 레전드'
    LIMIT 1
  );

  IF v_lol IS NOT NULL AND jsonb_typeof(v_lol->'favorites') = 'array' THEN
    SELECT coalesce(array_agg(value), array[]::text[])
    INTO v_favorites
    FROM jsonb_array_elements_text(v_lol->'favorites') AS value;
  END IF;

  UPDATE public.players
  SET game_profiles = v_profiles_to_save,
      main_position = coalesce(v_lol->>'position', ''),
      tier = coalesce(v_lol->>'tier', ''),
      favorite_champions = v_favorites
  WHERE room_id = p_room_id AND discord_user_id = p_user_id;

  GET DIAGNOSTICS v_updated = ROW_COUNT;

  RETURN jsonb_build_object(
    'success', true,
    'game_count', jsonb_array_length(v_profiles_to_save),
    'room_profiles_updated', v_updated
  );
END;
$function$;

-- ───────────────────────────────────────────────
-- 11. 등급별 시작가 저장: S~D 필수, GOD 는 선택(없으면 기본 10P)
-- ───────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.update_auction_balance_settings(
  p_room_id uuid,
  p_team_budgets jsonb,
  p_grade_prices jsonb
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  r public.rooms%rowtype; t public.teams%rowtype; item jsonb; new_budget integer;
  old_budgets jsonb := '{}'::jsonb; new_budgets jsonb := '{}'::jsonb; old_prices jsonb;
  g text; v integer; spent integer; v_team_count integer;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_room_admin(p_room_id) THEN
    RAISE EXCEPTION '관리자 권한이 필요합니다.';
  END IF;
  SELECT * INTO r FROM public.rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '경매 방을 찾을 수 없습니다.'; END IF;
  IF r.room_type <> 'auction' THEN
    RAISE EXCEPTION '경매 설정은 선수 경매방에서만 변경할 수 있습니다.';
  END IF;
  IF r.status <> 'setup' THEN
    RAISE EXCEPTION '경매 시작 후에는 예산/시작가 설정을 변경할 수 없습니다. 기록 보호를 위해 경매 시작 전에 변경해 주세요.';
  END IF;
  SELECT count(*) INTO v_team_count FROM public.teams WHERE room_id = p_room_id;
  IF v_team_count < 2 OR jsonb_typeof(p_team_budgets) <> 'array'
     OR jsonb_array_length(p_team_budgets) <> v_team_count THEN
    RAISE EXCEPTION '현재 방의 모든 팀 예산을 입력해 주세요.';
  END IF;
  IF jsonb_typeof(p_grade_prices) <> 'object' THEN
    RAISE EXCEPTION '등급별 시작가 형식이 올바르지 않습니다.';
  END IF;

  FOREACH g IN ARRAY ARRAY['S','A','B','C','D'] LOOP
    IF NOT (p_grade_prices ? g) THEN RAISE EXCEPTION '%급 시작가가 없습니다.', g; END IF;
    BEGIN v := (p_grade_prices->>g)::integer;
    EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION '%급 시작가는 정수여야 합니다.', g; END;
    IF v < 1 OR v > 100 THEN RAISE EXCEPTION '%급 시작가는 1~100P로 설정해 주세요.', g; END IF;
  END LOOP;

  IF p_grade_prices ? 'GOD' THEN
    BEGIN v := (p_grade_prices->>'GOD')::integer;
    EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'GOD급 시작가는 정수여야 합니다.'; END;
    IF v < 1 OR v > 100 THEN RAISE EXCEPTION 'GOD급 시작가는 1~100P로 설정해 주세요.'; END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_grade_prices) AS k
    WHERE k NOT IN ('S','A','B','C','D','GOD')
  ) THEN
    RAISE EXCEPTION 'S/A/B/C/D/GOD 등급만 설정할 수 있습니다.';
  END IF;

  FOR item IN SELECT value FROM jsonb_array_elements(p_team_budgets) LOOP
    IF NOT (item ? 'team_id') OR NOT (item ? 'budget') THEN
      RAISE EXCEPTION '팀 예산 항목이 올바르지 않습니다.';
    END IF;
    BEGIN new_budget := (item->>'budget')::integer;
    EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION '팀 예산은 정수여야 합니다.'; END;
    IF new_budget < 0 OR new_budget > 500 THEN
      RAISE EXCEPTION '팀 예산은 0~500P 범위로 설정해 주세요.';
    END IF;
    BEGIN
      SELECT * INTO t FROM public.teams
      WHERE id = (item->>'team_id')::uuid AND room_id = p_room_id FOR UPDATE;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION '팀 ID 형식이 올바르지 않습니다.';
    END;
    IF NOT FOUND THEN RAISE EXCEPTION '해당 경매 방의 팀이 아닙니다.'; END IF;
    SELECT coalesce(sum(sold_price), 0) INTO spent
    FROM public.players
    WHERE room_id = p_room_id AND team_id = t.id AND status = 'sold' AND NOT is_captain;
    IF new_budget < spent THEN
      RAISE EXCEPTION '% 예산은 이미 사용한 %P보다 적을 수 없습니다.', t.name, spent;
    END IF;
    old_budgets := old_budgets || jsonb_build_object(t.id::text, t.budget);
    new_budgets := new_budgets || jsonb_build_object(t.id::text, new_budget);
  END LOOP;

  IF (SELECT count(*) FROM jsonb_object_keys(new_budgets)) <> v_team_count THEN
    RAISE EXCEPTION '각 팀 예산은 중복 없이 한 번씩 입력해야 합니다.';
  END IF;

  old_prices := r.grade_prices;
  FOR item IN SELECT value FROM jsonb_array_elements(p_team_budgets) LOOP
    UPDATE public.teams SET budget = (item->>'budget')::integer
    WHERE id = (item->>'team_id')::uuid AND room_id = p_room_id;
  END LOOP;
  UPDATE public.rooms SET grade_prices = p_grade_prices WHERE id = p_room_id;

  IF old_budgets <> new_budgets THEN
    INSERT INTO public.auction_settings_history(room_id, changed_by, setting_type, before_value, after_value)
    VALUES (p_room_id, auth.uid(), 'team_budget', old_budgets, new_budgets);
  END IF;
  IF old_prices IS DISTINCT FROM p_grade_prices THEN
    INSERT INTO public.auction_settings_history(room_id, changed_by, setting_type, before_value, after_value)
    VALUES (p_room_id, auth.uid(), 'grade_prices', old_prices, p_grade_prices);
  END IF;
  RETURN '팀별 예산과 등급별 시작가 설정을 저장했습니다.';
END;
$function$;

REVOKE ALL ON FUNCTION public.update_auction_balance_settings(uuid, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_auction_balance_settings(uuid, jsonb, jsonb) TO authenticated;

-- ───────────────────────────────────────────────
-- 12. 참가 등록 RPC: GOD 등급/시작가 반영 (등급 허용 목록과 시작가 헬퍼만 변경)
-- ───────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.register_discord_player(p_room_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth', 'pg_temp'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_user auth.users%rowtype;
  v_room public.rooms%rowtype;
  v_player public.players%rowtype;
  v_name text;
  v_grade text := 'B';
  v_price integer;
  v_game_profiles jsonb := '[]'::jsonb;
  v_game_profile jsonb;
  v_lol jsonb;
  v_favorites text[] := array[]::text[];
BEGIN
  IF NOT public.has_room_part_access(p_room_id) THEN
    RAISE EXCEPTION '이 방에 접근할 권한이 없습니다. 참여 신청 후 관리자 승인을 받아 주세요.';
  END IF;
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION '디스코드 로그인이 필요합니다.';
  END IF;

  SELECT * INTO v_user FROM auth.users WHERE id = v_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION '로그인 계정을 확인할 수 없습니다.'; END IF;

  SELECT * INTO v_room FROM public.rooms WHERE id = p_room_id;
  IF NOT FOUND OR v_room.status = 'finished' THEN
    RAISE EXCEPTION '등록할 수 있는 경매방이 없습니다.';
  END IF;
  IF v_room.room_type <> 'auction' THEN
    RAISE EXCEPTION '선수 경매방에서만 선수 등록을 할 수 있습니다.';
  END IF;

  v_name := coalesce(
    nullif(trim(v_user.raw_user_meta_data->>'user_name'), ''),
    nullif(trim(v_user.raw_user_meta_data->>'preferred_username'), ''),
    nullif(trim(v_user.raw_user_meta_data->>'full_name'), ''),
    nullif(trim(v_user.raw_user_meta_data->>'name'), ''),
    nullif(trim(v_user.raw_user_meta_data->'custom_claims'->>'global_name'), ''),
    nullif(trim(v_user.email), ''),
    'Discord 사용자'
  );

  INSERT INTO public.profiles (id, discord_username, avatar_url)
  VALUES (v_user_id, v_name, coalesce(v_user.raw_user_meta_data->>'avatar_url', v_user.raw_user_meta_data->>'picture'))
  ON CONFLICT (id) DO UPDATE SET
    discord_username = excluded.discord_username,
    avatar_url = coalesce(excluded.avatar_url, public.profiles.avatar_url);

  SELECT coalesce(game_profiles, '[]'::jsonb) INTO v_game_profiles
  FROM public.profiles WHERE id = v_user_id;

  SELECT item INTO v_game_profile
  FROM jsonb_array_elements(v_game_profiles) item
  WHERE item->>'game' = v_room.game
  LIMIT 1;

  IF coalesce(v_game_profile->>'grade', '') IN ('S','A','B','C','D','GOD') THEN
    v_grade := v_game_profile->>'grade';
  END IF;

  v_price := coalesce(public.auction_grade_start_price(v_room.grade_prices, v_grade), 4);

  v_lol := (
    SELECT item FROM jsonb_array_elements(v_game_profiles) item
    WHERE item->>'game' = '리그 오브 레전드' LIMIT 1
  );
  IF v_game_profile IS NOT NULL AND jsonb_typeof(v_game_profile->'favorites') = 'array' THEN
    SELECT coalesce(array_agg(value), array[]::text[]) INTO v_favorites
    FROM jsonb_array_elements_text(v_game_profile->'favorites') AS value;
  ELSIF v_lol IS NOT NULL AND jsonb_typeof(v_lol->'favorites') = 'array' THEN
    SELECT coalesce(array_agg(value), array[]::text[]) INTO v_favorites
    FROM jsonb_array_elements_text(v_lol->'favorites') AS value;
  END IF;

  IF EXISTS (SELECT 1 FROM public.teams WHERE room_id = p_room_id AND captain_user_id = v_user_id) THEN
    RETURN jsonb_build_object('status', 'captain', 'message', '이미 팀장으로 등록되어 있습니다.');
  END IF;

  SELECT * INTO v_player FROM public.players
  WHERE room_id = p_room_id AND discord_user_id = v_user_id LIMIT 1;

  IF FOUND THEN
    UPDATE public.players
    SET game_profiles = v_game_profiles,
        grade = CASE WHEN status = 'available' AND team_id IS NULL THEN v_grade ELSE grade END,
        start_price = CASE WHEN status = 'available' AND team_id IS NULL THEN greatest(v_price, 1) ELSE start_price END,
        main_position = coalesce(v_game_profile->>'position', v_lol->>'position', ''),
        tier = coalesce(v_game_profile->>'tier', v_lol->>'tier', ''),
        favorite_champions = v_favorites
    WHERE id = v_player.id;
    RETURN jsonb_build_object('status', 'existing', 'player_id', v_player.id, 'name', v_player.name);
  END IF;

  INSERT INTO public.players (
    room_id, name, grade, start_price, status, is_captain, discord_user_id,
    game_profiles, main_position, tier, favorite_champions
  ) VALUES (
    p_room_id, v_name, v_grade, greatest(v_price, 1), 'available', false, v_user_id,
    v_game_profiles,
    coalesce(v_game_profile->>'position', v_lol->>'position', ''),
    coalesce(v_game_profile->>'tier', v_lol->>'tier', ''),
    v_favorites
  ) RETURNING * INTO v_player;

  RETURN jsonb_build_object('status', 'registered', 'player_id', v_player.id, 'name', v_player.name);
END;
$function$;
