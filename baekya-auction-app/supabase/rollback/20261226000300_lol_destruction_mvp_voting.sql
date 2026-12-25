-- Rollback MVP voting.
drop function if exists public.vote_lol_destruction_mvp(uuid, uuid);
drop function if exists public.get_lol_destruction_mvp_results(uuid);
drop table if exists public.lol_destruction_mvp_votes;
