-- Rollback: remove the participant-removal RPC.
revoke all on function public.remove_community_match_member(uuid) from public;
drop function if exists public.remove_community_match_member(uuid);
