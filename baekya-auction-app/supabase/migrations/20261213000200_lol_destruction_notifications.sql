-- Private, user-scoped activity notifications for LoL Destruction.
create table if not exists public.lol_destruction_notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  event_id uuid references public.lol_destruction_events(id) on delete cascade,
  type text not null,
  title text not null,
  message text not null,
  data jsonb not null default '{}'::jsonb,
  dedupe_key text not null unique,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

-- Public Discord outbox contains only non-personal event and match announcements.
create table if not exists public.lol_destruction_discord_outbox (
  id uuid primary key default gen_random_uuid(),
  event_id uuid references public.lol_destruction_events(id) on delete cascade,
  kind text not null,
  title text not null,
  content text not null,
  dedupe_key text not null unique,
  status text not null default 'queued' check (status in ('queued','processing','sent','failed')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  locked_at timestamptz,
  sent_at timestamptz,
  last_error text,
  created_at timestamptz not null default now()
);
create index if not exists lol_destruction_discord_outbox_queue_idx
  on public.lol_destruction_discord_outbox(status, next_attempt_at, created_at)
  where status in ('queued','processing');
alter table public.lol_destruction_discord_outbox enable row level security;
revoke all on public.lol_destruction_discord_outbox from public, anon, authenticated;

create or replace function public.claim_lol_destruction_discord_notifications(p_limit integer default 10)
returns table(id uuid, title text, content text, kind text, attempts integer)
language plpgsql
security definer
set search_path = public, pg_temp
as $claim$
begin
  return query
  with candidates as (
    select q.id
    from public.lol_destruction_discord_outbox q
    where q.attempts < 8
      and q.next_attempt_at <= now()
      and (
        q.status = 'queued'
        or (q.status = 'processing' and q.locked_at < now() - interval '5 minutes')
      )
    order by q.created_at
    for update skip locked
    limit greatest(1, least(coalesce(p_limit, 10), 25))
  ), claimed as (
    update public.lol_destruction_discord_outbox q
    set status = 'processing',
        attempts = q.attempts + 1,
        locked_at = now(),
        last_error = null
    from candidates c
    where q.id = c.id
    returning q.id, q.title, q.content, q.kind, q.attempts
  )
  select claimed.id, claimed.title, claimed.content, claimed.kind, claimed.attempts
  from claimed;
end;
$claim$;
revoke all on function public.claim_lol_destruction_discord_notifications(integer)
  from public, anon, authenticated;
grant execute on function public.claim_lol_destruction_discord_notifications(integer)
  to service_role;

create index if not exists lol_destruction_notifications_user_created_idx
  on public.lol_destruction_notifications(user_id, created_at desc);
create index if not exists lol_destruction_notifications_unread_idx
  on public.lol_destruction_notifications(user_id, read_at)
  where read_at is null;

alter table public.lol_destruction_notifications enable row level security;
revoke all on public.lol_destruction_notifications from public, anon, authenticated;
grant select, update (read_at) on public.lol_destruction_notifications to authenticated;

drop policy if exists "users read own lol destruction notifications"
  on public.lol_destruction_notifications;
create policy "users read own lol destruction notifications"
  on public.lol_destruction_notifications
  for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "users mark own lol destruction notifications read"
  on public.lol_destruction_notifications;
create policy "users mark own lol destruction notifications read"
  on public.lol_destruction_notifications
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create or replace function public.enqueue_lol_destruction_notification(
  p_user_id uuid,
  p_event_id uuid,
  p_type text,
  p_title text,
  p_message text,
  p_dedupe_key text,
  p_data jsonb default '{}'::jsonb
)
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  insert into public.lol_destruction_notifications(
    user_id, event_id, type, title, message, dedupe_key, data
  )
  select p_user_id, p_event_id, p_type, left(p_title, 120), left(p_message, 1000),
         p_dedupe_key, coalesce(p_data, '{}'::jsonb)
  where p_user_id is not null
  on conflict (dedupe_key) do nothing;
$$;

revoke all on function public.enqueue_lol_destruction_notification(uuid, uuid, text, text, text, text, jsonb)
  from public, anon, authenticated;

create or replace function public.notify_lol_destruction_activity()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_event_id uuid;
  v_user_id uuid;
  v_captain_id uuid;
  v_team_id uuid;
  v_registration_id uuid;
  v_team_name text;
  v_event_title text;
  v_event_status text;
  v_status text;
  v_message text;
  v_title text;
  v_key text;
  v_rec record;
  v_when text;
begin
  if tg_table_name = 'lol_destruction_registrations' then
    v_event_id := new.event_id;
    select title into v_event_title
    from public.lol_destruction_events where id = v_event_id;

    if tg_op = 'INSERT' then
      perform public.enqueue_lol_destruction_notification(
        new.user_id, v_event_id, 'registration_submitted', '참가 신청 접수',
        format('%s 참가 신청이 접수됐습니다. 운영진 확인 후 결과를 알려드릴게요.', v_event_title),
        'registration:' || new.id::text || ':submitted',
        jsonb_build_object('registration_id', new.id)
      );
      for v_rec in
        select id from public.profiles where role = 'admin'
      loop
        perform public.enqueue_lol_destruction_notification(
          v_rec.id, v_event_id, 'admin_registration_submitted', '새 참가 신청',
          format('%s 참가 신청이 접수됐습니다. 참가자: %s', v_event_title, new.riot_id),
          'registration:' || new.id::text || ':admin:' || v_rec.id::text,
          jsonb_build_object('registration_id', new.id, 'user_id', new.user_id)
        );
      end loop;
    else
      if old.verification_status is distinct from new.verification_status
         and new.verification_status in ('approved', 'rejected') then
        v_title := case when new.verification_status = 'approved' then '참가 신청 승인' else '참가 신청 반려' end;
        v_message := case
          when new.verification_status = 'approved' then format('%s 참가 신청이 승인됐습니다. 파티 구성과 다음 진행 단계를 확인해 주세요.', v_event_title)
          else format('%s 참가 신청이 반려됐습니다. 사유: %s', v_event_title, coalesce(nullif(new.verification_note, ''), '운영진에게 문의해 주세요.'))
        end;
        perform public.enqueue_lol_destruction_notification(
          new.user_id, v_event_id, 'registration_' || new.verification_status, v_title,
          v_message, 'registration:' || new.id::text || ':review:' || new.verification_status,
          jsonb_build_object('registration_id', new.id, 'verification_status', new.verification_status)
        );
      end if;

      if old.attendance_status is distinct from new.attendance_status
         and new.attendance_status in ('checked_in', 'no_show') then
        v_title := case when new.attendance_status = 'checked_in' then '출석 확인 완료' else '체크인 마감 · 노쇼 처리' end;
        v_message := case
          when new.attendance_status = 'checked_in' then format('%s 출석이 확인됐습니다.', v_event_title)
          else format('%s 체크인 마감까지 출석하지 않아 노쇼 처리됐습니다. 운영진에게 문의할 수 있습니다.', v_event_title)
        end;
        perform public.enqueue_lol_destruction_notification(
          new.user_id, v_event_id, 'attendance_' || new.attendance_status, v_title,
          v_message, 'registration:' || new.id::text || ':attendance:' || new.attendance_status,
          jsonb_build_object('registration_id', new.id, 'attendance_status', new.attendance_status)
        );
      end if;
    end if;
    return new;
  end if;

  if tg_table_name = 'lol_destruction_team_members' then
    if tg_op = 'INSERT' then
      v_team_id := new.team_id;
      v_registration_id := new.registration_id;
    else
      v_team_id := coalesce(new.team_id, old.team_id);
      v_registration_id := coalesce(new.registration_id, old.registration_id);
    end if;
    select r.user_id, r.event_id, e.title, e.status, t.name, t.captain_user_id
      into v_user_id, v_event_id, v_event_title, v_event_status, v_team_name, v_captain_id
    from public.lol_destruction_registrations r
    join public.lol_destruction_teams t on t.id = v_team_id
    join public.lol_destruction_events e on e.id = t.event_id
    where r.id = v_registration_id;

    if tg_op = 'INSERT' then
      if new.membership_status = 'pending' then
        perform public.enqueue_lol_destruction_notification(
          v_captain_id, v_event_id, 'party_join_requested', '파티 가입 요청',
          format('%s 파티에 새로운 가입 요청이 도착했습니다.', v_team_name),
          'party:' || new.id::text || ':request',
          jsonb_build_object('team_id', new.team_id, 'membership_id', new.id)
        );
      elsif new.membership_status = 'approved' then
        if v_event_status in ('closed', 'ongoing') then
          perform public.enqueue_lol_destruction_notification(
            v_user_id, v_event_id, 'team_assigned', 'AI 팀 배정 완료',
            format('%s 대회 팀 편성이 완료됐습니다. 배정 팀: %s', v_event_title, v_team_name),
            'party:' || new.id::text || ':assigned:' || new.team_id::text,
            jsonb_build_object('team_id', new.team_id, 'membership_id', new.id, 'assigned_position', new.assigned_position)
          );
        else
          perform public.enqueue_lol_destruction_notification(
            v_user_id, v_event_id, 'party_joined', '파티 구성 완료',
            format('%s 파티에 참가했습니다.', v_team_name),
            'party:' || new.id::text || ':joined:' || new.team_id::text,
            jsonb_build_object('team_id', new.team_id, 'membership_id', new.id)
          );
        end if;
      end if;
    else
      if new.team_id is distinct from old.team_id and new.membership_status = 'approved' then
        perform public.enqueue_lol_destruction_notification(
          v_user_id, v_event_id, 'team_assigned', 'AI 팀 배정 완료',
          format('%s 대회 팀 편성이 완료됐습니다. 배정 팀: %s', v_event_title, v_team_name),
          'party:' || new.id::text || ':assigned:' || new.team_id::text,
          jsonb_build_object('team_id', new.team_id, 'membership_id', new.id, 'assigned_position', new.assigned_position)
        );
      elsif old.membership_status is distinct from new.membership_status
            and new.membership_status in ('approved', 'rejected') then
        v_title := case when new.membership_status = 'approved' then '파티 가입 승인' else '파티 가입 거절' end;
        v_message := case
          when new.membership_status = 'approved' then format('%s 파티 가입 요청이 승인됐습니다.', v_team_name)
          else format('%s 파티 가입 요청이 거절됐습니다.', v_team_name)
        end;
        perform public.enqueue_lol_destruction_notification(
          v_user_id, v_event_id, 'party_' || new.membership_status, v_title,
          v_message, 'party:' || new.id::text || ':review:' || new.membership_status,
          jsonb_build_object('team_id', new.team_id, 'membership_id', new.id)
        );
      end if;
    end if;
    return new;
  end if;

  if tg_table_name = 'lol_destruction_events' then
    if old.status is distinct from new.status then
      v_title := case new.status
        when 'closed' then '참가 모집 마감'
        when 'ongoing' then '대회 시작'
        when 'finished' then '대회 종료'
        else '대회 상태 변경'
      end;
      v_message := case new.status
        when 'closed' then format('%s 참가 모집이 마감됐습니다. 다음 팀 편성 단계를 확인해 주세요.', new.title)
        when 'ongoing' then format('%s 대회가 시작됐습니다. 출석과 경기 일정을 확인해 주세요.', new.title)
        when 'finished' then format('%s 대회가 종료됐습니다. 최종 결과를 확인해 주세요.', new.title)
        else format('%s 대회 상태가 %s(으)로 변경됐습니다.', new.title, new.status)
      end;
      for v_rec in
        select distinct user_id from public.lol_destruction_registrations
        where event_id = new.id
      loop
        perform public.enqueue_lol_destruction_notification(
          v_rec.user_id, new.id, 'event_' || new.status, v_title, v_message,
          'event:' || new.id::text || ':status:' || new.status || ':user:' || v_rec.user_id::text,
          jsonb_build_object('event_status', new.status)
        );
      end loop;

      if new.status in ('closed', 'ongoing', 'finished') then
        insert into public.lol_destruction_discord_outbox(
          event_id, kind, title, content, dedupe_key
        ) values (
          new.id,
          'event',
          case new.status
            when 'closed' then '참가 모집 마감'
            when 'ongoing' then '대회 시작'
            else '대회 종료'
          end,
          case new.status
            when 'closed' then format('🌙 %s 참가 모집이 마감됐습니다.', new.title)
            when 'ongoing' then format('🌙 %s 대회가 시작됐습니다.', new.title)
            else format('🌙 %s 대회가 종료됐습니다. 최종 결과를 확인해 주세요.', new.title)
          end,
          'event:' || new.id::text || ':discord:' || new.status
        )
        on conflict (dedupe_key) do nothing;
      end if;
    end if;
    return new;
  end if;

  if tg_table_name = 'lol_destruction_matches' then
    select title into v_event_title from public.lol_destruction_events where id = new.event_id;
    if tg_op = 'INSERT' then
      v_status := 'scheduled_change';
    elsif new.scheduled_at is distinct from old.scheduled_at then
      v_status := 'scheduled_change';
    else
      v_status := null;
    end if;
    if v_status = 'scheduled_change' then
      if new.scheduled_at is not null and new.status = 'scheduled' then
        v_when := to_char(new.scheduled_at at time zone 'Asia/Seoul', 'YYYY-MM-DD HH24:MI');
        insert into public.lol_destruction_discord_outbox(
          event_id, kind, title, content, dedupe_key
        ) values (
          new.event_id,
          'match',
          '경기 일정 안내',
          format('⚔️ %s 라운드 %s경기 일정이 등록됐습니다. 예정 시간: %s (KST)', new.round_number, new.match_number, v_when),
          'match:' || new.id::text || ':discord:scheduled:' || new.scheduled_at::text
        )
        on conflict (dedupe_key) do nothing;
        for v_rec in
          select distinct r.user_id
          from public.lol_destruction_team_members tm
          join public.lol_destruction_registrations r on r.id = tm.registration_id
          where tm.membership_status = 'approved'
            and tm.team_id in (new.team_a_id, new.team_b_id)
        loop
          perform public.enqueue_lol_destruction_notification(
            v_rec.user_id, new.event_id, 'match_scheduled', '경기 일정 안내',
            format('%s · %s 라운드 %s경기 일정: %s', v_event_title, new.round_number, new.match_number, v_when),
            'match:' || new.id::text || ':scheduled:' || new.scheduled_at::text || ':user:' || v_rec.user_id::text,
            jsonb_build_object('match_id', new.id, 'scheduled_at', new.scheduled_at)
          );
        end loop;
      end if;
    end if;

    if tg_op = 'UPDATE' then
      if old.status is distinct from new.status and new.status = 'live' then
        insert into public.lol_destruction_discord_outbox(
          event_id, kind, title, content, dedupe_key
        ) values (
          new.event_id, 'match', '경기 시작',
          format('⚔️ %s 라운드 %s경기가 시작됐습니다.', new.round_number, new.match_number),
          'match:' || new.id::text || ':discord:live'
        )
        on conflict (dedupe_key) do nothing;
        for v_rec in
        select distinct r.user_id
        from public.lol_destruction_team_members tm
        join public.lol_destruction_registrations r on r.id = tm.registration_id
        where tm.membership_status = 'approved'
          and tm.team_id in (new.team_a_id, new.team_b_id)
      loop
        perform public.enqueue_lol_destruction_notification(
          v_rec.user_id, new.event_id, 'match_started', '경기 시작',
          format('%s 라운드 %s경기가 시작됐습니다.', new.round_number, new.match_number),
          'match:' || new.id::text || ':live:user:' || v_rec.user_id::text,
          jsonb_build_object('match_id', new.id)
        );
        end loop;
      end if;

      if old.result_status is distinct from new.result_status
         and new.result_status in ('pending', 'disputed', 'confirmed') then
        if new.result_status = 'confirmed' then
          insert into public.lol_destruction_discord_outbox(
            event_id, kind, title, content, dedupe_key
          ) values (
            new.event_id, 'match', '경기 결과 확정',
            format('🏆 %s 라운드 %s경기 결과가 확정됐습니다.', new.round_number, new.match_number),
            'match:' || new.id::text || ':discord:result:confirmed'
          )
          on conflict (dedupe_key) do nothing;
        end if;
        for v_rec in
        select distinct r.user_id
        from public.lol_destruction_team_members tm
        join public.lol_destruction_registrations r on r.id = tm.registration_id
        where tm.membership_status = 'approved'
          and tm.team_id in (new.team_a_id, new.team_b_id)
          and (new.result_status <> 'pending' or tm.team_id <> new.result_reported_team_id)
      loop
        v_title := case new.result_status
          when 'pending' then '상대 팀 경기 결과 확인 요청'
          when 'disputed' then '경기 결과 이의 제기'
          else '경기 결과 확정'
        end;
        v_message := case new.result_status
          when 'pending' then format('%s 라운드 %s경기 결과가 등록됐습니다. 상대 팀의 확인이 필요합니다.', new.round_number, new.match_number)
          when 'disputed' then format('%s 라운드 %s경기 결과에 이의가 제기됐습니다. 내용을 확인해 주세요.', new.round_number, new.match_number)
          else format('%s 라운드 %s경기 결과가 확정됐습니다.', new.round_number, new.match_number)
        end;
        perform public.enqueue_lol_destruction_notification(
          v_rec.user_id, new.event_id, 'match_result_' || new.result_status, v_title,
          v_message, 'match:' || new.id::text || ':result:' || new.result_status || ':user:' || v_rec.user_id::text,
          jsonb_build_object('match_id', new.id, 'result_status', new.result_status)
        );
        end loop;
      end if;
    end if;
    return new;
  end if;

  return null;
end;
$$;

revoke all on function public.notify_lol_destruction_activity() from public, anon, authenticated;

drop trigger if exists lol_destruction_registration_notifications
  on public.lol_destruction_registrations;
create trigger lol_destruction_registration_notifications
  after insert or update on public.lol_destruction_registrations
  for each row execute function public.notify_lol_destruction_activity();

drop trigger if exists lol_destruction_party_notifications
  on public.lol_destruction_team_members;
create trigger lol_destruction_party_notifications
  after insert or update on public.lol_destruction_team_members
  for each row execute function public.notify_lol_destruction_activity();

drop trigger if exists lol_destruction_event_notifications
  on public.lol_destruction_events;
create trigger lol_destruction_event_notifications
  after update on public.lol_destruction_events
  for each row execute function public.notify_lol_destruction_activity();

drop trigger if exists lol_destruction_match_notifications
  on public.lol_destruction_matches;
create trigger lol_destruction_match_notifications
  after insert or update on public.lol_destruction_matches
  for each row execute function public.notify_lol_destruction_activity();

create or replace function public.process_lol_destruction_notification_reminders()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_count integer := 0;
  v_window record;
  v_match record;
  v_event record;
  v_rec record;
  v_type text;
  v_title text;
  v_message text;
  v_key text;
  v_when text;
begin
  -- Match reminders are emitted in a two-minute window and deduplicated per member.
  for v_window in
    select * from (values
      ('30m'::text, interval '29 minutes', interval '31 minutes', '30분 후'),
      ('5m'::text, interval '4 minutes', interval '6 minutes', '5분 후')
    ) as windows(key, lower_bound, upper_bound, label)
  loop
    for v_match in
      select m.*, e.title as event_title
      from public.lol_destruction_matches m
      join public.lol_destruction_events e on e.id = m.event_id
      where m.status = 'scheduled'
        and m.scheduled_at > now()
        and m.scheduled_at between now() + v_window.lower_bound and now() + v_window.upper_bound
        and m.team_a_id is not null and m.team_b_id is not null
    loop
      v_when := to_char(v_match.scheduled_at at time zone 'Asia/Seoul', 'HH24:MI');
      for v_rec in
        select distinct r.user_id
        from public.lol_destruction_team_members tm
        join public.lol_destruction_registrations r on r.id = tm.registration_id
        where tm.membership_status = 'approved'
          and tm.team_id in (v_match.team_a_id, v_match.team_b_id)
      loop
        v_key := 'match:' || v_match.id::text || ':reminder:' || v_window.key || ':user:' || v_rec.user_id::text;
        perform public.enqueue_lol_destruction_notification(
          v_rec.user_id, v_match.event_id, 'match_reminder_' || v_window.key,
          '경기 시작 예정',
          format('%s %s 라운드 %s경기가 %s 시작합니다. 예정 시간: %s', v_match.event_title, v_match.round_number, v_match.match_number, v_window.label, v_when),
          v_key, jsonb_build_object('match_id', v_match.id, 'scheduled_at', v_match.scheduled_at)
        );
        v_count := v_count + 1;
      end loop;
    end loop;
  end loop;

  -- Check-in reminders at 15 minutes before opening and immediately when it opens.
  for v_window in
    select * from (values
      ('15m'::text, interval '14 minutes', interval '16 minutes', '체크인이 15분 후 시작됩니다.'),
      ('open'::text, interval '0 minutes', interval '1 minute', '체크인이 시작됐습니다. 지금 출석을 확인해 주세요.')
    ) as windows(key, lower_bound, upper_bound, message)
  loop
    for v_event in
      select e.id, e.title
      from public.lol_destruction_events e
      where e.status in ('closed', 'ongoing')
        and e.check_in_opens_at is not null
        and e.check_in_opens_at between now() + v_window.lower_bound and now() + v_window.upper_bound
    loop
      for v_rec in
        select r.user_id
        from public.lol_destruction_registrations r
        where r.event_id = v_event.id
          and r.verification_status = 'approved'
          and coalesce(r.attendance_status, 'registered') = 'registered'
      loop
        v_key := 'event:' || v_event.id::text || ':checkin:' || v_window.key || ':user:' || v_rec.user_id::text;
        perform public.enqueue_lol_destruction_notification(
          v_rec.user_id, v_event.id, 'checkin_reminder_' || v_window.key,
          case when v_window.key = 'open' then '체크인 시작' else '체크인 예정' end,
          format('%s · %s', v_event.title, v_window.message),
          v_key, jsonb_build_object('event_id', v_event.id, 'check_in_opens_at', (select check_in_opens_at from public.lol_destruction_events where id = v_event.id))
        );
        v_count := v_count + 1;
      end loop;
    end loop;
  end loop;

  return v_count;
end;
$$;

revoke all on function public.process_lol_destruction_notification_reminders() from public, anon, authenticated;

do $$
begin
  if not exists (
    select 1 from cron.job where jobname = 'lol-destruction-notification-reminders'
  ) then
    perform cron.schedule(
      'lol-destruction-notification-reminders',
      '* * * * *',
      'select public.process_lol_destruction_notification_reminders();'
    );
  end if;
end;
$$;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'lol_destruction_notifications'
     ) then
    execute 'alter publication supabase_realtime add table public.lol_destruction_notifications';
  end if;
end;
$$;
