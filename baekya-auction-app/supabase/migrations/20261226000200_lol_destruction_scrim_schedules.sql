-- Add an isolated, admin-managed scrim schedule for LoL destruction events.
-- This table does not alter the existing tournament match bracket or auction data.
create table if not exists public.lol_destruction_scrims (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.lol_destruction_events(id) on delete cascade,
  team_a_id uuid not null references public.lol_destruction_teams(id) on delete cascade,
  team_b_id uuid not null references public.lol_destruction_teams(id) on delete cascade,
  scheduled_at timestamptz not null,
  status text not null default 'scheduled'
    check (status in ('scheduled', 'live', 'finished', 'cancelled')),
  winner_team_id uuid references public.lol_destruction_teams(id) on delete set null,
  note text not null default '',
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint lol_destruction_scrims_distinct_teams check (team_a_id <> team_b_id),
  constraint lol_destruction_scrims_winner_check check (
    (status = 'finished' and winner_team_id is not null and winner_team_id in (team_a_id, team_b_id))
    or (status <> 'finished' and winner_team_id is null)
  )
);

create index if not exists lol_destruction_scrims_event_schedule_idx
  on public.lol_destruction_scrims(event_id, scheduled_at);

alter table public.lol_destruction_scrims enable row level security;

drop policy if exists "authenticated read lol destruction scrims"
  on public.lol_destruction_scrims;
create policy "authenticated read lol destruction scrims"
  on public.lol_destruction_scrims
  for select to authenticated
  using (true);

drop policy if exists "admins insert lol destruction scrims"
  on public.lol_destruction_scrims;
create policy "admins insert lol destruction scrims"
  on public.lol_destruction_scrims
  for insert to authenticated
  with check (
    exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid()) and p.role = 'admin'
    )
  );

drop policy if exists "admins update lol destruction scrims"
  on public.lol_destruction_scrims;
create policy "admins update lol destruction scrims"
  on public.lol_destruction_scrims
  for update to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid()) and p.role = 'admin'
    )
  )
  with check (
    exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid()) and p.role = 'admin'
    )
  );

drop policy if exists "admins delete lol destruction scrims"
  on public.lol_destruction_scrims;
create policy "admins delete lol destruction scrims"
  on public.lol_destruction_scrims
  for delete to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid()) and p.role = 'admin'
    )
  );

grant select, insert, update, delete on public.lol_destruction_scrims to authenticated;

-- Publish scrim changes so participant pages refresh without manual reload.
do $
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'lol_destruction_scrims'
     ) then
    alter publication supabase_realtime add table public.lol_destruction_scrims;
  end if;
end;
$;
