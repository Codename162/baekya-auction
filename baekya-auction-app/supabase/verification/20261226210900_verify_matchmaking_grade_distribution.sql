-- Verify the updated assignment function is installed and retains its security posture.
select
  p.oid::regprocedure as function_name,
  p.prosecdef as security_definer,
  p.proconfig as function_settings,
  pg_get_functiondef(p.oid) like '%candidate.grade_count asc%' as balances_grade_distribution,
  pg_get_functiondef(p.oid) like '%candidate.player_count asc%' as balances_roster_size
from pg_proc p
join pg_namespace n on n.oid=p.pronamespace
where n.nspname='public' and p.proname='assign_community_match_teams';
