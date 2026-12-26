-- Expected for the 2026-12-26 room: 5 players on team 1 have 2 wins / 2 games;
-- 5 players on team 2 and 5 players on team 3 have 0 wins / 1 game.
select m.team_number, p.inhouse_games, p.inhouse_wins, count(*) as players
from public.community_match_members m
join public.community_match_game_player_profiles p
  on p.user_id = m.user_id and p.game = '리그 오브 레전드'
where m.match_room_id = '626a43f0-70d5-4243-850e-b84f8cb1e9d1'
  and m.status = 'approved'
group by m.team_number, p.inhouse_games, p.inhouse_wins
order by m.team_number, p.inhouse_games, p.inhouse_wins;

-- All participants should have a nonzero match count after the backfill.
select count(*) as participants,
       count(*) filter (where p.inhouse_games > 0) as progressed,
       sum(p.inhouse_games) as total_player_games
from public.community_match_members m
join public.community_match_game_player_profiles p
  on p.user_id = m.user_id and p.game = '리그 오브 레전드'
where m.match_room_id = '626a43f0-70d5-4243-850e-b84f8cb1e9d1'
  and m.status = 'approved';
