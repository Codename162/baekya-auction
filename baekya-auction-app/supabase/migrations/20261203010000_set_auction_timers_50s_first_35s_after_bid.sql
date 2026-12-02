CREATE OR REPLACE FUNCTION public.auto_finalize_auction(p_room_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
declare r public.rooms%rowtype; p public.players%rowtype; t public.teams%rowtype; next_p public.players%rowtype; final_price integer; roster_count integer; msg text;
begin
  if not public.has_room_part_access(p_room_id) then raise exception '이 방에 접근할 권한이 없습니다. 참여 신청 후 관리자 승인을 받아 주세요.'; end if;
  if auth.uid() is null or not public.is_room_admin(p_room_id) then raise exception '관리자 권한이 필요합니다.'; end if;
  select * into r from public.rooms where id=p_room_id for update;
  if not found or r.room_type<>'auction' or r.status<>'running' or r.current_player_id is null or r.auction_started_at is null then return '경매 대기 중'; end if;
  if r.highest_team_id is not null and r.last_bid_at is not null and r.last_bid_at<=now()-interval '35 seconds' then
    select * into p from public.players where id=r.current_player_id and room_id=p_room_id for update;
    select * into t from public.teams where id=r.highest_team_id and room_id=p_room_id for update;
    if not found or p.id is null or p.status<>'auctioning' then raise exception '현재 경매 선수 또는 최고 입찰 팀을 확인할 수 없습니다.'; end if;
    final_price:=r.current_bid;
    select count(*) into roster_count from public.players where room_id=p_room_id and team_id=t.id;
    if t.budget<final_price then raise exception '최고 입찰 팀의 잔여 예산이 부족하여 자동 낙찰을 중단했습니다.'; end if;
    if roster_count>=r.team_size then raise exception '최고 입찰 팀의 정원이 가득 차 자동 낙찰을 중단했습니다.'; end if;
    update public.teams set budget=budget-final_price where id=t.id;
    update public.players set status='sold',team_id=t.id,sold_price=final_price where id=p.id;
    insert into public.auction_history(room_id,player_id,player_name,grade,team_id,team_name,price) values(p_room_id,p.id,p.name,p.grade,t.id,t.name,final_price);
    msg:=p.name || ' 선수가 ' || t.name || ' 팀에 ' || final_price || 'P로 자동 낙찰되었습니다.';
  elsif r.highest_team_id is null and r.auction_started_at<=now()-interval '50 seconds' then
    update public.players set status='passed' where id=r.current_player_id and room_id=p_room_id;
    msg:='50초 동안 입찰이 없어 유찰 처리했습니다.';
  else return '아직 경매 시간이 남아 있습니다.';
  end if;
  select * into next_p from public.players next_player
    where next_player.room_id=p_room_id and next_player.status='available' and not next_player.is_captain
      and not exists(select 1 from public.teams c where c.room_id=p_room_id and c.captain_user_id=next_player.discord_user_id)
    order by random() limit 1 for update;
  if found then
    update public.players set status='auctioning' where id=next_p.id;
    update public.rooms set current_player_id=next_p.id,current_bid=null,highest_team_id=null,auction_started_at=now(),last_bid_at=null where id=p_room_id;
    return msg || ' 다음 선수 ' || next_p.name || ' 경매를 시작했습니다.';
  else
    update public.rooms set current_player_id=null,current_bid=null,highest_team_id=null,auction_started_at=null,last_bid_at=null,status='finished' where id=p_room_id;
    return msg || ' 남은 선수가 없어 경매를 종료했습니다.';
  end if;
end;
$function$;
