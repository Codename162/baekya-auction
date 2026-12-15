-- Manual multi-round community match results. Existing result/performance history is preserved.
create table if not exists public.community_match_round_results (
  id uuid primary key default gen_random_uuid(),
  match_room_id uuid not null references public.community_match_rooms(id) on delete cascade,
  round_number integer not null check (round_number between 1 and 999),
  round_label text not null check (char_length(trim(round_label)) between 1 and 40),
  played_at timestamptz not null,
  team_a_number integer not null check (team_a_number between 1 and 5),
  team_b_number integer not null check (team_b_number between 1 and 5),
  winner_team_number integer not null check (winner_team_number between 1 and 5),
  recorded_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  constraint community_match_round_results_distinct_teams check (team_a_number <> team_b_number),
  constraint community_match_round_results_winner check (winner_team_number = team_a_number or winner_team_number = team_b_number),
  constraint community_match_round_results_room_round_key unique (match_room_id, round_number)
);

create index if not exists community_match_round_results_room_date_idx
  on public.community_match_round_results(match_room_id, played_at desc);

alter table public.community_match_round_results enable row level security;
revoke all on public.community_match_round_results from anon, authenticated;
grant select on public.community_match_round_results to authenticated;
drop policy if exists "community match round results readable by authenticated" on public.community_match_round_results;
create policy "community match round results readable by authenticated"
  on public.community_match_round_results for select to authenticated using (true);

create or replace function public.record_community_match_round_result(
  p_room_id uuid,
  p_round_number integer,
  p_round_label text,
  p_played_at timestamptz,
  p_team_a_number integer,
  p_team_b_number integer,
  p_winner_team_number integer
) returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_room public.community_match_rooms%rowtype;
  v_member_count integer;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  select * into v_room from public.community_match_rooms where id=p_room_id for update;
  if not found then raise exception '내전 방을 찾을 수 없습니다.'; end if;
  if v_room.host_user_id <> auth.uid()
     and not exists(select 1 from public.profiles where id=auth.uid() and role='admin') then
    raise exception '방장 또는 운영진만 경기 결과를 등록할 수 있습니다.';
  end if;
  if v_room.status not in ('started','finished') then
    raise exception '팀 배정이 완료된 내전만 경기 결과를 등록할 수 있습니다.';
  end if;
  if p_round_number is null or p_round_number not between 1 and 999 then
    raise exception '회차를 확인해 주세요.';
  end if;
  if char_length(trim(coalesce(p_round_label,''))) not between 1 and 40 then
    raise exception '회차 이름은 1~40자로 입력해 주세요.';
  end if;
  if p_played_at is null or p_played_at > now() + interval '1 day' then
    raise exception '경기 날짜를 확인해 주세요.';
  end if;
  if p_team_a_number is null or p_team_b_number is null
     or p_team_a_number = p_team_b_number
     or p_team_a_number not between 1 and v_room.team_count
     or p_team_b_number not between 1 and v_room.team_count then
    raise exception '서로 다른 두 팀을 선택해 주세요.';
  end if;
  if p_winner_team_number not in (p_team_a_number,p_team_b_number) then
    raise exception '승리 팀은 대결한 두 팀 중에서 선택해 주세요.';
  end if;

  select count(distinct team_number) into v_member_count
  from public.community_match_members
  where match_room_id=p_room_id and status='approved'
    and team_number in (p_team_a_number,p_team_b_number);
  if v_member_count <> 2 then
    raise exception '선택한 두 팀의 참가자 배정 정보를 확인할 수 없습니다.';
  end if;

  insert into public.community_match_round_results(
    match_room_id,round_number,round_label,played_at,
    team_a_number,team_b_number,winner_team_number,recorded_by
  ) values (
    p_room_id,p_round_number,trim(p_round_label),p_played_at,
    p_team_a_number,p_team_b_number,p_winner_team_number,auth.uid()
  );
  return '경기 결과를 저장하고 팀 전적을 갱신했습니다.';
end;
$function$;

revoke all on function public.record_community_match_round_result(uuid,integer,text,timestamptz,integer,integer,integer) from public, anon;
grant execute on function public.record_community_match_round_result(uuid,integer,text,timestamptz,integer,integer,integer) to authenticated;

do $$
begin
  alter publication supabase_realtime add table public.community_match_round_results;
exception when duplicate_object then null; when others then null;
end $$;

notify pgrst, 'reload schema';
