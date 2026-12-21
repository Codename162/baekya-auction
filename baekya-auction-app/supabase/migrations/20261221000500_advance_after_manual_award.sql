-- Manual award must advance the room through the same next-player path as
-- automatic finalization. The existing award validation and budget mutations
-- are preserved; only the post-award transition is added.
-- Re-running this migration safely replaces the function definition.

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
  next_message text;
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

  next_message := public.start_next_auction_player(p_room_id, NULL);
  RETURN p.name || ' 선수가 ' || t.name || ' 팀에 ' || final_price || 'P로 낙찰되었습니다. '
    || coalesce(next_message, '');
END;
$function$;
