-- 20261220000200 파일은 첫 번째 함수 끝에 세미콜론이 없어서 그대로 실행하면 문법 오류가 납니다.
-- 이 파일은 같은 함수를 세미콜론을 붙여 다시 정의하고(CREATE OR REPLACE, 여러 번 실행해도 안전),
-- "현재 경매 선수 상태를 확인할 수 없습니다"에서 경매가 영구히 멈추는 문제를 스스로 복구하도록 보강합니다.
-- 기존 마이그레이션 파일은 수정하지 않습니다.

CREATE INDEX IF NOT EXISTS bids_room_player_created_at_idx
  ON public.bids (room_id, player_id, created_at DESC);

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
      IF candidate.budget >= candidate.amount
         AND candidate.roster_count < r.team_size
         AND candidate.budget - candidate.amount >= greatest(0, r.team_size - candidate.roster_count - 1) THEN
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
  IF NOT public.is_room_admin(p_room_id) THEN
    RAISE EXCEPTION '관리자 권한이 필요합니다.';
  END IF;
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
        remaining := greatest(0, ceil(extract(epoch FROM (
          r.last_bid_at + make_interval(secs => active_duration) - clock_timestamp()
        )))::integer);
      ELSIF r.auction_started_at IS NOT NULL THEN
        active_duration := coalesce(r.first_bid_seconds, 50);
        remaining := greatest(0, ceil(extract(epoch FROM (
          r.auction_started_at + make_interval(secs => active_duration) - clock_timestamp()
        )))::integer);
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
            last_bid_at = clock_timestamp() - ((active_duration - remaining) * interval '1 second'),
            paused_at = NULL,
            paused_remaining_seconds = NULL
        WHERE id = p_room_id;
      ELSE
        active_duration := coalesce(r.first_bid_seconds, 50);
        remaining := least(active_duration, remaining);
        UPDATE public.rooms
        SET status = 'running',
            auction_started_at = clock_timestamp() - ((active_duration - remaining) * interval '1 second'),
            paused_at = NULL,
            paused_remaining_seconds = NULL
        WHERE id = p_room_id;
      END IF;
    ELSE
      UPDATE public.rooms
      SET status = 'running', paused_at = NULL, paused_remaining_seconds = NULL
      WHERE id = p_room_id;
    END IF;

  ELSIF p_status IN ('finished', 'setup') THEN
    -- 수동으로 멈춘 현재 선수는 낙찰되지 않았으므로 대기 목록으로 되돌린다.
    IF r.current_player_id IS NOT NULL THEN
      UPDATE public.players
      SET status = 'available'
      WHERE id = r.current_player_id
        AND room_id = p_room_id
        AND status = 'auctioning'
        AND sold_price IS NULL
        AND team_id IS NULL;
    END IF;

    UPDATE public.rooms
    SET status = p_status,
        current_player_id = NULL,
        current_bid = NULL,
        highest_team_id = NULL,
        auction_started_at = NULL,
        last_bid_at = NULL,
        paused_at = NULL,
        paused_remaining_seconds = NULL
    WHERE id = p_room_id;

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
