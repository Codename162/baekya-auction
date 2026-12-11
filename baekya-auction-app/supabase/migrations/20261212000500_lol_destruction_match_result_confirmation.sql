-- Allow either team to report a live match result and require the opponent to confirm it.
alter table public.lol_destruction_matches
  add column if not exists reported_score_a integer,
  add column if not exists reported_score_b integer,
  add column if not exists result_reported_by uuid references auth.users(id) on delete set null,
  add column if not exists result_reported_team_id uuid references public.lol_destruction_teams(id) on delete set null,
  add column if not exists result_reported_at timestamptz,
  add column if not exists result_confirmed_by uuid references auth.users(id) on delete set null,
  add column if not exists result_confirmed_at timestamptz,
  add column if not exists result_note text,
  add column if not exists result_status text not null default 'none';

alter table public.lol_destruction_matches
  add constraint lol_destruction_matches_result_status_check
  check (result_status in ('none','pending','confirmed','disputed'));

create or replace function public.submit_lol_destruction_match_result(
  p_match_id uuid,
  p_score_a integer,
  p_score_b integer,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_match public.lol_destruction_matches%rowtype;
  v_user_team_id uuid;
  v_is_admin boolean;
begin
  if auth.uid() is null then
    raise exception 'unauthorized';
  end if;
  if p_score_a is null or p_score_b is null or p_score_a < 0 or p_score_b < 0 or p_score_a = p_score_b then
    raise exception 'invalid_match_score';
  end if;

  select * into v_match
  from public.lol_destruction_matches
  where id = p_match_id
  for update;
  if not found then
    raise exception 'match_not_found';
  end if;
  if v_match.status <> 'live' then
    raise exception 'match_not_live';
  end if;
  if v_match.team_a_id is null or v_match.team_b_id is null then
    raise exception 'match_not_ready';
  end if;
  if v_match.result_status = 'pending' or v_match.result_status = 'confirmed' then
    raise exception 'match_result_already_reported';
  end if;

  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'admin'
  ) into v_is_admin;

  select tm.team_id into v_user_team_id
  from public.lol_destruction_team_members tm
  join public.lol_destruction_registrations r on r.id = tm.registration_id
  where r.user_id = auth.uid()
    and r.event_id = v_match.event_id
    and r.verification_status = 'approved'
    and coalesce(r.attendance_status, 'registered') in ('registered', 'checked_in')
    and tm.membership_status = 'approved'
    and tm.team_id in (v_match.team_a_id, v_match.team_b_id)
  limit 1;

  if not v_is_admin and v_user_team_id is null then
    raise exception 'forbidden';
  end if;

  update public.lol_destruction_matches
  set reported_score_a = p_score_a,
      reported_score_b = p_score_b,
      result_reported_by = auth.uid(),
      result_reported_team_id = v_user_team_id,
      result_reported_at = now(),
      result_confirmed_by = null,
      result_confirmed_at = null,
      result_note = nullif(left(coalesce(p_note, ''), 500), ''),
      result_status = 'pending',
      updated_at = now()
  where id = p_match_id;

  return jsonb_build_object('ok', true, 'result_status', 'pending');
end;
$$;

create or replace function public.confirm_lol_destruction_match_result(
  p_match_id uuid,
  p_confirm boolean default true,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_match public.lol_destruction_matches%rowtype;
  v_user_team_id uuid;
  v_is_admin boolean;
  v_winner_team_id uuid;
  v_next_match public.lol_destruction_matches%rowtype;
  v_next_field text;
begin
  if auth.uid() is null then
    raise exception 'unauthorized';
  end if;

  select * into v_match
  from public.lol_destruction_matches
  where id = p_match_id
  for update;
  if not found then
    raise exception 'match_not_found';
  end if;
  if v_match.result_status <> 'pending' then
    raise exception 'no_pending_match_result';
  end if;
  if v_match.status <> 'live' or v_match.team_a_id is null or v_match.team_b_id is null then
    raise exception 'match_not_live';
  end if;

  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'admin'
  ) into v_is_admin;

  select tm.team_id into v_user_team_id
  from public.lol_destruction_team_members tm
  join public.lol_destruction_registrations r on r.id = tm.registration_id
  where r.user_id = auth.uid()
    and r.event_id = v_match.event_id
    and r.verification_status = 'approved'
    and coalesce(r.attendance_status, 'registered') in ('registered', 'checked_in')
    and tm.membership_status = 'approved'
    and tm.team_id in (v_match.team_a_id, v_match.team_b_id)
  limit 1;

  if not v_is_admin then
    if v_user_team_id is null then
      raise exception 'forbidden';
    end if;
    if v_user_team_id = v_match.result_reported_team_id then
      raise exception 'opponent_confirmation_required';
    end if;
  end if;

  if not p_confirm then
    update public.lol_destruction_matches
    set result_status = 'disputed',
        result_note = nullif(left(coalesce(p_note, ''), 500), ''),
        updated_at = now()
    where id = p_match_id;
    return jsonb_build_object('ok', true, 'result_status', 'disputed');
  end if;

  if v_match.reported_score_a is null or v_match.reported_score_b is null then
    raise exception 'reported_score_missing';
  end if;

  v_winner_team_id := case
    when v_match.reported_score_a > v_match.reported_score_b then v_match.team_a_id
    else v_match.team_b_id
  end;

  select * into v_next_match
  from public.lol_destruction_matches
  where event_id = v_match.event_id
    and round_number = v_match.round_number + 1
    and match_number = ceil(v_match.match_number::numeric / 2)::integer
  for update;

  if found and v_next_match.status <> 'scheduled' then
    raise exception 'next_match_already_started';
  end if;

  update public.lol_destruction_matches
  set score_a = v_match.reported_score_a,
      score_b = v_match.reported_score_b,
      winner_team_id = v_winner_team_id,
      status = 'finished',
      result_status = 'confirmed',
      result_confirmed_by = auth.uid(),
      result_confirmed_at = now(),
      updated_at = now()
  where id = p_match_id;

  if v_next_match.id is not null then
    v_next_field := case when v_match.match_number % 2 = 1 then 'team_a_id' else 'team_b_id' end;
    if v_next_field = 'team_a_id' then
      update public.lol_destruction_matches
      set team_a_id = v_winner_team_id, updated_at = now()
      where id = v_next_match.id;
    else
      update public.lol_destruction_matches
      set team_b_id = v_winner_team_id, updated_at = now()
      where id = v_next_match.id;
    end if;
  else
    update public.lol_destruction_events
    set status = 'finished', updated_at = now()
    where id = v_match.event_id;
  end if;

  return jsonb_build_object('ok', true, 'result_status', 'confirmed', 'winner_team_id', v_winner_team_id);
end;
$$;

revoke all on function public.submit_lol_destruction_match_result(uuid, integer, integer, text) from public;
revoke all on function public.confirm_lol_destruction_match_result(uuid, boolean, text) from public;
grant execute on function public.submit_lol_destruction_match_result(uuid, integer, integer, text) to authenticated;
grant execute on function public.confirm_lol_destruction_match_result(uuid, boolean, text) to authenticated;
