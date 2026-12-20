-- Admin-only atomic score updates for score-based team balancing.
CREATE OR REPLACE FUNCTION public.admin_update_room_player_skill_scores(
  p_room_id uuid,
  p_scores jsonb
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_updated integer := 0;
  v_requested integer := 0;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_room_admin(p_room_id) THEN
    RAISE EXCEPTION '해당 방의 관리자만 선수 점수를 수정할 수 있습니다.';
  END IF;

  IF p_scores IS NULL OR jsonb_typeof(p_scores) <> 'array' THEN
    RAISE EXCEPTION '점수 목록 형식이 올바르지 않습니다.';
  END IF;
  IF jsonb_array_length(p_scores) > 500 THEN
    RAISE EXCEPTION '한 번에 수정할 수 있는 선수는 최대 500명입니다.';
  END IF;

  SELECT count(*)::integer, count(DISTINCT x.player_id)::integer
  INTO v_requested, v_updated
  FROM jsonb_to_recordset(p_scores) AS x(player_id uuid, skill_score integer);

  IF v_requested <> v_updated THEN
    RAISE EXCEPTION '중복된 선수 ID가 포함되어 있습니다.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_scores) AS x(player_id uuid, skill_score integer)
    WHERE x.player_id IS NULL OR x.skill_score IS NULL
       OR x.skill_score < 0 OR x.skill_score > 100
  ) THEN
    RAISE EXCEPTION '선수 점수는 0~100 사이의 정수여야 합니다.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_scores) AS x(player_id uuid, skill_score integer)
    LEFT JOIN public.players p
      ON p.id = x.player_id AND p.room_id = p_room_id
    WHERE p.id IS NULL OR p.status = 'withdrawn'
  ) THEN
    RAISE EXCEPTION '현재 방에 속하지 않거나 참가 제외된 선수가 포함되어 있습니다.';
  END IF;

  UPDATE public.players p
  SET skill_score = x.skill_score
  FROM jsonb_to_recordset(p_scores) AS x(player_id uuid, skill_score integer)
  WHERE p.id = x.player_id
    AND p.room_id = p_room_id
    AND p.status <> 'withdrawn';

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> v_requested THEN
    RAISE EXCEPTION '선수 점수 저장 중 대상 수가 일치하지 않습니다.';
  END IF;

  RETURN v_updated;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_update_room_player_skill_scores(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_room_player_skill_scores(uuid, jsonb) TO authenticated;
