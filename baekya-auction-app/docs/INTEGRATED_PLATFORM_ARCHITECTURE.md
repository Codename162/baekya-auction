# 백야 통합 플랫폼 구조

## 목표
백야의 경매, 팀 배정, LoL 멸망전, 내전 매칭과 대회 운영을 하나의 웹 앱·로그인·운영 환경에서 제공한다.

## 공통 기반
- Repository: Codename162/baekya-auction
- App root: baekya-auction-app/
- Frontend: Vite + React
- Identity: Supabase Auth + Discord OAuth
- Shared member identity: auth.users.id / public.profiles.id
- Shared profile: public.profiles.game_profiles
- Production Supabase: azcjdwmkwrvhkdefznrr
- Production URL: https://baekya-auction.vercel.app

## 기능 영역
| 영역 | 화면 경로 | 핵심 데이터 |
|---|---|---|
| 통합 홈 | /dashboard | 방 진행 현황, 모듈 바로가기 |
| 선수 프로필 | /players | profiles, game_profiles, players |
| 선수 경매 | /auction | rooms, teams, players, bids, auction_history |
| 점수 팀배정 | /team-balance | rooms, teams, players |
| LoL 멸망전 | /destruction | lol_destruction_* |
| 내전 매칭 | /matchmaking | community_match_* |
| 대회 전적 | /results | tournament_results |
| 관전 이벤트 | /events | spectator_* |
| 계정 설정 | /account | profiles |
| 운영 관리 | /admin/* | 공통 운영 데이터와 권한 |

## 데이터 통합 원칙
1. Discord 사용자 ID를 모든 기능의 공통 사용자 식별자로 유지한다.
2. profiles.game_profiles를 공통 게임 프로필의 기준으로 삼는다.
3. 경매, 멸망전, 내전 매칭의 도메인별 테이블은 각 기능의 상태·검증·기록이 다르므로 그대로 유지한다.
4. 기능별 Riot 검증 결과, 내전 실력 평점, 경매 낙찰 기록은 서로 다른 의미이므로 단일 숫자나 테이블로 합치지 않는다.
5. 데이터 통합이 필요한 경우 신규 timestamp migration과 이관 검증을 추가하고 기존 applied migration을 수정하지 않는다.
6. 기존 운영 데이터와 경매 흐름을 보존한다.

## 검증 및 배포 정책
- PR 단위로 lint, unit tests, production build를 통과시킨다.
- Preview에서 로그인·모바일 레이아웃·권한·Realtime 흐름을 확인한다.
- 사용자 요청 전까지 Production 배포하지 않는다.
- Discord 공개 채널 자동 공지는 Vercel Hobby의 1분 Cron 제한 및 webhook 설정이 해결될 때까지 보류한다.

## 운영 DB 마이그레이션
운영 DB의 migration history는 Supabase에서 확인한다. 앱의 canonical migration 경로는 baekya-auction-app/supabase/migrations/이며, 저장소 루트의 supabase/migrations는 이전 변경 이력 보관 경로다. 이미 적용된 migration 파일은 삭제·이름 변경·수정하지 않는다.
