-- Per-account activity inbox. Notifications are emitted only by trusted DB triggers.
create table if not exists public.user_notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  type text not null,
  title text not null,
  message text not null,
  data jsonb not null default '{}'::jsonb,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists user_notifications_user_created_idx on public.user_notifications (user_id, created_at desc);
create index if not exists user_notifications_unread_idx on public.user_notifications (user_id, created_at desc) where read_at is null;
alter table public.user_notifications enable row level security;
revoke all on table public.user_notifications from anon, authenticated;
grant select on table public.user_notifications to authenticated;
grant update (read_at) on table public.user_notifications to authenticated;
drop policy if exists "Users read own notifications" on public.user_notifications;
create policy "Users read own notifications" on public.user_notifications for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "Users mark own notifications read" on public.user_notifications;
create policy "Users mark own notifications read" on public.user_notifications for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create or replace function public.emit_room_access_notifications()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare admin_profile record;
begin
  if tg_op = 'INSERT' then
    for admin_profile in select p.id from public.profiles p where p.role = 'admin' and p.id <> new.user_id loop
      insert into public.user_notifications (user_id, type, title, message, data)
      values (admin_profile.id, 'room_access_request', '새 방 참여 신청', '새로운 멤버가 방 참여를 신청했습니다.', jsonb_build_object('room_id', new.room_id, 'request_id', new.id));
    end loop;
  elsif tg_op = 'UPDATE' and old.status is distinct from new.status and new.status in ('approved', 'rejected') then
    insert into public.user_notifications (user_id, type, title, message, data)
    values (
      new.user_id,
      case when new.status = 'approved' then 'room_access_approved' else 'room_access_rejected' end,
      case when new.status = 'approved' then '방 참여 승인 완료' else '방 참여 신청 결과' end,
      case when new.status = 'approved' then '방 참여 신청이 승인되었습니다. 이제 해당 방을 이용할 수 있습니다.' else '방 참여 신청이 승인되지 않았습니다. 신청 페이지에서 다시 확인해 주세요.' end,
      jsonb_build_object('room_id', new.room_id, 'request_id', new.id, 'status', new.status)
    );
  end if;
  return new;
end;
$$;
revoke all on function public.emit_room_access_notifications() from public, anon, authenticated;
drop trigger if exists trg_emit_room_access_notifications on public.room_access_requests;
create trigger trg_emit_room_access_notifications after insert or update of status on public.room_access_requests for each row execute function public.emit_room_access_notifications();
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'user_notifications') then
    alter publication supabase_realtime add table public.user_notifications;
  end if;
end
$$;
comment on table public.user_notifications is 'Per-user activity inbox; writes are restricted to trusted database triggers.';
