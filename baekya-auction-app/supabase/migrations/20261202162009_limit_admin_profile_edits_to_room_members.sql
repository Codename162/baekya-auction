create or replace function public.save_member_game_profiles(
  p_user_id uuid,
  p_room_id uuid,
  p_game_profiles jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_lol jsonb;
  v_favorites text[] := array[]::text[];
  v_updated integer := 0;
begin
  if auth.uid() is null then
    raise exception '로그인이 필요합니다.';
  end if;

  if p_user_id is null or p_room_id is null then
    raise exception '선수 또는 방 정보가 올바르지 않습니다.';
  end if;

  if not public.is_room_admin(p_room_id) then
    raise exception '해당 방의 관리자만 다른 선수의 프로필을 수정할 수 있습니다.';
  end if;

  if p_game_profiles is null or jsonb_typeof(p_game_profiles) <> 'array' then
    raise exception '게임 프로필 형식이 올바르지 않습니다.';
  end if;

  if jsonb_array_length(p_game_profiles) > 20 then
    raise exception '게임 프로필은 최대 20개까지 등록할 수 있습니다.';
  end if;

  if not exists (
    select 1
    from public.players
    where room_id = p_room_id
      and discord_user_id = p_user_id
  ) then
    raise exception '해당 선수는 현재 방에 등록되어 있지 않습니다.';
  end if;

  update public.profiles
  set game_profiles = p_game_profiles
  where id = p_user_id;

  if not found then
    raise exception '해당 사용자의 프로필을 찾을 수 없습니다.';
  end if;

  v_lol := (
    select item
    from jsonb_array_elements(p_game_profiles) item
    where item->>'game' = '리그 오브 레전드'
    limit 1
  );

  if v_lol is not null and jsonb_typeof(v_lol->'favorites') = 'array' then
    select coalesce(array_agg(value), array[]::text[])
    into v_favorites
    from jsonb_array_elements_text(v_lol->'favorites') as value;
  end if;

  update public.players
  set game_profiles = p_game_profiles,
      main_position = coalesce(v_lol->>'position', ''),
      tier = coalesce(v_lol->>'tier', ''),
      favorite_champions = v_favorites
  where room_id = p_room_id
    and discord_user_id = p_user_id;

  get diagnostics v_updated = row_count;

  return jsonb_build_object(
    'success', true,
    'game_count', jsonb_array_length(p_game_profiles),
    'room_profiles_updated', v_updated
  );
end;
$function$;

revoke all on function public.save_member_game_profiles(uuid, uuid, jsonb) from public, anon;
grant execute on function public.save_member_game_profiles(uuid, uuid, jsonb) to authenticated;
