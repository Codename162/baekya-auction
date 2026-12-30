-- Bot management bridge: expose existing attendance recording to trusted Discord staff.
-- The existing attendance columns and set_community_match_attendance RPC are reused.
CREATE OR REPLACE FUNCTION public.baekya_bot_manage_match(
  p_actor_user_id uuid,
  p_actor_is_bot_staff boolean,
  p_action text,
  p_room_id uuid DEFAULT NULL,
  p_member_id uuid DEFAULT NULL,
  p_payload jsonb DEFAULT '{}'::jsonb
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_room_id uuid := p_room_id;
  v_room_host_id uuid;
  v_auth_user_id uuid := p_actor_user_id;
  v_result text;
  v_is_site_admin boolean := false;
BEGIN
  IF p_actor_user_id IS NULL THEN
    RAISE EXCEPTION 'Discord 계정과 연결된 홈페이지 계정을 찾을 수 없습니다.';
  END IF;

  IF p_action NOT IN (
    'approve','reject','remove','assign_teams','close','cancel','finish',
    'set_team_count','record_round_result','no_show'
  ) THEN
    RAISE EXCEPTION '지원하지 않는 관리 작업입니다.';
  END IF;

  IF p_action IN ('approve','reject','remove','no_show') THEN
    IF p_member_id IS NULL THEN RAISE EXCEPTION '참가자 정보가 필요합니다.'; END IF;
    SELECT match_room_id INTO v_room_id
    FROM public.community_match_members WHERE id = p_member_id;
  END IF;

  IF v_room_id IS NULL THEN RAISE EXCEPTION '내전 방을 찾을 수 없습니다.'; END IF;
  SELECT host_user_id INTO v_room_host_id
  FROM public.community_match_rooms WHERE id = v_room_id;
  IF NOT FOUND THEN RAISE EXCEPTION '내전 방을 찾을 수 없습니다.'; END IF;

  SELECT EXISTS(
    SELECT 1 FROM public.profiles WHERE id = p_actor_user_id AND role = 'admin'
  ) INTO v_is_site_admin;

  IF v_room_host_id <> p_actor_user_id
     AND NOT v_is_site_admin
     AND NOT coalesce(p_actor_is_bot_staff, false) THEN
    RAISE EXCEPTION '이 내전 방을 관리할 권한이 없습니다.';
  END IF;

  IF NOT EXISTS(SELECT 1 FROM auth.users WHERE id = p_actor_user_id) THEN
    RAISE EXCEPTION '연결된 홈페이지 계정을 확인할 수 없습니다.';
  END IF;

  -- Trusted Discord staff may manage rooms using the room host identity for existing RPC checks.
  IF v_room_host_id <> p_actor_user_id AND NOT v_is_site_admin THEN
    v_auth_user_id := v_room_host_id;
  END IF;

  PERFORM set_config('request.jwt.claim.sub', v_auth_user_id::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object('sub', v_auth_user_id::text, 'role', 'authenticated')::text,
    true
  );

  CASE p_action
    WHEN 'approve' THEN
      v_result := public.review_community_match_application(p_member_id, 'approved');
    WHEN 'reject' THEN
      v_result := public.review_community_match_application(p_member_id, 'rejected');
    WHEN 'remove' THEN
      v_result := public.remove_community_match_member(p_member_id);
    WHEN 'assign_teams' THEN
      v_result := public.assign_community_match_teams(v_room_id);
    WHEN 'close' THEN
      v_result := public.close_community_match(v_room_id, 'closed');
    WHEN 'cancel' THEN
      v_result := public.close_community_match(v_room_id, 'cancelled');
    WHEN 'finish' THEN
      v_result := public.finish_community_match(v_room_id);
    WHEN 'set_team_count' THEN
      v_result := public.update_community_match_room_settings(
        v_room_id, (p_payload->>'team_count')::integer
      );
    WHEN 'record_round_result' THEN
      v_result := public.record_community_match_round_result(
        v_room_id,
        (p_payload->>'round_number')::integer,
        p_payload->>'round_label',
        (p_payload->>'played_at')::timestamptz,
        (p_payload->>'team_a_number')::integer,
        (p_payload->>'team_b_number')::integer,
        (p_payload->>'winner_team_number')::integer
      );
    WHEN 'no_show' THEN
      v_result := public.set_community_match_attendance(
        p_member_id, 'no_show', coalesce(p_payload->>'note', '')
      );
  END CASE;

  RETURN v_result;
END;
$function$;
