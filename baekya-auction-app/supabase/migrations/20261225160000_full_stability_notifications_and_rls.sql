-- Full stability pass: consolidate overlapping read policies and extend the in-app activity inbox.
-- Existing data is preserved. All notification writes are performed by SECURITY DEFINER triggers.

-- Keep public-to-authenticated reads intact while avoiding overlapping permissive policies.
do $$
declare t text;
begin
  foreach t in array array['lol_destruction_events','lol_destruction_matches','lol_destruction_team_members','lol_destruction_teams'] loop
    execute format('drop policy if exists %I on public.%I', 'admins manage ' || replace(t, 'lol_destruction_', 'lol destruction '), t);
  end loop;
end
$$;

-- The event/match/team tables remain readable by authenticated users; writes remain admin-only.
create policy "admins insert lol destruction events" on public.lol_destruction_events for insert to authenticated with check (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));
create policy "admins update lol destruction events" on public.lol_destruction_events for update to authenticated using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin')) with check (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));
create policy "admins delete lol destruction events" on public.lol_destruction_events for delete to authenticated using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));

create policy "admins insert lol destruction matches" on public.lol_destruction_matches for insert to authenticated with check (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));
create policy "admins update lol destruction matches" on public.lol_destruction_matches for update to authenticated using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin')) with check (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));
create policy "admins delete lol destruction matches" on public.lol_destruction_matches for delete to authenticated using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));

create policy "admins insert lol destruction team members" on public.lol_destruction_team_members for insert to authenticated with check (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));
create policy "admins update lol destruction team members" on public.lol_destruction_team_members for update to authenticated using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin')) with check (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));
create policy "admins delete lol destruction team members" on public.lol_destruction_team_members for delete to authenticated using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));

create policy "admins insert lol destruction teams" on public.lol_destruction_teams for insert to authenticated with check (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));
create policy "admins update lol destruction teams" on public.lol_destruction_teams for update to authenticated using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin')) with check (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));
create policy "admins delete lol destruction teams" on public.lol_destruction_teams for delete to authenticated using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));

-- Registrations: retain own/admin reads; separate admin write policies.
drop policy if exists "admins manage lol destruction registrations" on public.lol_destruction_registrations;
create policy "admins insert lol destruction registrations" on public.lol_destruction_registrations for insert to authenticated with check (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));
create policy "admins update lol destruction registrations" on public.lol_destruction_registrations for update to authenticated using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin')) with check (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));
create policy "admins delete lol destruction registrations" on public.lol_destruction_registrations for delete to authenticated using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));

-- Tournament rows: combine approved-member and room-admin reads into one SELECT policy.
drop policy if exists "admins manage tournament podiums" on public.tournament_podiums;
drop policy if exists "approved participants view tournament podiums" on public.tournament_podiums;
create policy "members and admins view tournament podiums" on public.tournament_podiums for select to authenticated using (has_room_part_access(room_id) or is_room_admin(room_id));
create policy "admins insert tournament podiums" on public.tournament_podiums for insert to authenticated with check (is_room_admin(room_id));
create policy "admins update tournament podiums" on public.tournament_podiums for update to authenticated using (is_room_admin(room_id)) with check (is_room_admin(room_id));
create policy "admins delete tournament podiums" on public.tournament_podiums for delete to authenticated using (is_room_admin(room_id));

drop policy if exists "admins manage tournament result participants" on public.tournament_result_participants;
drop policy if exists "approved participants view tournament result participants" on public.tournament_result_participants;
create policy "members and admins view tournament result participants" on public.tournament_result_participants for select to authenticated using (has_room_part_access(room_id) or is_room_admin(room_id));
create policy "admins insert tournament result participants" on public.tournament_result_participants for insert to authenticated with check (is_room_admin(room_id));
create policy "admins update tournament result participants" on public.tournament_result_participants for update to authenticated using (is_room_admin(room_id)) with check (is_room_admin(room_id));
create policy "admins delete tournament result participants" on public.tournament_result_participants for delete to authenticated using (is_room_admin(room_id));

-- Notify every signed-in community member when an announcement is first published.
create or replace function public.emit_announcement_notifications()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.status = 'published'
     and (tg_op = 'INSERT' or old.status is distinct from new.status) then
    insert into public.user_notifications (user_id, type, title, message, data)
    select p.id, 'announcement_published', '새 공지사항', left(new.title, 180), jsonb_build_object('section','hub','announcement_id',new.id)
    from public.profiles p
    where p.id is distinct from new.created_by;
  end if;
  return new;
end;
$$;
revoke all on function public.emit_announcement_notifications() from public, anon, authenticated;
drop trigger if exists trg_emit_announcement_notifications on public.community_announcements;
create trigger trg_emit_announcement_notifications after insert or update of status on public.community_announcements for each row execute function public.emit_announcement_notifications();

-- Notify members about newly opened community match rooms.
create or replace function public.emit_match_room_notifications()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.status = 'recruiting' then
    insert into public.user_notifications (user_id, type, title, message, data)
    select p.id, 'match_room_opened', '새 내전 모집', left(new.title, 180), jsonb_build_object('section','matchmaking','room_id',new.id)
    from public.profiles p
    where p.id is distinct from new.host_user_id;
  end if;
  return new;
end;
$$;
revoke all on function public.emit_match_room_notifications() from public, anon, authenticated;
drop trigger if exists trg_emit_match_room_notifications on public.community_match_rooms;
create trigger trg_emit_match_room_notifications after insert on public.community_match_rooms for each row execute function public.emit_match_room_notifications();

-- Notify members when LoL destruction registration opens.
create or replace function public.emit_destruction_event_notifications()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.status = 'recruiting'
     and (tg_op = 'INSERT' or old.status is distinct from new.status) then
    insert into public.user_notifications (user_id, type, title, message, data)
    select p.id, 'destruction_recruiting', '롤 멸망전 참가 모집', left(new.title, 180), jsonb_build_object('section','destruction','event_id',new.id)
    from public.profiles p
    where p.id is distinct from new.created_by;
  end if;
  return new;
end;
$$;
revoke all on function public.emit_destruction_event_notifications() from public, anon, authenticated;
drop trigger if exists trg_emit_destruction_event_notifications on public.lol_destruction_events;
create trigger trg_emit_destruction_event_notifications after insert or update of status on public.lol_destruction_events for each row execute function public.emit_destruction_event_notifications();

-- Notify approved participants when an event match's scheduled time changes.
create or replace function public.emit_destruction_schedule_notifications()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare event_title text;
begin
  if new.scheduled_at is distinct from old.scheduled_at and new.scheduled_at is not null then
    select e.title into event_title from public.lol_destruction_events e where e.id = new.event_id;
    insert into public.user_notifications (user_id, type, title, message, data)
    select r.user_id, 'destruction_schedule_changed', '멸망전 경기 일정 변경',
      coalesce(event_title, '롤 멸망전') || ' 경기 일정이 변경되었습니다.',
      jsonb_build_object('section','destruction','event_id',new.event_id,'match_id',new.id,'scheduled_at',new.scheduled_at)
    from public.lol_destruction_registrations r
    where r.event_id = new.event_id and r.verification_status = 'approved';
  end if;
  return new;
end;
$$;
revoke all on function public.emit_destruction_schedule_notifications() from public, anon, authenticated;
drop trigger if exists trg_emit_destruction_schedule_notifications on public.lol_destruction_matches;
create trigger trg_emit_destruction_schedule_notifications after update of scheduled_at on public.lol_destruction_matches for each row execute function public.emit_destruction_schedule_notifications();

-- Notify only users assigned to the affected auction room when it starts or finishes.
create or replace function public.emit_auction_room_notifications()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare notice_type text; notice_title text; notice_message text;
begin
  if old.status is distinct from new.status and new.status in ('running','finished') then
    if new.status = 'running' then
      notice_type := 'auction_started';
      notice_title := '경매 시작';
      notice_message := new.name || ' 경매가 시작되었습니다.';
    else
      notice_type := 'auction_finished';
      notice_title := '경매 종료';
      notice_message := new.name || ' 경매가 종료되었습니다.';
    end if;
    insert into public.user_notifications (user_id, type, title, message, data)
    select distinct recipient.user_id, notice_type, notice_title, notice_message,
      jsonb_build_object('section','auction','room_id',new.id)
    from (
      select p.discord_user_id as user_id from public.players p where p.room_id = new.id and p.discord_user_id is not null
      union
      select t.captain_user_id as user_id from public.teams t where t.room_id = new.id and t.captain_user_id is not null
    ) recipient;
  end if;
  return new;
end;
$$;
revoke all on function public.emit_auction_room_notifications() from public, anon, authenticated;
drop trigger if exists trg_emit_auction_room_notifications on public.rooms;
create trigger trg_emit_auction_room_notifications after update of status on public.rooms for each row execute function public.emit_auction_room_notifications();

comment on function public.emit_announcement_notifications() is 'Emits per-user notifications when a community announcement is published.';
comment on function public.emit_match_room_notifications() is 'Emits per-user notifications for newly opened community match rooms.';
comment on function public.emit_destruction_event_notifications() is 'Emits per-user notifications when LoL destruction recruitment opens.';
comment on function public.emit_destruction_schedule_notifications() is 'Notifies approved event registrants when a match schedule changes.';
comment on function public.emit_auction_room_notifications() is 'Notifies room members when an auction starts or finishes.';
