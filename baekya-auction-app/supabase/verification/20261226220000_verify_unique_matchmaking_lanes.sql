-- Confirm the function prioritizes duplicate-lane avoidance and inspect any remaining duplicate lanes.
select
  position('order by candidate.duplicate_role asc, candidate.role_scarcity asc,' in
    pg_get_functiondef('public.assign_community_match_teams(uuid)'::regprocedure)) > 0
    as duplicate_lane_priority_enabled;

select
  m.match_room_id,
  m.team_number,
  m.assigned_position,
  count(*) as player_count
from public.community_match_members m
where m.match_room_id = '626a43f0-70d5-4243-850e-b84f8cb1e9d1'::uuid
  and m.status = 'approved'
  and m.assigned_position is not null
group by m.match_room_id, m.team_number, m.assigned_position
having count(*) > 1
order by m.team_number, m.assigned_position;
