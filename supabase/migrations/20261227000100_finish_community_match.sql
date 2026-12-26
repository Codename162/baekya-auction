-- Allow a room manager to mark a started community match as finished.
-- Team assignments, participants, match results, and replay records remain intact.

create or replace function public.finish_community_match(p_room_id uuid)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_room public.community_match_rooms%rowtype;
  v_approved_count integer;
  v_assigned_count integer;
begin
  if auth.uid() is null then
    raise exception '로그인이 필요합니다.';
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
    raise exception '방장 또는 운영진만 내전을 종료할 수 있습니다.';
  end if;

  if v_room.status <> 'started' then
    raise exception '팀 배정이 완료된 진행 중인 내전만 종료할 수 있습니다.';
  end if;

  select count(*), count(team_number)
    into v_approved_count, v_assigned_count
  from public.community_match_members
  where match_room_id = p_room_id and status = 'approved';

  if v_approved_count < 2 or v_assigned_count <> v_approved_count then
    raise exception '참가자의 팀 배정 상태를 확인한 뒤 종료해 주세요.';
  end if;

  update public.community_match_rooms
  set status = 'finished', updated_at = now()
  where id = p_room_id;

  return '내전을 종료했습니다. 팀 구성과 경기 기록은 보존됩니다.';
end;
$function$;

revoke all on function public.finish_community_match(uuid) from public, anon;
grant execute on function public.finish_community_match(uuid) to authenticated;

notify pgrst, 'reload schema';
