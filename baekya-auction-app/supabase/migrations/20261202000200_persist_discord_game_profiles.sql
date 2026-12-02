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

-- Preserve any game profile information that was previously saved on room players.
-- If multiple room rows exist, prefer the most recently created non-empty profile.
update public.profiles as account
set game_profiles = legacy.game_profiles
from lateral (
  select case
    when jsonb_typeof(p.game_profiles) = 'array' and jsonb_array_length(p.game_profiles) > 0
      then p.game_profiles
    when coalesce(p.main_position, '') <> ''
      or coalesce(p.tier, '') <> ''
      or coalesce(array_length(p.favorite_champions, 1), 0) > 0
      then jsonb_build_array(jsonb_build_object(
        'game', '리그 오브 레전드',
        'position', coalesce(p.main_position, ''),
        'tier', coalesce(p.tier, ''),
        'favorites', to_jsonb(coalesce(p.favorite_champions, array[]::text[])),
        'notes', ''
      ))
    else '[]'::jsonb
  end as game_profiles
  from public.players p
  where p.discord_user_id = account.id
  order by
    case when jsonb_typeof(p.game_profiles) = 'array' and jsonb_array_length(p.game_profiles) > 0 then 1
         when coalesce(p.main_position, '') <> '' or coalesce(p.tier, '') <> '' or coalesce(array_length(p.favorite_champions, 1), 0) > 0 then 2
         else 3 end,
    p.created_at desc
  limit 1
) as legacy
where account.game_profiles = '[]'::jsonb
  and legacy.game_profiles <> '[]'::jsonb;

drop policy if exists "admins update discord game profiles" on public.profiles;
create policy "admins update discord game profiles"
on public.profiles
for update
to authenticated
using ((id = (select auth.uid())) or public.is_room_admin(null::uuid))
with check ((id = (select auth.uid())) or public.is_room_admin(null::uuid));

comment on column public.profiles.game_profiles is
  'Account-wide game profiles keyed by Discord-linked Supabase Auth user ID; shared across all BAEKYA rooms.';
