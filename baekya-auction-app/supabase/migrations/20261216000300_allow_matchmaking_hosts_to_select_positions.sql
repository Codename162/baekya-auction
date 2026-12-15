create or replace function public.update_community_match_host_positions(
  p_room_id uuid,
  p_primary_position text,
  p_secondary_position text default null
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room public.community_match_rooms%rowtype;
  v_member public.community_match_members%rowtype;
  v_allowed text[];
begin
  if auth.uid() is null then
    raise exception '로그인이 필요합니다.';
  end if;

  select * into v_room
  from public.community_match_rooms
  where id = p_room_id
  for update;

  if not found then
    raise exception '내전 방을 찾을 수 없습니다.';
  end if;

  if v_room.host_user_id <> auth.uid() then
    raise exception '방장만 본인 포지션을 설정할 수 있습니다.';
  end if;

  if v_room.status <> 'recruiting' then
    raise exception '모집 중인 방에서만 포지션을 변경할 수 있습니다.';
  end if;

  select * into v_member
  from public.community_match_members
  where match_room_id = p_room_id
    and user_id = auth.uid()
    and member_role = 'host'
    and status = 'approved'
  for update;

  if not found then
    raise exception '방장 참가 정보를 찾을 수 없습니다.';
  end if;

  v_allowed := case v_room.game
    when '리그 오브 레전드' then array['탑','정글','미드','원딜','서포터']::text[]
    when '발로란트' then array['타격대','척후대','감시자','전략가']::text[]
    when '오버워치 2' then array['돌격','공격','지원']::text[]
    when '에이펙스 레전드' then array['돌격','정찰','지원','컨트롤']::text[]
    when '배틀그라운드' then array['오더','엔트리','저격','서포트']::text[]
    when '이터널 리턴' then array['딜러','탱커','서포터','브루저']::text[]
    else null
  end;

  if v_allowed is not null and (p_primary_position is null or not (p_primary_position = any(v_allowed))) then
    raise exception '올바른 주 포지션을 선택해 주세요.';
  end if;

  if p_primary_position is not null and char_length(p_primary_position) > 30 then
    raise exception '주 포지션 값이 올바르지 않습니다.';
  end if;
  if p_secondary_position is not null and (char_length(p_secondary_position) > 30 or (v_allowed is not null and not (p_secondary_position = any(v_allowed)))) then
    raise exception '올바른 부 포지션을 선택해 주세요.';
  end if;
  if p_primary_position is not null and p_primary_position = p_secondary_position then
    raise exception '주 포지션과 부 포지션은 다르게 선택해 주세요.';
  end if;

  update public.community_match_members
  set primary_position = p_primary_position,
      secondary_position = p_secondary_position,
      updated_at = now()
  where id = v_member.id;

  return '방장 포지션을 저장했습니다.';
end;
$$;

revoke all on function public.update_community_match_host_positions(uuid, text, text) from public, anon;
grant execute on function public.update_community_match_host_positions(uuid, text, text) to authenticated;
