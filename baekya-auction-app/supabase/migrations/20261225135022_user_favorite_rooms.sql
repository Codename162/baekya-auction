-- Persistent per-account room favorites. Existing app data is untouched.
create table if not exists public.user_favorite_rooms (
  user_id uuid not null references auth.users(id) on delete cascade,
  room_id uuid not null references public.rooms(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint user_favorite_rooms_pkey primary key (user_id, room_id)
);

create index if not exists user_favorite_rooms_room_id_idx
  on public.user_favorite_rooms (room_id);

alter table public.user_favorite_rooms enable row level security;

revoke all on table public.user_favorite_rooms from anon, authenticated;
grant select, insert, delete on table public.user_favorite_rooms to authenticated;

drop policy if exists "Users read own favorite rooms" on public.user_favorite_rooms;
create policy "Users read own favorite rooms"
  on public.user_favorite_rooms for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users add own favorite rooms" on public.user_favorite_rooms;
create policy "Users add own favorite rooms"
  on public.user_favorite_rooms for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users remove own favorite rooms" on public.user_favorite_rooms;
create policy "Users remove own favorite rooms"
  on public.user_favorite_rooms for delete
  to authenticated
  using ((select auth.uid()) = user_id);

comment on table public.user_favorite_rooms is
  'Per-user saved rooms for the Baekya room directory; protected by owner-scoped RLS.';
