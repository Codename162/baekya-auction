-- Retire daily and match attendance actions while preserving historical records.
revoke all on function public.claim_community_daily_checkin() from public, anon, authenticated;
revoke all on function public.checkin_community_match(uuid) from public, anon, authenticated;
revoke all on function public.set_community_match_attendance(uuid, text, text) from public, anon, authenticated;

-- Activity ranking now reflects match participation and wins only.
create or replace function public.get_baekya_activity_leaderboard(p_period text default 'weekly')
returns table(
  user_id uuid,
  discord_username text,
  avatar_url text,
  checkins bigint,
  streak integer,
  match_games bigint,
  match_wins bigint,
  points_earned bigint,
  activity_score bigint
)
language plpgsql
stable
security definer
set search_path to 'public', 'pg_temp'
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
  with match_stats as (
    select m.user_id,
      count(*)::bigint as games,
      count(*) filter(where rr.winner_team_number=m.team_number)::bigint as wins
    from public.community_match_round_results rr
    join public.community_match_members m
      on m.match_room_id=rr.match_room_id
      and m.team_number in (rr.team_a_number,rr.team_b_number)
      and m.status='approved'
    where rr.played_at>=v_since
    group by m.user_id
  )
  select p.id,p.discord_username,p.avatar_url,
    0::bigint,0::integer,
    coalesce(ms.games,0)::bigint,
    coalesce(ms.wins,0)::bigint,
    0::bigint,
    (coalesce(ms.games,0)*25+coalesce(ms.wins,0)*100)::bigint
  from public.profiles p
  join match_stats ms on ms.user_id=p.id
  order by 9 desc,p.discord_username asc
  limit 50;
end
$$;

revoke all on function public.get_baekya_activity_leaderboard(text) from public, anon;
grant execute on function public.get_baekya_activity_leaderboard(text) to authenticated;
