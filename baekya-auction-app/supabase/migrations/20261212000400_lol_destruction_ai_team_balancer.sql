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
  v_registration record;
  v_rank text;
  v_tier_key text;
  v_tier_points integer;
  v_division_points integer;
  v_games integer;
  v_game_bracket integer;
  v_game_penalty integer;
  v_team_score integer;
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

  -- Enforce the same individual tier + solo-game score rules on the database side.
  for v_team, v_team_number in
    select value, ordinality::integer
    from jsonb_array_elements(p_teams) with ordinality
  loop
    v_team_score := 0;
    for v_registration in
      select r.*
      from jsonb_array_elements_text(v_team->'registration_ids') as member(registration_id)
      join public.lol_destruction_registrations r on r.id = member.registration_id::uuid
    loop
      v_rank := upper(coalesce(nullif(v_registration.peak_tier, ''), v_registration.tier, ''));
      v_tier_key := case
        when v_rank like '%GRANDMASTER%' or v_rank like '%그랜드마스터%' then 'GRANDMASTER'
        when v_rank like '%CHALLENGER%' or v_rank like '%챌린저%' then 'CHALLENGER'
        when v_rank like '%MASTER%' or v_rank like '%마스터%' then 'MASTER'
        when v_rank like '%DIAMOND%' or v_rank like '%다이아몬드%' or v_rank like '%다이아%' then 'DIAMOND'
        when v_rank like '%EMERALD%' or v_rank like '%에메랄드%' then 'EMERALD'
        when v_rank like '%PLATINUM%' or v_rank like '%플래티넘%' then 'PLATINUM'
        when v_rank like '%GOLD%' or v_rank like '%골드%' then 'GOLD'
        when v_rank like '%SILVER%' or v_rank like '%실버%' then 'SILVER'
        when v_rank like '%BRONZE%' or v_rank like '%브론즈%' then 'BRONZE'
        when v_rank like '%IRON%' or v_rank like '%아이언%' then 'IRON'
        else null
      end;

      if v_tier_key is null then
        raise exception 'unverified_player_score';
      end if;

      if v_tier_key = 'MASTER' then
        v_tier_points := 32;
      elsif v_tier_key = 'GRANDMASTER' then
        v_tier_points := 36;
      elsif v_tier_key = 'CHALLENGER' then
        v_tier_points := 40;
      else
        v_division_points := case
          when v_rank ~ '(^|[^A-Z])IV([^A-Z]|$)' or v_rank ~ '(^|[^0-9])4([^0-9]|$)' then 0
          when v_rank ~ '(^|[^A-Z])III([^A-Z]|$)' or v_rank ~ '(^|[^0-9])3([^0-9]|$)' then 1
          when v_rank ~ '(^|[^A-Z])II([^A-Z]|$)' or v_rank ~ '(^|[^0-9])2([^0-9]|$)' then 2
          when v_rank ~ '(^|[^A-Z])I([^A-Z]|$)' or v_rank ~ '(^|[^0-9])1([^0-9]|$)' then 3
          else null
        end;
        if v_division_points is null then
          raise exception 'unverified_player_score';
        end if;
        v_tier_points := case v_tier_key
          when 'IRON' then 1
          when 'BRONZE' then 5
          when 'SILVER' then 9
          when 'GOLD' then 13
          when 'PLATINUM' then 17
          when 'EMERALD' then 21
          when 'DIAMOND' then 25
        end + v_division_points;
      end if;

      v_games := v_registration.current_season_solo_games;
      if v_games is null or v_games < 0 then
        raise exception 'unverified_player_score';
      end if;
      v_game_bracket := case
        when v_games <= 9 then 0
        when v_games <= 24 then 1
        when v_games <= 49 then 2
        when v_games <= 99 then 3
        else 4
      end;
      v_game_penalty := case
        when v_tier_key in ('IRON', 'BRONZE') then (array[4,3,2,1,0])[v_game_bracket + 1]
        when v_tier_key in ('SILVER', 'GOLD') then (array[6,4,3,1,0])[v_game_bracket + 1]
        when v_tier_key in ('PLATINUM', 'EMERALD') then (array[10,7,4,2,0])[v_game_bracket + 1]
        when v_tier_key = 'DIAMOND' then (array[14,10,6,3,0])[v_game_bracket + 1]
        when v_tier_key = 'MASTER' then (array[18,13,8,4,0])[v_game_bracket + 1]
        else (array[20,15,10,5,0])[v_game_bracket + 1]
      end;
      v_team_score := v_team_score + v_tier_points + v_game_penalty;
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
