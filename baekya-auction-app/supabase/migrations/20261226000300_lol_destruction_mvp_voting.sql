-- Add private single-vote MVP voting with public aggregate counts.
create table if not exists public.lol_destruction_mvp_votes (
  event_id uuid not null references public.lol_destruction_events(id) on delete cascade,
  voter_user_id uuid not null references auth.users(id) on delete cascade,
  nominee_user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (event_id, voter_user_id),
  constraint lol_destruction_mvp_no_self_vote check (voter_user_id <> nominee_user_id)
);

create index if not exists lol_destruction_mvp_nominee_idx
  on public.lol_destruction_mvp_votes(event_id, nominee_user_id);

alter table public.lol_destruction_mvp_votes enable row level security;

drop policy if exists "users read own destruction mvp vote" on public.lol_destruction_mvp_votes;
create policy "users read own destruction mvp vote"
  on public.lol_destruction_mvp_votes
  for select to authenticated
  using (
    voter_user_id = (select auth.uid())
    or exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid()) and p.role = 'admin'
    )
  );

revoke all on public.lol_destruction_mvp_votes from anon, authenticated;
grant select on public.lol_destruction_mvp_votes to authenticated;

create or replace function public.get_lol_destruction_mvp_results(p_event_id uuid)
returns table(nominee_user_id uuid, vote_count bigint)
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $function$
begin
  if auth.uid() is null then
    raise exception 'authentication_required';
  end if;

  return query
    select v.nominee_user_id, count(*)::bigint
    from public.lol_destruction_mvp_votes v
    where v.event_id = p_event_id
    group by v.nominee_user_id;
end;
$function$;

create or replace function public.vote_lol_destruction_mvp(
  p_event_id uuid,
  p_nominee_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $function$
declare
  v_user_id uuid := auth.uid();
  v_event_status text;
  v_vote_id uuid;
begin
  if v_user_id is null then
    raise exception 'authentication_required';
  end if;
  if p_nominee_user_id is null or p_nominee_user_id = v_user_id then
    raise exception 'mvp_self_vote_not_allowed';
  end if;

  select status into v_event_status
  from public.lol_destruction_events
  where id = p_event_id;
  if v_event_status is distinct from 'finished' then
    raise exception 'mvp_voting_not_open';
  end if;

  if not exists (
    select 1 from public.lol_destruction_registrations r
    where r.event_id = p_event_id
      and r.user_id = v_user_id
      and r.verification_status = 'approved'
      and coalesce(r.attendance_status, 'registered') in ('registered', 'checked_in')
  ) then
    raise exception 'mvp_voter_not_eligible';
  end if;

  if not exists (
    select 1 from public.lol_destruction_registrations r
    where r.event_id = p_event_id
      and r.user_id = p_nominee_user_id
      and r.verification_status = 'approved'
      and coalesce(r.attendance_status, 'registered') in ('registered', 'checked_in')
  ) then
    raise exception 'mvp_nominee_not_eligible';
  end if;

  insert into public.lol_destruction_mvp_votes(event_id, voter_user_id, nominee_user_id)
  values (p_event_id, v_user_id, p_nominee_user_id)
  on conflict (event_id, voter_user_id) do nothing
  returning gen_random_uuid() into v_vote_id;

  if v_vote_id is null then
    raise exception 'mvp_vote_already_cast';
  end if;

  return jsonb_build_object('ok', true);
end;
$function$;

revoke all on function public.get_lol_destruction_mvp_results(uuid) from public, anon;
revoke all on function public.vote_lol_destruction_mvp(uuid, uuid) from public, anon;
grant execute on function public.get_lol_destruction_mvp_results(uuid) to authenticated;
grant execute on function public.vote_lol_destruction_mvp(uuid, uuid) to authenticated;
