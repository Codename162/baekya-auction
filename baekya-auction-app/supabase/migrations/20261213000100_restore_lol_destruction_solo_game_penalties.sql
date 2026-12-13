-- Restore the official 2026-12-11 solo queue game-count penalty table.
-- Penalty is added to each player's role-specific peak-tier score.
create or replace function public.lol_destruction_game_penalty(p_tier text, p_solo_games integer)
returns integer
language plpgsql
immutable
set search_path to 'public'
as $function$
declare
  v_tier text := upper(coalesce(p_tier, ''));
  v_games integer := greatest(coalesce(p_solo_games, 0), 0);
  v_band text;
  v_bracket integer;
begin
  v_band := case
    when v_tier like '%CHALLENGER%' or v_tier like '%챌린저%' then 'CHALLENGER'
    when v_tier like '%GRANDMASTER%' or v_tier like '%그랜드마스터%' then 'GRANDMASTER'
    when v_tier like '%MASTER%' or v_tier like '%마스터%' then 'MASTER'
    when v_tier like '%DIAMOND%' or v_tier like '%다이아%' then 'DIAMOND'
    when v_tier like '%PLATINUM%' or v_tier like '%플래티넘%'
      or v_tier like '%EMERALD%' or v_tier like '%에메랄드%' then 'PLATINUM_EMERALD'
    when v_tier like '%SILVER%' or v_tier like '%실버%'
      or v_tier like '%GOLD%' or v_tier like '%골드%' then 'SILVER_GOLD'
    when v_tier like '%IRON%' or v_tier like '%아이언%'
      or v_tier like '%BRONZE%' or v_tier like '%브론즈%' then 'IRON_BRONZE'
    else null
  end;

  if v_band is null then return null; end if;
  v_bracket := case
    when v_games < 10 then 1
    when v_games < 25 then 2
    when v_games < 50 then 3
    when v_games < 100 then 4
    else 5
  end;

  case v_band
    when 'IRON_BRONZE' then return (array[4,3,2,1,0])[v_bracket];
    when 'SILVER_GOLD' then return (array[6,4,3,1,0])[v_bracket];
    when 'PLATINUM_EMERALD' then return (array[10,7,4,2,0])[v_bracket];
    when 'DIAMOND' then return (array[14,10,6,3,0])[v_bracket];
    when 'MASTER' then return (array[18,13,8,4,0])[v_bracket];
    when 'GRANDMASTER' then return (array[20,15,10,5,0])[v_bracket];
    when 'CHALLENGER' then return (array[20,15,10,5,0])[v_bracket];
    else return null;
  end case;
end;
$function$;

-- Preserve the live RPC's existing authorization, party, roster, and position checks.
-- Patch only its server-side score calculation so clients cannot bypass the penalty.
do $migration$
declare
  v_definition text;
  v_old text := $old$
      v_player_score := public.lol_destruction_position_score(
        coalesce(nullif(v_registration.peak_tier, ''), v_registration.tier),
        v_position
      );
$old$;
  v_new text := $new$
      v_player_score := public.lol_destruction_position_score(
        coalesce(nullif(v_registration.peak_tier, ''), v_registration.tier),
        v_position
      ) + public.lol_destruction_game_penalty(
        coalesce(nullif(v_registration.peak_tier, ''), v_registration.tier),
        coalesce(v_registration.current_season_solo_games, 0)
      );
$new$;
begin
  select pg_get_functiondef('public.apply_lol_destruction_ai_teams(uuid,jsonb)'::regprocedure)
    into v_definition;
  if position(v_old in v_definition) = 0 then
    raise exception 'Expected live score calculation was not found; refusing to overwrite a changed RPC definition.';
  end if;
  v_definition := replace(v_definition, v_old, v_new);
  execute v_definition;
end;
$migration$;

comment on function public.lol_destruction_game_penalty(text, integer)
is 'Official LoL destruction penalty by current-season solo/duo ranked game count and season peak tier.';
