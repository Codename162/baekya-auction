-- Prevent self check-in after a match has ended and prevent premature no-show records.
create or replace function public.checkin_community_match(p_room_id uuid)
returns text
language plpgsql
security definer
set search_path to 'public','pg_temp'
as $$
declare
  v_room public.community_match_rooms%rowtype;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  select * into v_room from public.community_match_rooms where id=p_room_id;
  if not found then raise exception '내전 방을 찾을 수 없습니다.'; end if;
  if v_room.status not in ('recruiting','closed','started') then
    raise exception '현재 출석 확인을 할 수 있는 내전이 아닙니다.';
  end if;
  update public.community_match_members
    set attendance_status='checked_in',checked_in_at=coalesce(checked_in_at,now()),
        attendance_note='',updated_at=now()
    where match_room_id=p_room_id and user_id=auth.uid() and status='approved';
  if not found then raise exception '참가 확정된 멤버만 출석할 수 있습니다.'; end if;
  return '출석 확인이 완료되었습니다.';
end $$;
revoke all on function public.checkin_community_match(uuid) from public,anon;
grant execute on function public.checkin_community_match(uuid) to authenticated;

create or replace function public.set_community_match_attendance(p_member_id uuid,p_status text,p_note text default '')
returns text
language plpgsql
security definer
set search_path to 'public','pg_temp'
as $$
declare
  v_member public.community_match_members%rowtype;
  v_room public.community_match_rooms%rowtype;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  if p_status not in ('pending','checked_in','no_show','excused') then raise exception '출석 상태가 올바르지 않습니다.'; end if;
  select * into v_member from public.community_match_members where id=p_member_id for update;
  if not found then raise exception '참가자를 찾을 수 없습니다.'; end if;
  select * into v_room from public.community_match_rooms where id=v_member.match_room_id for update;
  if v_room.host_user_id<>auth.uid() and not exists(select 1 from public.profiles where id=auth.uid() and role='admin')
    then raise exception '방장 또는 운영진만 출석 상태를 변경할 수 있습니다.'; end if;
  if v_member.status<>'approved' then raise exception '참가 확정된 멤버만 출석을 관리할 수 있습니다.'; end if;
  if p_status='no_show' and v_room.status not in ('started','finished') then
    raise exception '내전이 시작된 후에만 불참 기록을 남길 수 있습니다.';
  end if;
  update public.community_match_members set attendance_status=p_status,
    checked_in_at=case when p_status='checked_in' then coalesce(checked_in_at,now()) else null end,
    attendance_note=left(coalesce(p_note,''),200),updated_at=now() where id=p_member_id;
  if p_status='no_show' then
    insert into public.user_notifications(user_id,type,title,message,data)
      values(v_member.user_id,'match_no_show_recorded','내전 불참 기록',left(v_room.title||' 내전에서 불참 기록이 등록되었습니다.',180),
        jsonb_build_object('section','matchmaking','room_id',v_room.id));
  end if;
  return '출석 상태를 변경했습니다.';
end $$;
revoke all on function public.checkin_community_match(uuid) from public,anon;
grant execute on function public.checkin_community_match(uuid) to authenticated;
revoke all on function public.set_community_match_attendance(uuid,text,text) from public,anon;
grant execute on function public.set_community_match_attendance(uuid,text,text) to authenticated;
