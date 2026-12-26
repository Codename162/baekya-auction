-- Rollback for 20261227000100_finish_community_match.sql
revoke all on function public.finish_community_match(uuid) from public, anon, authenticated;
drop function if exists public.finish_community_match(uuid);
