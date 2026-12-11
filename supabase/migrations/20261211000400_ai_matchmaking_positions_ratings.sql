-- AI-assisted matchmaking: role preferences, Riot-derived baseline rating, and match-based grades.
-- Additive only: existing auction, tournament, and destruction records are untouched.

alter table public.community_match_members
  add column if not exists primary_position text,
  add column if not exists secondary_position text,
  add column if not exists assigned_position text;

alter table public.community_match_rooms
  drop constraint if exists community_match_rooms_status_check;
alter table public.community_match_rooms
  add constraint community_match_rooms_status_check
  check (status in ('recruiting','closed','started','finished','cancelled'));

create table if not exists public.community_match_player_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  riot_id text,
  puuid text unique,
  tier text not null default '언랭크',
  rank_score numeric(8,2) not null default 100,
  current_season_solo_games integer not null default 0 check (current_season_solo_games >= 0),
  ranked_wins integer not null default 0 check (ranked_wins >= 0),
  ranked_losses integer not null default 0 check (ranked_losses >= 0),
  league_points integer not null default 0 check (league_points >= 0),
  inhouse_rating numeric(8,2) not null default 100,
  inhouse_games integer not null default 0 check (inhouse_games >= 0),
  inhouse_wins integer not null default 0 check (inhouse_wins >= 0),
  grade text not null default 'D' check (grade in ('GOD','S','A','B','C','D')),
  grade_source text not null default 'tier' check (grade_source in ('tier','match')),
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.community_match_rank_score(p_tier text)
returns numeric
language sql
immutable
set search_path = public, pg_temp
as $function$
  select
    case
      when coalesce(p_tier,'') ilike '%챌린저%' then 1000
      when coalesce(p_tier,'') ilike '%그랜드마스터%' then 900
      when coalesce(p_tier,'') ilike '%마스터%' then 800
      when coalesce(p_tier,'') ilike '%다이아몬드%' then 700
      when coalesce(p_tier,'') ilike '%에메랄드%' then 600
      when coalesce(p_tier,'') ilike '%플래티넘%' then 500
      when coalesce(p_tier,'') ilike '%골드%' then 400
      when coalesce(p_tier,'') ilike '%실버%' then 300
      when coalesce(p_tier,'') ilike '%브론즈%' then 200
      when coalesce(p_tier,'') ilike '%아이언%' then 100
      else 100
    end
    + case
      when coalesce(p_tier,'') ~* ' (I)
  on public.community_match_player_profiles(rank_score desc);
create index if not exists community_match_player_profiles_rating_idx
  on public.community_match_player_profiles(inhouse_rating desc);

alter table public.community_match_player_profiles enable row level security;
revoke all on public.community_match_player_profiles from anon, authenticated;
grant select on public.community_match_player_profiles to authenticated;
drop policy if exists "authenticated can read matchmaking ratings" on public.community_match_player_profiles;
create policy "authenticated can read matchmaking ratings"
  on public.community_match_player_profiles for select to authenticated using (true);

create table if not exists public.community_match_results (
  id uuid primary key default gen_random_uuid(),
  match_room_id uuid not null unique references public.community_match_rooms(id) on delete cascade,
  winner_team_number integer not null check (winner_team_number between 1 and 5),
  recorded_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.community_match_performances (
  id uuid primary key default gen_random_uuid(),
  result_id uuid not null references public.community_match_results(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  team_number integer not null check (team_number between 1 and 5),
  kills integer not null default 0 check (kills between 0 and 999),
  deaths integer not null default 0 check (deaths between 0 and 999),
  assists integer not null default 0 check (assists between 0 and 999),
  damage integer not null default 0 check (damage between 0 and 999999),
  vision_score integer not null default 0 check (vision_score between 0 and 999),
  created_at timestamptz not null default now(),
  unique(result_id,user_id)
);

create index if not exists community_match_results_room_idx
  on public.community_match_results(match_room_id);
create index if not exists community_match_performances_user_idx
  on public.community_match_performances(user_id,created_at desc);

alter table public.community_match_results enable row level security;
alter table public.community_match_performances enable row level security;
revoke all on public.community_match_results, public.community_match_performances from anon, authenticated;
grant select on public.community_match_results, public.community_match_performances to authenticated;
drop policy if exists "authenticated can read matchmaking results" on public.community_match_results;
create policy "authenticated can read matchmaking results"
  on public.community_match_results for select to authenticated using (true);
drop policy if exists "authenticated can read matchmaking performances" on public.community_match_performances;
create policy "authenticated can read matchmaking performances"
  on public.community_match_performances for select to authenticated using (true);

-- Preserve the old one-argument RPC behavior while accepting preferred positions.
drop function if exists public.apply_community_match(uuid);
create or replace function public.apply_community_match(
  p_room_id uuid,
  p_primary_position text default null,
  p_secondary_position text default null
) returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_room public.community_match_rooms%rowtype;
  v_existing public.community_match_members%rowtype;
  v_count integer;
  v_allowed_positions text[];
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  select * into v_room from public.community_match_rooms where id=p_room_id for update;
  if not found then raise exception '내전 방을 찾을 수 없습니다.'; end if;
  if v_room.status <> 'recruiting' then raise exception '현재 참가 신청을 받지 않는 방입니다.'; end if;
  if v_room.host_user_id = auth.uid() then raise exception '방장은 이미 참가자로 등록되어 있습니다.'; end if;
  v_allowed_positions := case v_room.game
    when '리그 오브 레전드' then array['탑','정글','미드','원딜','서포터']::text[]
    when '발로란트' then array['타격대','척후대','감시자','전략가']::text[]
    when '오버워치 2' then array['돌격','공격','지원']::text[]
    when '에이펙스 레전드' then array['돌격','정찰','지원','컨트롤']::text[]
    when '배틀그라운드' then array['오더','엔트리','저격','서포트']::text[]
    when '이터널 리턴' then array['딜러','탱커','서포터','브루저']::text[]
    else array[]::text[]
  end;
  if cardinality(v_allowed_positions)>0 and p_primary_position is null then
    raise exception '원하는 주 포지션을 선택해 주세요.';
  end if;
  if p_primary_position is not null and not (p_primary_position=any(v_allowed_positions)) then
    raise exception '지원하지 않는 주 포지션입니다.';
  end if;
  if p_secondary_position is not null and not (p_secondary_position=any(v_allowed_positions)) then
    raise exception '지원하지 않는 부 포지션입니다.';
  end if;
  if p_primary_position is not null and p_primary_position=p_secondary_position then
    raise exception '주 포지션과 부 포지션은 다르게 선택해 주세요.';
  end if;

  select * into v_existing from public.community_match_members
  where match_room_id=p_room_id and user_id=auth.uid() for update;
  if found and v_existing.status in ('pending','approved') then
    raise exception '이미 참가 신청했거나 승인된 방입니다.';
  end if;

  select count(*) into v_count from public.community_match_members
  where match_room_id=p_room_id and status='approved';
  if v_count >= v_room.team_size * v_room.team_count then
    raise exception '참가 인원이 가득 찼습니다.';
  end if;

  if v_existing.id is null then
    insert into public.community_match_members(
      match_room_id,user_id,status,primary_position,secondary_position
    ) values(p_room_id,auth.uid(),'pending',p_primary_position,p_secondary_position);
  else
    update public.community_match_members
    set status='pending',team_number=null,assigned_position=null,
        primary_position=p_primary_position,secondary_position=p_secondary_position,
        updated_at=now(),joined_at=now()
    where id=v_existing.id;
  end if;
  return '참가 신청을 완료했습니다. 방장의 승인을 기다려 주세요.';
end;
$function$;

revoke all on function public.apply_community_match(uuid,text,text) from public, anon;
grant execute on function public.apply_community_match(uuid,text,text) to authenticated;

-- Team placement balances the current rating total and tries to avoid duplicate roles.
-- The room host remains the organizer, not a team captain.
create or replace function public.assign_community_match_teams(p_room_id uuid)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_room public.community_match_rooms%rowtype;
  v_player record;
  v_count integer;
  v_pending integer;
  v_team integer;
  v_position text;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  select * into v_room from public.community_match_rooms where id=p_room_id for update;
  if not found then raise exception '내전 방을 찾을 수 없습니다.'; end if;
  if v_room.host_user_id <> auth.uid()
     and not exists(select 1 from public.profiles where id=auth.uid() and role='admin') then
    raise exception '방장만 AI 팀 배정을 실행할 수 있습니다.';
  end if;
  if v_room.status not in ('recruiting','closed') then raise exception '팀을 배정할 수 있는 상태가 아닙니다.'; end if;

  select count(*) into v_pending from public.community_match_members
  where match_room_id=p_room_id and status='pending';
  if v_pending > 0 then raise exception '대기 중인 참가 신청을 먼저 승인하거나 반려해 주세요.'; end if;

  select count(*) into v_count from public.community_match_members
  where match_room_id=p_room_id and status='approved';
  if v_count < 2 then raise exception '팀 배정을 위해 승인된 참가자가 2명 이상 필요합니다.'; end if;
  if v_count > v_room.team_size * v_room.team_count then raise exception '참가 인원이 팀 정원을 초과했습니다.'; end if;

  -- Create a tier-based baseline row for every participant, even before Riot linking.
  -- Riot-linked data takes precedence when it already exists.
  insert into public.community_match_player_profiles(
    user_id,tier,rank_score,inhouse_rating,grade,grade_source
  )
  select m.user_id,
    coalesce(nullif(concat_ws(' ',coalesce(gp.value->>'rank',gp.value->>'tier'),gp.value->>'division'),''),'언랭크'),
    public.community_match_rank_score(concat_ws(' ',coalesce(gp.value->>'rank',gp.value->>'tier'),gp.value->>'division')),
    public.community_match_rank_score(concat_ws(' ',coalesce(gp.value->>'rank',gp.value->>'tier'),gp.value->>'division')),
    public.community_match_grade(public.community_match_rank_score(concat_ws(' ',coalesce(gp.value->>'rank',gp.value->>'tier'),gp.value->>'division'))),
    'tier'
  from public.community_match_members m
  left join public.profiles bp on bp.id=m.user_id
  left join lateral (
    select value from jsonb_array_elements(coalesce(bp.game_profiles,'[]'::jsonb)) as game_profile(value)
    where value->>'game'=v_room.game
    limit 1
  ) gp on true
  where m.match_room_id=p_room_id and m.status='approved'
  on conflict(user_id) do nothing;

  update public.community_match_members
  set team_number=null,assigned_position=null
  where match_room_id=p_room_id and status='approved';

  for v_player in
    select m.id,m.user_id,m.primary_position,m.secondary_position,
      coalesce(case when coalesce(p.inhouse_games,0)>=5 then p.inhouse_rating else p.rank_score end,100)::numeric as skill
    from public.community_match_members m
    left join public.community_match_player_profiles p on p.user_id=m.user_id
    where m.match_room_id=p_room_id and m.status='approved'
    order by skill desc,random()
  loop
    select candidate.team_number,candidate.position
      into v_team,v_position
    from (
      select t.team_number,roles.position,roles.priority,
        (select count(*) from public.community_match_members x
          where x.match_room_id=p_room_id and x.status='approved' and x.team_number=t.team_number) as player_count,
        case when roles.position is not null and exists(
          select 1 from public.community_match_members x
          where x.match_room_id=p_room_id and x.status='approved'
            and x.team_number=t.team_number and x.assigned_position=roles.position
        ) then 1 else 0 end as duplicate_role,
        (select coalesce(sum(coalesce(
          case when coalesce(px.inhouse_games,0)>=5 then px.inhouse_rating else px.rank_score end,100
        )),0)
          from public.community_match_members x
          left join public.community_match_player_profiles px on px.user_id=x.user_id
          where x.match_room_id=p_room_id and x.status='approved' and x.team_number=t.team_number
        ) as team_skill
      from generate_series(1,v_room.team_count) as t(team_number)
      cross join lateral (
        select v_player.primary_position as position,1 as priority
        union all
        select v_player.secondary_position,2
        where v_player.secondary_position is not null
          and v_player.secondary_position is distinct from v_player.primary_position
      ) roles
      where (select count(*) from public.community_match_members x
        where x.match_room_id=p_room_id and x.status='approved' and x.team_number=t.team_number) < v_room.team_size
    ) candidate
    order by candidate.player_count asc,candidate.duplicate_role asc,
      candidate.team_skill asc,candidate.priority asc,random()
    limit 1;

    if v_team is null then raise exception '팀 배정 중 빈 자리를 찾지 못했습니다.'; end if;
    update public.community_match_members
    set team_number=v_team,assigned_position=v_position,updated_at=now()
    where id=v_player.id;
  end loop;

  update public.community_match_rooms set status='started',updated_at=now() where id=p_room_id;
  return 'AI 팀 밸런싱을 완료했습니다. 티어·내전 등급·희망 포지션을 반영했습니다.';
end;
$function$;

revoke all on function public.assign_community_match_teams(uuid) from public, anon;
grant execute on function public.assign_community_match_teams(uuid) to authenticated;

create or replace function public.record_community_match_result(
  p_room_id uuid,
  p_winner_team_number integer,
  p_performances jsonb default '[]'::jsonb
) returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_room public.community_match_rooms%rowtype;
  v_member record;
  v_result_id uuid;
  v_stats jsonb;
  v_kills integer;
  v_deaths integer;
  v_assists integer;
  v_damage integer;
  v_vision integer;
  v_performance_avg numeric;
  v_row record;
  v_new_rating numeric;
  v_grade text;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  select * into v_room from public.community_match_rooms where id=p_room_id for update;
  if not found then raise exception '내전 방을 찾을 수 없습니다.'; end if;
  if v_room.host_user_id <> auth.uid()
     and not exists(select 1 from public.profiles where id=auth.uid() and role='admin') then
    raise exception '방장만 경기 결과를 등록할 수 있습니다.';
  end if;
  if v_room.status <> 'started' then raise exception '팀 배정이 완료된 경기만 결과를 등록할 수 있습니다.'; end if;
  if p_winner_team_number is null or p_winner_team_number not between 1 and v_room.team_count then
    raise exception '승리 팀을 선택해 주세요.';
  end if;
  if jsonb_typeof(coalesce(p_performances,'[]'::jsonb)) <> 'array' then
    raise exception '선수 기록 형식이 올바르지 않습니다.';
  end if;

  insert into public.community_match_results(match_room_id,winner_team_number,recorded_by)
  values(p_room_id,p_winner_team_number,auth.uid())
  returning id into v_result_id;

  for v_member in
    select user_id,team_number from public.community_match_members
    where match_room_id=p_room_id and status='approved' and team_number is not null
  loop
    select value into v_stats
    from jsonb_array_elements(coalesce(p_performances,'[]'::jsonb))
    where value->>'user_id'=v_member.user_id::text
    limit 1;

    v_kills := coalesce(nullif(v_stats->>'kills','')::integer,0);
    v_deaths := coalesce(nullif(v_stats->>'deaths','')::integer,0);
    v_assists := coalesce(nullif(v_stats->>'assists','')::integer,0);
    v_damage := coalesce(nullif(v_stats->>'damage','')::integer,0);
    v_vision := coalesce(nullif(v_stats->>'vision_score','')::integer,0);

    insert into public.community_match_performances(
      result_id,user_id,team_number,kills,deaths,assists,damage,vision_score
    ) values(
      v_result_id,v_member.user_id,v_member.team_number,
      v_kills,v_deaths,v_assists,v_damage,v_vision
    );
  end loop;

  select avg(
    ((kills+assists)::numeric/greatest(deaths,1))*3
    + damage::numeric/20000
    + vision_score::numeric/20
  ) into v_performance_avg
  from public.community_match_performances where result_id=v_result_id;

  create temporary table tmp_baekya_match_rating (
    user_id uuid primary key,
    team_number integer,
    old_rating numeric,
    expected numeric,
    actual numeric,
    performance_bonus numeric
  ) on commit drop;

  insert into tmp_baekya_match_rating(user_id,team_number,old_rating,expected,actual,performance_bonus)
  with strengths as (
    select m.team_number,
      avg(coalesce(case when coalesce(p.inhouse_games,0)>=5 then p.inhouse_rating else p.rank_score end,100)) as avg_rating
    from public.community_match_members m
    left join public.community_match_player_profiles p on p.user_id=m.user_id
    where m.match_room_id=p_room_id and m.status='approved'
    group by m.team_number
  )
  select m.user_id,m.team_number,
    coalesce(case when coalesce(p.inhouse_games,0)>=5 then p.inhouse_rating else p.rank_score end,100),
    1/(1+power(10::numeric,(coalesce(op.avg_rating,own.avg_rating)-own.avg_rating)/400)),
    case when m.team_number=p_winner_team_number then 1 else 0 end,
    greatest(-5,least(5,(
      (((perf.kills+perf.assists)::numeric/greatest(perf.deaths,1))*3
        + perf.damage::numeric/20000 + perf.vision_score::numeric/20)
      - coalesce(v_performance_avg,0)
    )*0.5))
  from public.community_match_members m
  join public.community_match_performances perf
    on perf.result_id=v_result_id and perf.user_id=m.user_id
  left join public.community_match_player_profiles p on p.user_id=m.user_id
  join strengths own on own.team_number=m.team_number
  left join lateral (
    select avg(s.avg_rating) as avg_rating from strengths s where s.team_number<>m.team_number
  ) op on true
  where m.match_room_id=p_room_id and m.status='approved';

  for v_row in select * from tmp_baekya_match_rating
  loop
    update public.community_match_player_profiles p
    set inhouse_rating=round(v_row.old_rating
          + (24::numeric/(1+coalesce(p.inhouse_games,0)::numeric/10))*(v_row.actual-v_row.expected)
          + v_row.performance_bonus,2),
        inhouse_games=p.inhouse_games+1,
        inhouse_wins=p.inhouse_wins+case when v_row.actual=1 then 1 else 0 end,
        grade=case
          when p.inhouse_games+1>=5 then
            case
              when (v_row.old_rating+(24::numeric/(1+p.inhouse_games::numeric/10))*(v_row.actual-v_row.expected)+v_row.performance_bonus)>=850 then 'GOD'
              when (v_row.old_rating+(24::numeric/(1+p.inhouse_games::numeric/10))*(v_row.actual-v_row.expected)+v_row.performance_bonus)>=700 then 'S'
              when (v_row.old_rating+(24::numeric/(1+p.inhouse_games::numeric/10))*(v_row.actual-v_row.expected)+v_row.performance_bonus)>=550 then 'A'
              when (v_row.old_rating+(24::numeric/(1+p.inhouse_games::numeric/10))*(v_row.actual-v_row.expected)+v_row.performance_bonus)>=400 then 'B'
              when (v_row.old_rating+(24::numeric/(1+p.inhouse_games::numeric/10))*(v_row.actual-v_row.expected)+v_row.performance_bonus)>=250 then 'C'
              else 'D' end
          else
            case when p.rank_score>=850 then 'GOD' when p.rank_score>=700 then 'S'
              when p.rank_score>=550 then 'A' when p.rank_score>=400 then 'B'
              when p.rank_score>=250 then 'C' else 'D' end
        end,
        grade_source=case when p.inhouse_games+1>=5 then 'match' else 'tier' end,
        updated_at=now()
    where p.user_id=v_row.user_id;
  end loop;

  update public.community_match_rooms set status='finished',updated_at=now() where id=p_room_id;
  return '경기 결과를 저장하고 참가자 내전 등급을 갱신했습니다.';
end;
$function$;

revoke all on function public.record_community_match_result(uuid,integer,jsonb) from public, anon;
grant execute on function public.record_community_match_result(uuid,integer,jsonb) to authenticated;

-- Replay access remains available after the result is finalized.
drop policy if exists "approved match participants can add replays" on public.community_match_replays;
create policy "approved match participants can add replays"
on public.community_match_replays for insert to authenticated
with check (
  uploaded_by=auth.uid()
  and exists (
    select 1 from public.community_match_rooms r
    left join public.community_match_members m on m.match_room_id=r.id and m.user_id=auth.uid()
    where r.id=community_match_replays.match_room_id and r.status in ('started','finished')
      and (r.host_user_id=auth.uid() or m.status='approved'
        or exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='admin'))
  )
);

drop policy if exists "approved match participants can upload replay objects" on storage.objects;
create policy "approved match participants can upload replay objects"
on storage.objects for insert to authenticated
with check (
  bucket_id='community-match-replays'
  and (storage.foldername(name))[2]=auth.uid()::text
  and exists (
    select 1 from public.community_match_rooms r
    left join public.community_match_members m on m.match_room_id=r.id and m.user_id=auth.uid()
    where r.id=(storage.foldername(name))[1]::uuid and r.status in ('started','finished')
      and (r.host_user_id=auth.uid() or m.status='approved'
        or exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='admin'))
  )
);

do $$
begin
  alter publication supabase_realtime add table public.community_match_player_profiles;
exception when duplicate_object then null; when others then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.community_match_results;
exception when duplicate_object then null; when others then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.community_match_performances;
exception when duplicate_object then null; when others then null;
end $$;

notify pgrst,'reload schema';
 then 15
      when coalesce(p_tier,'') ~* ' (II)
  on public.community_match_player_profiles(rank_score desc);
create index if not exists community_match_player_profiles_rating_idx
  on public.community_match_player_profiles(inhouse_rating desc);

alter table public.community_match_player_profiles enable row level security;
revoke all on public.community_match_player_profiles from anon, authenticated;
grant select on public.community_match_player_profiles to authenticated;
drop policy if exists "authenticated can read matchmaking ratings" on public.community_match_player_profiles;
create policy "authenticated can read matchmaking ratings"
  on public.community_match_player_profiles for select to authenticated using (true);

create table if not exists public.community_match_results (
  id uuid primary key default gen_random_uuid(),
  match_room_id uuid not null unique references public.community_match_rooms(id) on delete cascade,
  winner_team_number integer not null check (winner_team_number between 1 and 5),
  recorded_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.community_match_performances (
  id uuid primary key default gen_random_uuid(),
  result_id uuid not null references public.community_match_results(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  team_number integer not null check (team_number between 1 and 5),
  kills integer not null default 0 check (kills between 0 and 999),
  deaths integer not null default 0 check (deaths between 0 and 999),
  assists integer not null default 0 check (assists between 0 and 999),
  damage integer not null default 0 check (damage between 0 and 999999),
  vision_score integer not null default 0 check (vision_score between 0 and 999),
  created_at timestamptz not null default now(),
  unique(result_id,user_id)
);

create index if not exists community_match_results_room_idx
  on public.community_match_results(match_room_id);
create index if not exists community_match_performances_user_idx
  on public.community_match_performances(user_id,created_at desc);

alter table public.community_match_results enable row level security;
alter table public.community_match_performances enable row level security;
revoke all on public.community_match_results, public.community_match_performances from anon, authenticated;
grant select on public.community_match_results, public.community_match_performances to authenticated;
drop policy if exists "authenticated can read matchmaking results" on public.community_match_results;
create policy "authenticated can read matchmaking results"
  on public.community_match_results for select to authenticated using (true);
drop policy if exists "authenticated can read matchmaking performances" on public.community_match_performances;
create policy "authenticated can read matchmaking performances"
  on public.community_match_performances for select to authenticated using (true);

-- Preserve the old one-argument RPC behavior while accepting preferred positions.
drop function if exists public.apply_community_match(uuid);
create or replace function public.apply_community_match(
  p_room_id uuid,
  p_primary_position text default null,
  p_secondary_position text default null
) returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_room public.community_match_rooms%rowtype;
  v_existing public.community_match_members%rowtype;
  v_count integer;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  select * into v_room from public.community_match_rooms where id=p_room_id for update;
  if not found then raise exception '내전 방을 찾을 수 없습니다.'; end if;
  if v_room.status <> 'recruiting' then raise exception '현재 참가 신청을 받지 않는 방입니다.'; end if;
  if v_room.host_user_id = auth.uid() then raise exception '방장은 이미 참가자로 등록되어 있습니다.'; end if;
  if p_primary_position is not null and char_length(p_primary_position)>30 then raise exception '주 포지션 값이 올바르지 않습니다.'; end if;
  if p_secondary_position is not null and char_length(p_secondary_position)>30 then raise exception '부 포지션 값이 올바르지 않습니다.'; end if;
  if p_primary_position is not null and p_primary_position=p_secondary_position then
    raise exception '주 포지션과 부 포지션은 다르게 선택해 주세요.';
  end if;

  select * into v_existing from public.community_match_members
  where match_room_id=p_room_id and user_id=auth.uid() for update;
  if found and v_existing.status in ('pending','approved') then
    raise exception '이미 참가 신청했거나 승인된 방입니다.';
  end if;

  select count(*) into v_count from public.community_match_members
  where match_room_id=p_room_id and status='approved';
  if v_count >= v_room.team_size * v_room.team_count then
    raise exception '참가 인원이 가득 찼습니다.';
  end if;

  if v_existing.id is null then
    insert into public.community_match_members(
      match_room_id,user_id,status,primary_position,secondary_position
    ) values(p_room_id,auth.uid(),'pending',p_primary_position,p_secondary_position);
  else
    update public.community_match_members
    set status='pending',team_number=null,assigned_position=null,
        primary_position=p_primary_position,secondary_position=p_secondary_position,
        updated_at=now(),joined_at=now()
    where id=v_existing.id;
  end if;
  return '참가 신청을 완료했습니다. 방장의 승인을 기다려 주세요.';
end;
$function$;

revoke all on function public.apply_community_match(uuid,text,text) from public, anon;
grant execute on function public.apply_community_match(uuid,text,text) to authenticated;

-- Team placement balances the current rating total and tries to avoid duplicate roles.
-- The room host remains the organizer, not a team captain.
create or replace function public.assign_community_match_teams(p_room_id uuid)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_room public.community_match_rooms%rowtype;
  v_player record;
  v_count integer;
  v_pending integer;
  v_team integer;
  v_position text;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  select * into v_room from public.community_match_rooms where id=p_room_id for update;
  if not found then raise exception '내전 방을 찾을 수 없습니다.'; end if;
  if v_room.host_user_id <> auth.uid()
     and not exists(select 1 from public.profiles where id=auth.uid() and role='admin') then
    raise exception '방장만 AI 팀 배정을 실행할 수 있습니다.';
  end if;
  if v_room.status not in ('recruiting','closed') then raise exception '팀을 배정할 수 있는 상태가 아닙니다.'; end if;

  select count(*) into v_pending from public.community_match_members
  where match_room_id=p_room_id and status='pending';
  if v_pending > 0 then raise exception '대기 중인 참가 신청을 먼저 승인하거나 반려해 주세요.'; end if;

  select count(*) into v_count from public.community_match_members
  where match_room_id=p_room_id and status='approved';
  if v_count < 2 then raise exception '팀 배정을 위해 승인된 참가자가 2명 이상 필요합니다.'; end if;
  if v_count > v_room.team_size * v_room.team_count then raise exception '참가 인원이 팀 정원을 초과했습니다.'; end if;

  update public.community_match_members
  set team_number=null,assigned_position=null
  where match_room_id=p_room_id and status='approved';

  for v_player in
    select m.id,m.user_id,m.primary_position,m.secondary_position,
      coalesce(case when coalesce(p.inhouse_games,0)>=5 then p.inhouse_rating else p.rank_score end,100)::numeric as skill
    from public.community_match_members m
    left join public.community_match_player_profiles p on p.user_id=m.user_id
    where m.match_room_id=p_room_id and m.status='approved'
    order by skill desc,random()
  loop
    select candidate.team_number,candidate.position
      into v_team,v_position
    from (
      select t.team_number,roles.position,roles.priority,
        (select count(*) from public.community_match_members x
          where x.match_room_id=p_room_id and x.status='approved' and x.team_number=t.team_number) as player_count,
        case when roles.position is not null and exists(
          select 1 from public.community_match_members x
          where x.match_room_id=p_room_id and x.status='approved'
            and x.team_number=t.team_number and x.assigned_position=roles.position
        ) then 1 else 0 end as duplicate_role,
        (select coalesce(sum(coalesce(
          case when coalesce(px.inhouse_games,0)>=5 then px.inhouse_rating else px.rank_score end,100
        )),0)
          from public.community_match_members x
          left join public.community_match_player_profiles px on px.user_id=x.user_id
          where x.match_room_id=p_room_id and x.status='approved' and x.team_number=t.team_number
        ) as team_skill
      from generate_series(1,v_room.team_count) as t(team_number)
      cross join lateral (
        select v_player.primary_position as position,1 as priority
        union all
        select v_player.secondary_position,2
        where v_player.secondary_position is not null
          and v_player.secondary_position is distinct from v_player.primary_position
      ) roles
      where (select count(*) from public.community_match_members x
        where x.match_room_id=p_room_id and x.status='approved' and x.team_number=t.team_number) < v_room.team_size
    ) candidate
    order by candidate.player_count asc,candidate.duplicate_role asc,
      candidate.team_skill asc,candidate.priority asc,random()
    limit 1;

    if v_team is null then raise exception '팀 배정 중 빈 자리를 찾지 못했습니다.'; end if;
    update public.community_match_members
    set team_number=v_team,assigned_position=v_position,updated_at=now()
    where id=v_player.id;
  end loop;

  update public.community_match_rooms set status='started',updated_at=now() where id=p_room_id;
  return 'AI 팀 밸런싱을 완료했습니다. 티어·내전 등급·희망 포지션을 반영했습니다.';
end;
$function$;

revoke all on function public.assign_community_match_teams(uuid) from public, anon;
grant execute on function public.assign_community_match_teams(uuid) to authenticated;

create or replace function public.record_community_match_result(
  p_room_id uuid,
  p_winner_team_number integer,
  p_performances jsonb default '[]'::jsonb
) returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_room public.community_match_rooms%rowtype;
  v_member record;
  v_result_id uuid;
  v_stats jsonb;
  v_kills integer;
  v_deaths integer;
  v_assists integer;
  v_damage integer;
  v_vision integer;
  v_performance_avg numeric;
  v_row record;
  v_new_rating numeric;
  v_grade text;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  select * into v_room from public.community_match_rooms where id=p_room_id for update;
  if not found then raise exception '내전 방을 찾을 수 없습니다.'; end if;
  if v_room.host_user_id <> auth.uid()
     and not exists(select 1 from public.profiles where id=auth.uid() and role='admin') then
    raise exception '방장만 경기 결과를 등록할 수 있습니다.';
  end if;
  if v_room.status <> 'started' then raise exception '팀 배정이 완료된 경기만 결과를 등록할 수 있습니다.'; end if;
  if p_winner_team_number is null or p_winner_team_number not between 1 and v_room.team_count then
    raise exception '승리 팀을 선택해 주세요.';
  end if;
  if jsonb_typeof(coalesce(p_performances,'[]'::jsonb)) <> 'array' then
    raise exception '선수 기록 형식이 올바르지 않습니다.';
  end if;

  insert into public.community_match_results(match_room_id,winner_team_number,recorded_by)
  values(p_room_id,p_winner_team_number,auth.uid())
  returning id into v_result_id;

  for v_member in
    select user_id,team_number from public.community_match_members
    where match_room_id=p_room_id and status='approved' and team_number is not null
  loop
    select value into v_stats
    from jsonb_array_elements(coalesce(p_performances,'[]'::jsonb))
    where value->>'user_id'=v_member.user_id::text
    limit 1;

    v_kills := coalesce(nullif(v_stats->>'kills','')::integer,0);
    v_deaths := coalesce(nullif(v_stats->>'deaths','')::integer,0);
    v_assists := coalesce(nullif(v_stats->>'assists','')::integer,0);
    v_damage := coalesce(nullif(v_stats->>'damage','')::integer,0);
    v_vision := coalesce(nullif(v_stats->>'vision_score','')::integer,0);

    insert into public.community_match_performances(
      result_id,user_id,team_number,kills,deaths,assists,damage,vision_score
    ) values(
      v_result_id,v_member.user_id,v_member.team_number,
      v_kills,v_deaths,v_assists,v_damage,v_vision
    );
  end loop;

  select avg(
    ((kills+assists)::numeric/greatest(deaths,1))*3
    + damage::numeric/20000
    + vision_score::numeric/20
  ) into v_performance_avg
  from public.community_match_performances where result_id=v_result_id;

  create temporary table tmp_baekya_match_rating (
    user_id uuid primary key,
    team_number integer,
    old_rating numeric,
    expected numeric,
    actual numeric,
    performance_bonus numeric
  ) on commit drop;

  insert into tmp_baekya_match_rating(user_id,team_number,old_rating,expected,actual,performance_bonus)
  with strengths as (
    select m.team_number,
      avg(coalesce(case when coalesce(p.inhouse_games,0)>=5 then p.inhouse_rating else p.rank_score end,100)) as avg_rating
    from public.community_match_members m
    left join public.community_match_player_profiles p on p.user_id=m.user_id
    where m.match_room_id=p_room_id and m.status='approved'
    group by m.team_number
  )
  select m.user_id,m.team_number,
    coalesce(case when coalesce(p.inhouse_games,0)>=5 then p.inhouse_rating else p.rank_score end,100),
    1/(1+power(10::numeric,(coalesce(op.avg_rating,own.avg_rating)-own.avg_rating)/400)),
    case when m.team_number=p_winner_team_number then 1 else 0 end,
    greatest(-5,least(5,(
      (((perf.kills+perf.assists)::numeric/greatest(perf.deaths,1))*3
        + perf.damage::numeric/20000 + perf.vision_score::numeric/20)
      - coalesce(v_performance_avg,0)
    )*0.5))
  from public.community_match_members m
  join public.community_match_performances perf
    on perf.result_id=v_result_id and perf.user_id=m.user_id
  left join public.community_match_player_profiles p on p.user_id=m.user_id
  join strengths own on own.team_number=m.team_number
  left join lateral (
    select avg(s.avg_rating) as avg_rating from strengths s where s.team_number<>m.team_number
  ) op on true
  where m.match_room_id=p_room_id and m.status='approved';

  for v_row in select * from tmp_baekya_match_rating
  loop
    update public.community_match_player_profiles p
    set inhouse_rating=round(v_row.old_rating
          + (24::numeric/(1+coalesce(p.inhouse_games,0)::numeric/10))*(v_row.actual-v_row.expected)
          + v_row.performance_bonus,2),
        inhouse_games=p.inhouse_games+1,
        inhouse_wins=p.inhouse_wins+case when v_row.actual=1 then 1 else 0 end,
        grade=case
          when p.inhouse_games+1>=5 then
            case
              when (v_row.old_rating+(24::numeric/(1+p.inhouse_games::numeric/10))*(v_row.actual-v_row.expected)+v_row.performance_bonus)>=850 then 'GOD'
              when (v_row.old_rating+(24::numeric/(1+p.inhouse_games::numeric/10))*(v_row.actual-v_row.expected)+v_row.performance_bonus)>=700 then 'S'
              when (v_row.old_rating+(24::numeric/(1+p.inhouse_games::numeric/10))*(v_row.actual-v_row.expected)+v_row.performance_bonus)>=550 then 'A'
              when (v_row.old_rating+(24::numeric/(1+p.inhouse_games::numeric/10))*(v_row.actual-v_row.expected)+v_row.performance_bonus)>=400 then 'B'
              when (v_row.old_rating+(24::numeric/(1+p.inhouse_games::numeric/10))*(v_row.actual-v_row.expected)+v_row.performance_bonus)>=250 then 'C'
              else 'D' end
          else
            case when p.rank_score>=850 then 'GOD' when p.rank_score>=700 then 'S'
              when p.rank_score>=550 then 'A' when p.rank_score>=400 then 'B'
              when p.rank_score>=250 then 'C' else 'D' end
        end,
        grade_source=case when p.inhouse_games+1>=5 then 'match' else 'tier' end,
        updated_at=now()
    where p.user_id=v_row.user_id;
  end loop;

  update public.community_match_rooms set status='finished',updated_at=now() where id=p_room_id;
  return '경기 결과를 저장하고 참가자 내전 등급을 갱신했습니다.';
end;
$function$;

revoke all on function public.record_community_match_result(uuid,integer,jsonb) from public, anon;
grant execute on function public.record_community_match_result(uuid,integer,jsonb) to authenticated;

-- Replay access remains available after the result is finalized.
drop policy if exists "approved match participants can add replays" on public.community_match_replays;
create policy "approved match participants can add replays"
on public.community_match_replays for insert to authenticated
with check (
  uploaded_by=auth.uid()
  and exists (
    select 1 from public.community_match_rooms r
    left join public.community_match_members m on m.match_room_id=r.id and m.user_id=auth.uid()
    where r.id=community_match_replays.match_room_id and r.status in ('started','finished')
      and (r.host_user_id=auth.uid() or m.status='approved'
        or exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='admin'))
  )
);

drop policy if exists "approved match participants can upload replay objects" on storage.objects;
create policy "approved match participants can upload replay objects"
on storage.objects for insert to authenticated
with check (
  bucket_id='community-match-replays'
  and (storage.foldername(name))[2]=auth.uid()::text
  and exists (
    select 1 from public.community_match_rooms r
    left join public.community_match_members m on m.match_room_id=r.id and m.user_id=auth.uid()
    where r.id=(storage.foldername(name))[1]::uuid and r.status in ('started','finished')
      and (r.host_user_id=auth.uid() or m.status='approved'
        or exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='admin'))
  )
);

do $$
begin
  alter publication supabase_realtime add table public.community_match_player_profiles;
exception when duplicate_object then null; when others then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.community_match_results;
exception when duplicate_object then null; when others then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.community_match_performances;
exception when duplicate_object then null; when others then null;
end $$;

notify pgrst,'reload schema';
 then 10
      when coalesce(p_tier,'') ~* ' (III)
  on public.community_match_player_profiles(rank_score desc);
create index if not exists community_match_player_profiles_rating_idx
  on public.community_match_player_profiles(inhouse_rating desc);

alter table public.community_match_player_profiles enable row level security;
revoke all on public.community_match_player_profiles from anon, authenticated;
grant select on public.community_match_player_profiles to authenticated;
drop policy if exists "authenticated can read matchmaking ratings" on public.community_match_player_profiles;
create policy "authenticated can read matchmaking ratings"
  on public.community_match_player_profiles for select to authenticated using (true);

create table if not exists public.community_match_results (
  id uuid primary key default gen_random_uuid(),
  match_room_id uuid not null unique references public.community_match_rooms(id) on delete cascade,
  winner_team_number integer not null check (winner_team_number between 1 and 5),
  recorded_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.community_match_performances (
  id uuid primary key default gen_random_uuid(),
  result_id uuid not null references public.community_match_results(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  team_number integer not null check (team_number between 1 and 5),
  kills integer not null default 0 check (kills between 0 and 999),
  deaths integer not null default 0 check (deaths between 0 and 999),
  assists integer not null default 0 check (assists between 0 and 999),
  damage integer not null default 0 check (damage between 0 and 999999),
  vision_score integer not null default 0 check (vision_score between 0 and 999),
  created_at timestamptz not null default now(),
  unique(result_id,user_id)
);

create index if not exists community_match_results_room_idx
  on public.community_match_results(match_room_id);
create index if not exists community_match_performances_user_idx
  on public.community_match_performances(user_id,created_at desc);

alter table public.community_match_results enable row level security;
alter table public.community_match_performances enable row level security;
revoke all on public.community_match_results, public.community_match_performances from anon, authenticated;
grant select on public.community_match_results, public.community_match_performances to authenticated;
drop policy if exists "authenticated can read matchmaking results" on public.community_match_results;
create policy "authenticated can read matchmaking results"
  on public.community_match_results for select to authenticated using (true);
drop policy if exists "authenticated can read matchmaking performances" on public.community_match_performances;
create policy "authenticated can read matchmaking performances"
  on public.community_match_performances for select to authenticated using (true);

-- Preserve the old one-argument RPC behavior while accepting preferred positions.
drop function if exists public.apply_community_match(uuid);
create or replace function public.apply_community_match(
  p_room_id uuid,
  p_primary_position text default null,
  p_secondary_position text default null
) returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_room public.community_match_rooms%rowtype;
  v_existing public.community_match_members%rowtype;
  v_count integer;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  select * into v_room from public.community_match_rooms where id=p_room_id for update;
  if not found then raise exception '내전 방을 찾을 수 없습니다.'; end if;
  if v_room.status <> 'recruiting' then raise exception '현재 참가 신청을 받지 않는 방입니다.'; end if;
  if v_room.host_user_id = auth.uid() then raise exception '방장은 이미 참가자로 등록되어 있습니다.'; end if;
  if p_primary_position is not null and char_length(p_primary_position)>30 then raise exception '주 포지션 값이 올바르지 않습니다.'; end if;
  if p_secondary_position is not null and char_length(p_secondary_position)>30 then raise exception '부 포지션 값이 올바르지 않습니다.'; end if;
  if p_primary_position is not null and p_primary_position=p_secondary_position then
    raise exception '주 포지션과 부 포지션은 다르게 선택해 주세요.';
  end if;

  select * into v_existing from public.community_match_members
  where match_room_id=p_room_id and user_id=auth.uid() for update;
  if found and v_existing.status in ('pending','approved') then
    raise exception '이미 참가 신청했거나 승인된 방입니다.';
  end if;

  select count(*) into v_count from public.community_match_members
  where match_room_id=p_room_id and status='approved';
  if v_count >= v_room.team_size * v_room.team_count then
    raise exception '참가 인원이 가득 찼습니다.';
  end if;

  if v_existing.id is null then
    insert into public.community_match_members(
      match_room_id,user_id,status,primary_position,secondary_position
    ) values(p_room_id,auth.uid(),'pending',p_primary_position,p_secondary_position);
  else
    update public.community_match_members
    set status='pending',team_number=null,assigned_position=null,
        primary_position=p_primary_position,secondary_position=p_secondary_position,
        updated_at=now(),joined_at=now()
    where id=v_existing.id;
  end if;
  return '참가 신청을 완료했습니다. 방장의 승인을 기다려 주세요.';
end;
$function$;

revoke all on function public.apply_community_match(uuid,text,text) from public, anon;
grant execute on function public.apply_community_match(uuid,text,text) to authenticated;

-- Team placement balances the current rating total and tries to avoid duplicate roles.
-- The room host remains the organizer, not a team captain.
create or replace function public.assign_community_match_teams(p_room_id uuid)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_room public.community_match_rooms%rowtype;
  v_player record;
  v_count integer;
  v_pending integer;
  v_team integer;
  v_position text;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  select * into v_room from public.community_match_rooms where id=p_room_id for update;
  if not found then raise exception '내전 방을 찾을 수 없습니다.'; end if;
  if v_room.host_user_id <> auth.uid()
     and not exists(select 1 from public.profiles where id=auth.uid() and role='admin') then
    raise exception '방장만 AI 팀 배정을 실행할 수 있습니다.';
  end if;
  if v_room.status not in ('recruiting','closed') then raise exception '팀을 배정할 수 있는 상태가 아닙니다.'; end if;

  select count(*) into v_pending from public.community_match_members
  where match_room_id=p_room_id and status='pending';
  if v_pending > 0 then raise exception '대기 중인 참가 신청을 먼저 승인하거나 반려해 주세요.'; end if;

  select count(*) into v_count from public.community_match_members
  where match_room_id=p_room_id and status='approved';
  if v_count < 2 then raise exception '팀 배정을 위해 승인된 참가자가 2명 이상 필요합니다.'; end if;
  if v_count > v_room.team_size * v_room.team_count then raise exception '참가 인원이 팀 정원을 초과했습니다.'; end if;

  update public.community_match_members
  set team_number=null,assigned_position=null
  where match_room_id=p_room_id and status='approved';

  for v_player in
    select m.id,m.user_id,m.primary_position,m.secondary_position,
      coalesce(case when coalesce(p.inhouse_games,0)>=5 then p.inhouse_rating else p.rank_score end,100)::numeric as skill
    from public.community_match_members m
    left join public.community_match_player_profiles p on p.user_id=m.user_id
    where m.match_room_id=p_room_id and m.status='approved'
    order by skill desc,random()
  loop
    select candidate.team_number,candidate.position
      into v_team,v_position
    from (
      select t.team_number,roles.position,roles.priority,
        (select count(*) from public.community_match_members x
          where x.match_room_id=p_room_id and x.status='approved' and x.team_number=t.team_number) as player_count,
        case when roles.position is not null and exists(
          select 1 from public.community_match_members x
          where x.match_room_id=p_room_id and x.status='approved'
            and x.team_number=t.team_number and x.assigned_position=roles.position
        ) then 1 else 0 end as duplicate_role,
        (select coalesce(sum(coalesce(
          case when coalesce(px.inhouse_games,0)>=5 then px.inhouse_rating else px.rank_score end,100
        )),0)
          from public.community_match_members x
          left join public.community_match_player_profiles px on px.user_id=x.user_id
          where x.match_room_id=p_room_id and x.status='approved' and x.team_number=t.team_number
        ) as team_skill
      from generate_series(1,v_room.team_count) as t(team_number)
      cross join lateral (
        select v_player.primary_position as position,1 as priority
        union all
        select v_player.secondary_position,2
        where v_player.secondary_position is not null
          and v_player.secondary_position is distinct from v_player.primary_position
      ) roles
      where (select count(*) from public.community_match_members x
        where x.match_room_id=p_room_id and x.status='approved' and x.team_number=t.team_number) < v_room.team_size
    ) candidate
    order by candidate.player_count asc,candidate.duplicate_role asc,
      candidate.team_skill asc,candidate.priority asc,random()
    limit 1;

    if v_team is null then raise exception '팀 배정 중 빈 자리를 찾지 못했습니다.'; end if;
    update public.community_match_members
    set team_number=v_team,assigned_position=v_position,updated_at=now()
    where id=v_player.id;
  end loop;

  update public.community_match_rooms set status='started',updated_at=now() where id=p_room_id;
  return 'AI 팀 밸런싱을 완료했습니다. 티어·내전 등급·희망 포지션을 반영했습니다.';
end;
$function$;

revoke all on function public.assign_community_match_teams(uuid) from public, anon;
grant execute on function public.assign_community_match_teams(uuid) to authenticated;

create or replace function public.record_community_match_result(
  p_room_id uuid,
  p_winner_team_number integer,
  p_performances jsonb default '[]'::jsonb
) returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_room public.community_match_rooms%rowtype;
  v_member record;
  v_result_id uuid;
  v_stats jsonb;
  v_kills integer;
  v_deaths integer;
  v_assists integer;
  v_damage integer;
  v_vision integer;
  v_performance_avg numeric;
  v_row record;
  v_new_rating numeric;
  v_grade text;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  select * into v_room from public.community_match_rooms where id=p_room_id for update;
  if not found then raise exception '내전 방을 찾을 수 없습니다.'; end if;
  if v_room.host_user_id <> auth.uid()
     and not exists(select 1 from public.profiles where id=auth.uid() and role='admin') then
    raise exception '방장만 경기 결과를 등록할 수 있습니다.';
  end if;
  if v_room.status <> 'started' then raise exception '팀 배정이 완료된 경기만 결과를 등록할 수 있습니다.'; end if;
  if p_winner_team_number is null or p_winner_team_number not between 1 and v_room.team_count then
    raise exception '승리 팀을 선택해 주세요.';
  end if;
  if jsonb_typeof(coalesce(p_performances,'[]'::jsonb)) <> 'array' then
    raise exception '선수 기록 형식이 올바르지 않습니다.';
  end if;

  insert into public.community_match_results(match_room_id,winner_team_number,recorded_by)
  values(p_room_id,p_winner_team_number,auth.uid())
  returning id into v_result_id;

  for v_member in
    select user_id,team_number from public.community_match_members
    where match_room_id=p_room_id and status='approved' and team_number is not null
  loop
    select value into v_stats
    from jsonb_array_elements(coalesce(p_performances,'[]'::jsonb))
    where value->>'user_id'=v_member.user_id::text
    limit 1;

    v_kills := coalesce(nullif(v_stats->>'kills','')::integer,0);
    v_deaths := coalesce(nullif(v_stats->>'deaths','')::integer,0);
    v_assists := coalesce(nullif(v_stats->>'assists','')::integer,0);
    v_damage := coalesce(nullif(v_stats->>'damage','')::integer,0);
    v_vision := coalesce(nullif(v_stats->>'vision_score','')::integer,0);

    insert into public.community_match_performances(
      result_id,user_id,team_number,kills,deaths,assists,damage,vision_score
    ) values(
      v_result_id,v_member.user_id,v_member.team_number,
      v_kills,v_deaths,v_assists,v_damage,v_vision
    );
  end loop;

  select avg(
    ((kills+assists)::numeric/greatest(deaths,1))*3
    + damage::numeric/20000
    + vision_score::numeric/20
  ) into v_performance_avg
  from public.community_match_performances where result_id=v_result_id;

  create temporary table tmp_baekya_match_rating (
    user_id uuid primary key,
    team_number integer,
    old_rating numeric,
    expected numeric,
    actual numeric,
    performance_bonus numeric
  ) on commit drop;

  insert into tmp_baekya_match_rating(user_id,team_number,old_rating,expected,actual,performance_bonus)
  with strengths as (
    select m.team_number,
      avg(coalesce(case when coalesce(p.inhouse_games,0)>=5 then p.inhouse_rating else p.rank_score end,100)) as avg_rating
    from public.community_match_members m
    left join public.community_match_player_profiles p on p.user_id=m.user_id
    where m.match_room_id=p_room_id and m.status='approved'
    group by m.team_number
  )
  select m.user_id,m.team_number,
    coalesce(case when coalesce(p.inhouse_games,0)>=5 then p.inhouse_rating else p.rank_score end,100),
    1/(1+power(10::numeric,(coalesce(op.avg_rating,own.avg_rating)-own.avg_rating)/400)),
    case when m.team_number=p_winner_team_number then 1 else 0 end,
    greatest(-5,least(5,(
      (((perf.kills+perf.assists)::numeric/greatest(perf.deaths,1))*3
        + perf.damage::numeric/20000 + perf.vision_score::numeric/20)
      - coalesce(v_performance_avg,0)
    )*0.5))
  from public.community_match_members m
  join public.community_match_performances perf
    on perf.result_id=v_result_id and perf.user_id=m.user_id
  left join public.community_match_player_profiles p on p.user_id=m.user_id
  join strengths own on own.team_number=m.team_number
  left join lateral (
    select avg(s.avg_rating) as avg_rating from strengths s where s.team_number<>m.team_number
  ) op on true
  where m.match_room_id=p_room_id and m.status='approved';

  for v_row in select * from tmp_baekya_match_rating
  loop
    update public.community_match_player_profiles p
    set inhouse_rating=round(v_row.old_rating
          + (24::numeric/(1+coalesce(p.inhouse_games,0)::numeric/10))*(v_row.actual-v_row.expected)
          + v_row.performance_bonus,2),
        inhouse_games=p.inhouse_games+1,
        inhouse_wins=p.inhouse_wins+case when v_row.actual=1 then 1 else 0 end,
        grade=case
          when p.inhouse_games+1>=5 then
            case
              when (v_row.old_rating+(24::numeric/(1+p.inhouse_games::numeric/10))*(v_row.actual-v_row.expected)+v_row.performance_bonus)>=850 then 'GOD'
              when (v_row.old_rating+(24::numeric/(1+p.inhouse_games::numeric/10))*(v_row.actual-v_row.expected)+v_row.performance_bonus)>=700 then 'S'
              when (v_row.old_rating+(24::numeric/(1+p.inhouse_games::numeric/10))*(v_row.actual-v_row.expected)+v_row.performance_bonus)>=550 then 'A'
              when (v_row.old_rating+(24::numeric/(1+p.inhouse_games::numeric/10))*(v_row.actual-v_row.expected)+v_row.performance_bonus)>=400 then 'B'
              when (v_row.old_rating+(24::numeric/(1+p.inhouse_games::numeric/10))*(v_row.actual-v_row.expected)+v_row.performance_bonus)>=250 then 'C'
              else 'D' end
          else
            case when p.rank_score>=850 then 'GOD' when p.rank_score>=700 then 'S'
              when p.rank_score>=550 then 'A' when p.rank_score>=400 then 'B'
              when p.rank_score>=250 then 'C' else 'D' end
        end,
        grade_source=case when p.inhouse_games+1>=5 then 'match' else 'tier' end,
        updated_at=now()
    where p.user_id=v_row.user_id;
  end loop;

  update public.community_match_rooms set status='finished',updated_at=now() where id=p_room_id;
  return '경기 결과를 저장하고 참가자 내전 등급을 갱신했습니다.';
end;
$function$;

revoke all on function public.record_community_match_result(uuid,integer,jsonb) from public, anon;
grant execute on function public.record_community_match_result(uuid,integer,jsonb) to authenticated;

-- Replay access remains available after the result is finalized.
drop policy if exists "approved match participants can add replays" on public.community_match_replays;
create policy "approved match participants can add replays"
on public.community_match_replays for insert to authenticated
with check (
  uploaded_by=auth.uid()
  and exists (
    select 1 from public.community_match_rooms r
    left join public.community_match_members m on m.match_room_id=r.id and m.user_id=auth.uid()
    where r.id=community_match_replays.match_room_id and r.status in ('started','finished')
      and (r.host_user_id=auth.uid() or m.status='approved'
        or exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='admin'))
  )
);

drop policy if exists "approved match participants can upload replay objects" on storage.objects;
create policy "approved match participants can upload replay objects"
on storage.objects for insert to authenticated
with check (
  bucket_id='community-match-replays'
  and (storage.foldername(name))[2]=auth.uid()::text
  and exists (
    select 1 from public.community_match_rooms r
    left join public.community_match_members m on m.match_room_id=r.id and m.user_id=auth.uid()
    where r.id=(storage.foldername(name))[1]::uuid and r.status in ('started','finished')
      and (r.host_user_id=auth.uid() or m.status='approved'
        or exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='admin'))
  )
);

do $$
begin
  alter publication supabase_realtime add table public.community_match_player_profiles;
exception when duplicate_object then null; when others then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.community_match_results;
exception when duplicate_object then null; when others then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.community_match_performances;
exception when duplicate_object then null; when others then null;
end $$;

notify pgrst,'reload schema';
 then 5
      else 0
    end;
$function$;

create or replace function public.community_match_grade(p_score numeric)
returns text
language sql
immutable
set search_path = public, pg_temp
as $function$
  select case
    when coalesce(p_score,0)>=850 then 'GOD'
    when coalesce(p_score,0)>=700 then 'S'
    when coalesce(p_score,0)>=550 then 'A'
    when coalesce(p_score,0)>=400 then 'B'
    when coalesce(p_score,0)>=250 then 'C'
    else 'D'
  end;
$function$;

create index if not exists community_match_player_profiles_rank_idx
  on public.community_match_player_profiles(rank_score desc);
create index if not exists community_match_player_profiles_rating_idx
  on public.community_match_player_profiles(inhouse_rating desc);

alter table public.community_match_player_profiles enable row level security;
revoke all on public.community_match_player_profiles from anon, authenticated;
grant select on public.community_match_player_profiles to authenticated;
drop policy if exists "authenticated can read matchmaking ratings" on public.community_match_player_profiles;
create policy "authenticated can read matchmaking ratings"
  on public.community_match_player_profiles for select to authenticated using (true);

create table if not exists public.community_match_results (
  id uuid primary key default gen_random_uuid(),
  match_room_id uuid not null unique references public.community_match_rooms(id) on delete cascade,
  winner_team_number integer not null check (winner_team_number between 1 and 5),
  recorded_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.community_match_performances (
  id uuid primary key default gen_random_uuid(),
  result_id uuid not null references public.community_match_results(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  team_number integer not null check (team_number between 1 and 5),
  kills integer not null default 0 check (kills between 0 and 999),
  deaths integer not null default 0 check (deaths between 0 and 999),
  assists integer not null default 0 check (assists between 0 and 999),
  damage integer not null default 0 check (damage between 0 and 999999),
  vision_score integer not null default 0 check (vision_score between 0 and 999),
  created_at timestamptz not null default now(),
  unique(result_id,user_id)
);

create index if not exists community_match_results_room_idx
  on public.community_match_results(match_room_id);
create index if not exists community_match_performances_user_idx
  on public.community_match_performances(user_id,created_at desc);

alter table public.community_match_results enable row level security;
alter table public.community_match_performances enable row level security;
revoke all on public.community_match_results, public.community_match_performances from anon, authenticated;
grant select on public.community_match_results, public.community_match_performances to authenticated;
drop policy if exists "authenticated can read matchmaking results" on public.community_match_results;
create policy "authenticated can read matchmaking results"
  on public.community_match_results for select to authenticated using (true);
drop policy if exists "authenticated can read matchmaking performances" on public.community_match_performances;
create policy "authenticated can read matchmaking performances"
  on public.community_match_performances for select to authenticated using (true);

-- Preserve the old one-argument RPC behavior while accepting preferred positions.
drop function if exists public.apply_community_match(uuid);
create or replace function public.apply_community_match(
  p_room_id uuid,
  p_primary_position text default null,
  p_secondary_position text default null
) returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_room public.community_match_rooms%rowtype;
  v_existing public.community_match_members%rowtype;
  v_count integer;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  select * into v_room from public.community_match_rooms where id=p_room_id for update;
  if not found then raise exception '내전 방을 찾을 수 없습니다.'; end if;
  if v_room.status <> 'recruiting' then raise exception '현재 참가 신청을 받지 않는 방입니다.'; end if;
  if v_room.host_user_id = auth.uid() then raise exception '방장은 이미 참가자로 등록되어 있습니다.'; end if;
  if p_primary_position is not null and char_length(p_primary_position)>30 then raise exception '주 포지션 값이 올바르지 않습니다.'; end if;
  if p_secondary_position is not null and char_length(p_secondary_position)>30 then raise exception '부 포지션 값이 올바르지 않습니다.'; end if;
  if p_primary_position is not null and p_primary_position=p_secondary_position then
    raise exception '주 포지션과 부 포지션은 다르게 선택해 주세요.';
  end if;

  select * into v_existing from public.community_match_members
  where match_room_id=p_room_id and user_id=auth.uid() for update;
  if found and v_existing.status in ('pending','approved') then
    raise exception '이미 참가 신청했거나 승인된 방입니다.';
  end if;

  select count(*) into v_count from public.community_match_members
  where match_room_id=p_room_id and status='approved';
  if v_count >= v_room.team_size * v_room.team_count then
    raise exception '참가 인원이 가득 찼습니다.';
  end if;

  if v_existing.id is null then
    insert into public.community_match_members(
      match_room_id,user_id,status,primary_position,secondary_position
    ) values(p_room_id,auth.uid(),'pending',p_primary_position,p_secondary_position);
  else
    update public.community_match_members
    set status='pending',team_number=null,assigned_position=null,
        primary_position=p_primary_position,secondary_position=p_secondary_position,
        updated_at=now(),joined_at=now()
    where id=v_existing.id;
  end if;
  return '참가 신청을 완료했습니다. 방장의 승인을 기다려 주세요.';
end;
$function$;

revoke all on function public.apply_community_match(uuid,text,text) from public, anon;
grant execute on function public.apply_community_match(uuid,text,text) to authenticated;

-- Team placement balances the current rating total and tries to avoid duplicate roles.
-- The room host remains the organizer, not a team captain.
create or replace function public.assign_community_match_teams(p_room_id uuid)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_room public.community_match_rooms%rowtype;
  v_player record;
  v_count integer;
  v_pending integer;
  v_team integer;
  v_position text;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  select * into v_room from public.community_match_rooms where id=p_room_id for update;
  if not found then raise exception '내전 방을 찾을 수 없습니다.'; end if;
  if v_room.host_user_id <> auth.uid()
     and not exists(select 1 from public.profiles where id=auth.uid() and role='admin') then
    raise exception '방장만 AI 팀 배정을 실행할 수 있습니다.';
  end if;
  if v_room.status not in ('recruiting','closed') then raise exception '팀을 배정할 수 있는 상태가 아닙니다.'; end if;

  select count(*) into v_pending from public.community_match_members
  where match_room_id=p_room_id and status='pending';
  if v_pending > 0 then raise exception '대기 중인 참가 신청을 먼저 승인하거나 반려해 주세요.'; end if;

  select count(*) into v_count from public.community_match_members
  where match_room_id=p_room_id and status='approved';
  if v_count < 2 then raise exception '팀 배정을 위해 승인된 참가자가 2명 이상 필요합니다.'; end if;
  if v_count > v_room.team_size * v_room.team_count then raise exception '참가 인원이 팀 정원을 초과했습니다.'; end if;

  update public.community_match_members
  set team_number=null,assigned_position=null
  where match_room_id=p_room_id and status='approved';

  for v_player in
    select m.id,m.user_id,m.primary_position,m.secondary_position,
      coalesce(case when coalesce(p.inhouse_games,0)>=5 then p.inhouse_rating else p.rank_score end,100)::numeric as skill
    from public.community_match_members m
    left join public.community_match_player_profiles p on p.user_id=m.user_id
    where m.match_room_id=p_room_id and m.status='approved'
    order by skill desc,random()
  loop
    select candidate.team_number,candidate.position
      into v_team,v_position
    from (
      select t.team_number,roles.position,roles.priority,
        (select count(*) from public.community_match_members x
          where x.match_room_id=p_room_id and x.status='approved' and x.team_number=t.team_number) as player_count,
        case when roles.position is not null and exists(
          select 1 from public.community_match_members x
          where x.match_room_id=p_room_id and x.status='approved'
            and x.team_number=t.team_number and x.assigned_position=roles.position
        ) then 1 else 0 end as duplicate_role,
        (select coalesce(sum(coalesce(
          case when coalesce(px.inhouse_games,0)>=5 then px.inhouse_rating else px.rank_score end,100
        )),0)
          from public.community_match_members x
          left join public.community_match_player_profiles px on px.user_id=x.user_id
          where x.match_room_id=p_room_id and x.status='approved' and x.team_number=t.team_number
        ) as team_skill
      from generate_series(1,v_room.team_count) as t(team_number)
      cross join lateral (
        select v_player.primary_position as position,1 as priority
        union all
        select v_player.secondary_position,2
        where v_player.secondary_position is not null
          and v_player.secondary_position is distinct from v_player.primary_position
      ) roles
      where (select count(*) from public.community_match_members x
        where x.match_room_id=p_room_id and x.status='approved' and x.team_number=t.team_number) < v_room.team_size
    ) candidate
    order by candidate.player_count asc,candidate.duplicate_role asc,
      candidate.team_skill asc,candidate.priority asc,random()
    limit 1;

    if v_team is null then raise exception '팀 배정 중 빈 자리를 찾지 못했습니다.'; end if;
    update public.community_match_members
    set team_number=v_team,assigned_position=v_position,updated_at=now()
    where id=v_player.id;
  end loop;

  update public.community_match_rooms set status='started',updated_at=now() where id=p_room_id;
  return 'AI 팀 밸런싱을 완료했습니다. 티어·내전 등급·희망 포지션을 반영했습니다.';
end;
$function$;

revoke all on function public.assign_community_match_teams(uuid) from public, anon;
grant execute on function public.assign_community_match_teams(uuid) to authenticated;

create or replace function public.record_community_match_result(
  p_room_id uuid,
  p_winner_team_number integer,
  p_performances jsonb default '[]'::jsonb
) returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_room public.community_match_rooms%rowtype;
  v_member record;
  v_result_id uuid;
  v_stats jsonb;
  v_kills integer;
  v_deaths integer;
  v_assists integer;
  v_damage integer;
  v_vision integer;
  v_performance_avg numeric;
  v_row record;
  v_new_rating numeric;
  v_grade text;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  select * into v_room from public.community_match_rooms where id=p_room_id for update;
  if not found then raise exception '내전 방을 찾을 수 없습니다.'; end if;
  if v_room.host_user_id <> auth.uid()
     and not exists(select 1 from public.profiles where id=auth.uid() and role='admin') then
    raise exception '방장만 경기 결과를 등록할 수 있습니다.';
  end if;
  if v_room.status <> 'started' then raise exception '팀 배정이 완료된 경기만 결과를 등록할 수 있습니다.'; end if;
  if p_winner_team_number is null or p_winner_team_number not between 1 and v_room.team_count then
    raise exception '승리 팀을 선택해 주세요.';
  end if;
  if jsonb_typeof(coalesce(p_performances,'[]'::jsonb)) <> 'array' then
    raise exception '선수 기록 형식이 올바르지 않습니다.';
  end if;

  insert into public.community_match_results(match_room_id,winner_team_number,recorded_by)
  values(p_room_id,p_winner_team_number,auth.uid())
  returning id into v_result_id;

  for v_member in
    select user_id,team_number from public.community_match_members
    where match_room_id=p_room_id and status='approved' and team_number is not null
  loop
    select value into v_stats
    from jsonb_array_elements(coalesce(p_performances,'[]'::jsonb))
    where value->>'user_id'=v_member.user_id::text
    limit 1;

    v_kills := coalesce(nullif(v_stats->>'kills','')::integer,0);
    v_deaths := coalesce(nullif(v_stats->>'deaths','')::integer,0);
    v_assists := coalesce(nullif(v_stats->>'assists','')::integer,0);
    v_damage := coalesce(nullif(v_stats->>'damage','')::integer,0);
    v_vision := coalesce(nullif(v_stats->>'vision_score','')::integer,0);

    insert into public.community_match_performances(
      result_id,user_id,team_number,kills,deaths,assists,damage,vision_score
    ) values(
      v_result_id,v_member.user_id,v_member.team_number,
      v_kills,v_deaths,v_assists,v_damage,v_vision
    );
  end loop;

  select avg(
    ((kills+assists)::numeric/greatest(deaths,1))*3
    + damage::numeric/20000
    + vision_score::numeric/20
  ) into v_performance_avg
  from public.community_match_performances where result_id=v_result_id;

  create temporary table tmp_baekya_match_rating (
    user_id uuid primary key,
    team_number integer,
    old_rating numeric,
    expected numeric,
    actual numeric,
    performance_bonus numeric
  ) on commit drop;

  insert into tmp_baekya_match_rating(user_id,team_number,old_rating,expected,actual,performance_bonus)
  with strengths as (
    select m.team_number,
      avg(coalesce(case when coalesce(p.inhouse_games,0)>=5 then p.inhouse_rating else p.rank_score end,100)) as avg_rating
    from public.community_match_members m
    left join public.community_match_player_profiles p on p.user_id=m.user_id
    where m.match_room_id=p_room_id and m.status='approved'
    group by m.team_number
  )
  select m.user_id,m.team_number,
    coalesce(case when coalesce(p.inhouse_games,0)>=5 then p.inhouse_rating else p.rank_score end,100),
    1/(1+power(10::numeric,(coalesce(op.avg_rating,own.avg_rating)-own.avg_rating)/400)),
    case when m.team_number=p_winner_team_number then 1 else 0 end,
    greatest(-5,least(5,(
      (((perf.kills+perf.assists)::numeric/greatest(perf.deaths,1))*3
        + perf.damage::numeric/20000 + perf.vision_score::numeric/20)
      - coalesce(v_performance_avg,0)
    )*0.5))
  from public.community_match_members m
  join public.community_match_performances perf
    on perf.result_id=v_result_id and perf.user_id=m.user_id
  left join public.community_match_player_profiles p on p.user_id=m.user_id
  join strengths own on own.team_number=m.team_number
  left join lateral (
    select avg(s.avg_rating) as avg_rating from strengths s where s.team_number<>m.team_number
  ) op on true
  where m.match_room_id=p_room_id and m.status='approved';

  for v_row in select * from tmp_baekya_match_rating
  loop
    update public.community_match_player_profiles p
    set inhouse_rating=round(v_row.old_rating
          + (24::numeric/(1+coalesce(p.inhouse_games,0)::numeric/10))*(v_row.actual-v_row.expected)
          + v_row.performance_bonus,2),
        inhouse_games=p.inhouse_games+1,
        inhouse_wins=p.inhouse_wins+case when v_row.actual=1 then 1 else 0 end,
        grade=case
          when p.inhouse_games+1>=5 then
            case
              when (v_row.old_rating+(24::numeric/(1+p.inhouse_games::numeric/10))*(v_row.actual-v_row.expected)+v_row.performance_bonus)>=850 then 'GOD'
              when (v_row.old_rating+(24::numeric/(1+p.inhouse_games::numeric/10))*(v_row.actual-v_row.expected)+v_row.performance_bonus)>=700 then 'S'
              when (v_row.old_rating+(24::numeric/(1+p.inhouse_games::numeric/10))*(v_row.actual-v_row.expected)+v_row.performance_bonus)>=550 then 'A'
              when (v_row.old_rating+(24::numeric/(1+p.inhouse_games::numeric/10))*(v_row.actual-v_row.expected)+v_row.performance_bonus)>=400 then 'B'
              when (v_row.old_rating+(24::numeric/(1+p.inhouse_games::numeric/10))*(v_row.actual-v_row.expected)+v_row.performance_bonus)>=250 then 'C'
              else 'D' end
          else
            case when p.rank_score>=850 then 'GOD' when p.rank_score>=700 then 'S'
              when p.rank_score>=550 then 'A' when p.rank_score>=400 then 'B'
              when p.rank_score>=250 then 'C' else 'D' end
        end,
        grade_source=case when p.inhouse_games+1>=5 then 'match' else 'tier' end,
        updated_at=now()
    where p.user_id=v_row.user_id;
  end loop;

  update public.community_match_rooms set status='finished',updated_at=now() where id=p_room_id;
  return '경기 결과를 저장하고 참가자 내전 등급을 갱신했습니다.';
end;
$function$;

revoke all on function public.record_community_match_result(uuid,integer,jsonb) from public, anon;
grant execute on function public.record_community_match_result(uuid,integer,jsonb) to authenticated;

-- Replay access remains available after the result is finalized.
drop policy if exists "approved match participants can add replays" on public.community_match_replays;
create policy "approved match participants can add replays"
on public.community_match_replays for insert to authenticated
with check (
  uploaded_by=auth.uid()
  and exists (
    select 1 from public.community_match_rooms r
    left join public.community_match_members m on m.match_room_id=r.id and m.user_id=auth.uid()
    where r.id=community_match_replays.match_room_id and r.status in ('started','finished')
      and (r.host_user_id=auth.uid() or m.status='approved'
        or exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='admin'))
  )
);

drop policy if exists "approved match participants can upload replay objects" on storage.objects;
create policy "approved match participants can upload replay objects"
on storage.objects for insert to authenticated
with check (
  bucket_id='community-match-replays'
  and (storage.foldername(name))[2]=auth.uid()::text
  and exists (
    select 1 from public.community_match_rooms r
    left join public.community_match_members m on m.match_room_id=r.id and m.user_id=auth.uid()
    where r.id=(storage.foldername(name))[1]::uuid and r.status in ('started','finished')
      and (r.host_user_id=auth.uid() or m.status='approved'
        or exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='admin'))
  )
);

do $$
begin
  alter publication supabase_realtime add table public.community_match_player_profiles;
exception when duplicate_object then null; when others then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.community_match_results;
exception when duplicate_object then null; when others then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.community_match_performances;
exception when duplicate_object then null; when others then null;
end $$;

notify pgrst,'reload schema';
