-- Use Korea Standard Time for daily reset and weekly/monthly activity windows.
alter table public.community_daily_checkins
  alter column checkin_date set default ((timezone('Asia/Seoul', now()))::date);

create or replace function public.claim_community_daily_checkin()
returns jsonb
language plpgsql
security definer
set search_path to 'public','pg_temp'
as $$
declare
  v_user uuid := auth.uid();
  v_date date := timezone('Asia/Seoul',now())::date;
  v_streak integer := 1;
  v_points integer := 100;
begin
  if v_user is null then raise exception '로그인이 필요합니다.'; end if;
  if exists(select 1 from public.community_daily_checkins where user_id=v_user and checkin_date=v_date)
    then raise exception '오늘은 이미 출석했습니다.'; end if;
  select streak_count+1 into v_streak from public.community_daily_checkins
    where user_id=v_user and checkin_date=v_date-1;
  v_streak:=coalesce(v_streak,1);
  insert into public.community_daily_checkins(user_id,checkin_date,streak_count,points_awarded)
    values(v_user,v_date,v_streak,v_points);
  update public.profiles set points=points+v_points where id=v_user;
  insert into public.user_notifications(user_id,type,title,message,data)
    values(v_user,'daily_checkin','오늘의 출석 완료','출석 보상 100P를 지급했습니다. 연속 출석 '||v_streak||'일째입니다.',
      jsonb_build_object('section','hub','streak',v_streak,'points',v_points));
  return jsonb_build_object('streak',v_streak,'points',v_points,'checkin_date',v_date);
end $$;

create or replace function public.get_baekya_activity_leaderboard(p_period text default 'weekly')
returns table(user_id uuid,discord_username text,avatar_url text,checkins bigint,streak integer,match_games bigint,match_wins bigint,points_earned bigint,activity_score bigint)
language plpgsql
stable
security definer
set search_path to 'public','pg_temp'
as $$
declare
  v_since_date date;
  v_since timestamptz;
begin
  if p_period='monthly' then
    v_since_date:=date_trunc('month',timezone('Asia/Seoul',now()))::date;
  else
    v_since_date:=date_trunc('week',timezone('Asia/Seoul',now()))::date;
  end if;
  v_since:=v_since_date::timestamp at time zone 'Asia/Seoul';
  return query
  with checkin_stats as (
    select c.user_id,count(*) as checkins,max(c.streak_count)::integer as streak,
      coalesce(sum(c.points_awarded),0)::bigint as points_earned
    from public.community_daily_checkins c where c.checkin_date>=v_since_date group by c.user_id
  ), match_stats as (
    select m.user_id,count(*) as games,
      count(*) filter(where rr.winner_team_number=m.team_number)::bigint as wins
    from public.community_match_round_results rr
    join public.community_match_members m on m.match_room_id=rr.match_room_id
      and m.team_number in (rr.team_a_number,rr.team_b_number) and m.status='approved'
    where rr.played_at>=v_since group by m.user_id
  )
  select p.id,p.discord_username,p.avatar_url,coalesce(c.checkins,0)::bigint,coalesce(c.streak,0)::integer,
    coalesce(ms.games,0)::bigint,coalesce(ms.wins,0)::bigint,coalesce(c.points_earned,0)::bigint,
    (coalesce(c.points_earned,0)+coalesce(c.checkins,0)*50+coalesce(ms.games,0)*25+coalesce(ms.wins,0)*100)::bigint
  from public.profiles p left join checkin_stats c on c.user_id=p.id
  left join match_stats ms on ms.user_id=p.id
  where coalesce(c.checkins,0)>0 or coalesce(ms.games,0)>0
  order by 9 desc,p.discord_username asc limit 50;
end $$;
revoke all on function public.claim_community_daily_checkin() from public,anon;
grant execute on function public.claim_community_daily_checkin() to authenticated;
revoke all on function public.get_baekya_activity_leaderboard(text) from public,anon;
grant execute on function public.get_baekya_activity_leaderboard(text) to authenticated;
