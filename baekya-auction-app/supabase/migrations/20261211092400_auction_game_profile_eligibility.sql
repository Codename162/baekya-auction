-- The first eligibility migration was applied by Supabase MCP at version 20261211092400.
-- This copy keeps the repository migration history aligned with the live database.
-- Keep server-side auction eligibility identical to the participant panel:
-- game-specific rooms require a saved profile for that exact game.
-- Legacy rooms with no selected game keep the previous eligibility rule.
CREATE OR REPLACE FUNCTION public.auction_player_matches_room_game(
  p_game_profiles jsonb,
  p_game text
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT p_game IS NULL OR EXISTS (
    SELECT 1
    FROM jsonb_array_elements(
      CASE
        WHEN jsonb_typeof(coalesce(p_game_profiles, '[]'::jsonb)) = 'array'
          THEN coalesce(p_game_profiles, '[]'::jsonb)
        ELSE '[]'::jsonb
      END
    ) AS profile
    WHERE profile ->> 'game' = p_game
  );
$function$;

ALTER FUNCTION public.auction_player_matches_room_game(jsonb, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.auction_player_matches_room_game(jsonb, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.auction_player_matches_room_game(jsonb, text) TO postgres;

-- Verify the helper's allow/deny rules before replacing production RPCs.
DO $eligibility_tests$
BEGIN
  IF public.auction_player_matches_room_game('[{"game":"리그 오브 레전드"}]'::jsonb, '리그 오브 레전드') IS NOT TRUE THEN
    RAISE EXCEPTION 'matching game profile should be eligible';
  END IF;
  IF public.auction_player_matches_room_game('[{"game":"발로란트"}]'::jsonb, '리그 오브 레전드') IS NOT FALSE THEN
    RAISE EXCEPTION 'a different game profile should be excluded';
  END IF;
  IF public.auction_player_matches_room_game('[]'::jsonb, '리그 오브 레전드') IS NOT FALSE THEN
    RAISE EXCEPTION 'a missing game profile should be excluded';
  END IF;
  IF public.auction_player_matches_room_game(NULL, '리그 오브 레전드') IS NOT FALSE THEN
    RAISE EXCEPTION 'a null game profile should be excluded for game-specific rooms';
  END IF;
  IF public.auction_player_matches_room_game('[]'::jsonb, NULL) IS NOT TRUE THEN
    RAISE EXCEPTION 'legacy rooms without a selected game should preserve eligibility';
  END IF;
END;
$eligibility_tests$;

-- The following functions are copied from the current production definitions.
-- Only game-profile eligibility checks are added; auction timing, budgets,
-- roster limits, room locking, and award/reauction behavior remain unchanged.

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
    AND public.auction_player_matches_room_game(pl.game_profiles, r.game)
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
       OR NOT public.auction_player_matches_room_game(candidate.game_profiles, r.game)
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
      AND public.auction_player_matches_room_game(available_player.game_profiles, r.game)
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

-- Internal SECURITY DEFINER helpers: callable only by postgres-owned RPCs.
REVOKE ALL ON FUNCTION public.revive_passed_auction_players(uuid, boolean)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.revive_passed_auction_players(uuid, boolean) TO postgres;

REVOKE ALL ON FUNCTION public.start_next_auction_player(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.start_next_auction_player(uuid, uuid) TO postgres;
