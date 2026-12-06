-- Phase 2 DB verification scenarios.
-- Run only after reviewing/applying 20261206180000 on the intended database.
-- All fixtures and function effects are rolled back at the end.
-- Execute as postgres in a SQL editor with permission to create rows in public tables.

BEGIN;

DO $phase2_tests$
DECLARE
  admin_id uuid;
  skip_room_id uuid := gen_random_uuid();
  skip_team_id uuid := gen_random_uuid();
  skip_current_id uuid := gen_random_uuid();
  captain_candidate_id uuid := gen_random_uuid();
  expected_next_id uuid := gen_random_uuid();
  skip_message text;
  actual_current_id uuid;
  actual_grade text;
  actual_price integer;
  actual_status text;

  full_room_id uuid := gen_random_uuid();
  full_team_id uuid := gen_random_uuid();
  full_current_id uuid := gen_random_uuid();
  roster_player_id uuid := gen_random_uuid();
  roster_player_2_id uuid := gen_random_uuid();

  min_room_id uuid := gen_random_uuid();
  min_team_id uuid := gen_random_uuid();
  min_current_id uuid := gen_random_uuid();

  race_room_id uuid := gen_random_uuid();
  race_team_id uuid := gen_random_uuid();
  race_player_id uuid := gen_random_uuid();
  auto_room_id uuid := gen_random_uuid();
  auto_team_id uuid := gen_random_uuid();
  auto_current_id uuid := gen_random_uuid();
  auto_next_id uuid := gen_random_uuid();
  history_count integer;

  bad_price_room_id uuid := gen_random_uuid();
  bad_price_current_id uuid := gen_random_uuid();
  bad_price_candidate_id uuid := gen_random_uuid();
BEGIN
  SELECT id INTO admin_id
  FROM public.profiles
  WHERE role = 'admin'
  ORDER BY created_at
  LIMIT 1;

  IF admin_id IS NULL THEN
    RAISE EXCEPTION '테스트를 실행할 관리자 프로필이 없습니다.';
  END IF;

  PERFORM set_config('request.jwt.claim.sub', admin_id::text, true);

  -- ① + ④: skip uses the shared random selector, applies the selected
  -- game's grade/start price, and excludes a user assigned as room captain.
  INSERT INTO public.rooms (
    id, name, status, budget_per_team, team_size, grade_prices,
    room_type, game, admin_user_id, auction_started_at
  )
  VALUES (
    skip_room_id, 'PHASE2 TEST - SKIP', 'running', 100, 2,
    '{"S":9,"A":11,"B":4,"C":3,"D":1}'::jsonb,
    'auction', '리그 오브 레전드', admin_id, clock_timestamp()
  );

  INSERT INTO public.teams (
    id, room_id, team_number, name, budget, captain_user_id
  )
  VALUES (
    skip_team_id, skip_room_id, 1, '테스트 팀장 제외', 100, admin_id
  );

  INSERT INTO public.players (
    id, room_id, name, grade, start_price, status, game_profiles, discord_user_id
  )
  VALUES
    (skip_current_id, skip_room_id, '스킵 대상', 'B', 4, 'auctioning', '[]'::jsonb, NULL),
    (captain_candidate_id, skip_room_id, '팀장 지정 사용자', 'S', 9, 'available',
      '[{"game":"리그 오브 레전드","grade":"S"}]'::jsonb, admin_id),
    (expected_next_id, skip_room_id, '다음 선수', 'B', 4, 'available',
      '[{"game":"리그 오브 레전드","grade":"A"}]'::jsonb, NULL);

  UPDATE public.rooms
  SET current_player_id = skip_current_id
  WHERE id = skip_room_id;

  skip_message := public.skip_current_auction_player(skip_room_id);

  SELECT current_player_id INTO actual_current_id
  FROM public.rooms
  WHERE id = skip_room_id;

  SELECT grade, start_price, status
  INTO actual_grade, actual_price, actual_status
  FROM public.players
  WHERE id = expected_next_id;

  IF actual_current_id <> expected_next_id
     OR actual_grade <> 'A'
     OR actual_price <> 11
     OR actual_status <> 'auctioning' THEN
    RAISE EXCEPTION
      '① 스킵 후 다음 선수 검증 실패: current=%, grade=%, price=%, status=%, message=%',
      actual_current_id, actual_grade, actual_price, actual_status, skip_message;
  END IF;

  IF (SELECT status FROM public.players WHERE id = captain_candidate_id) <> 'available' THEN
    RAISE EXCEPTION '④ 팀장으로 지정된 사용자가 후보에서 제외되지 않았습니다.';
  END IF;

  -- ②: a team at capacity must not receive a manual award.
  INSERT INTO public.rooms (
    id, name, status, budget_per_team, team_size, room_type,
    game, admin_user_id, current_player_id, current_bid, highest_team_id,
    auction_started_at
  )
  VALUES (
    full_room_id, 'PHASE2 TEST - FULL ROSTER', 'running', 30, 2, 'auction',
    '리그 오브 레전드', admin_id, NULL, NULL, NULL, NULL
  );

  INSERT INTO public.teams (id, room_id, team_number, name, budget)
  VALUES (full_team_id, full_room_id, 1, '정원 초과 팀', 30);

  INSERT INTO public.players (id, room_id, name, grade, start_price, status, team_id)
  VALUES
    (roster_player_id, full_room_id, '기존 선수 1', 'B', 4, 'sold', full_team_id),
    (roster_player_2_id, full_room_id, '기존 선수 2', 'B', 4, 'sold', full_team_id),
    (full_current_id, full_room_id, '낙찰 시도 선수', 'B', 4, 'auctioning', NULL);

  UPDATE public.rooms
  SET current_player_id = full_current_id,
      current_bid = 5,
      highest_team_id = full_team_id,
      auction_started_at = clock_timestamp()
  WHERE id = full_room_id;

  BEGIN
    PERFORM public.award_current_player(full_room_id);
    RAISE EXCEPTION 'TEST_EXPECTED_REJECTION: 정원이 찬 팀의 낙찰이 허용되었습니다.';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'TEST_EXPECTED_REJECTION: 정원이 찬 팀의 낙찰이 허용되었습니다.' THEN
      RAISE;
    END IF;
    IF SQLERRM <> '팀원 정원이 가득 찼습니다.' THEN
      RAISE EXCEPTION '② 예상하지 못한 정원 검증 오류: %', SQLERRM;
    END IF;
  END;

  -- Additional B3 check: enough cash for this player is not enough if it
  -- leaves less than 1P for each unfilled roster slot.
  INSERT INTO public.rooms (
    id, name, status, budget_per_team, team_size, room_type,
    game, admin_user_id, current_player_id, current_bid, highest_team_id,
    auction_started_at
  )
  VALUES (
    min_room_id, 'PHASE2 TEST - MINIMUM RESERVE', 'running', 5, 2, 'auction',
    '리그 오브 레전드', admin_id, NULL, NULL, NULL, NULL
  );

  INSERT INTO public.teams (id, room_id, team_number, name, budget)
  VALUES (min_team_id, min_room_id, 1, '최소 잔여 예산 팀', 5);

  INSERT INTO public.players (id, room_id, name, grade, start_price, status)
  VALUES (min_current_id, min_room_id, '최소 잔여 예산 검증', 'D', 1, 'auctioning');

  UPDATE public.rooms
  SET current_player_id = min_current_id,
      current_bid = 5,
      highest_team_id = min_team_id,
      auction_started_at = clock_timestamp()
  WHERE id = min_room_id;

  BEGIN
    PERFORM public.award_current_player(min_room_id);
    RAISE EXCEPTION 'TEST_EXPECTED_REJECTION: 최소 잔여 예산 위반 낙찰이 허용되었습니다.';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'TEST_EXPECTED_REJECTION: 최소 잔여 예산 위반 낙찰이 허용되었습니다.' THEN
      RAISE;
    END IF;
    IF SQLERRM <> '남은 팀원 자리를 채울 최소 1P씩은 남겨야 합니다.' THEN
      RAISE EXCEPTION 'B3 최소 잔여 예산 검증 오류: %', SQLERRM;
    END IF;
  END;

  -- ③: serialized duplicate invocation. The manual award acquires the room
  -- lock and clears current_player_id; a subsequent cron finalizer must not
  -- create a second history row or charge the team again.
  INSERT INTO public.rooms (
    id, name, status, budget_per_team, team_size, room_type,
    game, admin_user_id, current_player_id, current_bid, highest_team_id,
    auction_started_at, last_bid_at
  )
  VALUES (
    race_room_id, 'PHASE2 TEST - DOUBLE FINALIZE', 'running', 100, 2, 'auction',
    '리그 오브 레전드', admin_id, NULL, NULL, NULL, NULL, NULL
  );

  INSERT INTO public.teams (id, room_id, team_number, name, budget)
  VALUES (race_team_id, race_room_id, 1, '중복 낙찰 방지 팀', 100);

  INSERT INTO public.players (id, room_id, name, grade, start_price, status)
  VALUES (race_player_id, race_room_id, '중복 낙찰 검증 선수', 'B', 4, 'auctioning');

  UPDATE public.rooms
  SET current_player_id = race_player_id,
      current_bid = 5,
      highest_team_id = race_team_id,
      auction_started_at = clock_timestamp() - interval '1 minute',
      last_bid_at = clock_timestamp() - interval '1 minute'
  WHERE id = race_room_id;

  INSERT INTO public.bids (room_id, player_id, team_id, bidder_user_id, amount)
  VALUES (race_room_id, race_player_id, race_team_id, admin_id, 5);

  PERFORM public.award_current_player(race_room_id);
  PERFORM public.auto_finalize_auction_system(race_room_id);

  SELECT count(*) INTO history_count
  FROM public.auction_history
  WHERE room_id = race_room_id
    AND player_id = race_player_id;

  IF history_count <> 1 THEN
    RAISE EXCEPTION '③ 중복 낙찰 방지 실패: 낙찰 기록 수=%', history_count;
  END IF;

  IF (SELECT budget FROM public.teams WHERE id = race_team_id) <> 95 THEN
    RAISE EXCEPTION '③ 팀 예산이 한 번 이상 차감되었습니다.';
  END IF;

  -- B1: the automatic finalizer must use the same selector and apply the
  -- selected game's grade/start price to the next randomly chosen player.
  INSERT INTO public.rooms (
    id, name, status, budget_per_team, team_size, grade_prices,
    room_type, game, admin_user_id, current_player_id, current_bid,
    highest_team_id, auction_started_at, last_bid_at
  )
  VALUES (
    auto_room_id, 'PHASE2 TEST - AUTO ADVANCE', 'running', 100, 2,
    '{"S":9,"A":11,"B":4,"C":3,"D":1}'::jsonb,
    'auction', '리그 오브 레전드', admin_id, NULL, NULL, NULL, NULL, NULL
  );

  INSERT INTO public.teams (id, room_id, team_number, name, budget)
  VALUES (auto_team_id, auto_room_id, 1, '자동 진행 팀', 100);

  INSERT INTO public.players (id, room_id, name, grade, start_price, status, game_profiles)
  VALUES
    (auto_current_id, auto_room_id, '자동 낙찰 대상', 'B', 4, 'auctioning', '[]'::jsonb),
    (auto_next_id, auto_room_id, '자동 다음 선수', 'B', 4, 'available',
      '[{"game":"리그 오브 레전드","grade":"A"}]'::jsonb);

  UPDATE public.rooms
  SET current_player_id = auto_current_id,
      current_bid = 5,
      highest_team_id = auto_team_id,
      auction_started_at = clock_timestamp() - interval '1 minute',
      last_bid_at = clock_timestamp() - interval '1 minute'
  WHERE id = auto_room_id;

  INSERT INTO public.bids (room_id, player_id, team_id, bidder_user_id, amount)
  VALUES (auto_room_id, auto_current_id, auto_team_id, admin_id, 5);

  PERFORM public.auto_finalize_auction_system(auto_room_id);

  IF (SELECT current_player_id FROM public.rooms WHERE id = auto_room_id) <> auto_next_id
     OR (SELECT grade FROM public.players WHERE id = auto_next_id) <> 'A'
     OR (SELECT start_price FROM public.players WHERE id = auto_next_id) <> 11
     OR (SELECT status FROM public.players WHERE id = auto_next_id) <> 'auctioning' THEN
    RAISE EXCEPTION 'B1 자동 낙찰 이후 공통 선수 선정/등급 가격 적용에 실패했습니다.';
  END IF;

  -- B4: a malformed next-player grade price is passed over; it must not
  -- raise from the cron path or leave the same candidate for next second.
  INSERT INTO public.rooms (
    id, name, status, budget_per_team, team_size, grade_prices,
    room_type, game, admin_user_id, current_player_id, auction_started_at
  )
  VALUES (
    bad_price_room_id, 'PHASE2 TEST - BAD START PRICE', 'running', 30, 2,
    '{"S":"not-a-price"}'::jsonb, 'auction', '리그 오브 레전드',
    admin_id, NULL, clock_timestamp()
  );

  INSERT INTO public.players (id, room_id, name, grade, start_price, status)
  VALUES
    (bad_price_current_id, bad_price_room_id, '잘못된 가격 테스트 스킵 대상', 'B', 4, 'auctioning'),
    (bad_price_candidate_id, bad_price_room_id, '시작가 오류 후보', 'S', 8, 'available');

  UPDATE public.rooms
  SET current_player_id = bad_price_current_id
  WHERE id = bad_price_room_id;

  PERFORM public.skip_current_auction_player(bad_price_room_id);

  SELECT status INTO actual_status
  FROM public.players
  WHERE id = bad_price_candidate_id;

  IF actual_status <> 'passed'
     OR (SELECT status FROM public.rooms WHERE id = bad_price_room_id) <> 'finished' THEN
    RAISE EXCEPTION 'B4 잘못된 시작가 후보가 안전하게 건너뛰어지지 않았습니다.';
  END IF;

  RAISE NOTICE 'Phase 2 DB scenarios passed: skip/grade/captain, roster, reserve, duplicate finalize, invalid price.';
END;
$phase2_tests$;

ROLLBACK;

-- True two-session race verification (run separately on a disposable test room):
-- 1) Session A: BEGIN; SELECT id FROM public.rooms WHERE id='<room>' FOR UPDATE;
--    SELECT public.award_current_player('<room>'); keep the transaction open.
-- 2) Session B: SELECT public.auto_finalize_auction_system('<room>');
--    This call must wait for Session A's room lock.
-- 3) Session A: COMMIT.
-- 4) Session B returns without a second award. Confirm one auction_history row
--    and one budget deduction. Do not use an active production auction for this test.
