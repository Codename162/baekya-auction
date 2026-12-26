-- Allow any lane as a last-resort fallback so full teams can avoid duplicate lanes.
do $migration$
declare
  v_definition text;
  v_old text := $old$
      cross join lateral (
        select v_player.primary_position as position, 1 as priority
        where v_player.primary_position is not null
        union all
        select v_player.secondary_position, 2
        where v_player.secondary_position is not null
          and v_player.secondary_position is distinct from v_player.primary_position
        union all
        select null::text, 3
        where v_player.primary_position is null and v_player.secondary_position is null
      ) roles
$old$;
  v_new text := $new$
      cross join lateral (
        select lanes.position,
          case
            when lanes.position = v_player.primary_position then 1
            when lanes.position = v_player.secondary_position then 2
            else 3
          end as priority
        from unnest(array['탑','정글','미드','원딜','서포터']::text[]) as lanes(position)
      ) roles
$new$;
begin
  select pg_get_functiondef('public.assign_community_match_teams(uuid)'::regprocedure)
    into v_definition;
  if position(v_old in v_definition) = 0 then
    raise exception 'Expected lane candidate block not found; no changes applied.';
  end if;
  v_definition := replace(v_definition, v_old, v_new);
  if position('from unnest(array[''탑'',''정글'',''미드'',''원딜'',''서포터'']::text[])' in v_definition) = 0 then
    raise exception 'Fallback lane verification failed; no changes applied.';
  end if;
  execute v_definition;
end;
$migration$;
