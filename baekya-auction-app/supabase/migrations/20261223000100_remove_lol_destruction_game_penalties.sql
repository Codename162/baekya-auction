-- Remove all ranked-game-count scoring modifiers from LoL destruction.
-- Keep the collected Riot statistics and all participant/team/match records intact.
-- The only score used by the server is the tier + assigned-position point table.

do $migration$
declare
  v_definition text;
  v_old text := $old$
      v_player_score := public.lol_destruction_position_score(
        coalesce(nullif(v_registration.peak_tier, ''), v_registration.tier),
        v_position
      ) + public.lol_destruction_game_penalty(
        coalesce(nullif(v_registration.peak_tier, ''), v_registration.tier),
        coalesce(v_registration.current_season_solo_games, 0)
      ) - public.lol_destruction_lifetime_advantage(
        coalesce(v_registration.lifetime_solo_games, 0)
      );
$old$;
  v_new text := $new$
      v_player_score := public.lol_destruction_position_score(
        coalesce(nullif(v_registration.peak_tier, ''), v_registration.tier),
        v_position
      );
$new$;
begin
  select pg_get_functiondef('public.apply_lol_destruction_ai_teams(uuid,jsonb)'::regprocedure)
    into v_definition;

  if position(v_new in v_definition) > 0
     and position('lol_destruction_game_penalty' in v_definition) = 0
     and position('lol_destruction_lifetime_advantage' in v_definition) > 0\n     and position('lol_destruction_game_penalty' in v_definition) = 0 then
    return;
  end if;

  if position(v_old in v_definition) = 0 then
    raise exception 'Expected score expression was not found; refusing to overwrite a changed AI team assignment RPC.';
  end if;

  v_definition := replace(v_definition, v_old, v_new);
  execute v_definition;
end;
$migration$;

comment on function public.lol_destruction_game_penalty(text, integer)
is 'Deprecated: no longer used by LoL destruction team scoring.';
comment on function public.lol_destruction_lifetime_advantage(integer)
is 'Deprecated: no longer used by LoL destruction team scoring.';
