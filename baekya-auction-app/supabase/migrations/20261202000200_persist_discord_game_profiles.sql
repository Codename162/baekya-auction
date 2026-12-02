alter table public.profiles
  add column if not exists game_profiles jsonb not null default '[]'::jsonb;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.profiles'::regclass
      and conname = 'profiles_game_profiles_array_check'
  ) then
    alter table public.profiles
      add constraint profiles_game_profiles_array_check
      check (jsonb_typeof(game_profiles) = 'array');
  end if;
end $$;

drop policy if exists "admins update discord game profiles" on public.profiles;
create policy "admins update discord game profiles"
on public.profiles
for update
to authenticated
using ((id = (select auth.uid())) or public.is_room_admin(null::uuid))
with check ((id = (select auth.uid())) or public.is_room_admin(null::uuid));

comment on column public.profiles.game_profiles is
  'Account-wide game profiles keyed by Discord-linked Supabase Auth user ID; shared across all BAEKYA rooms.';
