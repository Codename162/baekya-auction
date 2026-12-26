drop trigger if exists trg_sync_community_match_inhouse_stats on public.community_match_round_results;
drop function if exists public.sync_community_match_inhouse_stats_trigger();
drop function if exists public.rebuild_community_match_inhouse_stats(uuid);
