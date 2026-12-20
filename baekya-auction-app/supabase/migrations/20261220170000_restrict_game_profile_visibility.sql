-- Restrict Riot/game profile JSON to the owner, global admins, and members
-- who share an approved room. Public profile-directory fields remain readable.
CREATE OR REPLACE FUNCTION public.get_accessible_game_profiles(p_user_ids uuid[] DEFAULT NULL)
RETURNS TABLE (
  id uuid,
  discord_username text,
  avatar_url text,
  game_profiles jsonb
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'auth', 'pg_temp'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_is_global_admin boolean := false;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION '로그인이 필요합니다.';
  END IF;

  IF p_user_ids IS NOT NULL AND cardinality(p_user_ids) > 500 THEN
    RAISE EXCEPTION '한 번에 조회할 수 있는 프로필은 최대 500개입니다.';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE profiles.id = v_user_id AND profiles.role = 'admin'
  ) INTO v_is_global_admin;

  RETURN QUERY
  SELECT p.id, p.discord_username, p.avatar_url, p.game_profiles
  FROM public.profiles p
  WHERE (p_user_ids IS NULL OR p.id = ANY(p_user_ids))
    AND (
      p.id = v_user_id
      OR v_is_global_admin
      OR EXISTS (
        SELECT 1
        FROM public.players room_player
        WHERE room_player.discord_user_id = p.id
          AND public.has_room_part_access(room_player.room_id)
      )
    )
  ORDER BY p.discord_username NULLS LAST, p.id;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_accessible_game_profiles(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_accessible_game_profiles(uuid[]) TO authenticated;

-- Column-level SELECT prevents game_profiles from being read through
-- direct PostgREST table queries, while preserving the public profile directory.
REVOKE SELECT ON TABLE public.profiles FROM authenticated;
GRANT SELECT (
  id, discord_username, avatar_url, role, created_at, points, grade
) ON TABLE public.profiles TO authenticated;


-- The base table is no longer a public profile directory. Restrict direct
-- row access (including Realtime subscriptions) to self and global admins.
DROP POLICY IF EXISTS "profiles readable by authenticated" ON public.profiles;
CREATE POLICY "profiles self and global admin read"
ON public.profiles
FOR SELECT
TO authenticated
USING (
  id = auth.uid()
  OR role = 'admin'
);

-- Safe public directory view deliberately excludes game_profiles.
CREATE OR REPLACE VIEW public.profile_directory
WITH (security_barrier = true)
AS
SELECT id, discord_username, avatar_url, role, created_at, points, grade
FROM public.profiles;

GRANT SELECT ON public.profile_directory TO authenticated;


CREATE OR REPLACE FUNCTION public.get_room_member_game_profiles(
  p_room_id uuid,
  p_user_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_profiles jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_room_admin(p_room_id) THEN
    RAISE EXCEPTION '해당 경매방 관리자만 멤버 게임 프로필을 조회할 수 있습니다.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.players
    WHERE room_id = p_room_id AND discord_user_id = p_user_id
  ) AND NOT EXISTS (
    SELECT 1 FROM public.room_access_requests
    WHERE room_id = p_room_id AND user_id = p_user_id AND status = 'approved'
  ) THEN
    RAISE EXCEPTION '해당 방의 참가자 또는 승인된 신청자만 조회할 수 있습니다.';
  END IF;

  SELECT p.game_profiles INTO v_profiles
  FROM public.profiles p
  WHERE p.id = p_user_id;

  IF NOT FOUND THEN
    RETURN '[]'::jsonb;
  END IF;
  RETURN coalesce(v_profiles, '[]'::jsonb);
END;
$function$;

REVOKE ALL ON FUNCTION public.get_room_member_game_profiles(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_room_member_game_profiles(uuid, uuid) TO authenticated;
