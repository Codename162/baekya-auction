-- Additive match scheduling fields for LoL destruction event operations.
alter table public.lol_destruction_matches
  add column if not exists scheduled_at timestamptz;
create index if not exists lol_destruction_matches_schedule_idx
  on public.lol_destruction_matches(event_id, scheduled_at)
  where scheduled_at is not null;
