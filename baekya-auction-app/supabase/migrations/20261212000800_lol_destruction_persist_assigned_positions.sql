alter table public.lol_destruction_team_members
  add column if not exists assigned_position text
  check (assigned_position is null or assigned_position in ('TOP','JUNGLE','MID','ADC','SUPPORT'));

CREATE OR REPLACE FUNCTION public.apply_lol_destruction_ai_teams(p_event_id uuid, p_teams jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  v_registration record;
  v_rank text;
  v_tier_key text;
  v_tier_points integer;
  v_division_points integer;
  v_games integer;
  v_game_bracket integer;
  v_game_penalty integer;
  v_team_score integer;
  v_position text;
  v_player_score integer;
  v_position_count integer;
  v_unique_position_count integer;
begin
  if auth.uid() is null or not exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'admin'
  ) then
    raise exception 'forbidden';
  end if;

  if p_teams is null or jsonb_typeof(p_teams) is distinct from 'array' then
    raise exception 'invalid_team_payload';
  end if;

  v_team_count := jsonb_array_length(p_teams);
  if v_team_count < 2 then
    raise exception 'at_least_two_teams_required';
  end if;

  perform 1
  from public.lol_destruction_events e
  where e.id = p_event_id and e.status = 'closed'
  for update;
  if not found then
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
    where case
      when jsonb_typeof(team.value->'registration_ids') = 'array'
        then jsonb_array_length(team.value->'registration_ids')
      else -1
    end <> 5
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
    join public.lol_destruction_registrations r on r.id = tm.registration_id
    where t.event_id = p_event_id
      and tm.membership_status = 'approved'
      and r.verification_status = 'approved'
      and coalesce(r.attendance_status, 'registered') in ('registered', 'checked_in')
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

  -- Enforce the published role-specific point table on the database side.
  for v_team, v_team_number in
    select value, ordinality::integer
    from jsonb_array_elements(p_teams) with ordinality
  loop
    if jsonb_typeof(v_team->'assigned_positions') is distinct from 'object' then
      raise exception 'invalid_assigned_positions';
    end if;
    select count(*), count(distinct value)
      into v_position_count, v_unique_position_count
    from jsonb_each_text(v_team->'assigned_positions')
    where upper(value) in ('TOP','JUNGLE','MID','ADC','SUPPORT');
    if v_position_count <> 5 or v_unique_position_count <> 5 then
      raise exception 'invalid_assigned_positions';
    end if;
    v_team_score := 0;
    for v_registration in
      select r.*
      from jsonb_array_elements_text(v_team->'registration_ids') as member(registration_id)
      join public.lol_destruction_registrations r on r.id = member.registration_id::uuid
    loop
      v_position := upper(coalesce(v_team->'assigned_positions'->>v_registration.id::text, ''));
      v_player_score := public.lol_destruction_position_score(
        coalesce(nullif(v_registration.peak_tier, ''), v_registration.tier),
        v_position
      );
      if v_player_score is null then
        raise exception 'unverified_player_score';
      end if;
      v_team_score := v_team_score + v_player_score;
    end loop;
    if v_team_score > 100 then
      raise exception 'team_score_exceeds_limit';
    end if;
  end loop;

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
      assigned_position = upper((select team.value->'assigned_positions'->>a.registration_id::text from jsonb_array_elements(p_teams) with ordinality as team(value, team_number) where team.team_number::integer = a.team_number)),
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
    team_id, registration_id, assigned_position, membership_status, reviewed_by, reviewed_at
  )
  select
    (v_team_map->>a.team_number::text)::uuid,
    a.registration_id,
    upper((select team.value->'assigned_positions'->>a.registration_id::text from jsonb_array_elements(p_teams) with ordinality as team(value, team_number) where team.team_number::integer = a.team_number)),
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
$function$

