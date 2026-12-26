-- Restore the previous candidate ordering.
do $rollback$
declare
  v_definition text;
  v_old text := $old$
    order by candidate.duplicate_role asc, candidate.role_scarcity asc,
      candidate.player_count asc, candidate.grade_count asc,
$new$;
  v_new text := $new$
    order by candidate.player_count asc, candidate.grade_count asc,
      candidate.duplicate_role asc, candidate.role_scarcity asc,
$new$;
begin
  select pg_get_functiondef('public.assign_community_match_teams(uuid)'::regprocedure)
    into v_definition;

  if position(v_old in v_definition) = 0 then
    raise exception 'Expected updated candidate ordering not found; rollback aborted.';
  end if;

  execute replace(v_definition, v_old, v_new);
end;
$rollback$;
