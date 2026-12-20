-- Stabilize auction completion and ignore stale bids from previous auction rounds.
create index if not exists bids_room_player_created_at_idx on public.bids (room_id, player_id, created_at desc);

CREATE OR REPLACE FUNCTION public.auto_finalize_auction_system(p_room_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  r public.rooms%rowtype;
  p public.players%rowtype;
  t public.teams%rowtype;
  candidate record;
  final_price integer;
  selected_team_id uuid;
  msg text;
  next_message text;
begin
  select * into r from public.rooms where id = p_room_id for update;

  if not found or r.room_type <> 'auction' or r.status <> 'running'
     or r.current_player_id is null or r.auction_started_at is null then
    return '경매 대기 중';
  end if;

  select * into p
  from public.players
  where id = r.current_player_id and room_id = p_room_id
  for update;

  if not found or p.status <> 'auctioning' then
    return '현재 경매 선수 상태를 확인할 수 없습니다.';
  end if;

  if r.highest_team_id is not null then
    if r.last_bid_at is null
       or clock_timestamp() < r.last_bid_at + make_interval(secs => coalesce(r.rebid_seconds, 35)) then
      return '아직 경매 시간이 남아 있습니다.';
    end if;

    -- Only consider bids from this auction attempt. Older round bids must not
    -- influence the winner if a passed player is revived for another round.
    for candidate in
      select b.team_id, b.amount, t2.budget, count(roster.id)::integer as roster_count
      from public.bids b
      join public.teams t2 on t2.id = b.team_id and t2.room_id = b.room_id
      left join public.players roster
        on roster.room_id = b.room_id and roster.team_id = t2.id
      where b.room_id = p_room_id
        and b.player_id = r.current_player_id
        and b.created_at >= r.auction_started_at
      group by b.id, t2.id
      order by b.amount desc, b.created_at desc, b.id desc
    loop
      if candidate.budget >= candidate.amount
         and candidate.roster_count < r.team_size
         and candidate.budget - candidate.amount >= greatest(0, r.team_size - candidate.roster_count - 1) then
        selected_team_id := candidate.team_id;
        final_price := candidate.amount;
        exit;
      end if;
    end loop;

    if selected_team_id is not null then
      select * into t from public.teams
      where id = selected_team_id and room_id = p_room_id
      for update;

      update public.teams set budget = budget - final_price where id = t.id;
      update public.players
      set status = 'sold', team_id = t.id, sold_price = final_price
      where id = p.id and room_id = p_room_id;

      insert into public.auction_history(room_id, player_id, player_name, grade, team_id, team_name, price)
      values (p_room_id, p.id, p.name, p.grade, t.id, t.name, final_price);

      if t.id = r.highest_team_id then
        msg := p.name || ' 선수가 ' || t.name || ' 팀에 ' || final_price || 'P로 자동 낙찰되었습니다.';
      else
        msg := '최고 입찰 팀의 예산 또는 정원 조건을 충족하지 못해 유효한 이전 입찰로 변경했습니다. '
          || p.name || ' 선수가 ' || t.name || ' 팀에 ' || final_price || 'P로 낙찰되었습니다.';
      end if;
    else
      update public.players set status = 'passed' where id = p.id and room_id = p_room_id;
      msg := '유효한 입찰이 없어 ' || p.name || ' 선수를 유찰 처리했습니다.';
    end if;

  elsif clock_timestamp() >= r.auction_started_at + make_interval(secs => coalesce(r.first_bid_seconds, 50)) then
    update public.players set status = 'passed' where id = p.id and room_id = p_room_id;
    msg := coalesce(r.first_bid_seconds, 50) || '초 동안 입찰이 없어 유찰 처리했습니다.';
  else
    return '아직 경매 시간이 남아 있습니다.';
  end if;

  update public.rooms
  set current_player_id = null, current_bid = null, highest_team_id = null,
      auction_started_at = null, last_bid_at = null, paused_at = null,
      paused_remaining_seconds = null
  where id = p_room_id;

  next_message := public.start_next_auction_player(p_room_id, null);
  return msg || ' ' || next_message;
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_auction_status(p_room_id uuid, p_status text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  r public.rooms%rowtype;
  remaining integer;
  active_duration integer;
begin
  if not public.has_room_part_access(p_room_id) then
    raise exception '이 방에 접근할 권한이 없습니다. 참여 신청 후 관리자 승인을 받아 주세요.';
  end if;
  if not public.is_room_admin(p_room_id) then
    raise exception '관리자 권한이 필요합니다.';
  end if;
  if p_status not in ('setup', 'running', 'paused', 'finished') then
    raise exception '잘못된 경매 상태입니다.';
  end if;

  select * into r from public.rooms where id = p_room_id for update;
  if not found then raise exception '경매 방을 찾을 수 없습니다.'; end if;

  if p_status = 'paused' and r.status = 'running' then
    remaining := null;
    if r.current_player_id is not null then
      if r.highest_team_id is not null and r.last_bid_at is not null then
        active_duration := coalesce(r.rebid_seconds, 35);
        remaining := greatest(0, ceil(extract(epoch from (
          r.last_bid_at + make_interval(secs => active_duration) - clock_timestamp()
        )))::integer);
      elsif r.auction_started_at is not null then
        active_duration := coalesce(r.first_bid_seconds, 50);
        remaining := greatest(0, ceil(extract(epoch from (
          r.auction_started_at + make_interval(secs => active_duration) - clock_timestamp()
        )))::integer);
      end if;
    end if;

    update public.rooms
    set status = 'paused',
        paused_at = clock_timestamp(),
        paused_remaining_seconds = remaining
    where id = p_room_id;

  elsif p_status = 'running' and r.status = 'paused' then
    if r.current_player_id is not null and r.paused_remaining_seconds is not null then
      remaining := greatest(0, r.paused_remaining_seconds);
      if r.highest_team_id is not null then
        active_duration := coalesce(r.rebid_seconds, 35);
        remaining := least(active_duration, remaining);
        update public.rooms
        set status = 'running',
            last_bid_at = clock_timestamp() - ((active_duration - remaining) * interval '1 second'),
            paused_at = null,
            paused_remaining_seconds = null
        where id = p_room_id;
      else
        active_duration := coalesce(r.first_bid_seconds, 50);
        remaining := least(active_duration, remaining);
        update public.rooms
        set status = 'running',
            auction_started_at = clock_timestamp() - ((active_duration - remaining) * interval '1 second'),
            paused_at = null,
            paused_remaining_seconds = null
        where id = p_room_id;
      end if;
    else
      update public.rooms
      set status = 'running', paused_at = null, paused_remaining_seconds = null
      where id = p_room_id;
    end if;

  elsif p_status in ('finished', 'setup') then
    -- A manually stopped current player was not sold; return them to the waiting pool.
    if r.current_player_id is not null then
      update public.players
      set status = 'available'
      where id = r.current_player_id
        and room_id = p_room_id
        and status = 'auctioning'
        and sold_price is null
        and team_id is null;
    end if;

    update public.rooms
    set status = p_status,
        current_player_id = null,
        current_bid = null,
        highest_team_id = null,
        auction_started_at = null,
        last_bid_at = null,
        paused_at = null,
        paused_remaining_seconds = null
    where id = p_room_id;

  else
    update public.rooms
    set status = p_status,
        paused_at = null,
        paused_remaining_seconds = null
    where id = p_room_id;
  end if;

  return '경매 상태: ' || p_status;
end;
$function$;
