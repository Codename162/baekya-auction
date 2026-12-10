-- Add member-managed parties, tournament operations, and auditable participant discipline.
-- Additive only: preserve existing registrations, teams, matches, and auction data.

alter table public.lol_destruction_team_members
  add column if not exists membership_status text not null default 'approved',
  add column if not exists reviewed_by uuid references auth.users(id),
  add column if not exists reviewed_at timestamptz;

alter table public.lol_destruction_team_members
  drop constraint if exists lol_destruction_team_members_membership_status_check;
alter table public.lol_destruction_team_members
  add constraint lol_destruction_team_members_membership_status_check
  check (membership_status in ('pending','approved','rejected'));

create unique index if not exists lol_destruction_team_captain_event_uidx
  on public.lol_destruction_teams(event_id, captain_user_id)
  where captain_user_id is not null;

alter table public.lol_destruction_registrations
  add column if not exists attendance_status text not null default 'registered',
  add column if not exists penalty_breakdown jsonb not null default '{}'::jsonb,
  add column if not exists penalty_calculated_at timestamptz;

alter table public.lol_destruction_registrations
  drop constraint if exists lol_destruction_registrations_attendance_status_check;
alter table public.lol_destruction_registrations
  add constraint lol_destruction_registrations_attendance_status_check
  check (attendance_status in ('registered','checked_in','no_show','withdrawn','cancelled'));

create table if not exists public.lol_destruction_disciplinary_actions (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.lol_destruction_events(id) on delete cascade,
  registration_id uuid not null references public.lol_destruction_registrations(id) on delete cascade,
  action_type text not null check (action_type in ('no_show','withdrawal','warning','cancellation','check_in')),
  reason text not null default '',
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);
create index if not exists lol_destruction_disciplinary_event_idx
  on public.lol_destruction_disciplinary_actions(event_id, created_at desc);
create index if not exists lol_destruction_disciplinary_registration_idx
  on public.lol_destruction_disciplinary_actions(registration_id, created_at desc);

alter table public.lol_destruction_disciplinary_actions enable row level security;
drop policy if exists "admins read destruction disciplinary actions" on public.lol_destruction_disciplinary_actions;
create policy "admins read destruction disciplinary actions"
  on public.lol_destruction_disciplinary_actions for select to authenticated
  using (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin'));

grant select on public.lol_destruction_disciplinary_actions to authenticated;
grant select on public.lol_destruction_team_members to authenticated;
grant select on public.lol_destruction_teams to authenticated;
grant select on public.lol_destruction_matches to authenticated;

create or replace function public.get_lol_destruction_parties(p_event_id uuid)
returns table (
  team_id uuid,
  event_id uuid,
  party_name text,
  captain_user_id uuid,
  created_at timestamptz,
  membership_id uuid,
  registration_id uuid,
  member_user_id uuid,
  discord_username text,
  avatar_url text,
  riot_id text,
  tier text,
  current_season_solo_games integer,
  penalty_points numeric,
  membership_status text,
  reviewed_at timestamptz
)
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'authentication_required';
  end if;
  return query
  select t.id, t.event_id, t.name, t.captain_user_id, t.created_at,
         tm.id, r.id, r.user_id, p.discord_username, p.avatar_url,
         r.riot_id, r.tier, r.current_season_solo_games, r.penalty_points,
         tm.membership_status, tm.reviewed_at
  from public.lol_destruction_teams t
  left join public.lol_destruction_team_members tm on tm.team_id=t.id
  left join public.lol_destruction_registrations r on r.id=tm.registration_id
  left join public.profiles p on p.id=r.user_id
  where t.event_id=p_event_id
  order by t.created_at, tm.created_at;
end;
$$;

create or replace function public.create_lol_destruction_party(p_event_id uuid, p_name text)
returns uuid
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_registration uuid;
  v_team uuid;
  v_event_status text;
begin
  if v_user is null then raise exception 'authentication_required'; end if;
  if char_length(trim(coalesce(p_name,''))) not between 1 and 40 then raise exception 'party_name_invalid'; end if;
  select status into v_event_status from public.lol_destruction_events where id=p_event_id for update;
  if v_event_status is distinct from 'recruiting' then raise exception 'event_not_recruiting'; end if;
  select id into v_registration from public.lol_destruction_registrations
    where event_id=p_event_id and user_id=v_user and verification_status='approved'
      and attendance_status='registered';
  if v_registration is null then raise exception 'approved_registration_required'; end if;
  if exists (
    select 1 from public.lol_destruction_team_members tm
    join public.lol_destruction_registrations r on r.id=tm.registration_id
    where r.event_id=p_event_id and r.user_id=v_user and tm.membership_status in ('pending','approved')
  ) then raise exception 'already_in_party'; end if;
  insert into public.lol_destruction_teams(event_id,name,captain_user_id)
    values(p_event_id,trim(p_name),v_user) returning id into v_team;
  insert into public.lol_destruction_team_members(team_id,registration_id,membership_status,reviewed_by,reviewed_at)
    values(v_team,v_registration,'approved',v_user,now());
  return v_team;
end;
$$;

create or replace function public.request_lol_destruction_party_join(p_team_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_event uuid;
  v_registration uuid;
  v_membership uuid;
  v_event_status text;
  v_count integer;
begin
  if v_user is null then raise exception 'authentication_required'; end if;
  select event_id into v_event from public.lol_destruction_teams where id=p_team_id for update;
  if v_event is null then raise exception 'party_not_found'; end if;
  select status into v_event_status from public.lol_destruction_events where id=v_event;
  if v_event_status is distinct from 'recruiting' then raise exception 'event_not_recruiting'; end if;
  select id into v_registration from public.lol_destruction_registrations
    where event_id=v_event and user_id=v_user and verification_status='approved'
      and attendance_status='registered';
  if v_registration is null then raise exception 'approved_registration_required'; end if;
  if exists (
    select 1 from public.lol_destruction_team_members tm
    join public.lol_destruction_teams t on t.id=tm.team_id
    where tm.registration_id=v_registration and t.id<>p_team_id
      and tm.membership_status in ('pending','approved')
  ) then raise exception 'already_in_party'; end if;
  select id into v_membership from public.lol_destruction_team_members
    where registration_id=v_registration and team_id=p_team_id;
  if v_membership is not null then
    if (select membership_status from public.lol_destruction_team_members where id=v_membership) <> 'rejected'
      then raise exception 'party_request_exists'; end if;
    delete from public.lol_destruction_team_members where id=v_membership;
  end if;
  select count(*) into v_count from public.lol_destruction_team_members
    where team_id=p_team_id and membership_status in ('pending','approved');
  if v_count >= 5 then raise exception 'party_full'; end if;
  insert into public.lol_destruction_team_members(team_id,registration_id,membership_status)
    values(p_team_id,v_registration,'pending') returning id into v_membership;
  return v_membership;
end;
$$;

create or replace function public.review_lol_destruction_party_member(p_membership_id uuid, p_approve boolean)
returns boolean
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_team uuid;
  v_captain uuid;
  v_status text;
  v_count integer;
begin
  if v_user is null then raise exception 'authentication_required'; end if;
  select tm.team_id, t.captain_user_id, tm.membership_status
    into v_team,v_captain,v_status
  from public.lol_destruction_team_members tm
  join public.lol_destruction_teams t on t.id=tm.team_id
  where tm.id=p_membership_id for update of tm,t;
  if v_team is null then raise exception 'party_request_not_found'; end if;
  if v_captain <> v_user then raise exception 'forbidden'; end if;
  if v_status <> 'pending' then raise exception 'party_request_not_pending'; end if;
  if p_approve then
    select count(*) into v_count from public.lol_destruction_team_members
      where team_id=v_team and membership_status='approved';
    if v_count >= 5 then raise exception 'party_full'; end if;
    update public.lol_destruction_team_members
      set membership_status='approved', reviewed_by=v_user, reviewed_at=now()
      where id=p_membership_id;
  else
    update public.lol_destruction_team_members
      set membership_status='rejected', reviewed_by=v_user, reviewed_at=now()
      where id=p_membership_id;
  end if;
  return true;
end;
$$;

create or replace function public.leave_lol_destruction_party(p_membership_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_captain uuid;
  v_member uuid;
begin
  if v_user is null then raise exception 'authentication_required'; end if;
  select t.captain_user_id, r.user_id into v_captain,v_member
  from public.lol_destruction_team_members tm
  join public.lol_destruction_teams t on t.id=tm.team_id
  join public.lol_destruction_registrations r on r.id=tm.registration_id
  where tm.id=p_membership_id;
  if v_member <> v_user then raise exception 'forbidden'; end if;
  if v_captain = v_user then raise exception 'captain_must_disband_party'; end if;
  delete from public.lol_destruction_team_members where id=p_membership_id;
  return true;
end;
$$;

create or replace function public.disband_lol_destruction_party(p_team_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_captain uuid;
  v_event uuid;
begin
  if v_user is null then raise exception 'authentication_required'; end if;
  select captain_user_id,event_id into v_captain,v_event
    from public.lol_destruction_teams where id=p_team_id for update;
  if v_captain is distinct from v_user then raise exception 'forbidden'; end if;
  if exists(select 1 from public.lol_destruction_matches where event_id=v_event
    and (team_a_id=p_team_id or team_b_id=p_team_id)) then
    raise exception 'party_in_bracket';
  end if;
  delete from public.lol_destruction_teams where id=p_team_id;
  return true;
end;
$$;

create or replace function public.record_lol_destruction_action(
  p_registration_id uuid,
  p_action_type text,
  p_reason text default ''
)
returns uuid
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_registration public.lol_destruction_registrations%rowtype;
  v_action uuid;
  v_attendance text;
begin
  if v_user is null or not exists(select 1 from public.profiles p where p.id=v_user and p.role='admin') then
    raise exception 'forbidden';
  end if;
  if p_action_type not in ('no_show','withdrawal','warning','cancellation','check_in') then
    raise exception 'invalid_action_type';
  end if;
  select * into v_registration from public.lol_destruction_registrations
    where id=p_registration_id for update;
  if v_registration.id is null then raise exception 'registration_not_found'; end if;
  v_attendance := case p_action_type
    when 'no_show' then 'no_show'
    when 'withdrawal' then 'withdrawn'
    when 'cancellation' then 'cancelled'
    when 'check_in' then 'checked_in'
    else v_registration.attendance_status
  end;
  update public.lol_destruction_registrations
    set attendance_status=v_attendance, updated_at=now()
    where id=p_registration_id;
  insert into public.lol_destruction_disciplinary_actions(event_id,registration_id,action_type,reason,created_by)
    values(v_registration.event_id,p_registration_id,p_action_type,left(coalesce(p_reason,''),500),v_user)
    returning id into v_action;
  return v_action;
end;
$$;

revoke all on function public.get_lol_destruction_parties(uuid) from public, anon;
revoke all on function public.create_lol_destruction_party(uuid,text) from public, anon;
revoke all on function public.request_lol_destruction_party_join(uuid) from public, anon;
revoke all on function public.review_lol_destruction_party_member(uuid,boolean) from public, anon;
revoke all on function public.leave_lol_destruction_party(uuid) from public, anon;
revoke all on function public.disband_lol_destruction_party(uuid) from public, anon;
revoke all on function public.record_lol_destruction_action(uuid,text,text) from public, anon;
grant execute on function public.get_lol_destruction_parties(uuid) to authenticated;
grant execute on function public.create_lol_destruction_party(uuid,text) to authenticated;
grant execute on function public.request_lol_destruction_party_join(uuid) to authenticated;
grant execute on function public.review_lol_destruction_party_member(uuid,boolean) to authenticated;
grant execute on function public.leave_lol_destruction_party(uuid) to authenticated;
grant execute on function public.disband_lol_destruction_party(uuid) to authenticated;
grant execute on function public.record_lol_destruction_action(uuid,text,text) to authenticated;
