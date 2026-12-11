alter table public.community_match_replays
  add column if not exists riot_match_id text,
  add column if not exists highlight_events jsonb not null default '[]'::jsonb;

alter table public.community_match_replays
  drop constraint if exists community_match_replays_riot_match_id_check;

alter table public.community_match_replays
  add constraint community_match_replays_riot_match_id_check
  check (riot_match_id is null or riot_match_id ~ '^[A-Z0-9]+_[0-9]+$');

create index if not exists community_match_replays_highlights_gin_idx
  on public.community_match_replays using gin (highlight_events);

notify pgrst, 'reload schema';
