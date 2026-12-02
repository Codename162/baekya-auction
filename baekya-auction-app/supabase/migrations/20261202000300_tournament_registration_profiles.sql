create table if not exists public.tournaments (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  name text not null check (char_length(name) between 2 and 120),
  game_code text not null default 'multi',
  description text not null default '',
  status text not null default 'recruiting' check (status in ('recruiting','closed','ongoing','finished')),
  starts_at timestamptz,
  max_players integer check (max_players is null or max_players between 2 and 500),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists tournaments_room_created_idx on public.tournaments(room_id, created_at desc);

create table if not exists public.tournament_applications (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','approved','rejected','withdrawn')),
  profile_snapshot jsonb not null default '{}'::jsonb,
  applied_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id) on delete set null,
  unique(tournament_id, user_id),
  check (jsonb_typeof(profile_snapshot) = 'object')
);
create index if not exists tournament_applications_tournament_status_idx on public.tournament_applications(tournament_id, status, applied_at);
alter table public.tournaments enable row level security;
alter table public.tournament_applications enable row level security;

drop policy if exists "authenticated users view tournaments" on public.tournaments;
create policy "authenticated users view tournaments" on public.tournaments for select to authenticated using (true);
drop policy if exists "admins manage tournaments" on public.tournaments;
create policy "admins manage tournaments" on public.tournaments for all to authenticated
using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'))
with check (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));

drop policy if exists "users view own tournament applications" on public.tournament_applications;
drop policy if exists "users view approved or own tournament applications" on public.tournament_applications;
create policy "users view approved or own tournament applications" on public.tournament_applications for select to authenticated
using (status = 'approved' or user_id = (select auth.uid()) or exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));
drop policy if exists "users apply to tournaments" on public.tournament_applications;
create policy "users apply to tournaments" on public.tournament_applications for insert to authenticated
with check (user_id = (select auth.uid()) and status = 'pending' and profile_snapshot = '{}'::jsonb);
drop policy if exists "admins review tournament applications" on public.tournament_applications;
create policy "admins review tournament applications" on public.tournament_applications for update to authenticated
using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'))
with check (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));

create or replace function public.review_tournament_application(p_application_id uuid, p_status text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_user_id uuid;
  v_profile jsonb;
  v_result jsonb;
begin
  if not exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin') then
    raise exception '관리자만 참가 신청을 승인하거나 거절할 수 있습니다.';
  end if;
  if p_status not in ('approved','rejected') then raise exception '승인 또는 거절만 처리할 수 있습니다.'; end if;
  select a.user_id into v_user_id from public.tournament_applications a where a.id = p_application_id for update;
  if v_user_id is null then raise exception '참가 신청을 찾을 수 없습니다.'; end if;
  if p_status = 'approved' then
    select jsonb_build_object('discord_user_id',p.id,'discord_username',p.discord_username,'avatar_url',p.avatar_url,
      'game_profiles',coalesce(p.game_profiles,'[]'::jsonb),'captured_at',now())
    into v_profile from public.profiles p where p.id = v_user_id;
    if v_profile is null then raise exception '디스코드 프로필을 찾을 수 없습니다.'; end if;
  else v_profile := '{}'::jsonb; end if;
  update public.tournament_applications set status=p_status,profile_snapshot=v_profile,reviewed_at=now(),reviewed_by=auth.uid()
  where id=p_application_id
  returning jsonb_build_object('id',id,'tournament_id',tournament_id,'user_id',user_id,'status',status,
    'profile_snapshot',profile_snapshot,'reviewed_at',reviewed_at) into v_result;
  return v_result;
end; $$;
revoke all on function public.review_tournament_application(uuid,text) from public;
grant execute on function public.review_tournament_application(uuid,text) to authenticated;
comment on table public.tournament_applications is 'Approved applications preserve a snapshot of the player profile at approval time.';
