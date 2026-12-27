-- Expected: team_count check is 2..10 and create function accepts p_team_count up to 10.
select conname, pg_get_constraintdef(oid) as definition
from pg_constraint
where conrelid='public.community_match_rooms'::regclass
  and conname='community_match_rooms_team_count_check';

select pg_get_functiondef('public.create_community_match(text,text,timestamptz,integer,integer,text)'::regprocedure)
  as create_community_match_definition;
