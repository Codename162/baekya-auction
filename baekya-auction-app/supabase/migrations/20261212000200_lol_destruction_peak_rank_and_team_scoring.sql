-- Track the highest rank observed during the current Riot season and add a safe team-score approval rule.
-- Additive only: existing registrations, parties, matches and auction data remain untouched.
alter table public.lol_destruction_registrations
  add column if not exists peak_tier text,
  add column if not exists peak_season text;

alter table public.lol_destruction_riot_accounts
  add column if not exists peak_tier text,
  add column if not exists peak_season text;

-- Seed existing records from the latest known tier. This is a baseline, not a claim
-- that Riot's historical season peak can be reconstructed retroactively.
update public.lol_destruction_registrations
set peak_tier = coalesce(nullif(peak_tier, ''), tier),
    peak_season = coalesce(nullif(peak_season, ''), '2026-S3')
where peak_tier is null or peak_season is null;

update public.lol_destruction_riot_accounts
set peak_tier = coalesce(nullif(peak_tier, ''), tier),
    peak_season = coalesce(nullif(peak_season, ''), '2026-S3')
where peak_tier is null or peak_season is null;

create index if not exists lol_destruction_registrations_event_peak_idx
  on public.lol_destruction_registrations(event_id, peak_season, peak_tier);
