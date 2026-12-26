select
  position('from unnest(array[''탑'',''정글'',''미드'',''원딜'',''서포터'']::text[])' in
    pg_get_functiondef('public.assign_community_match_teams(uuid)'::regprocedure)) > 0
    as fallback_lanes_enabled;

select team_number, assigned_position, count(*) as player_count
from public.community_match_members
where match_room_id = '626a43f0-70d5-4243-850e-b84f8cb1e9d1'::uuid
  and status = 'approved'
group by team_number, assigned_position
having count(*) > 1
order by team_number, assigned_position;
