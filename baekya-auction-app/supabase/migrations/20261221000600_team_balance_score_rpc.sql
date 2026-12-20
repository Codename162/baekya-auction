-- Move TeamBalance skill-score writes behind a room-admin RPC.
-- The browser can no longer update players.skill_score directly.
-- Re-running this migration safely replaces the RPC definition.

CREATE OR REPLACE FUNCTION public.update_auction_player_skill_scores(
  p_room_id uuid,
  p_scores jsonb
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  expected_count integer;
  updated_count integer;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_room_admin(p_room_id) THEN
    RAISE EXCEPTION '해당 경매 방의 관리자만 선수 점수를 변경할 수 있습니다.';
  END IF;

  IF p_scores IS NULL OR jsonb_typeof(p_scores) <> 'array' THEN
    RAISE EXCEPTION '선수 점수 데이터 형식이 올바르지 않습니다.';
  END IF;

  expected_count := jsonb_array_length(p_scores);
  IF expected_count < 1 OR expected_count > 500 THEN
    RAISE EXCEPTION '한 번에 변경할 선수 수는 1~500명이어야 합니다.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_scores) AS item(value)
    WHERE jsonb_typeof(item.value) <> 'object'
       OR nullif(item.value->>'player_id', '') IS NULL
       OR CASE
            WHEN coalesce(item.value->>'skill_score', '') ~ '^[0-9]{1,3}
  ) THEN
    RAISE EXCEPTION '선수 ID 또는 점수 값이 올바르지 않습니다. 점수는 0~150 정수여야 합니다.';
  END IF;

  IF (
    SELECT count(DISTINCT item.value->>'player_id')
    FROM jsonb_array_elements(p_scores) AS item(value)
  ) <> expected_count THEN
    RAISE EXCEPTION '같은 선수가 중복으로 포함되어 있습니다.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_scores) AS item(value)
    LEFT JOIN public.players p
      ON p.id = (item.value->>'player_id')::uuid
     AND p.room_id = p_room_id
    WHERE p.id IS NULL OR p.status = 'withdrawn'
  ) THEN
    RAISE EXCEPTION '해당 방에서 점수를 변경할 수 없는 선수가 포함되어 있습니다.';
  END IF;

  UPDATE public.players p
  SET skill_score = (item.value->>'skill_score')::integer
  FROM jsonb_array_elements(p_scores) AS item(value)
  WHERE p.id = (item.value->>'player_id')::uuid
    AND p.room_id = p_room_id
    AND p.status <> 'withdrawn';

  GET DIAGNOSTICS updated_count = ROW_COUNT;
  IF updated_count <> expected_count THEN
    RAISE EXCEPTION '선수 점수 저장 중 대상 인원 수가 일치하지 않습니다.';
  END IF;

  RETURN '선수 ' || updated_count || '명의 점수를 저장했습니다.';
END;
$function$;

REVOKE ALL ON FUNCTION public.update_auction_player_skill_scores(uuid, jsonb)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.update_auction_player_skill_scores(uuid, jsonb)
  TO authenticated;

              THEN (item.value->>'skill_score')::integer NOT BETWEEN 0 AND 150
            ELSE true
          END
  ) THEN
    RAISE EXCEPTION '선수 ID 또는 점수 값이 올바르지 않습니다. 점수는 0~100 정수여야 합니다.';
  END IF;

  IF (
    SELECT count(DISTINCT item.value->>'player_id')
    FROM jsonb_array_elements(p_scores) AS item(value)
  ) <> expected_count THEN
    RAISE EXCEPTION '같은 선수가 중복으로 포함되어 있습니다.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_scores) AS item(value)
    LEFT JOIN public.players p
      ON p.id = (item.value->>'player_id')::uuid
     AND p.room_id = p_room_id
    WHERE p.id IS NULL OR p.status = 'withdrawn'
  ) THEN
    RAISE EXCEPTION '해당 방에서 점수를 변경할 수 없는 선수가 포함되어 있습니다.';
  END IF;

  UPDATE public.players p
  SET skill_score = (item.value->>'skill_score')::integer
  FROM jsonb_array_elements(p_scores) AS item(value)
  WHERE p.id = (item.value->>'player_id')::uuid
    AND p.room_id = p_room_id
    AND p.status <> 'withdrawn';

  GET DIAGNOSTICS updated_count = ROW_COUNT;
  IF updated_count <> expected_count THEN
    RAISE EXCEPTION '선수 점수 저장 중 대상 인원 수가 일치하지 않습니다.';
  END IF;

  RETURN '선수 ' || updated_count || '명의 점수를 저장했습니다.';
END;
$function$;

REVOKE ALL ON FUNCTION public.update_auction_player_skill_scores(uuid, jsonb)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.update_auction_player_skill_scores(uuid, jsonb)
  TO authenticated;
