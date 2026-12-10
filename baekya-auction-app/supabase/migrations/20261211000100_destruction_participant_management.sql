-- Participant account identity, Riot statistics, tier-change tracking and audit history.
-- Additive only: existing auction tables and existing participant rows are preserved.
alter table public.lol_destruction_registrations
  add column if not exists puuid text,
  add column if not exists wins integer not null default 0 check (wins >= 0),
  add column if not exists losses integer not null default 0 check (losses >= 0),
  add column if not exists league_points integer not null default 0 check (league_points >= 0),
  add column if not exists tier_at_registration text,
  add column if not exists tier_changed_at timestamptz,
  add column if not exists last_synced_at timestamptz;

create unique index if not exists lol_destruction_registration_event_puuid_uidx
  on public.lol_destruction_registrations(event_id, puuid)
  where puuid is not null;
create index if not exists lol_destruction_registration_user_created_idx
  on public.lol_destruction_registrations(user_id, created_at desc);
create index if not exists lol_destruction_registration_riot_id_idx
  on public.lol_destruction_registrations(lower(riot_id));

create table if not exists public.lol_destruction_riot_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  puuid text not null unique,
  riot_id text not null,
  tier text not null default '언랭크',
  current_season_solo_games integer not null default 0 check (current_season_solo_games >= 0),
  wins integer not null default 0 check (wins >= 0),
  losses integer not null default 0 check (losses >= 0),
  league_points integer not null default 0 check (league_points >= 0),
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists lol_destruction_riot_accounts_riot_id_uidx
  on public.lol_destruction_riot_accounts(lower(riot_id));
create index if not exists lol_destruction_riot_accounts_puuid_idx
  on public.lol_destruction_riot_accounts(puuid);

create table if not exists public.lol_destruction_participant_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  event_id uuid references public.lol_destruction_events(id) on delete set null,
  changed_by uuid references auth.users(id) on delete set null,
  change_type text not null check (change_type in ('account_linked','account_changed','tier_changed','stats_refreshed','status_changed')),
  before_data jsonb not null default '{}'::jsonb,
  after_data jsonb not null default '{}'::jsonb,
  note text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists lol_destruction_participant_history_user_idx
  on public.lol_destruction_participant_history(user_id, created_at desc);
create index if not exists lol_destruction_participant_history_event_idx
  on public.lol_destruction_participant_history(event_id, created_at desc);

alter table public.lol_destruction_riot_accounts enable row level security;
alter table public.lol_destruction_participant_history enable row level security;

drop policy if exists "users read own and admins read riot accounts" on public.lol_destruction_riot_accounts;
create policy "users read own and admins read riot accounts"
  on public.lol_destruction_riot_accounts for select to authenticated
  using (user_id = (select auth.uid()) or exists (
    select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'
  ));

drop policy if exists "users read own and admins read participant history" on public.lol_destruction_participant_history;
create policy "users read own and admins read participant history"
  on public.lol_destruction_participant_history for select to authenticated
  using (user_id = (select auth.uid()) or exists (
    select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'
  ));

grant select on public.lol_destruction_riot_accounts to authenticated;
grant select on public.lol_destruction_participant_history to authenticated;
