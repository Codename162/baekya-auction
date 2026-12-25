# 백야 안정화 작업 기록 — 2026-12-25

## 적용 범위

- 기존 데이터 및 기존 마이그레이션 파일은 수정하지 않았습니다.
- 운영 Supabase 프로젝트 `azcjdwmkwrvhkdefznrr`에 새 마이그레이션만 적용했습니다.
- 테스트 Supabase 프로젝트 `ekpfjbrsuhwldlxwpcal`에는 접속하거나 변경하지 않았습니다.

## 변경 사항

### 알림 확장
- 공지사항이 처음 게시될 때 커뮤니티 멤버에게 알림을 생성합니다.
- 내전 모집 방 생성 시 방 개설자를 제외한 멤버에게 알림을 생성합니다.
- 롤 멸망전 모집이 열릴 때 멤버에게 알림을 생성합니다.
- 멸망전 경기 일정이 변경되면 승인된 참가자에게 알림을 생성합니다.
- 경매 방이 시작/종료되면 해당 방의 등록 선수와 팀장에게만 알림을 생성합니다.
- 알림 클릭 시 알림 종류에 맞는 화면으로 이동하도록 수정했습니다.
- 알림 데이터 쓰기는 SECURITY DEFINER 트리거에서만 수행하며, 사용자는 본인 알림 조회 및 읽음 표시만 할 수 있습니다.

### RLS 및 성능
- 멸망전 이벤트/경기/등록/팀 데이터와 대회 결과 테이블의 중복 permissive 정책을 정리했습니다.
- 기존 읽기 범위와 관리자 쓰기 권한을 유지하도록 SELECT와 INSERT/UPDATE/DELETE 정책을 분리했습니다.
- Supabase 성능 검사에서 해당 중복 정책 경고가 7건에서 0건으로 감소했습니다.

### 모바일 및 접근성
- 모바일 알림 패널을 화면 너비에 맞춰 표시하고 안전 영역을 고려하도록 조정했습니다.
- 주요 컨트롤 터치 영역을 44px 이상으로 맞췄습니다.
- 키보드 포커스 표시와 reduced-motion 설정을 추가했습니다.

## 적용한 마이그레이션

1. `20261225160000_full_stability_notifications_and_rls.sql`
2. `20261225160500_fix_team_member_policy_overlap.sql`

## 검증 결과

- Supabase critical issues: 0
- Supabase performance duplicate-policy warnings: 0
- 중복 RLS 정책 검사 쿼리: 결과 0건
- 신규 알림 트리거 5개: 존재 확인
- 신규 알림 트리거 함수: SECURITY DEFINER 확인
- 배포 빌드: Vercel production `READY` — deployment `dpl_89J7Zd8uzBJyHdboqw2VTFp9kE9q`, commit `a4a3f4d`, Vite build 2.42초
- HTTP smoke check: `/`, `/access`, `/dashboard`, `/destruction`, `/matchmaking`, `/admin/announcements` 모두 200
- 배포 이후 최근 15분 Vercel error/fatal logs: 0건
- Supabase critical issues: 0, performance duplicate-policy warnings: 0, health warnings: 0
- 남은 Supabase security warnings: leaked-password protection 비활성 1건 및 SECURITY DEFINER RPC 실행권한 경고 67건. RPC는 실제 경매·매칭·운영 기능에서 사용될 수 있어 일괄 차단하지 않았으며, 함수별 권한·내부 관리자 검증을 따로 감사해야 합니다.
- 실제 Discord OAuth 로그인, 계정별 알림 수신/읽음, 방 생성·승인 등 인증이 필요한 E2E 시나리오: 운영 계정 세션이 없어 완료로 간주하지 않음
- 30~50명 동시 부하 테스트: 운영 서비스 보호를 위해 수행하지 않음. 격리된 스테이징 환경에서 별도 실행 필요

## 롤백 SQL

아래 SQL은 이번 RLS/알림 확장만 되돌리는 용도입니다. 실행 전 현재 정책 상태와 앱 배포 상태를 확인하고, 운영 데이터 백업을 확보하세요. 기존 `user_notifications` 테이블 및 기존 방 참여 알림 트리거는 제거하지 않습니다.

```sql
-- Remove new notification triggers and functions.
drop trigger if exists trg_emit_announcement_notifications on public.community_announcements;
drop trigger if exists trg_emit_match_room_notifications on public.community_match_rooms;
drop trigger if exists trg_emit_destruction_event_notifications on public.lol_destruction_events;
drop trigger if exists trg_emit_destruction_schedule_notifications on public.lol_destruction_matches;
drop trigger if exists trg_emit_auction_room_notifications on public.rooms;

drop function if exists public.emit_announcement_notifications();
drop function if exists public.emit_match_room_notifications();
drop function if exists public.emit_destruction_event_notifications();
drop function if exists public.emit_destruction_schedule_notifications();
drop function if exists public.emit_auction_room_notifications();

-- Restore the original administrator ALL policies.
drop policy if exists "admins insert lol destruction events" on public.lol_destruction_events;
drop policy if exists "admins update lol destruction events" on public.lol_destruction_events;
drop policy if exists "admins delete lol destruction events" on public.lol_destruction_events;
create policy "admins manage lol destruction events" on public.lol_destruction_events
for all to authenticated
using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'))
with check (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));

drop policy if exists "admins insert lol destruction matches" on public.lol_destruction_matches;
drop policy if exists "admins update lol destruction matches" on public.lol_destruction_matches;
drop policy if exists "admins delete lol destruction matches" on public.lol_destruction_matches;
create policy "admins manage lol destruction matches" on public.lol_destruction_matches
for all to authenticated
using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'))
with check (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));

drop policy if exists "admins insert lol destruction registrations" on public.lol_destruction_registrations;
drop policy if exists "admins update lol destruction registrations" on public.lol_destruction_registrations;
drop policy if exists "admins delete lol destruction registrations" on public.lol_destruction_registrations;
create policy "admins manage lol destruction registrations" on public.lol_destruction_registrations
for all to authenticated
using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'))
with check (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));

drop policy if exists "admins insert lol destruction team members" on public.lol_destruction_team_members;
drop policy if exists "admins update lol destruction team members" on public.lol_destruction_team_members;
drop policy if exists "admins delete lol destruction team members" on public.lol_destruction_team_members;
create policy "admins manage lol destruction team members" on public.lol_destruction_team_members
for all to authenticated
using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'))
with check (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));

drop policy if exists "admins insert lol destruction teams" on public.lol_destruction_teams;
drop policy if exists "admins update lol destruction teams" on public.lol_destruction_teams;
drop policy if exists "admins delete lol destruction teams" on public.lol_destruction_teams;
create policy "admins manage lol destruction teams" on public.lol_destruction_teams
for all to authenticated
using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'))
with check (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));

-- Restore original tournament policies.
drop policy if exists "members and admins view tournament podiums" on public.tournament_podiums;
drop policy if exists "admins insert tournament podiums" on public.tournament_podiums;
drop policy if exists "admins update tournament podiums" on public.tournament_podiums;
drop policy if exists "admins delete tournament podiums" on public.tournament_podiums;
create policy "admins manage tournament podiums" on public.tournament_podiums for all to authenticated using (is_room_admin(room_id)) with check (is_room_admin(room_id));
create policy "approved participants view tournament podiums" on public.tournament_podiums for select to authenticated using (has_room_part_access(room_id));

drop policy if exists "members and admins view tournament result participants" on public.tournament_result_participants;
drop policy if exists "admins insert tournament result participants" on public.tournament_result_participants;
drop policy if exists "admins update tournament result participants" on public.tournament_result_participants;
drop policy if exists "admins delete tournament result participants" on public.tournament_result_participants;
create policy "admins manage tournament result participants" on public.tournament_result_participants for all to authenticated using (is_room_admin(room_id)) with check (is_room_admin(room_id));
create policy "approved participants view tournament result participants" on public.tournament_result_participants for select to authenticated using (has_room_part_access(room_id));
```
