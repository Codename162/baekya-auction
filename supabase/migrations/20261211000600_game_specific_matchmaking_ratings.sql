-- Game-specific matchmaking ratings. Existing Riot/auction data is preserved.
create table if not exists public.community_match_game_player_profiles (
  user_id uuid not null references auth.users(id) on delete cascade,
  game text not null,
  riot_id text,
  puuid text,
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
  updated_at timestamptz not null default now(),
  primary key(user_id,game)
);

create index if not exists community_match_game_profiles_game_rank_idx
  on public.community_match_game_player_profiles(game,rank_score desc);
create index if not exists community_match_game_profiles_game_rating_idx
  on public.community_match_game_player_profiles(game,inhouse_rating desc);
create unique index if not exists community_match_game_profiles_puuid_uidx
  on public.community_match_game_player_profiles(puuid) where puuid is not null;

alter table public.community_match_game_player_profiles enable row level security;
revoke all on public.community_match_game_player_profiles from anon,authenticated;
grant select on public.community_match_game_player_profiles to authenticated;
drop policy if exists "authenticated can read game matchmaking ratings" on public.community_match_game_player_profiles;
create policy "authenticated can read game matchmaking ratings"
  on public.community_match_game_player_profiles for select to authenticated using (true);

create or replace function public.community_match_game_rank_score(
  p_game text,p_tier text,p_grade text default null,p_division text default null
) returns numeric
language plpgsql immutable
set search_path=public,pg_temp
as $function$
declare
  v_tier text := coalesce(p_tier,'');
  v_div text := coalesce(nullif(trim(p_division),''), '');
  v_base numeric := 100;
  v_bonus numeric := 0;
begin
  if p_game='리그 오브 레전드' then
    v_base:=case
      when v_tier ilike '%챌린저%' then 1000 when v_tier ilike '%그랜드마스터%' then 900
      when v_tier ilike '%마스터%' then 800 when v_tier ilike '%다이아몬드%' then 700
      when v_tier ilike '%에메랄드%' then 600 when v_tier ilike '%플래티넘%' then 500
      when v_tier ilike '%골드%' then 400 when v_tier ilike '%실버%' then 300
      when v_tier ilike '%브론즈%' then 200 when v_tier ilike '%아이언%' then 100 else 100 end;
  elsif p_game='발로란트' then
    v_base:=case
      when v_tier ilike '%레디언트%' then 1000 when v_tier ilike '%불멸%' then 850
      when v_tier ilike '%초월자%' then 700 when v_tier ilike '%다이아몬드%' then 600
      when v_tier ilike '%플래티넘%' then 500 when v_tier ilike '%골드%' then 400
      when v_tier ilike '%실버%' then 300 when v_tier ilike '%브론즈%' then 200
      when v_tier ilike '%아이언%' then 100 else 100 end;
  elsif p_game='오버워치 2' then
    v_base:=case
      when v_tier ilike '%챔피언%' then 1000 when v_tier ilike '%그랜드마스터%' then 850
      when v_tier ilike '%마스터%' then 700 when v_tier ilike '%다이아몬드%' then 550
      when v_tier ilike '%플래티넘%' then 400 when v_tier ilike '%골드%' then 300
      when v_tier ilike '%실버%' then 200 when v_tier ilike '%브론즈%' then 100 else 100 end;
  elsif p_game='에이펙스 레전드' then
    v_base:=case
      when v_tier ilike '%프레데터%' then 1000 when v_tier ilike '%마스터%' then 850
      when v_tier ilike '%다이아몬드%' then 600 when v_tier ilike '%플래티넘%' then 500
      when v_tier ilike '%골드%' then 400 when v_tier ilike '%실버%' then 300
      when v_tier ilike '%브론즈%' then 200 else 100 end;
  elsif p_game='배틀그라운드' then
    v_base:=case
      when v_tier ilike '%서바이버%' then 1000 when v_tier ilike '%마스터%' then 850
      when v_tier ilike '%엘리트%' then 700 when v_tier ilike '%다이아몬드%' then 550
      when v_tier ilike '%플래티넘%' then 400 when v_tier ilike '%골드%' then 300
      when v_tier ilike '%실버%' then 200 when v_tier ilike '%브론즈%' then 100 else 100 end;
  elsif p_game='이터널 리턴' then
    v_base:=case
      when v_tier ilike '%이터니티%' then 1000 when v_tier ilike '%데미갓%' then 850
      when v_tier ilike '%미스릴%' then 700 when v_tier ilike '%다이아몬드%' then 600
      when v_tier ilike '%플래티넘%' then 500 when v_tier ilike '%골드%' then 400
      when v_tier ilike '%실버%' then 300 when v_tier ilike '%브론즈%' then 200
      when v_tier ilike '%아이언%' then 100 else 100 end;
  else
    v_base:=case p_grade when 'GOD' then 950 when 'S' then 800 when 'A' then 650
      when 'B' then 500 when 'C' then 350 when 'D' then 200 else 100 end;
  end if;

  if v_div='' then
    v_div:=coalesce(substring(v_tier from '([1-5])$'),substring(v_tier from '(IV|III|II|I)$'));
  end if;
  if p_game='발로란트' then
    v_bonus:=case v_div when '1' then 0 when '2' then 5 when '3' then 10 else 0 end;
  elsif p_game='오버워치 2' or p_game='배틀그라운드' then
    v_bonus:=case v_div when '5' then 0 when '4' then 5 when '3' then 10 when '2' then 15 when '1' then 20 else 0 end;
  else
    v_bonus:=case v_div when 'IV' then 0 when '4' then 0 when 'III' then 5 when '3' then 5
      when 'II' then 10 when '2' then 10 when 'I' then 15 when '1' then 15 else 0 end;
  end if;
  return v_base+v_bonus;
end;
$function$;

create or replace function public.community_match_ensure_game_profile(p_user_id uuid,p_game text)
returns void
language plpgsql
security definer
set search_path=public,pg_temp
as $function$
declare
  v_saved jsonb;
  v_tier text := '언랭크';
  v_grade text;
  v_division text;
  v_score numeric;
  v_rating numeric;
  v_games integer := 0;
  v_wins integer := 0;
  v_riot public.community_match_player_profiles%rowtype;
begin
  if exists(select 1 from public.community_match_game_player_profiles where user_id=p_user_id and game=p_game) then
    -- Existing profiles are refreshed below, while their earned in-house rating is retained.
    null;
  end if;

  select items.item into v_saved
  from public.profiles p
  cross join lateral jsonb_array_elements(
    case when jsonb_typeof(p.game_profiles)='array' then p.game_profiles else '[]'::jsonb end
  ) as items(item)
  where p.id=p_user_id and items.item->>'game'=p_game
  limit 1;

  if v_saved is not null then
    v_tier:=coalesce(nullif(v_saved->>'rank',''),nullif(v_saved->>'tier',''),'언랭크');
    v_grade:=nullif(v_saved->>'grade','');
    v_division:=nullif(v_saved->>'division','');
  end if;

  v_score:=public.community_match_game_rank_score(p_game,v_tier,v_grade,v_division);
  v_rating:=v_score;

  if p_game='리그 오브 레전드' then
    select * into v_riot from public.community_match_player_profiles where user_id=p_user_id;
    if found then
      v_tier:=v_riot.tier;
      v_score:=v_riot.rank_score;
      v_rating:=case when v_riot.inhouse_games>=5 then v_riot.inhouse_rating else v_score end;
      v_games:=v_riot.inhouse_games;
      v_wins:=v_riot.inhouse_wins;
    end if;
  end if;

  insert into public.community_match_game_player_profiles(
    user_id,game,riot_id,puuid,tier,rank_score,inhouse_rating,current_season_solo_games,
    ranked_wins,ranked_losses,league_points,inhouse_games,inhouse_wins,grade,grade_source,last_synced_at,updated_at
  ) values (
    p_user_id,p_game,
    case when p_game='리그 오브 레전드' then v_riot.riot_id else null end,
    case when p_game='리그 오브 레전드' then v_riot.puuid else null end,
    v_tier,v_score,v_rating,
    case when p_game='리그 오브 레전드' then coalesce(v_riot.current_season_solo_games,0) else 0 end,
    case when p_game='리그 오브 레전드' then coalesce(v_riot.ranked_wins,0) else 0 end,
    case when p_game='리그 오브 레전드' then coalesce(v_riot.ranked_losses,0) else 0 end,
    case when p_game='리그 오브 레전드' then coalesce(v_riot.league_points,0) else 0 end,
    v_games,v_wins,
    case when v_games>=5 and p_game='리그 오브 레전드' then v_riot.grade else public.community_match_grade(v_score) end,
    case when v_games>=5 and p_game='리그 오브 레전드' then 'match' else 'tier' end,
    case when p_game='리그 오브 레전드' then v_riot.last_synced_at else null end,now()
  )
  on conflict(user_id,game) do update set
    tier=excluded.tier,rank_score=excluded.rank_score,
    riot_id=coalesce(excluded.riot_id,public.community_match_game_player_profiles.riot_id),
    puuid=coalesce(excluded.puuid,public.community_match_game_player_profiles.puuid),
    current_season_solo_games=excluded.current_season_solo_games,
    ranked_wins=excluded.ranked_wins,ranked_losses=excluded.ranked_losses,league_points=excluded.league_points,
    inhouse_rating=case when public.community_match_game_player_profiles.inhouse_games>=5
      then public.community_match_game_player_profiles.inhouse_rating else excluded.inhouse_rating end,
    inhouse_games=greatest(public.community_match_game_player_profiles.inhouse_games,excluded.inhouse_games),
    inhouse_wins=greatest(public.community_match_game_player_profiles.inhouse_wins,excluded.inhouse_wins),
    grade=case when public.community_match_game_player_profiles.inhouse_games>=5
      then public.community_match_game_player_profiles.grade else excluded.grade end,
    grade_source=case when public.community_match_game_player_profiles.inhouse_games>=5
      then public.community_match_game_player_profiles.grade_source else excluded.grade_source end,
    last_synced_at=coalesce(excluded.last_synced_at,public.community_match_game_player_profiles.last_synced_at),
    updated_at=now();
end;
$function$;
revoke all on function public.community_match_ensure_game_profile(uuid,text) from public,anon,authenticated;

create or replace function public.community_match_seed_game_profile()
returns trigger
language plpgsql
security definer
set search_path=public,pg_temp
as $function$
declare v_game text;
begin
  if new.status<>'approved' then return new; end if;
  if tg_op='UPDATE' then
    if old.status='approved' then return new; end if;
  end if;
  select game into v_game from public.community_match_rooms where id=new.match_room_id;
  if v_game is not null then perform public.community_match_ensure_game_profile(new.user_id,v_game); end if;
  return new;
end;
$function$;
revoke all on function public.community_match_seed_game_profile() from public,anon,authenticated;

drop trigger if exists community_match_seed_game_profile on public.community_match_members;
create trigger community_match_seed_game_profile
after insert or update of status on public.community_match_members
for each row execute function public.community_match_seed_game_profile();

create or replace function public.community_match_sync_riot_game_profile()
returns trigger
language plpgsql
security definer
set search_path=public,pg_temp
as $function$
begin
  perform public.community_match_ensure_game_profile(new.user_id,'리그 오브 레전드');
  return new;
end;
$function$;
revoke all on function public.community_match_sync_riot_game_profile() from public,anon,authenticated;

drop trigger if exists community_match_sync_riot_game_profile on public.community_match_player_profiles;
create trigger community_match_sync_riot_game_profile
after insert or update on public.community_match_player_profiles
for each row execute function public.community_match_sync_riot_game_profile();

do $$
declare v_member record;
begin
  for v_member in
    select distinct m.user_id,r.game
    from public.community_match_members m
    join public.community_match_rooms r on r.id=m.match_room_id
    where m.status='approved'
  loop
    perform public.community_match_ensure_game_profile(v_member.user_id,v_member.game);
  end loop;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.community_match_game_player_profiles;
exception when duplicate_object then null; when others then null;
end $$;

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

  perform public.community_match_ensure_game_profile(m.user_id,v_room.game)
  from public.community_match_members m
  where m.match_room_id=p_room_id and m.status='approved';

  update public.community_match_members
  set team_number=null,assigned_position=null
  where match_room_id=p_room_id and status='approved';

  for v_player in
    select m.id,m.user_id,m.primary_position,m.secondary_position,
      coalesce(case when coalesce(p.inhouse_games,0)>=5 then p.inhouse_rating else p.rank_score end,100)::numeric as skill
    from public.community_match_members m
    left join public.community_match_game_player_profiles p on p.user_id=m.user_id and p.game=v_room.game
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
          left join public.community_match_game_player_profiles px on px.user_id=x.user_id and px.game=v_room.game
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
    left join public.community_match_game_player_profiles p on p.user_id=m.user_id and p.game=v_room.game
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
  left join public.community_match_game_player_profiles p on p.user_id=m.user_id and p.game=v_room.game
  join strengths own on own.team_number=m.team_number
  left join lateral (
    select avg(s.avg_rating) as avg_rating from strengths s where s.team_number<>m.team_number
  ) op on true
  where m.match_room_id=p_room_id and m.status='approved';

  for v_row in select * from tmp_baekya_match_rating
  loop
    update public.community_match_game_player_profiles p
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
    where p.user_id=v_row.user_id and p.game=v_room.game;
  end loop;

  update public.community_match_rooms set status='finished',updated_at=now() where id=p_room_id;
  return '경기 결과를 저장하고 참가자 내전 등급을 갱신했습니다.';
end;
$function$;

notify pgrst,'reload schema';
