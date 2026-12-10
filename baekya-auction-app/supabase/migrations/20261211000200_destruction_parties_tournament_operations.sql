-- Add self-service LoL destruction parties, score calculation, tournament bracket and attendance records.
-- Additive only. Existing auction tables, event registrations and applied migrations are preserved.

alter table public.lol_destruction_registrations
  add column if not exists attendance_status text not null default 'registered'
    check (attendance_status in ('registered','withdrawn','no_show','completed')),
  add column if not exists tier_base_points integer,
  add column if not exists game_count_penalty integer,
  add column if not exists low_games_tier_penalty integer,
  add column if not exists balance_score numeric(8,2),
  add column if not exists penalty_breakdown jsonb not null default '{}'::jsonb,
  add column if not exists penalty_calculated_at timestamptz;

alter table public.lol_destruction_team_members
  add column if not exists user_id uuid references auth.users(id) on delete cascade;

create table if not exists public.lol_destruction_parties (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.lol_destruction_events(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 2 and 60),
  captain_user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'recruiting'
    check (status in ('recruiting','submitted','approved','rejected')),
  review_note text not null default '',
  resulting_team_id uuid references public.lol_destruction_teams(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(event_id,name)
);

create table if not exists public.lol_destruction_party_members (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.lol_destruction_events(id) on delete cascade,
  party_id uuid not null references public.lol_destruction_parties(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  registration_id uuid not null references public.lol_destruction_registrations(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique(event_id,user_id),
  unique(party_id,user_id),
  unique(registration_id)
);

create table if not exists public.lol_destruction_disciplinary_records (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.lol_destruction_events(id) on delete cascade,
  registration_id uuid not null references public.lol_destruction_registrations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  action_type text not null check (action_type in ('warning','no_show','withdrawal','reinstate','completed','note')),
  note text not null default '',
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create index if not exists lol_destruction_parties_event_status_idx
  on public.lol_destruction_parties(event_id,status,created_at desc);
create index if not exists lol_destruction_party_members_party_idx
  on public.lol_destruction_party_members(party_id,created_at);
create index if not exists lol_destruction_disciplinary_event_user_idx
  on public.lol_destruction_disciplinary_records(event_id,user_id,created_at desc);

alter table public.lol_destruction_parties enable row level security;
alter table public.lol_destruction_party_members enable row level security;
alter table public.lol_destruction_disciplinary_records enable row level security;

drop policy if exists "authenticated read lol destruction parties" on public.lol_destruction_parties;
create policy "authenticated read lol destruction parties"
  on public.lol_destruction_parties for select to authenticated using (true);
drop policy if exists "authenticated read lol destruction party members" on public.lol_destruction_party_members;
create policy "authenticated read lol destruction party members"
  on public.lol_destruction_party_members for select to authenticated using (true);
drop policy if exists "users read own and admins read destruction discipline" on public.lol_destruction_disciplinary_records;
create policy "users read own and admins read destruction discipline"
  on public.lol_destruction_disciplinary_records for select to authenticated
  using (user_id = (select auth.uid()) or exists (
    select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'
  ));

revoke insert, update, delete on public.lol_destruction_parties from anon, authenticated;
revoke insert, update, delete on public.lol_destruction_party_members from anon, authenticated;
revoke insert, update, delete on public.lol_destruction_disciplinary_records from anon, authenticated;
grant select on public.lol_destruction_parties to authenticated;
grant select on public.lol_destruction_party_members to authenticated;
grant select on public.lol_destruction_disciplinary_records to authenticated;

create or replace function public.create_lol_destruction_party(p_event_id uuid, p_name text)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_registration_id uuid;
  v_party_id uuid;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if char_length(trim(coalesce(p_name,''))) < 2 or char_length(trim(p_name)) > 60 then
    raise exception 'party_name_invalid';
  end if;
  if not exists (select 1 from public.lol_destruction_events e where e.id=p_event_id and e.status='recruiting') then
    raise exception 'event_not_open';
  end if;
  select r.id into v_registration_id
  from public.lol_destruction_registrations r
  where r.event_id=p_event_id and r.user_id=v_user_id and r.verification_status in ('pending','approved')
  limit 1;
  if v_registration_id is null then raise exception 'registration_required'; end if;
  if exists (select 1 from public.lol_destruction_party_members m where m.event_id=p_event_id and m.user_id=v_user_id) then
    raise exception 'already_in_party';
  end if;
  insert into public.lol_destruction_parties(event_id,name,captain_user_id)
  values (p_event_id,trim(p_name),v_user_id)
  returning id into v_party_id;
  insert into public.lol_destruction_party_members(event_id,party_id,user_id,registration_id)
  values (p_event_id,v_party_id,v_user_id,v_registration_id);
  return v_party_id;
end;
$$;

create or replace function public.join_lol_destruction_party(p_party_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_party public.lol_destruction_parties%rowtype;
  v_registration_id uuid;
  v_count integer;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  select * into v_party from public.lol_destruction_parties where id=p_party_id for update;
  if not found then raise exception 'party_not_found'; end if;
  if v_party.status <> 'recruiting' then raise exception 'party_not_recruiting'; end if;
  if not exists (select 1 from public.lol_destruction_events e where e.id=v_party.event_id and e.status='recruiting') then
    raise exception 'event_not_open';
  end if;
  select r.id into v_registration_id from public.lol_destruction_registrations r
  where r.event_id=v_party.event_id and r.user_id=v_user_id and r.verification_status in ('pending','approved')
  limit 1;
  if v_registration_id is null then raise exception 'registration_required'; end if;
  if exists (select 1 from public.lol_destruction_party_members m where m.event_id=v_party.event_id and m.user_id=v_user_id) then
    raise exception 'already_in_party';
  end if;
  select count(*) into v_count from public.lol_destruction_party_members m where m.party_id=p_party_id;
  if v_count >= 5 then raise exception 'party_full'; end if;
  insert into public.lol_destruction_party_members(event_id,party_id,user_id,registration_id)
  values (v_party.event_id,p_party_id,v_user_id,v_registration_id);
  return p_party_id;
end;
$$;

create or replace function public.leave_lol_destruction_party(p_party_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_party public.lol_destruction_parties%rowtype;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  select * into v_party from public.lol_destruction_parties where id=p_party_id for update;
  if not found then raise exception 'party_not_found'; end if;
  if v_party.status not in ('recruiting','rejected') then raise exception 'party_locked'; end if;
  if v_party.captain_user_id=v_user_id then raise exception 'captain_must_transfer_or_disband'; end if;
  delete from public.lol_destruction_party_members where party_id=p_party_id and user_id=v_user_id;
  if not found then raise exception 'not_party_member'; end if;
  return true;
end;
$$;

create or replace function public.kick_lol_destruction_party_member(p_party_id uuid,p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_party public.lol_destruction_parties%rowtype;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  select * into v_party from public.lol_destruction_parties where id=p_party_id for update;
  if not found then raise exception 'party_not_found'; end if;
  if v_party.captain_user_id<>v_user_id then raise exception 'forbidden'; end if;
  if v_party.status not in ('recruiting','rejected') then raise exception 'party_locked'; end if;
  if p_user_id=v_user_id then raise exception 'cannot_kick_captain'; end if;
  delete from public.lol_destruction_party_members where party_id=p_party_id and user_id=p_user_id;
  if not found then raise exception 'party_member_not_found'; end if;
  return true;
end;
$$;

create or replace function public.transfer_lol_destruction_party_leader(p_party_id uuid,p_new_captain_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_party public.lol_destruction_parties%rowtype;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  select * into v_party from public.lol_destruction_parties where id=p_party_id for update;
  if not found then raise exception 'party_not_found'; end if;
  if v_party.captain_user_id<>v_user_id then raise exception 'forbidden'; end if;
  if v_party.status not in ('recruiting','rejected') then raise exception 'party_locked'; end if;
  if not exists (select 1 from public.lol_destruction_party_members m where m.party_id=p_party_id and m.user_id=p_new_captain_user_id) then
    raise exception 'new_captain_must_be_member';
  end if;
  update public.lol_destruction_parties set captain_user_id=p_new_captain_user_id,updated_at=now() where id=p_party_id;
  return true;
end;
$$;

create or replace function public.dissolve_lol_destruction_party(p_party_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_party public.lol_destruction_parties%rowtype;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  select * into v_party from public.lol_destruction_parties where id=p_party_id for update;
  if not found then raise exception 'party_not_found'; end if;
  if v_party.captain_user_id<>v_user_id then raise exception 'forbidden'; end if;
  if v_party.status not in ('recruiting','rejected') then raise exception 'party_locked'; end if;
  delete from public.lol_destruction_parties where id=p_party_id;
  return true;
end;
$$;

create or replace function public.submit_lol_destruction_party(p_party_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_party public.lol_destruction_parties%rowtype;
  v_count integer;
  v_approved integer;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  select * into v_party from public.lol_destruction_parties where id=p_party_id for update;
  if not found then raise exception 'party_not_found'; end if;
  if v_party.captain_user_id<>v_user_id then raise exception 'forbidden'; end if;
  if v_party.status not in ('recruiting','rejected') then raise exception 'party_locked'; end if;
  select count(*),count(*) filter (where r.verification_status='approved')
    into v_count,v_approved
  from public.lol_destruction_party_members m
  join public.lol_destruction_registrations r on r.id=m.registration_id
  where m.party_id=p_party_id;
  if v_count<>5 then raise exception 'party_requires_five_members'; end if;
  if v_approved<>5 then raise exception 'all_members_must_be_approved'; end if;
  update public.lol_destruction_parties set status='submitted',review_note='',updated_at=now() where id=p_party_id;
  return true;
end;
$$;

create or replace function public.review_lol_destruction_party(p_party_id uuid,p_approve boolean,p_note text default '')
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_party public.lol_destruction_parties%rowtype;
  v_count integer;
  v_approved integer;
  v_team_id uuid;
  v_team_name text;
begin
  if v_user_id is null or not exists (select 1 from public.profiles p where p.id=v_user_id and p.role='admin') then
    raise exception 'forbidden';
  end if;
  select * into v_party from public.lol_destruction_parties where id=p_party_id for update;
  if not found then raise exception 'party_not_found'; end if;
  if v_party.status<>'submitted' then raise exception 'party_not_submitted'; end if;
  if p_approve then
    select count(*),count(*) filter (where r.verification_status='approved')
      into v_count,v_approved
    from public.lol_destruction_party_members m
    join public.lol_destruction_registrations r on r.id=m.registration_id
    where m.party_id=p_party_id;
    if v_count<>5 or v_approved<>5 then raise exception 'party_members_not_eligible'; end if;
    v_team_name:=v_party.name;
    if exists(select 1 from public.lol_destruction_teams t where t.event_id=v_party.event_id and t.name=v_team_name) then
      v_team_name:=left(v_team_name,55)||' #'||left(v_party.id::text,4);
    end if;
    insert into public.lol_destruction_teams(event_id,name,captain_user_id)
    values(v_party.event_id,v_team_name,v_party.captain_user_id)
    returning id into v_team_id;
    insert into public.lol_destruction_team_members(team_id,registration_id,user_id)
    select v_team_id,m.registration_id,m.user_id
    from public.lol_destruction_party_members m where m.party_id=p_party_id;
    update public.lol_destruction_parties
      set status='approved',resulting_team_id=v_team_id,review_note=coalesce(p_note,''),updated_at=now()
      where id=p_party_id;
    return v_team_id;
  else
    update public.lol_destruction_parties
      set status='rejected',review_note=coalesce(p_note,''),updated_at=now()
      where id=p_party_id;
    return null;
  end if;
end;
$$;

create or replace function public.calculate_lol_destruction_event_scores(p_event_id uuid)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_updated integer;
begin
  if v_user_id is null or not exists (select 1 from public.profiles p where p.id=v_user_id and p.role='admin') then
    raise exception 'forbidden';
  end if;
  update public.lol_destruction_registrations r
  set
    tier_base_points = case
      when lower(r.tier) like '%challenger%' or r.tier ilike '%챌린저%' then 24
      when lower(r.tier) like '%grandmaster%' or r.tier ilike '%그랜드마스터%' or r.tier ilike '%그마%' then 19
      when lower(r.tier) like '%master%' or r.tier ilike '%마스터%' then 15
      when lower(r.tier) like '%diamond%' or r.tier ilike '%다이아%' then 11
      when lower(r.tier) like '%emerald%' or r.tier ilike '%에메랄드%' then 8
      when lower(r.tier) like '%platinum%' or r.tier ilike '%플래티넘%' then 6
      when lower(r.tier) like '%gold%' or r.tier ilike '%골드%' then 4
      when lower(r.tier) like '%silver%' or r.tier ilike '%실버%' then 3
      when lower(r.tier) like '%bronze%' or r.tier ilike '%브론즈%' then 2
      when lower(r.tier) like '%iron%' or r.tier ilike '%아이언%' then 1
      else 0 end,
    game_count_penalty = case
      when r.current_season_solo_games between 0 and 9 then 5
      when r.current_season_solo_games between 10 and 19 then 4
      when r.current_season_solo_games between 20 and 39 then 3
      when r.current_season_solo_games between 40 and 59 then 2
      when r.current_season_solo_games between 60 and 99 then 1
      else 0 end,
    low_games_tier_penalty = case
      when r.current_season_solo_games >= 20 then 0
      when lower(r.tier) like '%challenger%' or r.tier ilike '%챌린저%' then 5
      when lower(r.tier) like '%grandmaster%' or r.tier ilike '%그랜드마스터%' or r.tier ilike '%그마%' then 4
      when lower(r.tier) like '%master%' or r.tier ilike '%마스터%' then 3
      when lower(r.tier) like '%diamond%' or r.tier ilike '%다이아%' then 2
      when lower(r.tier) like '%emerald%' or r.tier ilike '%에메랄드%' then 1
      when lower(r.tier) like '%platinum%' or r.tier ilike '%플래티넘%' then 1
      else 0 end,
    balance_score =
      (case
        when lower(r.tier) like '%challenger%' or r.tier ilike '%챌린저%' then 24
        when lower(r.tier) like '%grandmaster%' or r.tier ilike '%그랜드마스터%' or r.tier ilike '%그마%' then 19
        when lower(r.tier) like '%master%' or r.tier ilike '%마스터%' then 15
        when lower(r.tier) like '%diamond%' or r.tier ilike '%다이아%' then 11
        when lower(r.tier) like '%emerald%' or r.tier ilike '%에메랄드%' then 8
        when lower(r.tier) like '%platinum%' or r.tier ilike '%플래티넘%' then 6
        when lower(r.tier) like '%gold%' or r.tier ilike '%골드%' then 4
        when lower(r.tier) like '%silver%' or r.tier ilike '%실버%' then 3
        when lower(r.tier) like '%bronze%' or r.tier ilike '%브론즈%' then 2
        when lower(r.tier) like '%iron%' or r.tier ilike '%아이언%' then 1 else 0 end)
      + (case
        when r.current_season_solo_games between 0 and 9 then 5
        when r.current_season_solo_games between 10 and 19 then 4
        when r.current_season_solo_games between 20 and 39 then 3
        when r.current_season_solo_games between 40 and 59 then 2
        when r.current_season_solo_games between 60 and 99 then 1 else 0 end)
      + (case
        when r.current_season_solo_games >= 20 then 0
        when lower(r.tier) like '%challenger%' or r.tier ilike '%챌린저%' then 5
        when lower(r.tier) like '%grandmaster%' or r.tier ilike '%그랜드마스터%' or r.tier ilike '%그마%' then 4
        when lower(r.tier) like '%master%' or r.tier ilike '%마스터%' then 3
        when lower(r.tier) like '%diamond%' or r.tier ilike '%다이아%' then 2
        when lower(r.tier) like '%emerald%' or r.tier ilike '%에메랄드%' then 1
        when lower(r.tier) like '%platinum%' or r.tier ilike '%플래티넘%' then 1 else 0 end)
      + coalesce(r.penalty_points,0),
    penalty_breakdown = jsonb_build_object(
      'tier_base_points',case
        when lower(r.tier) like '%challenger%' or r.tier ilike '%챌린저%' then 24
        when lower(r.tier) like '%grandmaster%' or r.tier ilike '%그랜드마스터%' or r.tier ilike '%그마%' then 19
        when lower(r.tier) like '%master%' or r.tier ilike '%마스터%' then 15
        when lower(r.tier) like '%diamond%' or r.tier ilike '%다이아%' then 11
        when lower(r.tier) like '%emerald%' or r.tier ilike '%에메랄드%' then 8
        when lower(r.tier) like '%platinum%' or r.tier ilike '%플래티넘%' then 6
        when lower(r.tier) like '%gold%' or r.tier ilike '%골드%' then 4
        when lower(r.tier) like '%silver%' or r.tier ilike '%실버%' then 3
        when lower(r.tier) like '%bronze%' or r.tier ilike '%브론즈%' then 2
        when lower(r.tier) like '%iron%' or r.tier ilike '%아이언%' then 1 else 0 end,
      'game_count',r.current_season_solo_games,
      'game_count_penalty',case
        when r.current_season_solo_games between 0 and 9 then 5
        when r.current_season_solo_games between 10 and 19 then 4
        when r.current_season_solo_games between 20 and 39 then 3
        when r.current_season_solo_games between 40 and 59 then 2
        when r.current_season_solo_games between 60 and 99 then 1 else 0 end,
      'low_games_tier_penalty',case
        when r.current_season_solo_games >= 20 then 0
        when lower(r.tier) like '%challenger%' or r.tier ilike '%챌린저%' then 5
        when lower(r.tier) like '%grandmaster%' or r.tier ilike '%그랜드마스터%' or r.tier ilike '%그마%' then 4
        when lower(r.tier) like '%master%' or r.tier ilike '%마스터%' then 3
        when lower(r.tier) like '%diamond%' or r.tier ilike '%다이아%' then 2
        when lower(r.tier) like '%emerald%' or r.tier ilike '%에메랄드%' then 1
        when lower(r.tier) like '%platinum%' or r.tier ilike '%플래티넘%' then 1 else 0 end,
      'manual_penalty_points',coalesce(r.penalty_points,0),
      'season_basis','2026 Season 3 solo queue'
    ),
    penalty_calculated_at=now(),
    updated_at=now()
  where r.event_id=p_event_id;
  get diagnostics v_updated = row_count;
  return v_updated;
end;
$$;

create or replace function public.record_lol_destruction_disciplinary_action(
  p_registration_id uuid,p_action_type text,p_note text default ''
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_registration public.lol_destruction_registrations%rowtype;
  v_record_id uuid;
begin
  if v_user_id is null or not exists (select 1 from public.profiles p where p.id=v_user_id and p.role='admin') then
    raise exception 'forbidden';
  end if;
  if p_action_type not in ('warning','no_show','withdrawal','reinstate','completed','note') then
    raise exception 'invalid_action';
  end if;
  select * into v_registration from public.lol_destruction_registrations where id=p_registration_id for update;
  if not found then raise exception 'registration_not_found'; end if;
  if p_action_type='no_show' then
    update public.lol_destruction_registrations set attendance_status='no_show',updated_at=now() where id=p_registration_id;
  elsif p_action_type='withdrawal' then
    update public.lol_destruction_registrations set attendance_status='withdrawn',updated_at=now() where id=p_registration_id;
  elsif p_action_type='reinstate' then
    update public.lol_destruction_registrations set attendance_status='registered',updated_at=now() where id=p_registration_id;
  elsif p_action_type='completed' then
    update public.lol_destruction_registrations set attendance_status='completed',updated_at=now() where id=p_registration_id;
  end if;
  insert into public.lol_destruction_disciplinary_records(event_id,registration_id,user_id,action_type,note,created_by)
  values(v_registration.event_id,v_registration.id,v_registration.user_id,p_action_type,coalesce(p_note,''),v_user_id)
  returning id into v_record_id;
  return v_record_id;
end;
$$;

create or replace function public.generate_lol_destruction_bracket(p_event_id uuid)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_team_ids uuid[];
  v_count integer;
  v_round_matches integer;
  v_match integer;
  v_first integer;
  v_second integer;
  v_created integer := 0;
begin
  if v_user_id is null or not exists (select 1 from public.profiles p where p.id=v_user_id and p.role='admin') then
    raise exception 'forbidden';
  end if;
  if exists(select 1 from public.lol_destruction_matches m where m.event_id=p_event_id) then
    raise exception 'bracket_already_exists';
  end if;
  select array_agg(t.id order by random()) into v_team_ids
  from public.lol_destruction_teams t
  where t.event_id=p_event_id;
  v_count:=coalesce(cardinality(v_team_ids),0);
  if v_count<2 then raise exception 'at_least_two_approved_teams_required'; end if;
  v_round_matches:=(v_count+1)/2;
  for v_match in 1..v_round_matches loop
    v_first:=(v_match-1)*2+1;
    v_second:=v_first+1;
    if v_second<=v_count then
      insert into public.lol_destruction_matches(event_id,round_number,match_number,team_a_id,team_b_id,status)
      values(p_event_id,1,v_match,v_team_ids[v_first],v_team_ids[v_second],'scheduled');
    else
      insert into public.lol_destruction_matches(event_id,round_number,match_number,team_a_id,status,winner_team_id)
      values(p_event_id,1,v_match,v_team_ids[v_first],'finished',v_team_ids[v_first]);
    end if;
    v_created:=v_created+1;
  end loop;
  update public.lol_destruction_events set status='ongoing',updated_at=now() where id=p_event_id;
  return v_created;
end;
$$;

create or replace function public.record_lol_destruction_match_result(
  p_match_id uuid,p_score_a integer,p_score_b integer
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_match public.lol_destruction_matches%rowtype;
  v_winners uuid[];
  v_winner_count integer;
  v_pending integer;
  v_next_round integer;
  v_match_number integer;
  v_first uuid;
  v_second uuid;
  v_created integer;
begin
  if v_user_id is null or not exists (select 1 from public.profiles p where p.id=v_user_id and p.role='admin') then
    raise exception 'forbidden';
  end if;
  if p_score_a<0 or p_score_b<0 or p_score_a=p_score_b then raise exception 'invalid_match_score'; end if;
  select * into v_match from public.lol_destruction_matches where id=p_match_id for update;
  if not found then raise exception 'match_not_found'; end if;
  if v_match.status='finished' then raise exception 'match_already_finished'; end if;
  if v_match.team_a_id is null or v_match.team_b_id is null then raise exception 'match_teams_not_ready'; end if;
  update public.lol_destruction_matches
  set score_a=p_score_a,score_b=p_score_b,status='finished',
      winner_team_id=case when p_score_a>p_score_b then team_a_id else team_b_id end,
      updated_at=now()
  where id=p_match_id
  returning * into v_match;

  select count(*) into v_pending
  from public.lol_destruction_matches
  where event_id=v_match.event_id and round_number=v_match.round_number and status<>'finished';
  if v_pending=0 then
    select array_agg(winner_team_id order by match_number) into v_winners
    from public.lol_destruction_matches
    where event_id=v_match.event_id and round_number=v_match.round_number and winner_team_id is not null;
    v_winner_count:=coalesce(cardinality(v_winners),0);
    if v_winner_count=1 then
      update public.lol_destruction_events set status='finished',updated_at=now() where id=v_match.event_id;
    elsif v_winner_count>1 then
      v_next_round:=v_match.round_number+1;
      if not exists(select 1 from public.lol_destruction_matches where event_id=v_match.event_id and round_number=v_next_round) then
        v_created:=0;
        for v_match_number in 1..((v_winner_count+1)/2) loop
          v_first:=(v_match_number-1)*2+1;
          v_second:=v_first+1;
          if v_second<=v_winner_count then
            insert into public.lol_destruction_matches(event_id,round_number,match_number,team_a_id,team_b_id,status)
            values(v_match.event_id,v_next_round,v_match_number,v_winners[v_first],v_winners[v_second],'scheduled');
          else
            insert into public.lol_destruction_matches(event_id,round_number,match_number,team_a_id,status,winner_team_id)
            values(v_match.event_id,v_next_round,v_match_number,v_winners[v_first],'finished',v_winners[v_first]);
          end if;
          v_created:=v_created+1;
        end loop;
      end if;
    end if;
  end if;
  return v_match.winner_team_id;
end;
$$;

revoke all on function public.create_lol_destruction_party(uuid,text) from public, anon;
revoke all on function public.join_lol_destruction_party(uuid) from public, anon;
revoke all on function public.leave_lol_destruction_party(uuid) from public, anon;
revoke all on function public.kick_lol_destruction_party_member(uuid,uuid) from public, anon;
revoke all on function public.transfer_lol_destruction_party_leader(uuid,uuid) from public, anon;
revoke all on function public.dissolve_lol_destruction_party(uuid) from public, anon;
revoke all on function public.submit_lol_destruction_party(uuid) from public, anon;
revoke all on function public.review_lol_destruction_party(uuid,boolean,text) from public, anon;
revoke all on function public.calculate_lol_destruction_event_scores(uuid) from public, anon;
revoke all on function public.record_lol_destruction_disciplinary_action(uuid,text,text) from public, anon;
revoke all on function public.generate_lol_destruction_bracket(uuid) from public, anon;
revoke all on function public.record_lol_destruction_match_result(uuid,integer,integer) from public, anon;

grant execute on function public.create_lol_destruction_party(uuid,text) to authenticated;
grant execute on function public.join_lol_destruction_party(uuid) to authenticated;
grant execute on function public.leave_lol_destruction_party(uuid) to authenticated;
grant execute on function public.kick_lol_destruction_party_member(uuid,uuid) to authenticated;
grant execute on function public.transfer_lol_destruction_party_leader(uuid,uuid) to authenticated;
grant execute on function public.dissolve_lol_destruction_party(uuid) to authenticated;
grant execute on function public.submit_lol_destruction_party(uuid) to authenticated;
grant execute on function public.review_lol_destruction_party(uuid,boolean,text) to authenticated;
grant execute on function public.calculate_lol_destruction_event_scores(uuid) to authenticated;
grant execute on function public.record_lol_destruction_disciplinary_action(uuid,text,text) to authenticated;
grant execute on function public.generate_lol_destruction_bracket(uuid) to authenticated;
grant execute on function public.record_lol_destruction_match_result(uuid,integer,integer) to authenticated;
