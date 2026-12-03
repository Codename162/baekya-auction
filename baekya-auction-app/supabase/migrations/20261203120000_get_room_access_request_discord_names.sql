create or replace function public.get_room_access_request_profiles(p_user_ids uuid[])
returns table(id uuid, discord_username text, avatar_url text)
language plpgsql
security definer
set search_path to 'public', 'auth', 'pg_temp'
as $function$
declare
  v_is_admin boolean := false;
begin
  if auth.uid() is null then
    raise exception '로그인이 필요합니다.';
  end if;

  select coalesce(role = 'admin', false)
    into v_is_admin
  from public.profiles
  where id = auth.uid();

  if not coalesce(v_is_admin, false) then
    raise exception '관리자만 신청자 정보를 확인할 수 있습니다.';
  end if;

  if coalesce(array_length(p_user_ids, 1), 0) > 200 then
    raise exception '한 번에 조회할 수 있는 신청자가 너무 많습니다.';
  end if;

  return query
  select
    u.id,
    coalesce(
      nullif(btrim(u.raw_user_meta_data->>'global_name'), ''),
      nullif(btrim(u.raw_user_meta_data->>'username'), ''),
      nullif(btrim(u.raw_user_meta_data->>'user_name'), ''),
      nullif(btrim(u.raw_user_meta_data->>'preferred_username'), ''),
      nullif(btrim(u.raw_user_meta_data->>'full_name'), ''),
      nullif(btrim(u.raw_user_meta_data->>'name'), ''),
      nullif(btrim(u.raw_user_meta_data->'custom_claims'->>'global_name'), ''),
      'Discord 사용자'
    ) as discord_username,
    coalesce(
      nullif(u.raw_user_meta_data->>'avatar_url', ''),
      nullif(u.raw_user_meta_data->>'picture', '')
    ) as avatar_url
  from auth.users u
  where u.id = any(coalesce(p_user_ids, array[]::uuid[]));
end;
$function$;

revoke all on function public.get_room_access_request_profiles(uuid[]) from public;
grant execute on function public.get_room_access_request_profiles(uuid[]) to authenticated;