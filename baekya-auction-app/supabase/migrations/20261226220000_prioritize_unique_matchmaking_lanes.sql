-- Prefer a unique lane across all teams before balancing roster size and grade counts.
-- This prevents a lower-priority duplicate lane from being chosen while another team
-- still has a viable non-duplicate lane for the same player.
do $migration$
declare
  v_definition text;
  v_old text := $old$
    order by candidate.player_count asc, candidate.grade_count asc,
      candidate.duplicate_role asc, candidate.role_scarcity asc,
$old$;
  v_new text := $new$
    order by candidate.duplicate_role asc, candidate.role_scarcity asc,
      candidate.player_count asc, candidate.grade_count asc,
$new$;
begin
  select pg_get_functiondef('public.assign_community_match_teams(uuid)'::regprocedure)
    into v_definition;

  if position(v_old in v_definition) = 0 then
    raise exception 'Expected candidate ordering not found; migration aborted without changing the function.';
  end if;

  v_definition := replace(v_definition, v_old, v_new);

  if position('order by candidate.duplicate_role asc, candidate.role_scarcity asc,' in v_definition) = 0 then
    raise exception 'Duplicate-lane priority verification failed; migration aborted.';
  end if;

  execute v_definition;
end;
$migration$;
