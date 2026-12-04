create or replace function public.register_discord_player(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'auth', 'pg_temp'
as $function$
declare
  v_user_id uuid := auth.uid();
  v_user auth.users%rowtype;
  v_room public.rooms%rowtype;
  v_player public.players%rowtype;
  v_name text;
  v_grade text := 'B';
  v_price integer;
  v_game_profiles jsonb := '[]'::jsonb;
  v_game_profile jsonb;
  v_lol jsonb;
  v_favorites text[] := array[]::text[];
begin
  if not public.has_room_part_access(p_room_id) then
    raise exception '이 방에 접근할 권한이 없습니다. 참여 신청 후 관리자 승인을 받아 주세요.';
  end if;
  if v_user_id is null then
    raise exception '디스코드 로그인이 필요합니다.';
  end if;

  select * into v_user from auth.users where id = v_user_id;
  if not found then raise exception '로그인 계정을 확인할 수 없습니다.'; end if;

  select * into v_room from public.rooms where id = p_room_id;
  if not found or v_room.status = 'finished' then
    raise exception '등록할 수 있는 경매방이 없습니다.';
  end if;
  if v_room.room_type <> 'auction' then
    raise exception '선수 경매방에서만 선수 등록을 할 수 있습니다.';
  end if;

  v_name := coalesce(
    nullif(trim(v_user.raw_user_meta_data->>'user_name'), ''),
    nullif(trim(v_user.raw_user_meta_data->>'preferred_username'), ''),
    nullif(trim(v_user.raw_user_meta_data->>'full_name'), ''),
    nullif(trim(v_user.raw_user_meta_data->>'name'), ''),
    nullif(trim(v_user.raw_user_meta_data->'custom_claims'->>'global_name'), ''),
    nullif(trim(v_user.email), ''),
    'Discord 사용자'
  );

  insert into public.profiles (id, discord_username, avatar_url)
  values (v_user_id, v_name, coalesce(v_user.raw_user_meta_data->>'avatar_url', v_user.raw_user_meta_data->>'picture'))
  on conflict (id) do update set
    discord_username = excluded.discord_username,
    avatar_url = coalesce(excluded.avatar_url, public.profiles.avatar_url);

  select coalesce(game_profiles, '[]'::jsonb) into v_game_profiles
  from public.profiles where id = v_user_id;

  select item into v_game_profile
  from jsonb_array_elements(v_game_profiles) item
  where item->>'game' = v_room.game
  limit 1;

  if coalesce(v_game_profile->>'grade', '') in ('S','A','B','C','D') then
    v_grade := v_game_profile->>'grade';
  end if;

  v_price := coalesce(
    (v_room.grade_prices->>v_grade)::integer,
    case v_grade when 'S' then 8 when 'A' then 6 when 'B' then 4 when 'C' then 3 when 'D' then 1 else 4 end
  );

  v_lol := (
    select item from jsonb_array_elements(v_game_profiles) item
    where item->>'game' = '리그 오브 레전드' limit 1
  );
  if v_game_profile is not null and jsonb_typeof(v_game_profile->'favorites') = 'array' then
    select coalesce(array_agg(value), array[]::text[]) into v_favorites
    from jsonb_array_elements_text(v_game_profile->'favorites') as value;
  elsif v_lol is not null and jsonb_typeof(v_lol->'favorites') = 'array' then
    select coalesce(array_agg(value), array[]::text[]) into v_favorites
    from jsonb_array_elements_text(v_lol->'favorites') as value;
  end if;

  if exists (select 1 from public.teams where room_id = p_room_id and captain_user_id = v_user_id) then
    return jsonb_build_object('status', 'captain', 'message', '이미 팀장으로 등록되어 있습니다.');
  end if;

  select * into v_player from public.players
  where room_id = p_room_id and discord_user_id = v_user_id limit 1;

  if found then
    update public.players
    set game_profiles = v_game_profiles,
        grade = case when status = 'available' and team_id is null then v_grade else grade end,
        start_price = case when status = 'available' and team_id is null then greatest(v_price, 1) else start_price end,
        main_position = coalesce(v_game_profile->>'position', v_lol->>'position', ''),
        tier = coalesce(v_game_profile->>'tier', v_lol->>'tier', ''),
        favorite_champions = v_favorites
    where id = v_player.id;
    return jsonb_build_object('status', 'existing', 'player_id', v_player.id, 'name', v_player.name);
  end if;

  insert into public.players (
    room_id, name, grade, start_price, status, is_captain, discord_user_id,
    game_profiles, main_position, tier, favorite_champions
  ) values (
    p_room_id, v_name, v_grade, greatest(v_price, 1), 'available', false, v_user_id,
    v_game_profiles,
    coalesce(v_game_profile->>'position', v_lol->>'position', ''),
    coalesce(v_game_profile->>'tier', v_lol->>'tier', ''),
    v_favorites
  ) returning * into v_player;

  return jsonb_build_object('status', 'registered', 'player_id', v_player.id, 'name', v_player.name);
end;
$function$;
