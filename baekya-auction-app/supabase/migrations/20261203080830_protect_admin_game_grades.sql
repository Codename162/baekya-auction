create or replace function public.save_my_game_profiles(p_game_profiles jsonb)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'auth', 'pg_temp'
as $function$
declare
  v_user_id uuid := auth.uid();
  v_user auth.users%rowtype;
  v_name text;
  v_existing_profiles jsonb := '[]'::jsonb;
  v_profiles_to_save jsonb;
  v_is_admin boolean := false;
  v_lol jsonb;
  v_favorites text[] := array[]::text[];
  v_updated integer := 0;
begin
  if v_user_id is null then
    raise exception '디스코드 로그인이 필요합니다.';
  end if;
  if p_game_profiles is null or jsonb_typeof(p_game_profiles) <> 'array' then
    raise exception '게임 프로필 형식이 올바르지 않습니다.';
  end if;
  if jsonb_array_length(p_game_profiles) > 20 then
    raise exception '게임 프로필은 최대 20개까지 등록할 수 있습니다.';
  end if;

  select coalesce(game_profiles, '[]'::jsonb), coalesce(role = 'admin', false)
    into v_existing_profiles, v_is_admin
  from public.profiles where id = v_user_id;

  v_profiles_to_save := p_game_profiles;
  if v_is_admin then
    select coalesce(jsonb_agg(
      case when item->>'grade' in ('S','A','B','C','D') then item else item - 'grade' end
    ), '[]'::jsonb)
    into v_profiles_to_save
    from jsonb_array_elements(p_game_profiles) as incoming(item);
  else
    select coalesce(jsonb_agg(
      case
        when existing.old_item->>'grade' in ('S','A','B','C','D')
          then incoming.item || jsonb_build_object('grade', existing.old_item->'grade')
        else incoming.item - 'grade'
      end
    ), '[]'::jsonb)
    into v_profiles_to_save
    from jsonb_array_elements(p_game_profiles) as incoming(item)
    left join lateral (
      select old_item
      from jsonb_array_elements(v_existing_profiles) as saved(old_item)
      where old_item->>'game' = incoming.item->>'game'
      limit 1
    ) as existing on true;
  end if;

  select * into v_user from auth.users where id = v_user_id;
  v_name := coalesce(
    nullif(trim(v_user.raw_user_meta_data->>'user_name'), ''),
    nullif(trim(v_user.raw_user_meta_data->>'preferred_username'), ''),
    nullif(trim(v_user.raw_user_meta_data->>'full_name'), ''),
    nullif(trim(v_user.raw_user_meta_data->>'name'), ''),
    nullif(trim(v_user.raw_user_meta_data->'custom_claims'->>'global_name'), ''),
    nullif(trim(v_user.email), ''),
    'Discord 사용자'
  );

  insert into public.profiles (id, discord_username, avatar_url, game_profiles)
  values (
    v_user_id,
    v_name,
    coalesce(v_user.raw_user_meta_data->>'avatar_url', v_user.raw_user_meta_data->>'picture'),
    v_profiles_to_save
  )
  on conflict (id) do update set
    discord_username = excluded.discord_username,
    avatar_url = coalesce(excluded.avatar_url, public.profiles.avatar_url),
    game_profiles = excluded.game_profiles;

  v_lol := (
    select item from jsonb_array_elements(v_profiles_to_save) item
    where item->>'game' = '리그 오브 레전드' limit 1
  );
  if v_lol is not null and jsonb_typeof(v_lol->'favorites') = 'array' then
    select coalesce(array_agg(value), array[]::text[])
    into v_favorites
    from jsonb_array_elements_text(v_lol->'favorites') as value;
  end if;

  update public.players
  set game_profiles = v_profiles_to_save,
      main_position = coalesce(v_lol->>'position', ''),
      tier = coalesce(v_lol->>'tier', ''),
      favorite_champions = v_favorites
  where discord_user_id = v_user_id;
  get diagnostics v_updated = row_count;

  return jsonb_build_object(
    'success', true,
    'game_count', jsonb_array_length(v_profiles_to_save),
    'room_profiles_updated', v_updated
  );
end;
$function$;

create or replace function public.save_member_game_profiles(
  p_user_id uuid,
  p_room_id uuid,
  p_game_profiles jsonb
)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_lol jsonb;
  v_existing_profiles jsonb := '[]'::jsonb;
  v_profiles_to_save jsonb;
  v_actor_is_admin boolean := false;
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
    select 1 from public.players
    where room_id = p_room_id and discord_user_id = p_user_id
  ) then
    raise exception '해당 선수는 현재 방에 등록되어 있지 않습니다.';
  end if;

  select coalesce(role = 'admin', false)
    into v_actor_is_admin
  from public.profiles where id = auth.uid();

  select coalesce(game_profiles, '[]'::jsonb)
    into v_existing_profiles
  from public.profiles where id = p_user_id;

  v_profiles_to_save := p_game_profiles;
  if v_actor_is_admin then
    select coalesce(jsonb_agg(
      case when item->>'grade' in ('S','A','B','C','D') then item else item - 'grade' end
    ), '[]'::jsonb)
    into v_profiles_to_save
    from jsonb_array_elements(p_game_profiles) as incoming(item);
  else
    select coalesce(jsonb_agg(
      case
        when existing.old_item->>'grade' in ('S','A','B','C','D')
          then incoming.item || jsonb_build_object('grade', existing.old_item->'grade')
        else incoming.item - 'grade'
      end
    ), '[]'::jsonb)
    into v_profiles_to_save
    from jsonb_array_elements(p_game_profiles) as incoming(item)
    left join lateral (
      select old_item
      from jsonb_array_elements(v_existing_profiles) as saved(old_item)
      where old_item->>'game' = incoming.item->>'game'
      limit 1
    ) as existing on true;
  end if;

  update public.profiles
  set game_profiles = v_profiles_to_save
  where id = p_user_id;

  if not found then
    raise exception '해당 사용자의 프로필을 찾을 수 없습니다.';
  end if;

  v_lol := (
    select item
    from jsonb_array_elements(v_profiles_to_save) item
    where item->>'game' = '리그 오브 레전드'
    limit 1
  );

  if v_lol is not null and jsonb_typeof(v_lol->'favorites') = 'array' then
    select coalesce(array_agg(value), array[]::text[])
    into v_favorites
    from jsonb_array_elements_text(v_lol->'favorites') as value;
  end if;

  update public.players
  set game_profiles = v_profiles_to_save,
      main_position = coalesce(v_lol->>'position', ''),
      tier = coalesce(v_lol->>'tier', ''),
      favorite_champions = v_favorites
  where room_id = p_room_id and discord_user_id = p_user_id;

  get diagnostics v_updated = row_count;

  return jsonb_build_object(
    'success', true,
    'game_count', jsonb_array_length(v_profiles_to_save),
    'room_profiles_updated', v_updated
  );
end;
$function$;
