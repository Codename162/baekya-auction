-- Community match operations: waitlist, attendance, audit trail, MVP, daily check-in and activity ranking.
alter table public.community_match_members
  add column if not exists attendance_status text not null default 'pending',
  add column if not exists checked_in_at timestamptz,
  add column if not exists attendance_note text not null default '';

alter table public.community_match_members
  drop constraint if exists community_match_members_attendance_status_check;
alter table public.community_match_members
  add constraint community_match_members_attendance_status_check
  check (attendance_status = any (array['pending','checked_in','no_show','excused']));

alter table public.community_match_round_results
  add column if not exists mvp_user_id uuid references auth.users(id) on delete set null;

create table if not exists public.community_match_waitlist (
  id uuid primary key default gen_random_uuid(),
  match_room_id uuid not null references public.community_match_rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  primary_position text,
  secondary_position text,
  status text not null default 'waiting' check (status = any (array['waiting','promoted','cancelled'])),
  joined_at timestamptz not null default now(),
  promoted_at timestamptz,
  unique (match_room_id,user_id),
  check (primary_position is null or char_length(primary_position) <= 30),
  check (secondary_position is null or char_length(secondary_position) <= 30)
);

create index if not exists community_match_waitlist_queue_idx
  on public.community_match_waitlist(match_room_id,status,joined_at);

create table if not exists public.community_match_audit_logs (
  id bigint generated always as identity primary key,
  match_room_id uuid references public.community_match_rooms(id) on delete set null,
  actor_id uuid references auth.users(id) on delete set null,
  actor_name text not null default '시스템',
  entity_type text not null,
  entity_id text,
  action text not null,
  before_data jsonb,
  after_data jsonb,
  created_at timestamptz not null default now()
);
create index if not exists community_match_audit_recent_idx
  on public.community_match_audit_logs(created_at desc);
create index if not exists community_match_audit_room_recent_idx
  on public.community_match_audit_logs(match_room_id,created_at desc);

create table if not exists public.community_daily_checkins (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  checkin_date date not null default current_date,
  streak_count integer not null default 1 check (streak_count >= 1),
  points_awarded integer not null default 100 check (points_awarded >= 0),
  created_at timestamptz not null default now(),
  unique(user_id,checkin_date)
);
create index if not exists community_daily_checkins_date_idx
  on public.community_daily_checkins(checkin_date desc,user_id);

alter table public.community_match_waitlist enable row level security;
alter table public.community_match_audit_logs enable row level security;
alter table public.community_daily_checkins enable row level security;

drop policy if exists "waitlist visible to owner and room staff" on public.community_match_waitlist;
create policy "waitlist visible to owner and room staff"
on public.community_match_waitlist for select to authenticated
using (
  user_id = (select auth.uid())
  or exists (
    select 1 from public.community_match_rooms r
    where r.id = match_room_id
      and (r.host_user_id = (select auth.uid())
        or exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin'))
  )
);

drop policy if exists "community match audit visible to room staff" on public.community_match_audit_logs;
create policy "community match audit visible to room staff"
on public.community_match_audit_logs for select to authenticated
using (
  exists (
    select 1 from public.community_match_rooms r
    where r.id = match_room_id
      and (r.host_user_id = (select auth.uid())
        or exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin'))
  )
  or exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin')
);

drop policy if exists "users read own daily checkins" on public.community_daily_checkins;
create policy "users read own daily checkins"
on public.community_daily_checkins for select to authenticated
using (user_id = (select auth.uid()) or exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin'));

revoke all on public.community_match_waitlist from anon, authenticated;
revoke all on public.community_match_audit_logs from anon, authenticated;
revoke all on public.community_daily_checkins from anon, authenticated;
grant select on public.community_match_waitlist, public.community_match_audit_logs, public.community_daily_checkins to authenticated;

create or replace function public.write_community_match_audit_log()
returns trigger
language plpgsql
security definer
set search_path to 'public','pg_temp'
as $$
declare
  v_room_id uuid;
  v_entity_id text;
  v_before jsonb;
  v_after jsonb;
  v_action text;
  v_actor uuid := auth.uid();
  v_actor_name text := '시스템';
begin
  if tg_table_name = 'community_match_members' then
    v_room_id := coalesce(new.match_room_id,old.match_room_id);
    v_entity_id := coalesce(new.id,old.id)::text;
    if tg_op='INSERT' then v_action:='참가 등록'; v_after:=to_jsonb(new);
    elsif tg_op='DELETE' then v_action:='참가 삭제'; v_before:=to_jsonb(old);
    else
      if old.status is distinct from new.status then v_action:='참가 상태 변경';
      elsif old.attendance_status is distinct from new.attendance_status then v_action:='출석 상태 변경';
      elsif old.team_number is distinct from new.team_number then v_action:='팀 배정 변경';
      else v_action:='참가 정보 수정'; end if;
      v_before:=to_jsonb(old); v_after:=to_jsonb(new);
    end if;
  elsif tg_table_name = 'community_match_rooms' then
    v_room_id := coalesce(new.id,old.id);
    v_entity_id := v_room_id::text;
    if tg_op='INSERT' then v_action:='내전 생성'; v_after:=to_jsonb(new);
    elsif tg_op='DELETE' then v_action:='내전 삭제'; v_before:=to_jsonb(old);
    else
      if old.status is distinct from new.status then v_action:='내전 상태 변경';
      elsif old.team_count is distinct from new.team_count or old.team_size is distinct from new.team_size then v_action:='방 설정 변경';
      else v_action:='내전 정보 수정'; end if;
      v_before:=to_jsonb(old); v_after:=to_jsonb(new);
    end if;
  else
    v_room_id := coalesce(new.match_room_id,old.match_room_id);
    v_entity_id := coalesce(new.id,old.id)::text;
    if tg_op='INSERT' then v_action:='경기 결과 등록'; v_after:=to_jsonb(new);
    elsif tg_op='DELETE' then v_action:='경기 결과 삭제'; v_before:=to_jsonb(old);
    else v_action:='경기 결과 수정'; v_before:=to_jsonb(old); v_after:=to_jsonb(new); end if;
  end if;

  if v_actor is not null then
    select coalesce(discord_username,'운영진') into v_actor_name
    from public.profiles where id=v_actor;
  end if;

  insert into public.community_match_audit_logs(match_room_id,actor_id,actor_name,entity_type,entity_id,action,before_data,after_data)
  values(v_room_id,v_actor,v_actor_name,tg_table_name,v_entity_id,v_action,
    case when v_before is null then null else v_before - 'updated_at' - 'created_at' end,
    case when v_after is null then null else v_after - 'updated_at' - 'created_at' end);
  return coalesce(new,old);
end;
$$;

drop trigger if exists trg_community_match_member_audit on public.community_match_members;
create trigger trg_community_match_member_audit
after insert or update or delete on public.community_match_members
for each row execute function public.write_community_match_audit_log();

drop trigger if exists trg_community_match_room_audit on public.community_match_rooms;
create trigger trg_community_match_room_audit
after insert or update or delete on public.community_match_rooms
for each row execute function public.write_community_match_audit_log();

drop trigger if exists trg_community_match_result_audit on public.community_match_round_results;
create trigger trg_community_match_result_audit
after insert or update or delete on public.community_match_round_results
for each row execute function public.write_community_match_audit_log();

create or replace function public.promote_community_match_waitlist(p_room_id uuid)
returns integer
language plpgsql
security definer
set search_path to 'public','pg_temp'
as $$
declare
  v_room public.community_match_rooms%rowtype;
  v_next public.community_match_waitlist%rowtype;
  v_approved integer;
  v_promoted integer := 0;
begin
  select * into v_room from public.community_match_rooms where id=p_room_id for update;
  if not found or v_room.status <> 'recruiting' then return 0; end if;

  loop
    select count(*) into v_approved
    from public.community_match_members
    where match_room_id=p_room_id and status='approved';
    exit when v_approved >= v_room.team_size*v_room.team_count;

    select * into v_next
    from public.community_match_waitlist
    where match_room_id=p_room_id and status='waiting'
    order by joined_at,id
    for update skip locked
    limit 1;
    exit when not found;

    update public.community_match_waitlist
      set status='promoted',promoted_at=now()
      where id=v_next.id;

    insert into public.community_match_members(
      match_room_id,user_id,status,primary_position,secondary_position,attendance_status,joined_at,updated_at
    ) values (
      p_room_id,v_next.user_id,'approved',v_next.primary_position,v_next.secondary_position,'pending',now(),now()
    )
    on conflict(match_room_id,user_id) do update
      set status='approved',team_number=null,assigned_position=null,
          primary_position=excluded.primary_position,secondary_position=excluded.secondary_position,
          attendance_status='pending',checked_in_at=null,attendance_note='',
          joined_at=now(),updated_at=now();

    insert into public.user_notifications(user_id,type,title,message,data)
    values(v_next.user_id,'match_waitlist_promoted','대기 신청 자동 승격',
      left(v_room.title||' 내전의 빈자리가 생겨 참가가 자동 확정되었습니다.',180),
      jsonb_build_object('section','matchmaking','room_id',p_room_id));

    insert into public.user_notifications(user_id,type,title,message,data)
    values(v_room.host_user_id,'match_waitlist_promoted','대기자 자동 승격',
      left(v_room.title||' 내전의 대기자가 자동으로 참가 확정되었습니다.',180),
      jsonb_build_object('section','matchmaking','room_id',p_room_id,'promoted_user_id',v_next.user_id));

    v_promoted := v_promoted + 1;
  end loop;
  return v_promoted;
end;
$$;

create or replace function public.promote_community_match_waitlist_after_vacancy()
returns trigger
language plpgsql
security definer
set search_path to 'public','pg_temp'
as $$
begin
  if tg_op='DELETE' then
    if old.status='approved' then perform public.promote_community_match_waitlist(old.match_room_id); end if;
    return old;
  end if;
  if old.status='approved' and new.status is distinct from 'approved' then
    perform public.promote_community_match_waitlist(new.match_room_id);
  end if;
  return new;
end;
$$;

drop trigger if exists trg_promote_community_match_waitlist on public.community_match_members;
create trigger trg_promote_community_match_waitlist
after update of status or delete on public.community_match_members
for each row execute function public.promote_community_match_waitlist_after_vacancy();

create or replace function public.apply_community_match(
  p_room_id uuid,
  p_primary_position text default null,
  p_secondary_position text default null
)
returns text
language plpgsql
security definer
set search_path to 'public','pg_temp'
as $$
declare
  v_room public.community_match_rooms%rowtype;
  v_existing public.community_match_members%rowtype;
  v_wait public.community_match_waitlist%rowtype;
  v_count integer;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  select * into v_room from public.community_match_rooms where id=p_room_id for update;
  if not found then raise exception '내전 방을 찾을 수 없습니다.'; end if;
  if v_room.status <> 'recruiting' then raise exception '현재 참가 신청을 받지 않는 방입니다.'; end if;
  if v_room.host_user_id = auth.uid() then raise exception '방장은 이미 참가자로 등록되어 있습니다.'; end if;
  if p_primary_position is not null and char_length(p_primary_position)>30 then raise exception '주 포지션 값이 올바르지 않습니다.'; end if;
  if p_secondary_position is not null and char_length(p_secondary_position)>30 then raise exception '부 포지션 값이 올바르지 않습니다.'; end if;
  if p_primary_position is not null and p_primary_position=p_secondary_position then
    raise exception '주 포지션과 부 포지션은 다르게 선택해 주세요.';
  end if;

  select * into v_existing from public.community_match_members
  where match_room_id=p_room_id and user_id=auth.uid() for update;
  if found and v_existing.status in ('pending','approved') then
    raise exception '이미 참가 신청했거나 승인된 방입니다.';
  end if;

  select * into v_wait from public.community_match_waitlist
  where match_room_id=p_room_id and user_id=auth.uid() for update;
  if found and v_wait.status='waiting' then
    raise exception '이미 대기 신청이 완료되었습니다.';
  end if;

  select count(*) into v_count from public.community_match_members
  where match_room_id=p_room_id and status='approved';

  if v_count >= v_room.team_size*v_room.team_count then
    insert into public.community_match_waitlist(match_room_id,user_id,primary_position,secondary_position,status,joined_at)
    values(p_room_id,auth.uid(),p_primary_position,p_secondary_position,'waiting',now())
    on conflict(match_room_id,user_id) do update
      set primary_position=excluded.primary_position,secondary_position=excluded.secondary_position,
          status='waiting',joined_at=now(),promoted_at=null;
    insert into public.user_notifications(user_id,type,title,message,data)
    values(v_room.host_user_id,'match_waitlist_joined','내전 대기 신청',
      left((select discord_username from public.profiles where id=auth.uid())||'님이 대기 신청했습니다.',180),
      jsonb_build_object('section','matchmaking','room_id',p_room_id));
    return '정원이 가득 차 대기 신청이 완료되었습니다. 순서가 되면 자동으로 참가 확정됩니다.';
  end if;

  if v_existing.id is null then
    insert into public.community_match_members(match_room_id,user_id,status,primary_position,secondary_position)
    values(p_room_id,auth.uid(),'pending',p_primary_position,p_secondary_position);
  else
    update public.community_match_members
    set status='pending',team_number=null,assigned_position=null,
        primary_position=p_primary_position,secondary_position=p_secondary_position,
        attendance_status='pending',checked_in_at=null,attendance_note='',
        updated_at=now(),joined_at=now()
    where id=v_existing.id;
  end if;
  return '참가 신청을 완료했습니다. 방장의 승인을 기다려 주세요.';
end;
$$;

create or replace function public.cancel_community_match_waitlist(p_room_id uuid)
returns text
language plpgsql
security definer
set search_path to 'public','pg_temp'
as $$
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  update public.community_match_waitlist
    set status='cancelled'
    where match_room_id=p_room_id and user_id=auth.uid() and status='waiting';
  if not found then raise exception '취소할 대기 신청이 없습니다.'; end if;
  return '대기 신청을 취소했습니다.';
end;
$$;

create or replace function public.checkin_community_match(p_room_id uuid)
returns text
language plpgsql
security definer
set search_path to 'public','pg_temp'
as $$
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  update public.community_match_members
    set attendance_status='checked_in',checked_in_at=coalesce(checked_in_at,now()),
        attendance_note='',updated_at=now()
    where match_room_id=p_room_id and user_id=auth.uid() and status='approved';
  if not found then raise exception '참가 확정된 멤버만 출석할 수 있습니다.'; end if;
  return '출석 확인이 완료되었습니다.';
end;
$$;

create or replace function public.set_community_match_attendance(
  p_member_id uuid,p_status text,p_note text default ''
)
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
  if v_room.host_user_id <> auth.uid()
     and not exists(select 1 from public.profiles where id=auth.uid() and role='admin') then
    raise exception '방장 또는 운영진만 출석 상태를 변경할 수 있습니다.';
  end if;
  if v_member.status <> 'approved' then raise exception '참가 확정된 멤버만 출석을 관리할 수 있습니다.'; end if;
  update public.community_match_members
    set attendance_status=p_status,
        checked_in_at=case when p_status='checked_in' then coalesce(checked_in_at,now()) else null end,
        attendance_note=left(coalesce(p_note,''),200),
        updated_at=now()
    where id=p_member_id;
  if p_status='no_show' then
    insert into public.user_notifications(user_id,type,title,message,data)
    values(v_member.user_id,'match_no_show_recorded','내전 불참 기록',
      left(v_room.title||' 내전에서 불참 기록이 등록되었습니다.',180),
      jsonb_build_object('section','matchmaking','room_id',v_room.id));
  end if;
  return '출석 상태를 변경했습니다.';
end;
$$;

create or replace function public.set_community_match_round_mvp(p_result_id uuid,p_user_id uuid)
returns text
language plpgsql
security definer
set search_path to 'public','pg_temp'
as $$
declare
  v_result public.community_match_round_results%rowtype;
  v_room public.community_match_rooms%rowtype;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  select * into v_result from public.community_match_round_results where id=p_result_id for update;
  if not found then raise exception '경기 결과를 찾을 수 없습니다.'; end if;
  select * into v_room from public.community_match_rooms where id=v_result.match_room_id for update;
  if v_room.host_user_id <> auth.uid()
     and not exists(select 1 from public.profiles where id=auth.uid() and role='admin') then
    raise exception '방장 또는 운영진만 MVP를 지정할 수 있습니다.';
  end if;
  if p_user_id is not null and not exists(
    select 1 from public.community_match_members
    where match_room_id=v_room.id and user_id=p_user_id and status='approved'
  ) then raise exception '해당 내전의 참가 확정 멤버만 MVP로 지정할 수 있습니다.'; end if;
  update public.community_match_round_results set mvp_user_id=p_user_id where id=p_result_id;
  if p_user_id is not null then
    insert into public.user_notifications(user_id,type,title,message,data)
    values(p_user_id,'match_mvp_awarded','내전 MVP 선정',
      left(v_room.title||' 경기의 MVP로 선정되었습니다.',180),
      jsonb_build_object('section','matchmaking','room_id',v_room.id,'result_id',p_result_id));
  end if;
  return 'MVP 기록을 저장했습니다.';
end;
$$;

create or replace function public.claim_community_daily_checkin()
returns jsonb
language plpgsql
security definer
set search_path to 'public','pg_temp'
as $$
declare
  v_user uuid := auth.uid();
  v_streak integer := 1;
  v_points integer := 100;
begin
  if v_user is null then raise exception '로그인이 필요합니다.'; end if;
  if exists(select 1 from public.community_daily_checkins where user_id=v_user and checkin_date=current_date) then
    raise exception '오늘은 이미 출석했습니다.';
  end if;
  select streak_count+1 into v_streak
  from public.community_daily_checkins
  where user_id=v_user and checkin_date=current_date-1;
  v_streak := coalesce(v_streak,1);

  insert into public.community_daily_checkins(user_id,checkin_date,streak_count,points_awarded)
  values(v_user,current_date,v_streak,v_points);
  update public.profiles set points=points+v_points where id=v_user;

  insert into public.user_notifications(user_id,type,title,message,data)
  values(v_user,'daily_checkin','오늘의 출석 완료',
    '출석 보상 100P를 지급했습니다. 연속 출석 '||v_streak||'일째입니다.',
    jsonb_build_object('section','hub','streak',v_streak,'points',v_points));

  return jsonb_build_object('streak',v_streak,'points',v_points,'checkin_date',current_date);
end;
$$;

create or replace function public.get_baekya_activity_leaderboard(p_period text default 'weekly')
returns table(
  user_id uuid, discord_username text, avatar_url text,
  checkins bigint, streak integer, match_games bigint, match_wins bigint,
  points_earned bigint, activity_score bigint
)
language plpgsql
stable
security definer
set search_path to 'public','pg_temp'
as $$
declare
  v_since timestamptz;
begin
  if p_period='monthly' then v_since := date_trunc('month',now());
  else v_since := date_trunc('week',now()); end if;

  return query
  with checkin_stats as (
    select c.user_id,count(*) as checkins,max(c.streak_count)::integer as streak,
           coalesce(sum(c.points_awarded),0)::bigint as points_earned
    from public.community_daily_checkins c
    where c.checkin_date >= v_since::date
    group by c.user_id
  ), match_stats as (
    select m.user_id,count(*) as games,
      count(*) filter(where rr.winner_team_number=m.team_number)::bigint as wins
    from public.community_match_round_results rr
    join public.community_match_members m
      on m.match_room_id=rr.match_room_id and m.team_number in (rr.team_a_number,rr.team_b_number)
     and m.status='approved'
    where rr.played_at >= v_since
    group by m.user_id
  )
  select p.id,p.discord_username,p.avatar_url,
    coalesce(c.checkins,0)::bigint,coalesce(c.streak,0)::integer,
    coalesce(ms.games,0)::bigint,coalesce(ms.wins,0)::bigint,
    coalesce(c.points_earned,0)::bigint,
    (coalesce(c.points_earned,0)+coalesce(c.checkins,0)*50+coalesce(ms.games,0)*25+coalesce(ms.wins,0)*100)::bigint
  from public.profiles p
  left join checkin_stats c on c.user_id=p.id
  left join match_stats ms on ms.user_id=p.id
  where coalesce(c.checkins,0)>0 or coalesce(ms.games,0)>0
  order by 9 desc, p.discord_username asc
  limit 50;
end;
$$;

revoke all on function public.apply_community_match(uuid,text,text) from public,anon;
revoke all on function public.cancel_community_match_waitlist(uuid) from public,anon;
revoke all on function public.checkin_community_match(uuid) from public,anon;
revoke all on function public.set_community_match_attendance(uuid,text,text) from public,anon;
revoke all on function public.set_community_match_round_mvp(uuid,uuid) from public,anon;
revoke all on function public.claim_community_daily_checkin() from public,anon;
revoke all on function public.get_baekya_activity_leaderboard(text) from public,anon;
revoke all on function public.promote_community_match_waitlist(uuid) from public,anon,authenticated;
grant execute on function public.apply_community_match(uuid,text,text) to authenticated;
grant execute on function public.cancel_community_match_waitlist(uuid) to authenticated;
grant execute on function public.checkin_community_match(uuid) to authenticated;
grant execute on function public.set_community_match_attendance(uuid,text,text) to authenticated;
grant execute on function public.set_community_match_round_mvp(uuid,uuid) to authenticated;
grant execute on function public.claim_community_daily_checkin() to authenticated;
grant execute on function public.get_baekya_activity_leaderboard(text) to authenticated;
