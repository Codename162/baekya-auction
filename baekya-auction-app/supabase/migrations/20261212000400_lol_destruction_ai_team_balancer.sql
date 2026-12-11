-- Atomically replace pre-made party groups with AI-balanced five-player teams.
-- Existing member rows are reassigned so registration history and participant data remain intact.
create or replace function public.apply_lol_destruction_ai_teams(
  p_event_id uuid,
  p_teams jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_team_count integer;
  v_assignment_count integer;
  v_new_team_id uuid;
  v_team_number integer;
  v_team jsonb;
  v_team_map jsonb := '{}'::jsonb;
  v_new_team_ids uuid[] := array[]::uuid[];
  v_suffix text;
  v_result jsonb;
begin
  if auth.uid() is null or not exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'admin'
  ) then
    raise exception 'forbidden';
  end if;

  if jsonb_typeof(p_teams) <> 'array' then
    raise exception 'invalid_team_payload';
  end if;

  v_team_count := jsonb_array_length(p_teams);
  if v_team_count < 2 then
    raise exception 'at_least_two_teams_required';
  end if;

  if not exists (
    select 1 from public.lol_destruction_events e
    where e.id = p_event_id and e.status = 'closed'
  ) then
    raise exception 'event_must_be_closed';
  end if;

  if exists (
    select 1 from public.lol_destruction_matches m where m.event_id = p_event_id
  ) then
    raise exception 'matches_already_created';
  end if;

  if exists (
    select 1
    from public.lol_destruction_team_members tm
    join public.lol_destruction_teams t on t.id = tm.team_id
    where t.event_id = p_event_id and tm.membership_status = 'pending'
  ) then
    raise exception 'pending_party_requests';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_teams) with ordinality as team(value, team_number)
    where jsonb_typeof(team.value->'registration_ids') <> 'array'
       or jsonb_array_length(team.value->'registration_ids') <> 5
  ) then
    raise exception 'each_team_must_have_five_members';
  end if;

  with assignments as (
    select
      team.team_number::integer as team_number,
      member.registration_id::uuid as registration_id
    from jsonb_array_elements(p_teams) with ordinality as team(value, team_number)
    cross join lateral jsonb_array_elements_text(team.value->'registration_ids') as member(registration_id)
  )
  select count(*), count(distinct registration_id)
    into v_assignment_count, v_team_number
  from assignments;

  if v_assignment_count <> v_team_count * 5 or v_assignment_count <> v_team_number then
    raise exception 'duplicate_or_invalid_registration_assignment';
  end if;

  if exists (
    with assignments as (
      select member.registration_id::uuid as registration_id
      from jsonb_array_elements(p_teams) as team(value)
      cross join lateral jsonb_array_elements_text(team.value->'registration_ids') as member(registration_id)
    )
    select 1
    from assignments a
    left join public.lol_destruction_registrations r on r.id = a.registration_id
    where r.id is null
       or r.event_id <> p_event_id
       or r.verification_status <> 'approved'
       or coalesce(r.attendance_status, 'registered') not in ('registered', 'checked_in')
  ) then
    raise exception 'team_member_not_eligible';
  end if;

  if exists (
    with assignments as (
      select member.registration_id::uuid as registration_id
      from jsonb_array_elements(p_teams) as team(value)
      cross join lateral jsonb_array_elements_text(team.value->'registration_ids') as member(registration_id)
    )
    select 1
    from public.lol_destruction_registrations r
    where r.event_id = p_event_id
      and r.verification_status = 'approved'
      and coalesce(r.attendance_status, 'registered') in ('registered', 'checked_in')
      and not exists (select 1 from assignments a where a.registration_id = r.id)
  ) then
    raise exception 'approved_participant_missing';
  end if;

  if exists (
    select 1
    from public.lol_destruction_team_members tm
    join public.lol_destruction_teams t on t.id = tm.team_id
    where t.event_id = p_event_id
      and tm.membership_status = 'approved'
      and not exists (
        select 1
        from jsonb_array_elements(p_teams) as team(value)
        cross join lateral jsonb_array_elements_text(team.value->'registration_ids') as member(registration_id)
        where member.registration_id::uuid = tm.registration_id
      )
  ) then
    raise exception 'party_member_missing';
  end if;

  if exists (
    with assignments as (
      select
        team.team_number::integer as team_number,
        member.registration_id::uuid as registration_id
      from jsonb_array_elements(p_teams) with ordinality as team(value, team_number)
      cross join lateral jsonb_array_elements_text(team.value->'registration_ids') as member(registration_id)
    )
    select 1
    from public.lol_destruction_team_members tm
    join public.lol_destruction_teams t on t.id = tm.team_id
    join assignments a on a.registration_id = tm.registration_id
    where t.event_id = p_event_id
      and tm.membership_status = 'approved'
    group by tm.team_id
    having count(distinct a.team_number) > 1
  ) then
    raise exception 'party_would_be_split';
  end if;

  for v_team, v_team_number in
    select value, ordinality::integer
    from jsonb_array_elements(p_teams) with ordinality
  loop
    v_suffix := substr(replace(gen_random_uuid()::text, '-', ''), 1, 4);
    insert into public.lol_destruction_teams(event_id, name, captain_user_id)
    values (p_event_id, format('AI %s팀 · %s', v_team_number, v_suffix), null)
    returning id into v_new_team_id;

    v_new_team_ids := array_append(v_new_team_ids, v_new_team_id);
    v_team_map := v_team_map || jsonb_build_object(v_team_number::text, v_new_team_id::text);
  end loop;

  with assignments as (
    select
      team.team_number::integer as team_number,
      member.registration_id::uuid as registration_id
    from jsonb_array_elements(p_teams) with ordinality as team(value, team_number)
    cross join lateral jsonb_array_elements_text(team.value->'registration_ids') as member(registration_id)
  )
  update public.lol_destruction_team_members tm
  set team_id = (v_team_map->>a.team_number::text)::uuid,
      membership_status = 'approved',
      reviewed_by = auth.uid(),
      reviewed_at = now()
  from assignments a
  where tm.registration_id = a.registration_id;

  with assignments as (
    select
      team.team_number::integer as team_number,
      member.registration_id::uuid as registration_id
    from jsonb_array_elements(p_teams) with ordinality as team(value, team_number)
    cross join lateral jsonb_array_elements_text(team.value->'registration_ids') as member(registration_id)
  )
  insert into public.lol_destruction_team_members(
    team_id, registration_id, membership_status, reviewed_by, reviewed_at
  )
  select
    (v_team_map->>a.team_number::text)::uuid,
    a.registration_id,
    'approved',
    auth.uid(),
    now()
  from assignments a
  where not exists (
    select 1 from public.lol_destruction_team_members tm
    where tm.registration_id = a.registration_id
  );

  delete from public.lol_destruction_team_members tm
  using public.lol_destruction_teams t
  where tm.team_id = t.id
    and t.event_id = p_event_id
    and tm.membership_status <> 'approved';

  delete from public.lol_destruction_teams t
  where t.event_id = p_event_id
    and not (t.id = any(v_new_team_ids));

  select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.created_at)
    into v_result
  from public.lol_destruction_teams t
  where t.id = any(v_new_team_ids);

  return jsonb_build_object(
    'ok', true,
    'team_count', v_team_count,
    'member_count', v_assignment_count,
    'teams', coalesce(v_result, '[]'::jsonb)
  );
end;
$$;

revoke all on function public.apply_lol_destruction_ai_teams(uuid, jsonb) from public;
grant execute on function public.apply_lol_destruction_ai_teams(uuid, jsonb) to authenticated;
