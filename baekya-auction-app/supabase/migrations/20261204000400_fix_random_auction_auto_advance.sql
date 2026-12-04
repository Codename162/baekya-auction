-- Start the auction clock whenever a player is selected and keep random
-- auto-advance aligned with the selected game's administrator-assigned grade.
CREATE OR REPLACE FUNCTION public.select_auction_player(p_room_id uuid, p_player_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  r public.rooms%rowtype;
  p public.players%rowtype;
  selected_game_profile jsonb;
  selected_grade text;
  configured_price integer;
BEGIN
  IF NOT public.is_room_admin(p_room_id) THEN
    RAISE EXCEPTION '관리자 권한이 필요합니다.';
  END IF;

  SELECT * INTO r FROM public.rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '경매 방을 찾을 수 없습니다.'; END IF;
  IF r.status <> 'running' THEN RAISE EXCEPTION '먼저 경매를 시작해 주세요.'; END IF;
  IF r.current_player_id IS NOT NULL THEN RAISE EXCEPTION '현재 선수의 낙찰 또는 유찰을 먼저 처리해 주세요.'; END IF;

  SELECT * INTO p FROM public.players
  WHERE id = p_player_id AND room_id = p_room_id FOR UPDATE;

  IF NOT FOUND OR p.status <> 'available' OR p.is_captain THEN
    RAISE EXCEPTION '선택할 수 없는 선수입니다.';
  END IF;

  SELECT item INTO selected_game_profile
  FROM jsonb_array_elements(coalesce(p.game_profiles, '[]'::jsonb)) AS item
  WHERE item->>'game' = coalesce(r.game, '리그 오브 레전드')
  LIMIT 1;

  selected_grade := selected_game_profile->>'grade';
  IF selected_grade IS NULL OR selected_grade NOT IN ('S','A','B','C','D') THEN
    selected_grade := p.grade;
  END IF;
  IF selected_grade IS NULL OR selected_grade NOT IN ('S','A','B','C','D') THEN
    RAISE EXCEPTION '선택한 게임의 관리자 지정 등급이 없습니다. 선수 프로필에서 등급을 지정해 주세요.';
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
    RAISE EXCEPTION '선수 등급의 경매 시작가 설정이 올바르지 않습니다.';
  END IF;

  UPDATE public.players
  SET status = 'auctioning', grade = selected_grade, start_price = configured_price
  WHERE id = p.id;

  UPDATE public.rooms
  SET current_player_id = p.id,
      current_bid = NULL,
      highest_team_id = NULL,
      auction_started_at = now(),
      last_bid_at = NULL,
      paused_at = NULL,
      paused_remaining_seconds = NULL
  WHERE id = p_room_id;

  RETURN p.name || ' 선수 경매를 시작했습니다. ' || selected_grade || '등급 · 시작가 ' || configured_price || 'P';
END;
$function$;

CREATE OR REPLACE FUNCTION public.auto_finalize_auction(p_room_id uuid)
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
  selected_game_profile jsonb;
  selected_grade text;
  configured_price integer;
  final_price integer;
  roster_count integer;
  msg text;
BEGIN
  IF NOT public.has_room_part_access(p_room_id) THEN
    RAISE EXCEPTION '이 방에 접근할 권한이 없습니다. 참여 신청 후 관리자 승인을 받아 주세요.';
  END IF;
  IF auth.uid() IS NULL OR NOT public.is_room_admin(p_room_id) THEN
    RAISE EXCEPTION '관리자 권한이 필요합니다.';
  END IF;

  SELECT * INTO r FROM public.rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND OR r.room_type <> 'auction' OR r.status <> 'running'
     OR r.current_player_id IS NULL OR r.auction_started_at IS NULL THEN
    RETURN '경매 대기 중';
  END IF;

  IF r.highest_team_id IS NOT NULL AND r.last_bid_at IS NOT NULL
     AND r.last_bid_at <= now() - interval '35 seconds' THEN
    SELECT * INTO p FROM public.players
    WHERE id = r.current_player_id AND room_id = p_room_id FOR UPDATE;
    SELECT * INTO t FROM public.teams
    WHERE id = r.highest_team_id AND room_id = p_room_id FOR UPDATE;
    IF NOT FOUND OR p.id IS NULL OR p.status <> 'auctioning' THEN
      RAISE EXCEPTION '현재 경매 선수 또는 최고 입찰 팀을 확인할 수 없습니다.';
    END IF;

    final_price := r.current_bid;
    SELECT count(*) INTO roster_count
    FROM public.players WHERE room_id = p_room_id AND team_id = t.id;
    IF t.budget < final_price THEN
      RAISE EXCEPTION '최고 입찰 팀의 잔여 예산이 부족하여 자동 낙찰을 중단했습니다.';
    END IF;
    IF roster_count >= r.team_size THEN
      RAISE EXCEPTION '최고 입찰 팀의 정원이 가득 차 자동 낙찰을 중단했습니다.';
    END IF;

    UPDATE public.teams SET budget = budget - final_price WHERE id = t.id;
    UPDATE public.players SET status = 'sold', team_id = t.id, sold_price = final_price WHERE id = p.id;
    INSERT INTO public.auction_history(room_id, player_id, player_name, grade, team_id, team_name, price)
    VALUES (p_room_id, p.id, p.name, p.grade, t.id, t.name, final_price);
    msg := p.name || ' 선수가 ' || t.name || ' 팀에 ' || final_price || 'P로 자동 낙찰되었습니다.';
  ELSIF r.highest_team_id IS NULL
        AND r.auction_started_at <= now() - interval '50 seconds' THEN
    UPDATE public.players SET status = 'passed'
    WHERE id = r.current_player_id AND room_id = p_room_id;
    msg := '50초 동안 입찰이 없어 유찰 처리했습니다.';
  ELSE
    RETURN '아직 경매 시간이 남아 있습니다.';
  END IF;

  SELECT * INTO next_p
  FROM public.players next_player
  WHERE next_player.room_id = p_room_id
    AND next_player.status = 'available'
    AND NOT next_player.is_captain
    AND NOT EXISTS (
      SELECT 1 FROM public.teams c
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
    ) IN ('S','A','B','C','D')
  ORDER BY random()
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    SELECT item INTO selected_game_profile
    FROM jsonb_array_elements(coalesce(next_p.game_profiles, '[]'::jsonb)) AS item
    WHERE item->>'game' = coalesce(r.game, '리그 오브 레전드')
    LIMIT 1;

    selected_grade := selected_game_profile->>'grade';
    IF selected_grade IS NULL OR selected_grade NOT IN ('S','A','B','C','D') THEN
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
    SET status = 'auctioning', grade = selected_grade, start_price = configured_price
    WHERE id = next_p.id;

    UPDATE public.rooms
    SET current_player_id = next_p.id,
        current_bid = NULL,
        highest_team_id = NULL,
        auction_started_at = now(),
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
