create or replace function public.review_room_access_request(
  p_request_id uuid,
  p_status text
) returns text
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $function$
declare
  v_request public.room_access_requests%rowtype;
  v_room public.rooms%rowtype;
  v_profile public.profiles%rowtype;
  v_user auth.users%rowtype;
  v_name text;
  v_grade text := 'B';
  v_price integer := 4;
  v_inserted boolean := false;
begin
  if auth.uid() is null then
    raise exception '로그인이 필요합니다.';
  end if;

  if not exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
  ) then
    raise exception '관리자 권한이 필요합니다.';
  end if;

  if p_status not in ('approved', 'rejected') then
    raise exception '처리 상태가 올바르지 않습니다.';
  end if;

  select * into v_request
  from public.room_access_requests
  where id = p_request_id
  for update;

  if not found then
    raise exception '참여 신청을 찾을 수 없습니다.';
  end if;

  update public.room_access_requests
  set status = p_status,
      reviewed_by = auth.uid(),
      reviewed_at = now()
  where id = p_request_id;

  if p_status = 'approved' then
    select * into v_room
    from public.rooms
    where id = v_request.room_id;

    if not found then
      raise exception '신청한 방을 찾을 수 없습니다.';
    end if;

    if v_room.status <> 'finished' then
      select * into v_profile
      from public.profiles
      where id = v_request.user_id;

      select * into v_user
      from auth.users
      where id = v_request.user_id;

      v_name := coalesce(
        nullif(trim(v_profile.discord_username), ''),
        nullif(trim(v_user.raw_user_meta_data->>'global_name'), ''),
        nullif(trim(v_user.raw_user_meta_data->>'username'), ''),
        nullif(trim(v_user.raw_user_meta_data->>'user_name'), ''),
        nullif(trim(v_user.raw_user_meta_data->>'preferred_username'), ''),
        nullif(trim(v_user.raw_user_meta_data->>'full_name'), ''),
        nullif(trim(v_user.raw_user_meta_data->>'name'), ''),
        nullif(trim(v_user.email), ''),
        'Discord 사용자'
      );

      v_price := greatest(coalesce((v_room.grade_prices->>v_grade)::integer, 4), 1);

      if not exists (
        select 1 from public.teams
        where room_id = v_room.id
          and captain_user_id = v_request.user_id
      ) then
        insert into public.players
          (room_id, name, grade, start_price, status, is_captain, discord_user_id)
        values
          (v_room.id, v_name, v_grade, v_price, 'available', false, v_request.user_id)
        on conflict (room_id, discord_user_id)
          where discord_user_id is not null
          do nothing;
        v_inserted := found;
      end if;
    end if;
  end if;

  return case
    when p_status = 'approved' and v_inserted then '참여 승인 및 선수 등록을 완료했습니다.'
    when p_status = 'approved' then '참여 신청을 승인했습니다. 기존 선수 등록은 유지했습니다.'
    else '신청을 반려했습니다.'
  end;
end;
$function$;

revoke all on function public.review_room_access_request(uuid, text) from public;
grant execute on function public.review_room_access_request(uuid, text) to authenticated;
notify pgrst, 'reload schema';
