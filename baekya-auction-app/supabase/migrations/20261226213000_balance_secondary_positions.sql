-- Rebalance preferred and secondary lanes together. Preserve the previous function for rollback.
do $migration$
declare
  v_definition text;
  v_old text;
  v_new text;
begin
  select pg_get_functiondef('public.assign_community_match_teams(uuid)'::regprocedure)
    into v_definition;

  v_old := $old$
      case when m.primary_position is null then 99 else (
        select count(*) from public.community_match_members other
        where other.match_room_id = p_room_id and other.status = 'approved'
          and other.primary_position = m.primary_position
      ) end as primary_role_population,
      case
        when m.primary_position is null and m.secondary_position is null then 99
        when m.secondary_position is null then 1 else 2
      end as role_choice_count
$old$;
  v_new := $new$
      (
        select count(*) from public.community_match_members other
        where other.match_room_id = p_room_id and other.status = 'approved'
          and (
            other.primary_position = m.primary_position
            or other.secondary_position = m.primary_position
            or other.primary_position = m.secondary_position
            or other.secondary_position = m.secondary_position
          )
      ) as role_population,
      case
        when m.primary_position is null and m.secondary_position is null then 99
        when m.primary_position is null or m.secondary_position is null then 1
        when m.primary_position = m.secondary_position then 1
        else 2
      end as role_choice_count
$new$;
  if position(v_old in v_definition) = 0 then
    raise exception 'Could not locate the expected role preference block; no changes applied.';
  end if;
  v_definition := replace(v_definition, v_old, v_new);
  v_definition := replace(v_definition,
    'order by role_choice_count asc, primary_role_population asc, skill desc, random()',
    'order by role_choice_count asc, role_population asc, skill desc, random()');

  v_old := $old$
        coalesce(skill_totals.team_skill,0)::numeric as team_skill,
        grade_totals.grade_count
$old$;
  v_new := $new$
        coalesce(skill_totals.team_skill,0)::numeric as team_skill,
        grade_totals.grade_count,
        (
          select count(*)::integer
          from public.community_match_members flexible
          where flexible.match_room_id = p_room_id and flexible.status = 'approved'
            and (
              (flexible.primary_position = roles.position and flexible.secondary_position is null)
              or (flexible.secondary_position = roles.position and flexible.primary_position is null)
              or (flexible.primary_position = roles.position and flexible.secondary_position = roles.position)
            )
        ) as role_scarcity
$new$;
  if position(v_old in v_definition) = 0 then
    raise exception 'Could not locate the expected team candidate block; no changes applied.';
  end if;
  v_definition := replace(v_definition, v_old, v_new);
  v_definition := replace(v_definition,
    'candidate.duplicate_role asc,',
    'candidate.duplicate_role asc, candidate.role_scarcity asc,');
  v_definition := replace(v_definition,
    'candidate.priority asc, random()',
    'candidate.priority asc, random()');

  if position('role_scarcity' in v_definition) = 0
     or position('role_population' in v_definition) = 0 then
    raise exception 'Secondary-lane balancing changes were not fully applied.';
  end if;
  execute v_definition;
end;
$migration$;
