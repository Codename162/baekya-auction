-- BAEKYA LOL destruction feature: isolated tables only; existing auction tables are untouched.
create table if not exists public.lol_destruction_events (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(trim(title)) between 2 and 120),
  season_label text not null default '현재 시즌',
  status text not null default 'recruiting' check (status in ('recruiting','closed','ongoing','finished')),
  rules jsonb not null default '{"ranked_queue":"solo_duo","game_count_source":"current_season","penalty_note":"티어가 높고 이번 시즌 솔로 랭크 판수가 적을수록 패널티를 높게 적용"}'::jsonb,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.lol_destruction_registrations (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.lol_destruction_events(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  riot_id text not null check (char_length(trim(riot_id)) between 3 and 80),
  tier text not null check (char_length(trim(tier)) between 2 and 40),
  current_season_solo_games integer not null check (current_season_solo_games >= 0 and current_season_solo_games <= 10000),
  verification_status text not null default 'pending' check (verification_status in ('pending','approved','rejected')),
  penalty_points numeric(8,2) not null default 0 check (penalty_points >= 0),
  verification_note text not null default '',
  verified_by uuid references auth.users(id),
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(event_id,user_id)
);
create table if not exists public.lol_destruction_teams (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.lol_destruction_events(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 80),
  captain_user_id uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique(event_id,name)
);
create table if not exists public.lol_destruction_team_members (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.lol_destruction_teams(id) on delete cascade,
  registration_id uuid not null references public.lol_destruction_registrations(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique(registration_id)
);
create table if not exists public.lol_destruction_matches (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.lol_destruction_events(id) on delete cascade,
  round_number integer not null default 1 check (round_number > 0),
  match_number integer not null default 1 check (match_number > 0),
  team_a_id uuid references public.lol_destruction_teams(id),
  team_b_id uuid references public.lol_destruction_teams(id),
  score_a integer not null default 0 check (score_a >= 0),
  score_b integer not null default 0 check (score_b >= 0),
  status text not null default 'scheduled' check (status in ('scheduled','live','finished')),
  winner_team_id uuid references public.lol_destruction_teams(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists lol_destruction_registrations_event_idx on public.lol_destruction_registrations(event_id,verification_status);
create index if not exists lol_destruction_team_event_idx on public.lol_destruction_teams(event_id);
create index if not exists lol_destruction_matches_event_idx on public.lol_destruction_matches(event_id,round_number,match_number);
alter table public.lol_destruction_events enable row level security;
alter table public.lol_destruction_registrations enable row level security;
alter table public.lol_destruction_teams enable row level security;
alter table public.lol_destruction_team_members enable row level security;
alter table public.lol_destruction_matches enable row level security;
drop policy if exists "authenticated read lol destruction events" on public.lol_destruction_events;
create policy "authenticated read lol destruction events" on public.lol_destruction_events for select to authenticated using (true);
drop policy if exists "admins manage lol destruction events" on public.lol_destruction_events;
create policy "admins manage lol destruction events" on public.lol_destruction_events for all to authenticated using (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin')) with check (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin'));
drop policy if exists "users read own and admins read registrations" on public.lol_destruction_registrations;
create policy "users read own and admins read registrations" on public.lol_destruction_registrations for select to authenticated using (user_id=(select auth.uid()) or exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin'));
drop policy if exists "users apply to lol destruction" on public.lol_destruction_registrations;
create policy "users apply to lol destruction" on public.lol_destruction_registrations for insert to authenticated with check (user_id=(select auth.uid()) and verification_status='pending' and penalty_points=0 and verified_by is null);
drop policy if exists "users edit own pending lol destruction application" on public.lol_destruction_registrations;
create policy "users edit own pending lol destruction application" on public.lol_destruction_registrations for update to authenticated using (user_id=(select auth.uid()) and verification_status='pending') with check (user_id=(select auth.uid()) and verification_status='pending' and penalty_points=0 and verified_by is null);
drop policy if exists "admins manage lol destruction registrations" on public.lol_destruction_registrations;
create policy "admins manage lol destruction registrations" on public.lol_destruction_registrations for all to authenticated using (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin')) with check (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin'));
drop policy if exists "authenticated read lol destruction teams" on public.lol_destruction_teams;
create policy "authenticated read lol destruction teams" on public.lol_destruction_teams for select to authenticated using (true);
drop policy if exists "admins manage lol destruction teams" on public.lol_destruction_teams;
create policy "admins manage lol destruction teams" on public.lol_destruction_teams for all to authenticated using (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin')) with check (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin'));
drop policy if exists "authenticated read lol destruction team members" on public.lol_destruction_team_members;
create policy "authenticated read lol destruction team members" on public.lol_destruction_team_members for select to authenticated using (true);
drop policy if exists "admins manage lol destruction team members" on public.lol_destruction_team_members;
create policy "admins manage lol destruction team members" on public.lol_destruction_team_members for all to authenticated using (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin')) with check (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin'));
drop policy if exists "authenticated read lol destruction matches" on public.lol_destruction_matches;
create policy "authenticated read lol destruction matches" on public.lol_destruction_matches for select to authenticated using (true);
drop policy if exists "admins manage lol destruction matches" on public.lol_destruction_matches;
create policy "admins manage lol destruction matches" on public.lol_destruction_matches for all to authenticated using (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin')) with check (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin'));
