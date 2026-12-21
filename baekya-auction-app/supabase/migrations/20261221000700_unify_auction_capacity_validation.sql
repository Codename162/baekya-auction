-- Consolidate the budget/roster/reserve validation shared by bidding,
-- automatic finalization, and manual award. Existing RPC entry points and
-- user-facing error messages are preserved.

-- Shared rule for all auction award/bid paths. Returns NULL when the
-- team can accept the player, otherwise the same user-facing validation error.
CREATE OR REPLACE FUNCTION public.auction_team_capacity_error(
  p_budget integer,
  p_roster_count integer,
  p_team_size integer,
  p_amount integer
)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path TO 'pg_catalog'
AS $function$
  SELECT CASE
    WHEN p_budget IS NULL OR p_amount IS NULL OR p_budget < p_amount
      THEN '잔여 예산이 부족합니다.'
    WHEN p_team_size IS NULL OR p_roster_count IS NULL OR p_roster_count >= p_team_size
      THEN '팀원 정원이 가득 찼습니다.'
    WHEN p_budget - p_amount < greatest(0, p_team_size - p_roster_count - 1)
      THEN '남은 팀원 자리를 채울 최소 1P씩은 남겨야 합니다.'
    ELSE NULL
  END;
$function$;

REVOKE ALL ON FUNCTION public.auction_team_capacity_error(integer, integer, integer, integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.auction_team_capacity_error(integer, integer, integer, integer)
  TO postgres;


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
  validation_error text;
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
  SELECT count(*)::integer INTO roster_count
  FROM public.players
  WHERE room_id = p_room_id AND team_id = p_team_id;

  validation_error := public.auction_team_capacity_error(
    t.budget, roster_count, r.team_size, next_amount
  );
  IF validation_error IS NOT NULL THEN
    RAISE EXCEPTION '%', validation_error;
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
  SELECT * INTO r FROM public.rooms WHERE id = p_room_id FOR UPDATE;

  IF NOT FOUND OR r.room_type <> 'auction' OR r.status <> 'running'
     OR r.current_player_id IS NULL THEN
    RETURN '경매 대기 중';
  END IF;

  SELECT * INTO p
  FROM public.players
  WHERE id = r.current_player_id AND room_id = p_room_id
  FOR UPDATE;

  IF NOT FOUND OR p.status <> 'auctioning' THEN
    -- 현재 선수 포인터가 잘못된 채로 남으면 크론이 매초 같은 메시지만 반환하며 경매가 멈춘다.
    -- 방의 현재 선수 정보를 비우고 다음 선수(또는 재경매 라운드)로 넘어가 스스로 복구한다.
    UPDATE public.rooms
    SET current_player_id = NULL, current_bid = NULL, highest_team_id = NULL,
        auction_started_at = NULL, last_bid_at = NULL, paused_at = NULL,
        paused_remaining_seconds = NULL
    WHERE id = p_room_id;

    next_message := public.start_next_auction_player(p_room_id, NULL);
    RETURN '현재 경매 선수 상태가 올바르지 않아 방 상태를 복구했습니다. ' || next_message;
  END IF;

  -- 선수 포인터가 정상이어도 시작 시각이 없으면 타임아웃 판단은 하지 않는다.
  IF r.auction_started_at IS NULL THEN
    RETURN '경매 대기 중';
  END IF;

  IF r.highest_team_id IS NOT NULL THEN
    IF r.last_bid_at IS NULL
       OR clock_timestamp() < r.last_bid_at + make_interval(secs => coalesce(r.rebid_seconds, 35)) THEN
      RETURN '아직 경매 시간이 남아 있습니다.';
    END IF;

    -- 이번 경매 시도에서 들어온 입찰만 본다. (재경매 시 이전 라운드 입찰이 섞이지 않게)
    FOR candidate IN
      SELECT b.team_id, b.amount, t2.budget, count(roster.id)::integer AS roster_count
      FROM public.bids b
      JOIN public.teams t2 ON t2.id = b.team_id AND t2.room_id = b.room_id
      LEFT JOIN public.players roster
        ON roster.room_id = b.room_id AND roster.team_id = t2.id
      WHERE b.room_id = p_room_id
        AND b.player_id = r.current_player_id
        AND b.created_at >= r.auction_started_at
      GROUP BY b.id, t2.id
      ORDER BY b.amount DESC, b.created_at DESC, b.id DESC
    LOOP
      IF public.auction_team_capacity_error(
        candidate.budget, candidate.roster_count, r.team_size, candidate.amount
      ) IS NULL THEN
        selected_team_id := candidate.team_id;
        final_price := candidate.amount;
        EXIT;
      END IF;
    END LOOP;

    IF selected_team_id IS NOT NULL THEN
      SELECT * INTO t FROM public.teams
      WHERE id = selected_team_id AND room_id = p_room_id
      FOR UPDATE;

      UPDATE public.teams SET budget = budget - final_price WHERE id = t.id;
      UPDATE public.players
      SET status = 'sold', team_id = t.id, sold_price = final_price
      WHERE id = p.id AND room_id = p_room_id;

      INSERT INTO public.auction_history(room_id, player_id, player_name, grade, team_id, team_name, price)
      VALUES (p_room_id, p.id, p.name, p.grade, t.id, t.name, final_price);

      IF t.id = r.highest_team_id THEN
        msg := p.name || ' 선수가 ' || t.name || ' 팀에 ' || final_price || 'P로 자동 낙찰되었습니다.';
      ELSE
        msg := '최고 입찰 팀의 예산 또는 정원 조건을 충족하지 못해 유효한 이전 입찰로 변경했습니다. '
          || p.name || ' 선수가 ' || t.name || ' 팀에 ' || final_price || 'P로 낙찰되었습니다.';
      END IF;
    ELSE
      UPDATE public.players SET status = 'passed' WHERE id = p.id AND room_id = p_room_id;
      msg := '유효한 입찰이 없어 ' || p.name || ' 선수를 유찰 처리했습니다.';
    END IF;

  ELSIF clock_timestamp() >= r.auction_started_at + make_interval(secs => coalesce(r.first_bid_seconds, 50)) THEN
    UPDATE public.players SET status = 'passed' WHERE id = p.id AND room_id = p_room_id;
    msg := coalesce(r.first_bid_seconds, 50) || '초 동안 입찰이 없어 유찰 처리했습니다.';
  ELSE
    RETURN '아직 경매 시간이 남아 있습니다.';
  END IF;

  UPDATE public.rooms
  SET current_player_id = NULL, current_bid = NULL, highest_team_id = NULL,
      auction_started_at = NULL, last_bid_at = NULL, paused_at = NULL,
      paused_remaining_seconds = NULL
  WHERE id = p_room_id;

  next_message := public.start_next_auction_player(p_room_id, NULL);
  RETURN msg || ' ' || next_message;
END;
$function$;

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
  validation_error text;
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
  SELECT count(*)::integer INTO roster_count
  FROM public.players
  WHERE room_id = p_room_id
    AND team_id = t.id;

  validation_error := public.auction_team_capacity_error(
    t.budget, roster_count, r.team_size, final_price
  );
  IF validation_error IS NOT NULL THEN
    RAISE EXCEPTION '%', validation_error;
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
