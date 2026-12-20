-- Enforce the browser fallback restriction at the database boundary as well.
-- The previous migration remains unchanged; this follow-up replaces only the
-- timeout RPC body with an additional room-admin/team-captain authorization check.

CREATE OR REPLACE FUNCTION public.request_auction_timeout_check(p_room_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  r record;
  is_due boolean;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION '먼저 로그인해 주세요.';
  END IF;
  IF NOT public.has_room_part_access(p_room_id) THEN
    RAISE EXCEPTION '이 방에 접근할 권한이 없습니다. 참여 신청 후 관리자 승인을 받아 주세요.';
  END IF;
  IF NOT public.is_room_admin(p_room_id)
     AND NOT EXISTS (
       SELECT 1
       FROM public.teams t
       WHERE t.room_id = p_room_id
         AND t.captain_user_id = auth.uid()
     ) THEN
    RAISE EXCEPTION '관리자 또는 해당 방 팀장만 경매 마감 확인을 요청할 수 있습니다.';
  END IF;

  SELECT status, room_type, current_player_id, auction_started_at, last_bid_at,
         highest_team_id, first_bid_seconds, rebid_seconds
    INTO r
  FROM public.rooms
  WHERE id = p_room_id;

  IF NOT FOUND OR r.room_type <> 'auction' OR r.status <> 'running'
     OR r.current_player_id IS NULL OR r.auction_started_at IS NULL THEN
    RETURN '경매 대기 중';
  END IF;

  IF r.highest_team_id IS NOT NULL THEN
    is_due := r.last_bid_at IS NOT NULL
      AND clock_timestamp() >= r.last_bid_at + make_interval(secs => coalesce(r.rebid_seconds, 35));
  ELSE
    is_due := clock_timestamp() >= r.auction_started_at + make_interval(secs => coalesce(r.first_bid_seconds, 50));
  END IF;

  IF NOT is_due THEN
    RETURN '아직 경매 시간이 남아 있습니다.';
  END IF;

  IF NOT pg_try_advisory_xact_lock(hashtextextended('baekya-auction-finalize:' || p_room_id::text, 0)) THEN
    RETURN '아직 경매 시간이 남아 있습니다. (다른 참가자의 요청이 처리 중입니다.)';
  END IF;

  RETURN public.auto_finalize_auction_system(p_room_id);
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.request_auction_timeout_check(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.request_auction_timeout_check(uuid) TO authenticated;
