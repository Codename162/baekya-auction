-- Balance matchmaking teams by both overall skill score and grade distribution.
-- Existing authorization, participant eligibility, and position preferences are preserved.

create or replace function public.assign_community_match_teams(p_room_id uuid)
returns text
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_room public.community_match_rooms%rowtype;
  v_player record;
  v_count integer;
  v_pending integer;
  v_team integer;
  v_position text;
  v_target_avg numeric;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  select * into v_room from public.community_match_rooms where id = p_room_id for update;
  if not found then raise exception '내전 방을 찾을 수 없습니다.'; end if;
  if v_room.host_user_id <> auth.uid() and not exists (
    select 1 from public.profiles where id = auth.uid() and role = 'admin'
  ) then raise exception '방장만 AI 팀 배정을 실행할 수 있습니다.'; end if;
  if v_room.status not in ('recruiting','closed') then raise exception '팀을 배정할 수 있는 상태가 아닙니다.'; end if;

  select count(*) into v_pending from public.community_match_members
  where match_room_id = p_room_id and status = 'pending';
  if v_pending > 0 then raise exception '대기 중인 참가 신청을 먼저 승인하거나 반려해 주세요.'; end if;

  select count(*) into v_count from public.community_match_members
  where match_room_id = p_room_id and status = 'approved';
  if v_count < 2 then raise exception '팀 배정을 위해 승인된 참가자가 2명 이상 필요합니다.'; end if;
  if v_count > v_room.team_size * v_room.team_count then raise exception '참가 인원이 팀 정원을 초과했습니다.'; end if;

  perform public.community_match_ensure_game_profile(m.user_id, v_room.game)
  from public.community_match_members m
  where m.match_room_id = p_room_id and m.status = 'approved';

  select avg(coalesce(
    case when coalesce(p.inhouse_games,0) >= 5 then p.inhouse_rating else p.rank_score end, 100
  )) into v_target_avg
  from public.community_match_members m
  left join public.community_match_game_player_profiles p
    on p.user_id = m.user_id and p.game = v_room.game
  where m.match_room_id = p_room_id and m.status = 'approved';

  update public.community_match_members
  set team_number = null, assigned_position = null
  where match_room_id = p_room_id and status = 'approved';

  for v_player in
    select
      m.id, m.user_id, m.primary_position, m.secondary_position,
      coalesce(case when coalesce(p.inhouse_games,0) >= 5 then p.inhouse_rating else p.rank_score end, 100)::numeric as skill,
      case
        when coalesce(case when coalesce(p.inhouse_games,0) >= 5 then p.inhouse_rating else p.rank_score end, 100) >= 850 then 'GOD'
        when coalesce(case when coalesce(p.inhouse_games,0) >= 5 then p.inhouse_rating else p.rank_score end, 100) >= 700 then 'S'
        when coalesce(case when coalesce(p.inhouse_games,0) >= 5 then p.inhouse_rating else p.rank_score end, 100) >= 550 then 'A'
        when coalesce(case when coalesce(p.inhouse_games,0) >= 5 then p.inhouse_rating else p.rank_score end, 100) >= 400 then 'B'
        when coalesce(case when coalesce(p.inhouse_games,0) >= 5 then p.inhouse_rating else p.rank_score end, 100) >= 250 then 'C'
        else 'D'
      end as grade,
      case when m.primary_position is null then 99 else (
        select count(*) from public.community_match_members other
        where other.match_room_id = p_room_id and other.status = 'approved'
          and other.primary_position = m.primary_position
      ) end as primary_role_population,
      case
        when m.primary_position is null and m.secondary_position is null then 99
        when m.secondary_position is null then 1 else 2
      end as role_choice_count
    from public.community_match_members m
    left join public.community_match_game_player_profiles p
      on p.user_id = m.user_id and p.game = v_room.game
    where m.match_room_id = p_room_id and m.status = 'approved'
    order by role_choice_count asc, primary_role_population asc, skill desc, random()
  loop
    v_team := null;
    v_position := null;
    select candidate.team_number, candidate.position into v_team, v_position
    from (
      select
        t.team_number, roles.position, roles.priority, counts.player_count,
        case when roles.position is not null and exists (
          select 1 from public.community_match_members x
          where x.match_room_id = p_room_id and x.status = 'approved'
            and x.team_number = t.team_number and x.assigned_position = roles.position
        ) then 1 else 0 end as duplicate_role,
        coalesce(skill_totals.team_skill,0)::numeric as team_skill,
        grade_totals.grade_count
      from generate_series(1,v_room.team_count) as t(team_number)
      cross join lateral (
        select v_player.primary_position as position, 1 as priority
        where v_player.primary_position is not null
        union all
        select v_player.secondary_position, 2
        where v_player.secondary_position is not null
          and v_player.secondary_position is distinct from v_player.primary_position
        union all
        select null::text, 3
        where v_player.primary_position is null and v_player.secondary_position is null
      ) roles
      cross join lateral (
        select count(*)::integer as player_count from public.community_match_members x
        where x.match_room_id = p_room_id and x.status = 'approved' and x.team_number = t.team_number
      ) counts
      left join lateral (
        select sum(coalesce(
          case when coalesce(px.inhouse_games,0) >= 5 then px.inhouse_rating else px.rank_score end, 100
        )) as team_skill
        from public.community_match_members x
        left join public.community_match_game_player_profiles px
          on px.user_id = x.user_id and px.game = v_room.game
        where x.match_room_id = p_room_id and x.status = 'approved' and x.team_number = t.team_number
      ) skill_totals on true
      cross join lateral (
        select count(*)::integer as grade_count
        from public.community_match_members x
        left join public.community_match_game_player_profiles px
          on px.user_id = x.user_id and px.game = v_room.game
        where x.match_room_id = p_room_id and x.status = 'approved' and x.team_number = t.team_number
          and case
            when coalesce(case when coalesce(px.inhouse_games,0) >= 5 then px.inhouse_rating else px.rank_score end, 100) >= 850 then 'GOD'
            when coalesce(case when coalesce(px.inhouse_games,0) >= 5 then px.inhouse_rating else px.rank_score end, 100) >= 700 then 'S'
            when coalesce(case when coalesce(px.inhouse_games,0) >= 5 then px.inhouse_rating else px.rank_score end, 100) >= 550 then 'A'
            when coalesce(case when coalesce(px.inhouse_games,0) >= 5 then px.inhouse_rating else px.rank_score end, 100) >= 400 then 'B'
            when coalesce(case when coalesce(px.inhouse_games,0) >= 5 then px.inhouse_rating else px.rank_score end, 100) >= 250 then 'C'
            else 'D'
          end = v_player.grade
      ) grade_totals
      where counts.player_count < v_room.team_size
    ) candidate
    -- First keep roster sizes even, then spread each grade across the teams,
    -- then minimize total skill-average deviation and duplicate positions.
    order by candidate.player_count asc, candidate.grade_count asc,
      candidate.duplicate_role asc,
      abs(((candidate.team_skill + v_player.skill) / (candidate.player_count + 1)::numeric) - coalesce(v_target_avg,100)) asc,
      candidate.priority asc, random()
    limit 1;

    if v_team is null then raise exception '팀 배정 중 빈 자리를 찾지 못했습니다.'; end if;
    update public.community_match_members
    set team_number = v_team, assigned_position = v_position, updated_at = now()
    where id = v_player.id;
  end loop;

  update public.community_match_rooms set status = 'started', updated_at = now() where id = p_room_id;
  return 'AI 팀 편성을 완료했습니다. 등급 분포, 실력 점수, 희망 포지션을 함께 반영했습니다.';
end;
$function$;
