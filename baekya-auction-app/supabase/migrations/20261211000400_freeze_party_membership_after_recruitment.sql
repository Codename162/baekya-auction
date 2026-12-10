-- Freeze party membership changes once recruitment closes.
create or replace function public.review_lol_destruction_party_member(p_membership_id uuid, p_approve boolean)
returns boolean language plpgsql security definer set search_path = public, auth, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_team uuid;
  v_event uuid;
  v_captain uuid;
  v_status text;
  v_event_status text;
  v_count integer;
begin
  if v_user is null then raise exception 'authentication_required'; end if;
  select tm.team_id,t.captain_user_id,tm.membership_status,t.event_id
    into v_team,v_captain,v_status,v_event
  from public.lol_destruction_team_members tm
  join public.lol_destruction_teams t on t.id=tm.team_id
  where tm.id=p_membership_id for update of tm,t;
  if v_team is null then raise exception 'party_request_not_found'; end if;
  if v_captain <> v_user then raise exception 'forbidden'; end if;
  select status into v_event_status from public.lol_destruction_events where id=v_event;
  if v_event_status is distinct from 'recruiting' then raise exception 'event_not_recruiting'; end if;
  if v_status <> 'pending' then raise exception 'party_request_not_pending'; end if;
  if p_approve then
    select count(*) into v_count from public.lol_destruction_team_members
      where team_id=v_team and membership_status='approved';
    if v_count >= 5 then raise exception 'party_full'; end if;
    update public.lol_destruction_team_members
      set membership_status='approved',reviewed_by=v_user,reviewed_at=now()
      where id=p_membership_id;
  else
    update public.lol_destruction_team_members
      set membership_status='rejected',reviewed_by=v_user,reviewed_at=now()
      where id=p_membership_id;
  end if;
  return true;
end;
$$;

create or replace function public.leave_lol_destruction_party(p_membership_id uuid)
returns boolean language plpgsql security definer set search_path = public, auth, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_captain uuid;
  v_member uuid;
  v_event uuid;
  v_event_status text;
begin
  if v_user is null then raise exception 'authentication_required'; end if;
  select t.captain_user_id,r.user_id,t.event_id into v_captain,v_member,v_event
  from public.lol_destruction_team_members tm
  join public.lol_destruction_teams t on t.id=tm.team_id
  join public.lol_destruction_registrations r on r.id=tm.registration_id
  where tm.id=p_membership_id;
  if v_member <> v_user then raise exception 'forbidden'; end if;
  if v_captain = v_user then raise exception 'captain_must_disband_party'; end if;
  select status into v_event_status from public.lol_destruction_events where id=v_event;
  if v_event_status is distinct from 'recruiting' then raise exception 'event_not_recruiting'; end if;
  delete from public.lol_destruction_team_members where id=p_membership_id;
  return true;
end;
$$;

revoke all on function public.review_lol_destruction_party_member(uuid,boolean) from public,anon;
grant execute on function public.review_lol_destruction_party_member(uuid,boolean) to authenticated;
revoke all on function public.leave_lol_destruction_party(uuid) from public,anon;
grant execute on function public.leave_lol_destruction_party(uuid) to authenticated;