create or replace function public.rebuild_community_match_inhouse_stats(p_room_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_game text;
  v_player record;
  v_match record;
  v_own_avg numeric;
  v_opponent_avg numeric;
  v_expected numeric;
  v_actual numeric;
  v_rating numeric;
  v_games integer;
  v_wins integer;
begin
  select game into v_game from public.community_match_rooms where id = p_room_id;
  if v_game is null then return; end if;

  perform pg_advisory_xact_lock(hashtext(v_game));

  for v_player in
    select p.user_id, coalesce(p.rank_score, 100)::numeric as rank_score
    from public.community_match_game_player_profiles p
    where p.game = v_game
      and exists (
        select 1
        from public.community_match_members m
        join public.community_match_round_results rr on rr.match_room_id = m.match_room_id
        where m.user_id = p.user_id and m.status = 'approved'
          and m.team_number in (rr.team_a_number, rr.team_b_number)
      )
  loop
    v_rating := v_player.rank_score;
    v_games := 0;
    v_wins := 0;

    for v_match in
      select rr.id, rr.match_room_id, rr.played_at, rr.round_number,
             rr.team_a_number, rr.team_b_number, rr.winner_team_number,
             m.team_number as player_team
      from public.community_match_round_results rr
      join public.community_match_members m
        on m.match_room_id = rr.match_room_id
       and m.user_id = v_player.user_id
       and m.status = 'approved'
       and m.team_number in (rr.team_a_number, rr.team_b_number)
      join public.community_match_rooms r on r.id = rr.match_room_id and r.game = v_game
      order by rr.played_at, rr.round_number, rr.id
    loop
      select avg(coalesce(p.rank_score, 100)::numeric) into v_own_avg
      from public.community_match_members m
      left join public.community_match_game_player_profiles p on p.user_id = m.user_id and p.game = v_game
      where m.match_room_id = v_match.match_room_id
        and m.status = 'approved' and m.team_number = v_match.player_team;

      select avg(coalesce(p.rank_score, 100)::numeric) into v_opponent_avg
      from public.community_match_members m
      left join public.community_match_game_player_profiles p on p.user_id = m.user_id and p.game = v_game
      where m.match_room_id = v_match.match_room_id
        and m.status = 'approved'
        and m.team_number = case
          when v_match.player_team = v_match.team_a_number then v_match.team_b_number
          else v_match.team_a_number
        end;

      v_expected := 1 / (1 + power(10::numeric, (coalesce(v_opponent_avg, 100) - coalesce(v_own_avg, 100)) / 400));
      v_actual := case when v_match.player_team = v_match.winner_team_number then 1 else 0 end;
      v_rating := v_rating + (24::numeric / (1 + v_games::numeric / 10)) * (v_actual - v_expected);
      v_games := v_games + 1;
      if v_actual = 1 then v_wins := v_wins + 1; end if;
    end loop;

    update public.community_match_game_player_profiles p
    set inhouse_rating = round(v_rating, 2),
        inhouse_games = v_games,
        inhouse_wins = v_wins,
        grade = case
          when v_games >= 5 then
            case when v_rating >= 850 then 'GOD' when v_rating >= 700 then 'S'
              when v_rating >= 550 then 'A' when v_rating >= 400 then 'B'
              when v_rating >= 250 then 'C' else 'D' end
          else
            case when coalesce(p.rank_score, 100) >= 850 then 'GOD'
              when coalesce(p.rank_score, 100) >= 700 then 'S'
              when coalesce(p.rank_score, 100) >= 550 then 'A'
              when coalesce(p.rank_score, 100) >= 400 then 'B'
              when coalesce(p.rank_score, 100) >= 250 then 'C' else 'D' end
        end,
        grade_source = case when v_games >= 5 then 'match' else 'tier' end,
        updated_at = now()
    where p.user_id = v_player.user_id and p.game = v_game;
  end loop;
end;
$function$;

create or replace function public.sync_community_match_inhouse_stats_trigger()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
begin
  if tg_op = 'DELETE' then
    perform public.rebuild_community_match_inhouse_stats(old.match_room_id);
    return old;
  elsif tg_op = 'UPDATE' then
    perform public.rebuild_community_match_inhouse_stats(old.match_room_id);
    if new.match_room_id is distinct from old.match_room_id then
      perform public.rebuild_community_match_inhouse_stats(new.match_room_id);
    end if;
    return new;
  else
    perform public.rebuild_community_match_inhouse_stats(new.match_room_id);
    return new;
  end if;
end;
$function$;

revoke all on function public.rebuild_community_match_inhouse_stats(uuid) from public, anon, authenticated;
revoke all on function public.sync_community_match_inhouse_stats_trigger() from public, anon, authenticated;

drop trigger if exists trg_sync_community_match_inhouse_stats on public.community_match_round_results;
create trigger trg_sync_community_match_inhouse_stats
after insert or update or delete on public.community_match_round_results
for each row execute function public.sync_community_match_inhouse_stats_trigger();

select public.rebuild_community_match_inhouse_stats('626a43f0-70d5-4243-850e-b84f8cb1e9d1'::uuid);
