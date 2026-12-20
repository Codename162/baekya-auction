-- Manual SQL integration test for the stability review migrations.
-- Run only against a disposable database after applying app migrations:
-- psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -v admin_user_id="<existing global admin UUID>" -f supabase/manual-tests/auction_integrity.sql
-- The transaction is rolled back; all fixtures are temporary.

BEGIN;
SELECT set_config('request.jwt.claim.sub', :'admin_user_id', true);

DO $test$
DECLARE
  v_admin_id uuid := current_setting('request.jwt.claim.sub')::uuid;
  v_room uuid;
  v_team1 uuid;
  v_team2 uuid;
  v_player1 uuid;
  v_player2 uuid;
  v_error text;
  v_updated integer;
  v_count integer;
  v_failure_id bigint;
  v_allowed boolean;
  i integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_admin_id AND role = 'admin') THEN
    RAISE EXCEPTION 'admin_user_id must be a global administrator';
  END IF;

  IF has_column_privilege('authenticated','public.profiles','game_profiles','SELECT') THEN
    RAISE EXCEPTION 'game_profiles must not be directly selectable';
  END IF;
  IF NOT has_column_privilege('authenticated','public.profiles','discord_username','SELECT') THEN
    RAISE EXCEPTION 'safe profile directory columns must remain selectable';
  END IF;

  IF public.auction_grade_start_price('{}'::jsonb,'GOD') <> 10
     OR public.auction_grade_start_price('{}'::jsonb,'S') <> 8
     OR public.auction_grade_start_price('{}'::jsonb,'D') <> 1
     OR public.is_supported_auction_grade('GOD') IS NOT TRUE
     OR public.is_supported_auction_grade('X') IS NOT FALSE THEN
    RAISE EXCEPTION 'canonical grade configuration failed';
  END IF;

  INSERT INTO public.rooms(name,status,budget_per_team,team_size,room_type,admin_user_id)
  VALUES ('__auction_integrity_test__','setup',100,5,'auction',v_admin_id)
  RETURNING id INTO v_room;

  INSERT INTO public.teams(room_id,team_number,name,budget)
  VALUES (v_room,1,'__test_team_1__',100) RETURNING id INTO v_team1;
  INSERT INTO public.teams(room_id,team_number,name,budget)
  VALUES (v_room,2,'__test_team_2__',100) RETURNING id INTO v_team2;

  INSERT INTO public.players(room_id,name,grade,start_price,status,team_id,skill_score)
  VALUES (v_room,'__test_player_1__','GOD',10,'sold',v_team1,50) RETURNING id INTO v_player1;
  INSERT INTO public.players(room_id,name,grade,start_price,status,team_id,skill_score)
  VALUES (v_room,'__test_player_2__','D',1,'sold',v_team1,50) RETURNING id INTO v_player2;

  IF public.validate_auction_team_purchase(v_room,v_team1,98) IS NOT NULL THEN
    RAISE EXCEPTION 'valid purchase was rejected';
  END IF;
  v_error := public.validate_auction_team_purchase(v_room,v_team1,99);
  IF v_error IS NULL OR v_error NOT LIKE '%최소 1P%' THEN
    RAISE EXCEPTION 'remaining-seat reserve was not enforced';
  END IF;

  v_updated := public.admin_update_room_player_skill_scores(v_room,jsonb_build_array(
    jsonb_build_object('player_id',v_player1,'skill_score',77),
    jsonb_build_object('player_id',v_player2,'skill_score',88)
  ));
  IF v_updated <> 2 THEN RAISE EXCEPTION 'admin score RPC did not update both players'; END IF;

  PERFORM public.admin_update_auction_timers(v_room,45,30);
  SELECT count(*) INTO v_count FROM public.get_auction_timer_settings_history(v_room);
  IF v_count <> 1 THEN RAISE EXCEPTION 'timer change history was not recorded'; END IF;

  PERFORM public.update_auction_balance_settings(
    v_room,
    jsonb_build_array(
      jsonb_build_object('team_id',v_team1,'budget',100),
      jsonb_build_object('team_id',v_team2,'budget',100)
    ),
    '{"GOD":10,"S":8,"A":6,"B":4,"C":3,"D":1}'::jsonb
  );

  INSERT INTO public.auction_worker_failures(room_id,error_code,error_message)
  VALUES (v_room,'TEST','test failure') RETURNING id INTO v_failure_id;
  IF NOT public.resolve_auction_worker_failure(v_failure_id) THEN
    RAISE EXCEPTION 'worker failure acknowledgement did not resolve';
  END IF;

  FOR i IN 1..6 LOOP
    v_allowed := public.consume_discord_api_rate_limit('discord-notify');
    IF i <= 5 AND NOT v_allowed THEN RAISE EXCEPTION 'rate limit triggered too early'; END IF;
    IF i = 6 AND v_allowed THEN RAISE EXCEPTION 'rate limit did not block request six'; END IF;
  END LOOP;
END;
$test$;

ROLLBACK;
