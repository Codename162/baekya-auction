-- Use the administrator-assigned grade for the room's selected game
-- when calculating the player's auction starting price.
create or replace function public.select_auction_player(p_room_id uuid, p_player_id uuid)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r public.rooms%rowtype;
  p public.players%rowtype;
  selected_game_profile jsonb;
  selected_grade text;
  configured_price integer;
begin
  if not public.is_room_admin(p_room_id) then
    raise exception '관리자 권한이 필요합니다.';
  end if;

  select * into r
  from public.rooms
  where id = p_room_id
  for update;

  if not found then
    raise exception '경매 방을 찾을 수 없습니다.';
  end if;
  if r.status <> 'running' then
    raise exception '먼저 경매를 시작해 주세요.';
  end if;
  if r.current_player_id is not null then
    raise exception '현재 선수의 낙찰 또는 유찰을 먼저 처리해 주세요.';
  end if;

  select * into p
  from public.players
  where id = p_player_id and room_id = p_room_id
  for update;

  if not found or p.status <> 'available' or p.is_captain then
    raise exception '선택할 수 없는 선수입니다.';
  end if;

  -- game_profiles is synchronized from the member's saved profile.
  -- Always use the grade assigned for this room's game, not another game's grade.
  select item
    into selected_game_profile
  from jsonb_array_elements(coalesce(p.game_profiles, '[]'::jsonb)) as item
  where item->>'game' = coalesce(r.game, '리그 오브 레전드')
  limit 1;

  selected_grade := selected_game_profile->>'grade';

  -- Keep compatibility for legacy players that do not yet have a game-specific grade.
  if selected_grade not in ('S','A','B','C','D') or selected_grade is null then
    selected_grade := p.grade;
  end if;

  if selected_grade not in ('S','A','B','C','D') then
    raise exception '선택한 게임의 관리자 지정 등급이 없습니다. 선수 프로필에서 등급을 지정해 주세요.';
  end if;

  configured_price := case selected_grade
    when 'S' then coalesce((r.grade_prices->>'S')::integer, 8)
    when 'A' then coalesce((r.grade_prices->>'A')::integer, 6)
    when 'B' then coalesce((r.grade_prices->>'B')::integer, 4)
    when 'C' then coalesce((r.grade_prices->>'C')::integer, 3)
    when 'D' then coalesce((r.grade_prices->>'D')::integer, 1)
    else null
  end;

  if configured_price is null or configured_price < 1 or configured_price > 100 then
    raise exception '선수 등급의 경매 시작가 설정이 올바르지 않습니다.';
  end if;

  -- Persist the selected game's grade on the room player row so auction history
  -- and existing grade-based views reflect the grade actually used for this auction.
  update public.players
  set status = 'auctioning',
      grade = selected_grade,
      start_price = configured_price
  where id = p.id;

  update public.rooms
  set current_player_id = p.id,
      current_bid = null,
      highest_team_id = null
  where id = p_room_id;

  return p.name || ' 선수 경매를 시작했습니다. ' || selected_grade || '등급 · 시작가 ' || configured_price || 'P';
end;
$$;

revoke all on function public.select_auction_player(uuid, uuid) from public, anon;
grant execute on function public.select_auction_player(uuid, uuid) to authenticated;
