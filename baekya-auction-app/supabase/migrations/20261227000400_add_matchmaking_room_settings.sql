-- Allow the room host or a global admin to change the team count after room creation.
-- Only recruiting/closed rooms can be edited; active applications must fit the new capacity.

create or replace function public.update_community_match_room_settings(
  p_room_id uuid,
  p_team_count integer
)
returns text
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_room public.community_match_rooms%rowtype;
  v_active_count integer;
begin
  if auth.uid() is null then
    raise exception '로그인이 필요합니다.';
  end if;

  if p_team_count is null or p_team_count not between 2 and 10 then
    raise exception '팀 수는 2~10팀 사이로 설정해 주세요.';
  end if;

  select * into v_room
  from public.community_match_rooms
  where id = p_room_id
  for update;

  if not found then
    raise exception '내전 방을 찾을 수 없습니다.';
  end if;

  if v_room.host_user_id <> auth.uid()
     and not exists (
       select 1 from public.profiles
       where id = auth.uid() and role = 'admin'
     ) then
    raise exception '방장 또는 운영진만 방 설정을 변경할 수 있습니다.';
  end if;

  if v_room.status not in ('recruiting', 'closed') then
    raise exception '모집 중이거나 모집 마감된 방에서만 팀 수를 변경할 수 있습니다.';
  end if;

  select count(*) into v_active_count
  from public.community_match_members
  where match_room_id = p_room_id
    and status in ('approved', 'pending');

  if v_active_count > v_room.team_size * p_team_count then
    raise exception '현재 참가 확정 및 승인 대기 인원이 새 팀 정원을 초과합니다.';
  end if;

  update public.community_match_rooms
  set team_count = p_team_count,
      updated_at = now()
  where id = p_room_id;

  return format('팀 수를 %s팀으로 변경했습니다. 최대 모집 인원은 %s명입니다.',
    p_team_count, v_room.team_size * p_team_count);
end;
$function$;

grant execute on function public.update_community_match_room_settings(uuid, integer) to authenticated;
