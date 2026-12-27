-- Rollback: restore the previous 2-5 team limit.
-- This will fail if any room has been created with 6-10 teams; reduce/delete those rooms first.
alter table public.community_match_rooms
  drop constraint if exists community_match_rooms_team_count_check;
alter table public.community_match_rooms
  add constraint community_match_rooms_team_count_check
  check (team_count >= 2 and team_count <= 5);

create or replace function public.create_community_match(
  p_game text,
  p_title text,
  p_scheduled_at timestamp with time zone,
  p_team_size integer default 5,
  p_team_count integer default 2,
  p_description text default ''
)
returns uuid
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_room_id uuid;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  if p_game not in ('리그 오브 레전드','발로란트','오버워치 2','에이펙스 레전드','배틀그라운드','이터널 리턴','기타') then
    raise exception '지원하지 않는 게임입니다.';
  end if;
  if char_length(trim(coalesce(p_title,''))) not between 2 and 60 then
    raise exception '방 제목은 2~60자로 입력해 주세요.';
  end if;
  if p_scheduled_at is null or p_scheduled_at < now() then
    raise exception '내전 시작 시간은 현재 이후로 설정해 주세요.';
  end if;
  if p_team_size not between 2 and 10 or p_team_count not between 2 and 5 then
    raise exception '팀당 인원은 2~10명, 팀 수는 2~5개로 설정해 주세요.';
  end if;
  if char_length(coalesce(p_description,'')) > 500 then
    raise exception '상세 안내는 500자 이하로 입력해 주세요.';
  end if;

  insert into public.community_match_rooms
    (host_user_id, game, title, description, scheduled_at, team_size, team_count)
  values
    (auth.uid(), p_game, trim(p_title), coalesce(p_description,''), p_scheduled_at, p_team_size, p_team_count)
  returning id into v_room_id;

  insert into public.community_match_members(match_room_id,user_id,member_role,status)
  values (v_room_id,auth.uid(),'host','approved');
  return v_room_id;
end;
$function$;
