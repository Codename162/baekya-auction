-- Compact read RPCs for the auction UI.
-- These functions are SECURITY INVOKER so table RLS remains in force.
-- Re-running this migration is safe; no existing tables or rows are modified.

CREATE OR REPLACE FUNCTION public.get_auction_room_snapshot(p_room_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_room public.rooms%rowtype;
  v_players jsonb;
  v_profiles jsonb;
  v_stats jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION '먼저 로그인해 주세요.';
  END IF;
  IF NOT public.has_room_part_access(p_room_id) THEN
    RAISE EXCEPTION '이 방에 접근할 권한이 없습니다.';
  END IF;

  SELECT * INTO v_room FROM public.rooms WHERE id = p_room_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION '경매 방을 찾을 수 없습니다.';
  END IF;

  SELECT coalesce(jsonb_agg(
    (to_jsonb(p) - 'game_profiles') || jsonb_build_object(
      'game_profiles',
      coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'game', gp.item->>'game',
          'grade', gp.item->>'grade',
          'position', gp.item->>'position',
          'riotId', gp.item->>'riotId',
          'tier', gp.item->>'tier',
          'favorites', gp.item->'favorites',
          'notes', gp.item->>'notes'
        ))
        FROM jsonb_array_elements(coalesce(p.game_profiles, '[]'::jsonb)) AS gp(item)
        WHERE gp.item->>'game' = coalesce(v_room.game, gp.item->>'game')
      ), '[]'::jsonb)
    )
    ORDER BY p.created_at
  ), '[]'::jsonb)
  INTO v_players
  FROM public.players p
  WHERE p.room_id = p_room_id;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', pr.id,
    'discord_username', pr.discord_username,
    'avatar_url', pr.avatar_url,
    'role', pr.role,
    'created_at', pr.created_at
  )), '[]'::jsonb)
  INTO v_profiles
  FROM public.profiles pr
  WHERE pr.id IN (
    SELECT DISTINCT p.discord_user_id
    FROM public.players p
    WHERE p.room_id = p_room_id AND p.discord_user_id IS NOT NULL
  );

  SELECT jsonb_build_object(
    'total_sold', count(*),
    'average_price', coalesce(round(avg(h.price), 1), 0),
    'highest_price', coalesce(max(h.price), 0),
    'highest_player', (array_agg(h.player_name ORDER BY h.price DESC, h.created_at DESC))[1],
    'total_spent', coalesce(sum(h.price), 0)
  )
  INTO v_stats
  FROM public.auction_history h
  WHERE h.room_id = p_room_id;

  RETURN jsonb_build_object(
    'room', to_jsonb(v_room),
    'teams', coalesce((
      SELECT jsonb_agg(to_jsonb(t) ORDER BY t.team_number)
      FROM public.teams t WHERE t.room_id = p_room_id
    ), '[]'::jsonb),
    'players', v_players,
    'bids', coalesce((
      SELECT jsonb_agg(to_jsonb(b) ORDER BY b.created_at DESC)
      FROM (
        SELECT * FROM public.bids
        WHERE room_id = p_room_id
        ORDER BY created_at DESC
        LIMIT 30
      ) b
    ), '[]'::jsonb),
    'bid_count', (SELECT count(*) FROM public.bids WHERE room_id = p_room_id),
    'history', coalesce((
      SELECT jsonb_agg(to_jsonb(h) ORDER BY h.created_at DESC)
      FROM (
        SELECT * FROM public.auction_history
        WHERE room_id = p_room_id
        ORDER BY created_at DESC
        LIMIT 30
      ) h
    ), '[]'::jsonb),
    'profiles', v_profiles,
    'stats', v_stats,
    'server_time', clock_timestamp()
  );
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.get_auction_room_snapshot(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_auction_room_snapshot(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_auction_global_overview()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION '먼저 로그인해 주세요.';
  END IF;

  RETURN jsonb_build_object(
    'players', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', p.id,
        'room_id', p.room_id,
        'discord_user_id', p.discord_user_id,
        'name', p.name,
        'is_captain', p.is_captain,
        'status', p.status,
        'has_game_profile', coalesce(
          r.game IS NULL OR p.game_profiles @> jsonb_build_array(jsonb_build_object('game', r.game)),
          false
        )
      ))
      FROM public.players p
      JOIN public.rooms r ON r.id = p.room_id
    ), '[]'::jsonb),
    'teams', coalesce((
      SELECT jsonb_agg(jsonb_build_object('room_id', t.room_id, 'captain_user_id', t.captain_user_id))
      FROM public.teams t
    ), '[]'::jsonb),
    'requests', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'room_id', a.room_id, 'user_id', a.user_id, 'status', a.status, 'created_at', a.created_at
      ))
      FROM public.room_access_requests a
    ), '[]'::jsonb)
  );
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.get_auction_global_overview() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_auction_global_overview() TO authenticated;

-- Add only indexes whose equivalent column order is not already present.
DO $indexes$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_index i
    WHERE i.indrelid = 'public.players'::regclass
      AND pg_get_indexdef(i.indexrelid) ILIKE '%(room_id, status)%'
  ) THEN
    CREATE INDEX IF NOT EXISTS players_room_status_perf_idx ON public.players (room_id, status);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_index i
    WHERE i.indrelid = 'public.players'::regclass
      AND pg_get_indexdef(i.indexrelid) ILIKE '%(discord_user_id)%'
  ) THEN
    CREATE INDEX IF NOT EXISTS players_discord_user_id_perf_idx ON public.players (discord_user_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_index i
    WHERE i.indrelid = 'public.bids'::regclass
      AND pg_get_indexdef(i.indexrelid) ILIKE '%(room_id, created_at%'
  ) THEN
    CREATE INDEX IF NOT EXISTS bids_room_created_at_perf_idx ON public.bids (room_id, created_at DESC);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_index i
    WHERE i.indrelid = 'public.auction_history'::regclass
      AND pg_get_indexdef(i.indexrelid) ILIKE '%(room_id, created_at%'
  ) THEN
    CREATE INDEX IF NOT EXISTS auction_history_room_created_at_perf_idx ON public.auction_history (room_id, created_at DESC);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_index i
    WHERE i.indrelid = 'public.room_access_requests'::regclass
      AND pg_get_indexdef(i.indexrelid) ILIKE '%(room_id, user_id, status)%'
  ) THEN
    CREATE INDEX IF NOT EXISTS room_access_requests_room_user_status_perf_idx
      ON public.room_access_requests (room_id, user_id, status);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_index i
    WHERE i.indrelid = 'public.teams'::regclass
      AND pg_get_indexdef(i.indexrelid) ILIKE '%(room_id, team_number)%'
  ) THEN
    CREATE INDEX IF NOT EXISTS teams_room_team_number_perf_idx ON public.teams (room_id, team_number);
  END IF;
END;
$indexes$;
