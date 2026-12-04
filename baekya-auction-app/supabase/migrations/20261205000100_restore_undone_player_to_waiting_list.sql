create or replace function public.undo_last_auction(p_room_id uuid)
returns text
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  h public.auction_history%rowtype;
  r public.rooms%rowtype;
  p public.players%rowtype;
begin
  if not public.has_room_part_access(p_room_id) then
    raise exception '이 방에 접근할 권한이 없습니다. 참여 신청 후 관리자 승인을 받아 주세요.';
  end if;
  if not public.is_room_admin(p_room_id) then
    raise exception '관리자 권한이 필요합니다.';
  end if;

  select * into r from public.rooms where id = p_room_id for update;
  if not found then raise exception '경매 방을 찾을 수 없습니다.'; end if;
  if r.room_type = 'balance' then
    raise exception '점수 팀배정방에서는 경매 낙찰을 되돌릴 수 없습니다.';
  end if;

  select * into h from public.auction_history
    where room_id = p_room_id
    order by created_at desc, id desc
    limit 1
    for update;
  if not found then raise exception '되돌릴 낙찰 기록이 없습니다.'; end if;

  select * into p from public.players
    where id = h.player_id and room_id = p_room_id
    for update;
  if not found then raise exception '낙찰된 선수를 찾을 수 없습니다.'; end if;

  update public.teams
    set budget = budget + h.price
    where id = h.team_id and room_id = p_room_id;

  -- Return the undone player to the available pool, not the hidden
  -- auctioning state. The admin can select this player again from the list.
  update public.players
    set status = 'available', team_id = null, sold_price = null
    where id = h.player_id and room_id = p_room_id;

  delete from public.bids
    where room_id = p_room_id and player_id = h.player_id;
  delete from public.auction_history where id = h.id;

  -- Clear the current slot so the player is visible in the waiting list.
  update public.rooms
    set status = 'running',
        current_player_id = null,
        current_bid = null,
        highest_team_id = null,
        auction_started_at = null,
        last_bid_at = null
    where id = p_room_id;

  return h.player_name || ' 선수의 직전 낙찰을 취소했습니다. 팀 예산을 복구하고 선수를 경매 대기 명단으로 되돌렸습니다.';
end;
$function$;