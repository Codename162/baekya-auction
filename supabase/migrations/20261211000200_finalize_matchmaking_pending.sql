create or replace function public.close_community_match(p_room_id uuid,p_status text)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare v_room public.community_match_rooms%rowtype;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  if p_status not in ('closed','cancelled') then raise exception '잘못된 방 상태입니다.'; end if;
  select * into v_room from public.community_match_rooms where id=p_room_id for update;
  if not found then raise exception '내전 방을 찾을 수 없습니다.'; end if;
  if v_room.host_user_id <> auth.uid()
     and not exists(select 1 from public.profiles where id=auth.uid() and role='admin') then
    raise exception '방장만 모집을 종료하거나 취소할 수 있습니다.';
  end if;
  if v_room.status not in ('recruiting','closed') then raise exception '현재 상태에서는 변경할 수 없습니다.'; end if;
  update public.community_match_rooms set status=p_status,updated_at=now() where id=p_room_id;
  update public.community_match_members
  set status='rejected',updated_at=now()
  where match_room_id=p_room_id and status='pending';
  return case when p_status='closed' then '참가 모집을 종료했습니다. 미처리 신청은 자동 반려했습니다.' else '내전 방을 취소했습니다. 미처리 신청은 자동 반려했습니다.' end;
end;
$function$;

create or replace function public.assign_community_match_teams(p_room_id uuid)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_room public.community_match_rooms%rowtype;
  v_count integer;
  v_pending integer;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  select * into v_room from public.community_match_rooms where id=p_room_id for update;
  if not found then raise exception '내전 방을 찾을 수 없습니다.'; end if;
  if v_room.host_user_id <> auth.uid()
     and not exists(select 1 from public.profiles where id=auth.uid() and role='admin') then
    raise exception '방장만 팀을 배정할 수 있습니다.';
  end if;
  if v_room.status not in ('recruiting','closed') then raise exception '팀을 배정할 수 있는 상태가 아닙니다.'; end if;

  select count(*) into v_pending from public.community_match_members
  where match_room_id=p_room_id and status='pending';
  if v_pending > 0 then
    raise exception '대기 중인 참가 신청을 먼저 승인하거나 반려해 주세요.';
  end if;

  select count(*) into v_count from public.community_match_members
  where match_room_id=p_room_id and status='approved';
  if v_count < 2 then raise exception '팀 배정을 위해 승인된 참가자가 2명 이상 필요합니다.'; end if;

  with randomized as (
    select id, row_number() over(order by random()) as rn
    from public.community_match_members
    where match_room_id=p_room_id and status='approved'
  )
  update public.community_match_members m
  set team_number=((randomized.rn-1) % v_room.team_count)+1,updated_at=now()
  from randomized
  where m.id=randomized.id;

  update public.community_match_rooms set status='started',updated_at=now() where id=p_room_id;
  return '무작위 팀 배정을 완료했습니다.';
end;
$function$;

revoke all on function public.close_community_match(uuid,text) from public, anon;
revoke all on function public.assign_community_match_teams(uuid) from public, anon;
grant execute on function public.close_community_match(uuid,text) to authenticated;
grant execute on function public.assign_community_match_teams(uuid) to authenticated;
notify pgrst, 'reload schema';
