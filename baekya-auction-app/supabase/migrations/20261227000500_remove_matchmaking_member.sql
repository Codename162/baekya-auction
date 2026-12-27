-- Allow the room host or a global admin to remove a participant from an active matchmaking room.
-- Preserve the membership row as status=left; do not delete account or match history.

create or replace function public.remove_community_match_member(p_member_id uuid)
returns text
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_member public.community_match_members%rowtype;
  v_room public.community_match_rooms%rowtype;
begin
  if auth.uid() is null then
    raise exception '로그인이 필요합니다.';
  end if;

  select * into v_member
  from public.community_match_members
  where id = p_member_id
  for update;

  if not found then
    raise exception '참가자를 찾을 수 없습니다.';
  end if;

  select * into v_room
  from public.community_match_rooms
  where id = v_member.match_room_id
  for update;

  if not found then
    raise exception '내전 방을 찾을 수 없습니다.';
  end if;

  if v_room.host_user_id <> auth.uid()
     and not exists (
       select 1 from public.profiles
       where id = auth.uid() and role = 'admin'
     ) then
    raise exception '방장 또는 운영진만 참가자를 제외할 수 있습니다.';
  end if;

  if v_room.status not in ('recruiting', 'closed', 'started') then
    raise exception '모집 또는 진행 중인 내전에서만 참가자를 제외할 수 있습니다.';
  end if;

  if v_member.user_id = v_room.host_user_id then
    raise exception '방장은 참가자 제외 대상이 아닙니다.';
  end if;

  if v_member.status not in ('pending', 'approved') then
    raise exception '현재 참가 상태인 멤버만 제외할 수 있습니다.';
  end if;

  update public.community_match_members
  set status = 'left',
      team_number = null,
      assigned_position = null,
      updated_at = now()
  where id = p_member_id;

  return '참가자를 내전에서 제외했습니다. 기존 계정과 경기 기록은 보존됩니다.';
end;
$function$;

revoke all on function public.remove_community_match_member(uuid) from public;
grant execute on function public.remove_community_match_member(uuid) to authenticated;
