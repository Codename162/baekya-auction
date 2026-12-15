-- Add audited edit/delete operations for manual community match round results.
-- Existing match records are retained; deletes are represented in the audit table.

create table if not exists public.community_match_round_result_audit (
  id uuid primary key default gen_random_uuid(),
  result_id uuid not null,
  match_room_id uuid not null references public.community_match_rooms(id) on delete cascade,
  action text not null check (action in ('updated', 'deleted')),
  changed_by uuid not null references auth.users(id),
  old_values jsonb not null,
  new_values jsonb,
  created_at timestamptz not null default now()
);

create index if not exists community_match_round_result_audit_room_created_idx
  on public.community_match_round_result_audit(match_room_id, created_at desc);

alter table public.community_match_round_result_audit enable row level security;
revoke all on public.community_match_round_result_audit from anon, authenticated;
grant select on public.community_match_round_result_audit to authenticated;

drop policy if exists "community match result audit readable by room managers"
  on public.community_match_round_result_audit;
create policy "community match result audit readable by room managers"
  on public.community_match_round_result_audit
  for select to authenticated
  using (
    exists (
      select 1 from public.community_match_rooms r
      where r.id = match_room_id
        and (
          r.host_user_id = (select auth.uid())
          or exists (
            select 1 from public.profiles p
            where p.id = (select auth.uid()) and p.role = 'admin'
          )
        )
    )
  );

create or replace function public.manage_community_match_round_result(
  p_result_id uuid,
  p_action text,
  p_played_at timestamptz default null,
  p_team_a_number integer default null,
  p_team_b_number integer default null,
  p_winner_team_number integer default null
) returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_result public.community_match_round_results%rowtype;
  v_room public.community_match_rooms%rowtype;
  v_old jsonb;
  v_new jsonb;
  v_member_count integer;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  if p_action is null or p_action not in ('update', 'delete') then
    raise exception '지원하지 않는 작업입니다.';
  end if;

  select * into v_result from public.community_match_round_results
  where id = p_result_id for update;
  if not found then raise exception '경기 기록을 찾을 수 없습니다.'; end if;

  select * into v_room from public.community_match_rooms
  where id = v_result.match_room_id for update;
  if not found then raise exception '내전 방을 찾을 수 없습니다.'; end if;

  if v_room.host_user_id <> auth.uid()
     and not exists (select 1 from public.profiles where id = auth.uid() and role = 'admin') then
    raise exception '방장 또는 운영진만 경기 기록을 수정할 수 있습니다.';
  end if;
  if v_room.status not in ('started', 'finished') then
    raise exception '진행 중이거나 종료된 내전의 기록만 관리할 수 있습니다.';
  end if;

  v_old := jsonb_build_object(
    'round_number', v_result.round_number, 'round_label', v_result.round_label,
    'played_at', v_result.played_at, 'team_a_number', v_result.team_a_number,
    'team_b_number', v_result.team_b_number, 'winner_team_number', v_result.winner_team_number,
    'recorded_by', v_result.recorded_by
  );

  if p_action = 'delete' then
    insert into public.community_match_round_result_audit(
      result_id, match_room_id, action, changed_by, old_values, new_values
    ) values (v_result.id, v_result.match_room_id, 'deleted', auth.uid(), v_old, null);
    delete from public.community_match_round_results where id = v_result.id;
    return '경기 기록을 삭제하고 변경 이력에 보관했습니다.';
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
  if p_winner_team_number is null or p_winner_team_number not in (p_team_a_number, p_team_b_number) then
    raise exception '승리 팀은 대결한 두 팀 중에서 선택해 주세요.';
  end if;

  select count(distinct team_number) into v_member_count
  from public.community_match_members
  where match_room_id = v_room.id and status = 'approved'
    and team_number in (p_team_a_number, p_team_b_number);
  if v_member_count <> 2 then
    raise exception '선택한 두 팀의 참가자 배정 정보를 확인할 수 없습니다.';
  end if;

  update public.community_match_round_results
  set played_at = p_played_at, team_a_number = p_team_a_number,
      team_b_number = p_team_b_number, winner_team_number = p_winner_team_number
  where id = v_result.id;

  v_new := jsonb_build_object(
    'round_number', v_result.round_number, 'round_label', v_result.round_label,
    'played_at', p_played_at, 'team_a_number', p_team_a_number,
    'team_b_number', p_team_b_number, 'winner_team_number', p_winner_team_number,
    'recorded_by', v_result.recorded_by
  );
  insert into public.community_match_round_result_audit(
    result_id, match_room_id, action, changed_by, old_values, new_values
  ) values (v_result.id, v_result.match_room_id, 'updated', auth.uid(), v_old, v_new);

  return '경기 기록을 수정하고 변경 이력을 저장했습니다.';
end;
$function$;

revoke all on function public.manage_community_match_round_result(uuid,text,timestamptz,integer,integer,integer)
  from public, anon;
grant execute on function public.manage_community_match_round_result(uuid,text,timestamptz,integer,integer,integer)
  to authenticated;

notify pgrst, 'reload schema';
