-- BAEKYA all-games support. Additive only: existing rooms and auction records are preserved.
alter table public.rooms
  add column if not exists game_code text not null default 'multi';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.rooms'::regclass
      and conname = 'rooms_game_code_check'
  ) then
    alter table public.rooms
      add constraint rooms_game_code_check
      check (game_code in ('multi','lol','overwatch','valorant','steam','roblox','palworld','other'));
  end if;
end $$;

create index if not exists rooms_game_code_created_at_idx
  on public.rooms (game_code, created_at desc);

comment on column public.rooms.game_code is
  'BAEKYA game category for this auction/team-balance room. multi keeps legacy rooms compatible.';
