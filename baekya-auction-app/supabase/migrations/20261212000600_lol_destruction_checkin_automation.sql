-- Configure a check-in window and automatically mark approved non-attendees as no-shows.
alter table public.lol_destruction_events
  add column if not exists check_in_opens_at timestamptz,
  add column if not exists check_in_closes_at timestamptz;

create or replace function public.check_in_lol_destruction_event(p_event_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event public.lol_destruction_events%rowtype;
  v_registration public.lol_destruction_registrations%rowtype;
begin
  if auth.uid() is null then
    raise exception 'unauthorized';
  end if;

  select * into v_event
  from public.lol_destruction_events
  where id = p_event_id
  for update;
  if not found then
    raise exception 'event_not_found';
  end if;
  if v_event.status not in ('closed', 'ongoing') then
    raise exception 'checkin_not_available';
  end if;
  if v_event.check_in_opens_at is null or v_event.check_in_closes_at is null then
    raise exception 'checkin_window_not_configured';
  end if;
  if now() < v_event.check_in_opens_at then
    raise exception 'checkin_not_open';
  end if;
  if now() > v_event.check_in_closes_at then
    raise exception 'checkin_window_closed';
  end if;

  select * into v_registration
  from public.lol_destruction_registrations
  where event_id = p_event_id and user_id = auth.uid()
  for update;
  if not found or v_registration.verification_status <> 'approved' then
    raise exception 'checkin_approved_registration_required';
  end if;
  if v_registration.attendance_status = 'checked_in' then
    return jsonb_build_object('ok', true, 'attendance_status', 'checked_in', 'already_checked_in', true);
  end if;
  if coalesce(v_registration.attendance_status, 'registered') <> 'registered' then
    raise exception 'registration_not_checkin_eligible';
  end if;

  update public.lol_destruction_registrations
  set attendance_status = 'checked_in', updated_at = now()
  where id = v_registration.id;

  return jsonb_build_object('ok', true, 'attendance_status', 'checked_in');
end;
$$;

create or replace function public.mark_lol_destruction_no_shows()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_marked_count integer := 0;
begin
  with marked as (
    update public.lol_destruction_registrations r
    set attendance_status = 'no_show',
        updated_at = now()
    from public.lol_destruction_events e
    where e.id = r.event_id
      and e.status in ('closed', 'ongoing')
      and e.check_in_closes_at is not null
      and e.check_in_closes_at < now()
      and r.verification_status = 'approved'
      and coalesce(r.attendance_status, 'registered') = 'registered'
    returning r.id, r.event_id
  ),
  logged as (
    insert into public.lol_destruction_disciplinary_actions(
      event_id, registration_id, action_type, reason, created_by
    )
    select
      m.event_id,
      m.id,
      'no_show',
      '체크인 마감 시간까지 출석 확인이 없어 자동으로 노쇼 처리되었습니다.',
      e.created_by
    from marked m
    join public.lol_destruction_events e on e.id = m.event_id
    returning id
  )
  select count(*) into v_marked_count from logged;

  return v_marked_count;
end;
$$;

revoke all on function public.check_in_lol_destruction_event(uuid) from public;
grant execute on function public.check_in_lol_destruction_event(uuid) to authenticated;
revoke all on function public.mark_lol_destruction_no_shows() from public, anon, authenticated;

-- Run once per minute. Rollback: select cron.unschedule('lol-destruction-checkin-no-show-worker');
select cron.schedule(
  'lol-destruction-checkin-no-show-worker',
  '* * * * *',
  'select public.mark_lol_destruction_no_shows();'
);
