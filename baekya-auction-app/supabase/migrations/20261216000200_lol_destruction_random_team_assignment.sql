-- Keep member-created parties together and randomly fill remaining team slots.
-- The existing secured function continues to enforce eligibility, five-player teams,
-- party integrity, and the 100-point team limit. This wrapper only changes the mode
-- and visible team names, while retaining a party captain when that party is present.
create or replace function public.apply_lol_destruction_random_teams(
  p_event_id uuid,
  p_teams jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $random_team_function$
declare
  v_result jsonb;
  v_party_captains jsonb := '{}'::jsonb;
begin
  if auth.uid() is null or not exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'admin'
  ) then
    raise exception 'forbidden';
  end if;

  select coalesce(
    jsonb_object_agg(tm.registration_id::text, t.captain_user_id::text),
    '{}'::jsonb
  )
  into v_party_captains
  from public.lol_destruction_team_members tm
  join public.lol_destruction_teams t on t.id = tm.team_id
  where t.event_id = p_event_id
    and tm.membership_status = 'approved'
    and t.captain_user_id is not null;

  v_result := public.apply_lol_destruction_ai_teams(p_event_id, p_teams);

  with ranked_teams as (
    select
      t.id,
      row_number() over (order by t.created_at, t.id) as team_number
    from public.lol_destruction_teams t
    where t.event_id = p_event_id
      and t.name like 'AI %팀 · %'
  )
  update public.lol_destruction_teams t
  set
    name = format('랜덤 %s팀', ranked_teams.team_number),
    captain_user_id = (
      select (v_party_captains ->> tm.registration_id::text)::uuid
      from public.lol_destruction_team_members tm
      where tm.team_id = t.id
        and v_party_captains ? tm.registration_id::text
      order by tm.created_at, tm.registration_id
      limit 1
    )
  from ranked_teams
  where t.id = ranked_teams.id;

  select v_result || jsonb_build_object(
    'teams',
    coalesce(
      jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.created_at, t.id),
      '[]'::jsonb
    )
  )
  into v_result
  from public.lol_destruction_teams t
  where t.event_id = p_event_id;

  return v_result || jsonb_build_object('assignment_mode', 'random');
end;
$random_team_function$;

revoke all on function public.apply_lol_destruction_ai_teams(uuid, jsonb) from public, authenticated;
revoke all on function public.apply_lol_destruction_random_teams(uuid, jsonb) from public;
grant execute on function public.apply_lol_destruction_random_teams(uuid, jsonb) to authenticated;
