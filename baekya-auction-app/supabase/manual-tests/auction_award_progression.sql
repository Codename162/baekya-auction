-- Manual SQL integration test for automatic and manual award progression.
-- Run after app migrations on a disposable DB:
-- psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -v admin_user_id="<existing global admin UUID>" -f supabase/manual-tests/auction_award_progression.sql

BEGIN;
SELECT set_config('request.jwt.claim.sub', :'admin_user_id', true);

DO $test$
DECLARE
  v_admin_id uuid := current_setting('request.jwt.claim.sub')::uuid;
  v_room_manual uuid;
  v_room_auto uuid;
  v_team_manual uuid;
  v_team_auto uuid;
  v_manual_current uuid;
  v_manual_next uuid;
  v_auto_current uuid;
  v_auto_next uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_admin_id AND role = 'admin') THEN
    RAISE EXCEPTION 'admin_user_id must be a global administrator';
  END IF;

  INSERT INTO public.rooms(name,status,budget_per_team,team_size,room_type,admin_user_id)
  VALUES ('__manual_award_test__','running',100,5,'auction',v_admin_id)
  RETURNING id INTO v_room_manual;
  INSERT INTO public.teams(room_id,team_number,name,budget)
  VALUES (v_room_manual,1,'__manual_team__',100) RETURNING id INTO v_team_manual;
  INSERT INTO public.players(room_id,name,grade,start_price,status)
  VALUES (v_room_manual,'__manual_current__','D',1,'auctioning') RETURNING id INTO v_manual_current;
  INSERT INTO public.players(room_id,name,grade,start_price,status)
  VALUES (v_room_manual,'__manual_next__','D',1,'available') RETURNING id INTO v_manual_next;
  UPDATE public.rooms
  SET current_player_id=v_manual_current,current_bid=1,highest_team_id=v_team_manual,
      auction_started_at=clock_timestamp(),last_bid_at=clock_timestamp()
  WHERE id=v_room_manual;
  INSERT INTO public.bids(room_id,player_id,team_id,bidder_user_id,amount)
  VALUES (v_room_manual,v_manual_current,v_team_manual,v_admin_id,1);

  PERFORM public.award_current_player(v_room_manual);
  IF (SELECT current_player_id FROM public.rooms WHERE id=v_room_manual) <> v_manual_next THEN
    RAISE EXCEPTION 'manual award did not start the next player';
  END IF;
  IF (SELECT status FROM public.players WHERE id=v_manual_current) <> 'sold' THEN
    RAISE EXCEPTION 'manual award did not mark current player sold';
  END IF;

  INSERT INTO public.rooms(name,status,budget_per_team,team_size,room_type,admin_user_id)
  VALUES ('__automatic_award_test__','running',100,5,'auction',v_admin_id)
  RETURNING id INTO v_room_auto;
  INSERT INTO public.teams(room_id,team_number,name,budget)
  VALUES (v_room_auto,1,'__automatic_team__',100) RETURNING id INTO v_team_auto;
  INSERT INTO public.players(room_id,name,grade,start_price,status)
  VALUES (v_room_auto,'__automatic_current__','D',1,'auctioning') RETURNING id INTO v_auto_current;
  INSERT INTO public.players(room_id,name,grade,start_price,status)
  VALUES (v_room_auto,'__automatic_next__','D',1,'available') RETURNING id INTO v_auto_next;
  UPDATE public.rooms
  SET current_player_id=v_auto_current,current_bid=1,highest_team_id=v_team_auto,
      auction_started_at=clock_timestamp()-interval '40 seconds',
      last_bid_at=clock_timestamp()-interval '40 seconds'
  WHERE id=v_room_auto;
  INSERT INTO public.bids(room_id,player_id,team_id,bidder_user_id,amount)
  VALUES (v_room_auto,v_auto_current,v_team_auto,v_admin_id,1);

  PERFORM public.auto_finalize_auction_system(v_room_auto);
  IF (SELECT current_player_id FROM public.rooms WHERE id=v_room_auto) <> v_auto_next THEN
    RAISE EXCEPTION 'automatic award did not start the next player';
  END IF;
  IF (SELECT status FROM public.players WHERE id=v_auto_current) <> 'sold' THEN
    RAISE EXCEPTION 'automatic award did not mark current player sold';
  END IF;
END;
$test$;

ROLLBACK;
