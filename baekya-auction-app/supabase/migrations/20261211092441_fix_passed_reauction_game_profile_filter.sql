-- Repository copy for the production migration recorded as 20261211092441.
-- The later 20261211092600 migration remains idempotent and is kept unchanged.
-- Keep the explicit bulk reauction guard consistent with the participant panel
-- and the server-side next-player selector.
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
      AND public.auction_player_matches_room_game(available_player.game_profiles, r.game)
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

-- The server-time RPC only reads clock_timestamp(); pin its search_path so the
-- auction timer has no mutable-search_path advisor warning.
ALTER FUNCTION public.get_auction_server_time()
  SET search_path TO 'public', 'pg_temp';
