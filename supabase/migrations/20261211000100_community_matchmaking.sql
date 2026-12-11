create table if not exists public.community_match_rooms (
  id uuid primary key default gen_random_uuid(),
  host_user_id uuid not null references auth.users(id) on delete cascade,
  game text not null check (game in ('리그 오브 레전드','발로란트','오버워치 2','에이펙스 레전드','배틀그라운드','이터널 리턴','기타')),
  title text not null check (char_length(trim(title)) between 2 and 60),
  description text not null default '' check (char_length(description) <= 500),
  scheduled_at timestamptz not null,
  team_size integer not null check (team_size between 2 and 10),
  team_count integer not null check (team_count between 2 and 5),
  status text not null default 'recruiting' check (status in ('recruiting','closed','started','cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.community_match_members (
  id uuid primary key default gen_random_uuid(),
  match_room_id uuid not null references public.community_match_rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  member_role text not null default 'member' check (member_role in ('host','member')),
  status text not null default 'pending' check (status in ('pending','approved','rejected','left')),
  team_number integer,
  joined_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (match_room_id, user_id),
  check (team_number is null or team_number between 1 and 5)
);

create index if not exists community_match_rooms_status_schedule_idx
  on public.community_match_rooms(status, scheduled_at);
create index if not exists community_match_members_room_status_idx
  on public.community_match_members(match_room_id, status);
create index if not exists community_match_members_user_idx
  on public.community_match_members(user_id);

alter table public.community_match_rooms enable row level security;
alter table public.community_match_members enable row level security;

revoke all on public.community_match_rooms from anon, authenticated;
revoke all on public.community_match_members from anon, authenticated;
grant select on public.community_match_rooms, public.community_match_members to authenticated;

drop policy if exists "community match rooms readable by authenticated" on public.community_match_rooms;
create policy "community match rooms readable by authenticated"
  on public.community_match_rooms for select to authenticated using (true);
drop policy if exists "community match members readable by authenticated" on public.community_match_members;
create policy "community match members readable by authenticated"
  on public.community_match_members for select to authenticated using (true);

create or replace function public.create_community_match(
  p_game text,
  p_title text,
  p_scheduled_at timestamptz,
  p_team_size integer default 5,
  p_team_count integer default 2,
  p_description text default ''
) returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_room_id uuid;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  if p_game not in ('리그 오브 레전드','발로란트','오버워치 2','에이펙스 레전드','배틀그라운드','이터널 리턴','기타') then
    raise exception '지원하지 않는 게임입니다.';
  end if;
  if char_length(trim(coalesce(p_title,''))) not between 2 and 60 then
    raise exception '방 제목은 2~60자로 입력해 주세요.';
  end if;
  if p_scheduled_at is null or p_scheduled_at < now() then
    raise exception '내전 시작 시간은 현재 이후로 설정해 주세요.';
  end if;
  if p_team_size not between 2 and 10 or p_team_count not between 2 and 5 then
    raise exception '팀당 인원은 2~10명, 팀 수는 2~5개로 설정해 주세요.';
  end if;
  if char_length(coalesce(p_description,'')) > 500 then
    raise exception '상세 안내는 500자 이하로 입력해 주세요.';
  end if;

  insert into public.community_match_rooms
    (host_user_id, game, title, description, scheduled_at, team_size, team_count)
  values
    (auth.uid(), p_game, trim(p_title), coalesce(p_description,''), p_scheduled_at, p_team_size, p_team_count)
  returning id into v_room_id;

  insert into public.community_match_members(match_room_id,user_id,member_role,status)
  values (v_room_id,auth.uid(),'host','approved');
  return v_room_id;
end;
$function$;

create or replace function public.apply_community_match(p_room_id uuid)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_room public.community_match_rooms%rowtype;
  v_existing public.community_match_members%rowtype;
  v_count integer;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  select * into v_room from public.community_match_rooms where id=p_room_id for update;
  if not found then raise exception '내전 방을 찾을 수 없습니다.'; end if;
  if v_room.status <> 'recruiting' then raise exception '현재 참가 신청을 받지 않는 방입니다.'; end if;
  if v_room.host_user_id = auth.uid() then raise exception '방장은 이미 참가자로 등록되어 있습니다.'; end if;

  select * into v_existing from public.community_match_members
  where match_room_id=p_room_id and user_id=auth.uid() for update;
  if found and v_existing.status in ('pending','approved') then
    raise exception '이미 참가 신청했거나 승인된 방입니다.';
  end if;

  select count(*) into v_count from public.community_match_members
  where match_room_id=p_room_id and status='approved';
  if v_count >= v_room.team_size * v_room.team_count then
    raise exception '참가 인원이 가득 찼습니다.';
  end if;

  if v_existing.id is null then
    insert into public.community_match_members(match_room_id,user_id,status)
    values(p_room_id,auth.uid(),'pending');
  else
    update public.community_match_members
    set status='pending',team_number=null,updated_at=now(),joined_at=now()
    where id=v_existing.id;
  end if;
  return '참가 신청을 완료했습니다. 방장의 승인을 기다려 주세요.';
end;
$function$;

create or replace function public.review_community_match_application(p_member_id uuid,p_status text)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_member public.community_match_members%rowtype;
  v_room public.community_match_rooms%rowtype;
  v_count integer;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  if p_status not in ('approved','rejected') then raise exception '잘못된 처리 상태입니다.'; end if;

  select * into v_member from public.community_match_members where id=p_member_id for update;
  if not found then raise exception '참가 신청을 찾을 수 없습니다.'; end if;
  select * into v_room from public.community_match_rooms where id=v_member.match_room_id for update;
  if v_room.host_user_id <> auth.uid()
     and not exists(select 1 from public.profiles where id=auth.uid() and role='admin') then
    raise exception '방장만 참가 신청을 처리할 수 있습니다.';
  end if;
  if v_room.status <> 'recruiting' then raise exception '모집이 종료된 방입니다.'; end if;
  if v_member.status <> 'pending' then raise exception '대기 중인 신청만 처리할 수 있습니다.'; end if;

  if p_status='approved' then
    select count(*) into v_count from public.community_match_members
    where match_room_id=v_room.id and status='approved';
    if v_count >= v_room.team_size * v_room.team_count then
      raise exception '참가 인원이 가득 찼습니다.';
    end if;
  end if;

  update public.community_match_members
  set status=p_status,updated_at=now()
  where id=p_member_id;
  return case when p_status='approved' then '참가 신청을 승인했습니다.' else '참가 신청을 반려했습니다.' end;
end;
$function$;

create or replace function public.leave_community_match(p_room_id uuid)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_room public.community_match_rooms%rowtype;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  select * into v_room from public.community_match_rooms where id=p_room_id for update;
  if not found then raise exception '내전 방을 찾을 수 없습니다.'; end if;
  if v_room.host_user_id=auth.uid() then raise exception '방장은 방을 나갈 수 없습니다. 방을 취소해 주세요.'; end if;
  if v_room.status <> 'recruiting' then raise exception '모집이 종료된 방에서는 나갈 수 없습니다.'; end if;
  update public.community_match_members
  set status='left',team_number=null,updated_at=now()
  where match_room_id=p_room_id and user_id=auth.uid() and status in ('pending','approved');
  if not found then raise exception '참가 중인 내전 방이 아닙니다.'; end if;
  return '내전 방에서 나왔습니다.';
end;
$function$;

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
  return case when p_status='closed' then '참가 모집을 종료했습니다.' else '내전 방을 취소했습니다.' end;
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
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  select * into v_room from public.community_match_rooms where id=p_room_id for update;
  if not found then raise exception '내전 방을 찾을 수 없습니다.'; end if;
  if v_room.host_user_id <> auth.uid()
     and not exists(select 1 from public.profiles where id=auth.uid() and role='admin') then
    raise exception '방장만 팀을 배정할 수 있습니다.';
  end if;
  if v_room.status not in ('recruiting','closed') then raise exception '팀을 배정할 수 있는 상태가 아닙니다.'; end if;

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

revoke all on function public.create_community_match(text,text,timestamptz,integer,integer,text) from public, anon;
revoke all on function public.apply_community_match(uuid) from public, anon;
revoke all on function public.review_community_match_application(uuid,text) from public, anon;
revoke all on function public.leave_community_match(uuid) from public, anon;
revoke all on function public.close_community_match(uuid,text) from public, anon;
revoke all on function public.assign_community_match_teams(uuid) from public, anon;
grant execute on function public.create_community_match(text,text,timestamptz,integer,integer,text) to authenticated;
grant execute on function public.apply_community_match(uuid) to authenticated;
grant execute on function public.review_community_match_application(uuid,text) to authenticated;
grant execute on function public.leave_community_match(uuid) to authenticated;
grant execute on function public.close_community_match(uuid,text) to authenticated;
grant execute on function public.assign_community_match_teams(uuid) to authenticated;

do $$
begin
  alter publication supabase_realtime add table public.community_match_rooms;
exception when duplicate_object then null; when others then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.community_match_members;
exception when duplicate_object then null; when others then null;
end $$;

notify pgrst, 'reload schema';
