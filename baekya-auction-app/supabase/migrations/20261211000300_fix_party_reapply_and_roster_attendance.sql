-- Correct re-application after a rejected party request and expose attendance state in the safe party roster RPC.
drop function if exists public.get_lol_destruction_parties(uuid);
create function public.get_lol_destruction_parties(p_event_id uuid)
returns table (
  team_id uuid, event_id uuid, party_name text, captain_user_id uuid, created_at timestamptz,
  membership_id uuid, registration_id uuid, member_user_id uuid, discord_username text,
  avatar_url text, riot_id text, tier text, current_season_solo_games integer,
  penalty_points numeric, membership_status text, attendance_status text, reviewed_at timestamptz
)
language plpgsql security definer set search_path = public, auth, pg_temp
as $$
begin
  if auth.uid() is null then raise exception 'authentication_required'; end if;
  return query
  select t.id, t.event_id, t.name, t.captain_user_id, t.created_at,
         tm.id, r.id, r.user_id, p.discord_username, p.avatar_url,
         r.riot_id, r.tier, r.current_season_solo_games, r.penalty_points,
         tm.membership_status, r.attendance_status, tm.reviewed_at
  from public.lol_destruction_teams t
  left join public.lol_destruction_team_members tm on tm.team_id=t.id
  left join public.lol_destruction_registrations r on r.id=tm.registration_id
  left join public.profiles p on p.id=r.user_id
  where t.event_id=p_event_id
  order by t.created_at, tm.created_at;
end;
$$;

create or replace function public.request_lol_destruction_party_join(p_team_id uuid)
returns uuid language plpgsql security definer set search_path = public, auth, pg_temp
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
    where event_id=v_event and user_id=v_user and verification_status='approved' and attendance_status='registered';
  if v_registration is null then raise exception 'approved_registration_required'; end if;
  if exists (
    select 1 from public.lol_destruction_team_members tm
    join public.lol_destruction_teams t on t.id=tm.team_id
    where tm.registration_id=v_registration and t.id<>p_team_id
      and tm.membership_status in ('pending','approved')
  ) then raise exception 'already_in_party'; end if;
  delete from public.lol_destruction_team_members
    where registration_id=v_registration and membership_status='rejected';
  select id into v_membership from public.lol_destruction_team_members
    where registration_id=v_registration and team_id=p_team_id;
  if v_membership is not null then raise exception 'party_request_exists'; end if;
  select count(*) into v_count from public.lol_destruction_team_members
    where team_id=p_team_id and membership_status in ('pending','approved');
  if v_count >= 5 then raise exception 'party_full'; end if;
  insert into public.lol_destruction_team_members(team_id,registration_id,membership_status)
    values(p_team_id,v_registration,'pending') returning id into v_membership;
  return v_membership;
end;
$$;

revoke all on function public.get_lol_destruction_parties(uuid) from public,anon;
grant execute on function public.get_lol_destruction_parties(uuid) to authenticated;
revoke all on function public.request_lol_destruction_party_join(uuid) from public,anon;
grant execute on function public.request_lol_destruction_party_join(uuid) to authenticated;