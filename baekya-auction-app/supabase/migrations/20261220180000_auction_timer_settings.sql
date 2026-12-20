-- Per-room auction timer settings and auditable change history.
CREATE TABLE IF NOT EXISTS public.auction_timer_settings_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  room_id uuid NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  changed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  before_value jsonb NOT NULL,
  after_value jsonb NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS auction_timer_settings_history_room_changed_idx
  ON public.auction_timer_settings_history (room_id, changed_at DESC);

ALTER TABLE public.auction_timer_settings_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.auction_timer_settings_history FROM anon, authenticated;
REVOKE ALL ON SEQUENCE public.auction_timer_settings_history_id_seq FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_update_auction_timers(
  p_room_id uuid,
  p_first_bid_seconds integer,
  p_rebid_seconds integer
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_room public.rooms%rowtype;
  v_before jsonb;
  v_after jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_room_admin(p_room_id) THEN
    RAISE EXCEPTION '해당 경매방 관리자만 시간을 변경할 수 있습니다.';
  END IF;

  SELECT * INTO v_room
  FROM public.rooms
  WHERE id = p_room_id
  FOR UPDATE;

  IF NOT FOUND OR v_room.room_type <> 'auction' THEN
    RAISE EXCEPTION '선수 경매방을 찾을 수 없습니다.';
  END IF;
  IF v_room.status <> 'setup' THEN
    RAISE EXCEPTION '경매 시작 전 준비 상태에서만 시간을 변경할 수 있습니다.';
  END IF;
  IF p_first_bid_seconds IS NULL OR p_rebid_seconds IS NULL
     OR p_first_bid_seconds NOT BETWEEN 5 AND 300
     OR p_rebid_seconds NOT BETWEEN 5 AND 300 THEN
    RAISE EXCEPTION '경매 시간은 각각 5~300초 사이로 설정해 주세요.';
  END IF;

  v_before := jsonb_build_object(
    'first_bid_seconds', v_room.first_bid_seconds,
    'rebid_seconds', v_room.rebid_seconds
  );
  v_after := jsonb_build_object(
    'first_bid_seconds', p_first_bid_seconds,
    'rebid_seconds', p_rebid_seconds
  );

  IF v_before IS DISTINCT FROM v_after THEN
    UPDATE public.rooms
    SET first_bid_seconds = p_first_bid_seconds,
        rebid_seconds = p_rebid_seconds
    WHERE id = p_room_id;

    INSERT INTO public.auction_timer_settings_history(
      room_id, changed_by, before_value, after_value
    )
    VALUES (p_room_id, auth.uid(), v_before, v_after);
  END IF;

  RETURN '경매 제한 시간을 저장했습니다.';
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_auction_timer_settings_history(p_room_id uuid)
RETURNS TABLE (
  id bigint,
  before_value jsonb,
  after_value jsonb,
  changed_at timestamptz,
  changed_by uuid
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_room_admin(p_room_id) THEN
    RAISE EXCEPTION '해당 경매방 관리자만 변경 이력을 조회할 수 있습니다.';
  END IF;

  RETURN QUERY
  SELECT h.id, h.before_value, h.after_value, h.changed_at, h.changed_by
  FROM public.auction_timer_settings_history h
  WHERE h.room_id = p_room_id
  ORDER BY h.changed_at DESC
  LIMIT 10;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_update_auction_timers(uuid, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_auction_timers(uuid, integer, integer) TO authenticated;
REVOKE ALL ON FUNCTION public.get_auction_timer_settings_history(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_auction_timer_settings_history(uuid) TO authenticated;
