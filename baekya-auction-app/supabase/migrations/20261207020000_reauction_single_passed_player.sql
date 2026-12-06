-- Allow an administrator to return one specific passed player to the auction.
-- Existing auction history and team budgets are intentionally left untouched.
CREATE OR REPLACE FUNCTION public.reauction_passed_player(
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
  candidate public.players%rowtype;
  selected_grade text;
  configured_price integer;
  result_message text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_room_admin(p_room_id) THEN
    RAISE EXCEPTION '관리자 권한이 필요합니다.';
  END IF;

  SELECT * INTO r
  FROM public.rooms
  WHERE id = p_room_id
  FOR UPDATE;

  IF NOT FOUND OR r.room_type <> 'auction' THEN
    RAISE EXCEPTION '선수 경매방을 찾을 수 없습니다.';
  END IF;
  IF r.status <> 'running' THEN
    RAISE EXCEPTION '경매 진행 중에만 유찰 선수 재경매를 시작할 수 있습니다.';
  END IF;
  IF r.current_player_id IS NOT NULL THEN
    RAISE EXCEPTION '현재 진행 중인 선수의 낙찰 또는 유찰을 먼저 처리해 주세요.';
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
    RAISE EXCEPTION '모든 팀 정원이 가득 차 재경매할 수 없습니다.';
  END IF;

  SELECT * INTO candidate
  FROM public.players
  WHERE id = p_player_id
    AND room_id = p_room_id
  FOR UPDATE;

  IF NOT FOUND
     OR candidate.status <> 'passed'
     OR candidate.is_captain
     OR EXISTS (
       SELECT 1
       FROM public.teams captain_team
       WHERE captain_team.room_id = p_room_id
         AND captain_team.captain_user_id = candidate.discord_user_id
     ) THEN
    RAISE EXCEPTION '재경매 대상으로 선택할 수 없는 유찰 선수입니다.';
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
  SET status = 'available'
  WHERE id = candidate.id
    AND room_id = p_room_id
    AND status = 'passed';

  IF NOT FOUND THEN
    RAISE EXCEPTION '선수 상태가 변경되어 재경매를 시작하지 못했습니다. 새로고침 후 다시 시도해 주세요.';
  END IF;

  UPDATE public.rooms
  SET auction_round = auction_round + 1,
      round_started_at = clock_timestamp()
  WHERE id = p_room_id;

  result_message := public.start_next_auction_player(p_room_id, candidate.id);
  RETURN '유찰 선수 ' || candidate.name || ' 재경매를 시작합니다. ' || result_message;
END;
$function$;

ALTER FUNCTION public.reauction_passed_player(uuid, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.reauction_passed_player(uuid, uuid)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.reauction_passed_player(uuid, uuid) TO authenticated;
