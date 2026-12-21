-- BAEKYA POINT SYSTEM: unified tier scores, common season penalty, lifetime-game advantage.
-- Additive migration: existing event, registration, party, match and auction rows are preserved.
alter table public.lol_destruction_registrations
  add column if not exists lifetime_solo_games integer not null default 0;
alter table public.lol_destruction_riot_accounts
  add column if not exists lifetime_solo_games integer not null default 0;

create or replace function public.lol_destruction_position_score(p_tier text, p_position text)
returns integer
language plpgsql
immutable
set search_path to 'public'
as $function$
declare
  v_rank text := upper(coalesce(p_tier, ''));
  v_key text;
  v_index integer;
begin
  v_key := case
    when v_rank like '%GRANDMASTER%' or v_rank like '%CHALLENGER%' or v_rank like '%MASTER%' or v_rank like '%마스터%' then 'MASTER'
    when v_rank like '%DIAMOND%' or v_rank like '%다이아%' then 'DIAMOND'
    when v_rank like '%EMERALD%' or v_rank like '%에메랄드%' then 'EMERALD'
    when v_rank like '%PLATINUM%' or v_rank like '%플래티넘%' then 'PLATINUM'
    when v_rank like '%GOLD%' or v_rank like '%골드%' then 'GOLD'
    when v_rank like '%SILVER%' or v_rank like '%실버%' then 'SILVER'
    when v_rank like '%BRONZE%' or v_rank like '%브론즈%' then 'BRONZE'
    when v_rank like '%IRON%' or v_rank like '%아이언%' then 'IRON'
    else null end;
  if v_key is null then return null; end if;
  v_index := case upper(p_position)
    when 'TOP' then 1 when 'JUNGLE' then 2 when 'MID' then 3
    when 'ADC' then 4 when 'SUPPORT' then 5 else null end;
  if v_index is null then return null; end if;
  case v_key
    when 'MASTER' then return (array[42,46,42,46,34])[v_index];
    when 'DIAMOND' then return (array[33,36,33,36,26])[v_index];
    when 'EMERALD' then return (array[24,26,24,26,19])[v_index];
    when 'PLATINUM' then return (array[20,18,17,14,20])[v_index];
    when 'GOLD' then return (array[15,13,12,10,15])[v_index];
    when 'SILVER' then return (array[11,9,8,6,11])[v_index];
    when 'BRONZE' then return (array[8,6,5,3,8])[v_index];
    when 'IRON' then return (array[5,4,3,2,5])[v_index];
    else return null;
  end case;
end;
$function$;

create or replace function public.lol_destruction_game_penalty(p_tier text, p_solo_games integer)
returns integer
language plpgsql
immutable
set search_path to 'public'
as $function$
declare
  v_tier text := upper(coalesce(p_tier, ''));
  v_games integer := greatest(coalesce(p_solo_games, 0), 0);
begin
  if not (
    v_tier like '%IRON%' or v_tier like '%아이언%' or v_tier like '%BRONZE%' or v_tier like '%브론즈%'
    or v_tier like '%SILVER%' or v_tier like '%실버%' or v_tier like '%GOLD%' or v_tier like '%골드%'
    or v_tier like '%PLATINUM%' or v_tier like '%플래티넘%' or v_tier like '%EMERALD%' or v_tier like '%에메랄드%'
    or v_tier like '%DIAMOND%' or v_tier like '%다이아%' or v_tier like '%MASTER%' or v_tier like '%마스터%'
    or v_tier like '%GRANDMASTER%' or v_tier like '%그랜드마스터%' or v_tier like '%CHALLENGER%' or v_tier like '%챌린저%'
  ) then return null; end if;
  return case
    when v_games < 10 then 4
    when v_games < 25 then 3
    when v_games < 50 then 2
    when v_games < 100 then 1
    else 0
  end;
end;
$function$;

create or replace function public.lol_destruction_lifetime_advantage(p_solo_games integer)
returns integer
language sql
immutable
set search_path to 'public'
as $function$
  select case when greatest(coalesce(p_solo_games,0),0) >= 1000 then 2
              when greatest(coalesce(p_solo_games,0),0) >= 500 then 1
              else 0 end;
$function$;

-- Patch the existing security-definer RPC without replacing its authorization,
-- party integrity, participant validation, or roster persistence logic.
do $migration$
declare
  v_definition text;
  v_old text := $old$
      ) + public.lol_destruction_game_penalty(
        coalesce(nullif(v_registration.peak_tier, ''), v_registration.tier),
        coalesce(v_registration.current_season_solo_games, 0)
      );
$old$;
  v_new text := $new$
      ) + public.lol_destruction_game_penalty(
        coalesce(nullif(v_registration.peak_tier, ''), v_registration.tier),
        coalesce(v_registration.current_season_solo_games, 0)
      ) - public.lol_destruction_lifetime_advantage(
        coalesce(v_registration.lifetime_solo_games, 0)
      );
$new$;
begin
  select pg_get_functiondef('public.apply_lol_destruction_ai_teams(uuid,jsonb)'::regprocedure)
    into v_definition;
  if position('lol_destruction_lifetime_advantage' in v_definition) > 0 then
    return;
  end if;
  if position(v_old in v_definition) = 0 then
    raise exception 'Could not locate expected server-side scoring expression; refusing unsafe RPC replacement.';
  end if;
  v_definition := replace(v_definition, v_old, v_new);
  execute v_definition;
end;
$migration$;

comment on function public.lol_destruction_position_score(text,text)
is 'BAEKYA unified tier and role-specific score table.';
comment on function public.lol_destruction_game_penalty(text,integer)
is 'Common current-season solo queue game penalty for every tier: +4/+3/+2/+1/0.';
comment on function public.lol_destruction_lifetime_advantage(integer)
is 'Lifetime solo queue game advantage: -1 at 500 games, -2 at 1000 games.';
