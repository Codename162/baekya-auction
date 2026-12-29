-- Discord bot telemetry and member activity snapshots for the BAEKYA admin dashboard.
create table if not exists public.discord_guild_snapshots (
  guild_id bigint primary key,
  guild_name text not null default '',
  member_count integer not null default 0 check(member_count>=0),
  human_count integer not null default 0 check(human_count>=0),
  bot_count integer not null default 0 check(bot_count>=0),
  online_count integer not null default 0 check(online_count>=0),
  synced_at timestamptz not null default now()
);
create table if not exists public.discord_guild_daily_activity (
  guild_id bigint not null,
  activity_date date not null default current_date,
  joins integer not null default 0 check(joins>=0),
  leaves integer not null default 0 check(leaves>=0),
  updated_at timestamptz not null default now(),
  primary key(guild_id,activity_date)
);
create table if not exists public.bot_error_events (
  id bigint generated always as identity primary key,
  service text not null default 'baekya-cleaner',
  guild_id bigint,
  error_type text not null,
  message text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists bot_error_events_recent_idx on public.bot_error_events(created_at desc);
create table if not exists public.site_page_views (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  page_path text not null,
  viewed_at timestamptz not null default now()
);
create index if not exists site_page_views_recent_idx on public.site_page_views(viewed_at desc);

alter table public.discord_guild_snapshots enable row level security;
alter table public.discord_guild_daily_activity enable row level security;
alter table public.bot_error_events enable row level security;
alter table public.site_page_views enable row level security;

drop policy if exists "admins read discord guild snapshots" on public.discord_guild_snapshots;
create policy "admins read discord guild snapshots" on public.discord_guild_snapshots for select to authenticated
using(exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin'));
drop policy if exists "admins read discord member activity" on public.discord_guild_daily_activity;
create policy "admins read discord member activity" on public.discord_guild_daily_activity for select to authenticated
using(exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin'));
drop policy if exists "admins read bot errors" on public.bot_error_events;
create policy "admins read bot errors" on public.bot_error_events for select to authenticated
using(exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin'));
drop policy if exists "admins read site page views" on public.site_page_views;
create policy "admins read site page views" on public.site_page_views for select to authenticated
using(exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin'));

revoke all on public.discord_guild_snapshots,public.discord_guild_daily_activity,public.bot_error_events,public.site_page_views from anon,authenticated;
grant select on public.discord_guild_snapshots,public.discord_guild_daily_activity,public.bot_error_events,public.site_page_views to authenticated;

create or replace function public.record_discord_guild_member_event(p_guild_id bigint,p_event text)
returns void language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare v_role text:=current_setting('request.jwt.claim.role',true);
begin
  if v_role is distinct from 'service_role' then raise exception 'service role only'; end if;
  if p_event not in ('join','leave') then raise exception 'invalid member event'; end if;
  insert into public.discord_guild_daily_activity(guild_id,activity_date,joins,leaves,updated_at)
  values(p_guild_id,current_date,case when p_event='join' then 1 else 0 end,case when p_event='leave' then 1 else 0 end,now())
  on conflict(guild_id,activity_date) do update set
    joins=discord_guild_daily_activity.joins+excluded.joins,
    leaves=discord_guild_daily_activity.leaves+excluded.leaves,
    updated_at=now();
end $$;
revoke all on function public.record_discord_guild_member_event(bigint,text) from public,anon,authenticated;
grant execute on function public.record_discord_guild_member_event(bigint,text) to service_role;

create or replace function public.record_site_page_view(p_page_path text)
returns void language plpgsql security definer set search_path to 'public','pg_temp' as $$
begin
  if auth.uid() is null then return; end if;
  if p_page_path is null or char_length(p_page_path)>160 or p_page_path !~ '^/' then return; end if;
  insert into public.site_page_views(user_id,page_path) values(auth.uid(),p_page_path);
end $$;
revoke all on function public.record_site_page_view(text) from public,anon;
grant execute on function public.record_site_page_view(text) to authenticated;

create or replace function public.notify_community_match_application_status()
returns trigger language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare v_room public.community_match_rooms%rowtype; v_title text; v_message text;
begin
  if old.status is distinct from new.status and old.status='pending' and new.status in ('approved','rejected') then
    select * into v_room from public.community_match_rooms where id=new.match_room_id;
    v_title:=case when new.status='approved' then '내전 참가 확정' else '내전 참가 신청 반려' end;
    v_message:=case when new.status='approved' then v_room.title||' 내전 참가 신청이 승인되었습니다.' else v_room.title||' 내전 참가 신청이 반려되었습니다.' end;
    insert into public.user_notifications(user_id,type,title,message,data)
    values(new.user_id,case when new.status='approved' then 'match_application_approved' else 'match_application_rejected' end,
      left(v_title,180),left(v_message,180),jsonb_build_object('section','matchmaking','room_id',new.match_room_id));
  end if;
  return new;
end $$;
drop trigger if exists trg_notify_community_match_application_status on public.community_match_members;
create trigger trg_notify_community_match_application_status after update of status on public.community_match_members
for each row execute function public.notify_community_match_application_status();
