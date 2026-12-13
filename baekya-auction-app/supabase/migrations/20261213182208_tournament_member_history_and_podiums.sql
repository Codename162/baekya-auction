-- Extend tournament records into durable member history without changing existing rows.
alter table public.tournament_results
  add column if not exists mvp_player_id uuid,
  add column if not exists mvp_user_id uuid references auth.users(id) on delete set null;

create index if not exists tournament_results_mvp_user_id_idx
  on public.tournament_results (mvp_user_id) where mvp_user_id is not null;
create index if not exists tournament_results_mvp_player_id_idx
  on public.tournament_results (mvp_player_id) where mvp_player_id is not null;

-- Link legacy MVP text to the matching room member when the name is unambiguous.
update public.tournament_results tr
set mvp_player_id = matched.id,
    mvp_user_id = matched.discord_user_id
from public.players matched
where matched.room_id = tr.room_id
  and lower(trim(matched.name)) = lower(trim(tr.mvp))
  and nullif(trim(tr.mvp), '') is not null
  and tr.mvp_player_id is null;

create table if not exists public.tournament_result_participants (
  id uuid primary key default gen_random_uuid(),
  result_id uuid not null references public.tournament_results(id) on delete cascade,
  room_id uuid not null references public.rooms(id) on delete cascade,
  player_id uuid not null,
  user_id uuid references auth.users(id) on delete set null,
  member_name text not null,
  team_name text not null,
  outcome text not null check (outcome in ('win','loss','draw')),
  created_at timestamptz not null default now(),
  unique (result_id, player_id)
);
create index if not exists tournament_result_participants_user_idx
  on public.tournament_result_participants (user_id, created_at desc);
create index if not exists tournament_result_participants_room_idx
  on public.tournament_result_participants (room_id, result_id);

alter table public.tournament_result_participants enable row level security;
drop policy if exists "approved participants view tournament result participants" on public.tournament_result_participants;
create policy "approved participants view tournament result participants"
  on public.tournament_result_participants for select to authenticated
  using (public.has_room_part_access(room_id));
drop policy if exists "admins manage tournament result participants" on public.tournament_result_participants;
create policy "admins manage tournament result participants"
  on public.tournament_result_participants for all to authenticated
  using (public.is_room_admin(room_id))
  with check (public.is_room_admin(room_id));
grant select on public.tournament_result_participants to authenticated;

create table if not exists public.tournament_podiums (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  tournament_name text not null,
  event_date date not null,
  first_team text not null,
  second_team text not null default '',
  third_team text not null default '',
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (room_id, tournament_name, event_date),
  check (length(trim(first_team)) > 0)
);
create index if not exists tournament_podiums_room_date_idx
  on public.tournament_podiums (room_id, event_date desc);

alter table public.tournament_podiums enable row level security;
drop policy if exists "approved participants view tournament podiums" on public.tournament_podiums;
create policy "approved participants view tournament podiums"
  on public.tournament_podiums for select to authenticated
  using (public.has_room_part_access(room_id));
drop policy if exists "admins manage tournament podiums" on public.tournament_podiums;
create policy "admins manage tournament podiums"
  on public.tournament_podiums for all to authenticated
  using (public.is_room_admin(room_id))
  with check (public.is_room_admin(room_id));
grant select, insert, update, delete on public.tournament_podiums to authenticated;

create or replace function public.save_tournament_result(
  p_result_id uuid,
  p_room_id uuid,
  p_title text,
  p_event_date date,
  p_team_a text,
  p_team_b text,
  p_score_a integer,
  p_score_b integer,
  p_winner text,
  p_mvp text,
  p_mvp_player_id uuid,
  p_notes text,
  p_participants jsonb default '[]'::jsonb
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result_id uuid;
  v_mvp_user_id uuid;
  v_participant jsonb;
  v_player public.players%rowtype;
  v_team_name text;
  v_outcome text;
begin
  if auth.uid() is null or not public.is_room_admin(p_room_id) then
    raise exception '대회 기록을 저장할 관리자 권한이 필요합니다.';
  end if;
  if nullif(trim(p_team_a), '') is null or nullif(trim(p_team_b), '') is null then
    raise exception '두 팀 이름을 모두 입력해 주세요.';
  end if;
  if p_score_a < 0 or p_score_b < 0 then
    raise exception '점수는 0 이상이어야 합니다.';
  end if;

  v_mvp_user_id := null;
  if p_mvp_player_id is not null then
    select * into v_player from public.players
      where id = p_mvp_player_id and room_id = p_room_id;
    if not found then raise exception 'MVP로 선택한 멤버가 해당 방에 없습니다.'; end if;
    v_mvp_user_id := v_player.discord_user_id;
  end if;

  if p_result_id is null then
    insert into public.tournament_results
      (room_id, title, event_date, team_a, team_b, score_a, score_b, winner, mvp, notes, created_by, updated_at, mvp_player_id, mvp_user_id)
    values
      (p_room_id, coalesce(nullif(trim(p_title), ''), '대회 전적'), p_event_date, trim(p_team_a), trim(p_team_b),
       p_score_a, p_score_b, p_winner, coalesce(p_mvp, ''), coalesce(p_notes, ''), auth.uid(), now(), p_mvp_player_id, v_mvp_user_id)
    returning id into v_result_id;
  else
    update public.tournament_results
      set title = coalesce(nullif(trim(p_title), ''), '대회 전적'),
          event_date = p_event_date, team_a = trim(p_team_a), team_b = trim(p_team_b),
          score_a = p_score_a, score_b = p_score_b, winner = p_winner,
          mvp = coalesce(p_mvp, ''), notes = coalesce(p_notes, ''),
          mvp_player_id = p_mvp_player_id, mvp_user_id = v_mvp_user_id,
          updated_at = now()
      where id = p_result_id and room_id = p_room_id
      returning id into v_result_id;
    if v_result_id is null then raise exception '수정할 대회 기록을 찾을 수 없습니다.'; end if;
  end if;

  delete from public.tournament_result_participants where result_id = v_result_id;
  for v_participant in select value from jsonb_array_elements(coalesce(p_participants, '[]'::jsonb))
  loop
    select * into v_player from public.players
      where id = (v_participant->>'player_id')::uuid and room_id = p_room_id;
    if not found then raise exception '참가자로 선택한 멤버가 해당 방에 없습니다.'; end if;
    v_team_name := trim(coalesce(v_participant->>'team_name', ''));
    if v_team_name not in (trim(p_team_a), trim(p_team_b)) then
      raise exception '참가자 팀은 입력한 두 팀 중 하나여야 합니다.';
    end if;
    v_outcome := case
      when p_winner = '무승부' then 'draw'
      when p_winner = v_team_name then 'win'
      else 'loss'
    end;
    insert into public.tournament_result_participants
      (result_id, room_id, player_id, user_id, member_name, team_name, outcome)
    values
      (v_result_id, p_room_id, v_player.id, v_player.discord_user_id, v_player.name, v_team_name, v_outcome);
  end loop;

  return v_result_id;
end;
$$;

revoke all on function public.save_tournament_result(uuid, uuid, text, date, text, text, integer, integer, text, text, uuid, text, jsonb) from public, anon;
grant execute on function public.save_tournament_result(uuid, uuid, text, date, text, text, integer, integer, text, text, uuid, text, jsonb) to authenticated;

do $$ begin
  alter publication supabase_realtime add table public.tournament_result_participants;
exception when duplicate_object then null; when others then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.tournament_podiums;
exception when duplicate_object then null; when others then null; end $$;
