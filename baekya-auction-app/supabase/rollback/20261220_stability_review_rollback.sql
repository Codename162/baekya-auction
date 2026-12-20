-- ROLLBACK SCRIPT for the stability review migrations.
-- Run only after disabling/removing the app code that calls the new RPCs.
-- Failure and timer history tables are intentionally retained for audit history.

CREATE OR REPLACE FUNCTION public.auto_finalize_auction_system(p_room_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  r public.rooms%rowtype;
  p public.players%rowtype;
  t public.teams%rowtype;
  candidate record;
  final_price integer;
  selected_team_id uuid;
  msg text;
  next_message text;
begin
  select * into r from public.rooms where id = p_room_id for update;

  if not found or r.room_type <> 'auction' or r.status <> 'running'
     or r.current_player_id is null or r.auction_started_at is null then
    return '경매 대기 중';
  end if;

  select * into p
  from public.players
  where id = r.current_player_id and room_id = p_room_id
  for update;

  if not found or p.status <> 'auctioning' then
    return '현재 경매 선수 상태를 확인할 수 없습니다.';
  end if;

  if r.highest_team_id is not null then
    if r.last_bid_at is null
       or clock_timestamp() < r.last_bid_at + make_interval(secs => coalesce(r.rebid_seconds, 35)) then
      return '아직 경매 시간이 남아 있습니다.';
    end if;

    -- Only consider bids from this auction attempt. Older round bids must not
    -- influence the winner if a passed player is revived for another round.
    for candidate in
      select b.team_id, b.amount, t2.budget, count(roster.id)::integer as roster_count
      from public.bids b
      join public.teams t2 on t2.id = b.team_id and t2.room_id = b.room_id
      left join public.players roster
        on roster.room_id = b.room_id and roster.team_id = t2.id
      where b.room_id = p_room_id
        and b.player_id = r.current_player_id
        and b.created_at >= r.auction_started_at
      group by b.id, t2.id
      order by b.amount desc, b.created_at desc, b.id desc
    loop
      if candidate.budget >= candidate.amount
         and candidate.roster_count < r.team_size
         and candidate.budget - candidate.amount >= greatest(0, r.team_size - candidate.roster_count - 1) then
        selected_team_id := candidate.team_id;
        final_price := candidate.amount;
        exit;
      end if;
    end loop;

    if selected_team_id is not null then
      select * into t from public.teams
      where id = selected_team_id and room_id = p_room_id
      for update;

      update public.teams set budget = budget - final_price where id = t.id;
      update public.players
      set status = 'sold', team_id = t.id, sold_price = final_price
      where id = p.id and room_id = p_room_id;

      insert into public.auction_history(room_id, player_id, player_name, grade, team_id, team_name, price)
      values (p_room_id, p.id, p.name, p.grade, t.id, t.name, final_price);

      if t.id = r.highest_team_id then
        msg := p.name || ' 선수가 ' || t.name || ' 팀에 ' || final_price || 'P로 자동 낙찰되었습니다.';
      else
        msg := '최고 입찰 팀의 예산 또는 정원 조건을 충족하지 못해 유효한 이전 입찰로 변경했습니다. '
          || p.name || ' 선수가 ' || t.name || ' 팀에 ' || final_price || 'P로 낙찰되었습니다.';
      end if;
    else
      update public.players set status = 'passed' where id = p.id and room_id = p_room_id;
      msg := '유효한 입찰이 없어 ' || p.name || ' 선수를 유찰 처리했습니다.';
    end if;

  elsif clock_timestamp() >= r.auction_started_at + make_interval(secs => coalesce(r.first_bid_seconds, 50)) then
    update public.players set status = 'passed' where id = p.id and room_id = p_room_id;
    msg := coalesce(r.first_bid_seconds, 50) || '초 동안 입찰이 없어 유찰 처리했습니다.';
  else
    return '아직 경매 시간이 남아 있습니다.';
  end if;

  update public.rooms
  set current_player_id = null, current_bid = null, highest_team_id = null,
      auction_started_at = null, last_bid_at = null, paused_at = null,
      paused_remaining_seconds = null
  where id = p_room_id;

  next_message := public.start_next_auction_player(p_room_id, null);
  return msg || ' ' || next_message;
end;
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


CREATE OR REPLACE FUNCTION public.place_bid(p_room_id uuid, p_team_id uuid, p_expected_amount integer DEFAULT NULL::integer, p_bid_increment integer DEFAULT 1)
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




DROP TABLE IF EXISTS public.auction_grade_definitions;
DROP FUNCTION IF EXISTS public.validate_auction_team_purchase(uuid, uuid, integer);
DROP FUNCTION IF EXISTS public.admin_update_room_player_skill_scores(uuid, jsonb);
DROP FUNCTION IF EXISTS public.get_accessible_game_profiles(uuid[]);
DROP FUNCTION IF EXISTS public.get_room_member_game_profiles(uuid, uuid);
DROP FUNCTION IF EXISTS public.get_auction_worker_health(uuid);
DROP FUNCTION IF EXISTS public.resolve_auction_worker_failure(bigint);
DROP FUNCTION IF EXISTS public.admin_update_auction_timers(uuid, integer, integer);
DROP FUNCTION IF EXISTS public.get_auction_timer_settings_history(uuid);
DROP FUNCTION IF EXISTS public.consume_discord_api_rate_limit(text);

DROP VIEW IF EXISTS public.profile_directory;
DROP POLICY IF EXISTS "profiles self and global admin read" ON public.profiles;
CREATE POLICY "profiles readable by authenticated"
ON public.profiles FOR SELECT TO authenticated USING (true);

GRANT SELECT ON TABLE public.profiles TO authenticated;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_grade_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_grade_check
  CHECK (grade = ANY (ARRAY['S','A','B','C','D']::text[]));

ALTER TABLE public.players
  DROP CONSTRAINT IF EXISTS players_grade_check;
ALTER TABLE public.players
  ADD CONSTRAINT players_grade_check
  CHECK (grade = ANY (ARRAY['S','A','B','C','D','GOD']::text[]));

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
    WHEN (p_grade_prices ->> p_grade) ~ '^[0-9]{1,3}

-- Keep these tables (auction_worker_runs, auction_worker_failures,
-- auction_timer_settings_history) intact so the audit trail is not lost.
 THEN (p_grade_prices ->> p_grade)::integer
    ELSE NULL
  END;
$function$
;

CREATE OR REPLACE FUNCTION public.update_auction_balance_settings(p_room_id uuid, p_team_budgets jsonb, p_grade_prices jsonb)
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
$function$
;

DROP FUNCTION IF EXISTS public.is_supported_auction_grade(text);
DROP FUNCTION IF EXISTS public.auction_grade_keys();
DROP TABLE IF EXISTS public.auction_grade_definitions;

-- Keep these tables (auction_worker_runs, auction_worker_failures,
-- auction_timer_settings_history) intact so the audit trail is not lost.
