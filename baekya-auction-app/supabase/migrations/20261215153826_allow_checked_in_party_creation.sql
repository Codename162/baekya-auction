create or replace function public.create_lol_destruction_party(p_event_id uuid, p_name text)
returns uuid
language plpgsql
security definer
set search_path to 'public', 'auth', 'pg_temp'
as $function$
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
    where event_id=p_event_id and user_id=v_user
      and verification_status='approved'
      and attendance_status in ('registered','checked_in');
  if v_registration is null then raise exception 'approved_registration_required'; end if;
  if exists (select 1 from public.lol_destruction_team_members tm
    join public.lol_destruction_registrations r on r.id=tm.registration_id
    where r.event_id=p_event_id and r.user_id=v_user and tm.membership_status in ('pending','approved'))
    then raise exception 'already_in_party'; end if;
  insert into public.lol_destruction_teams(event_id,name,captain_user_id)
    values(p_event_id,trim(p_name),v_user) returning id into v_team;
  insert into public.lol_destruction_team_members(team_id,registration_id,membership_status,reviewed_by,reviewed_at)
    values(v_team,v_registration,'approved',v_user,now());
  return v_team;
end;
$function$;
