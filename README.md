# BAEKYA HUB

백야 게임 커뮤니티의 통합 게임 운영 웹 앱입니다. 단일 Discord 로그인과 Supabase 프로젝트를 기반으로 선수 프로필, 선수 경매, 점수 팀배정, LoL 멸망전, 내전 매칭, 대회 전적 및 관전 이벤트를 제공합니다. 실제 앱은 baekya-auction-app/에 있으며 Vercel Root Directory도 이 경로를 사용합니다.

## 통합 기능 구성
- 공통 계정: Discord OAuth / Supabase Auth
- 공통 선수 정보: profiles 및 게임별 프로필
- 선수 경매: 방별 예산·팀장·입찰·낙찰·유찰 재경매
- 팀 배정: 점수 기반 팀 자동 배정
- LoL 멸망전: Riot 연동·시즌 랭크/판수 검증·포지션별 AI 팀 편성·대진/결과·체크인
- 내전 매칭: 멤버 모집·승인·게임별 팀 편성·리플레이/전적
- 운영: 통합 홈·공지·관전 이벤트·운영 점검·개인 알림

기능별 데이터 테이블은 기존 데이터와 업무 규칙을 보호하기 위해 도메인별로 유지하며, 공통 Discord 사용자 ID와 선수 프로필을 연결 기준으로 사용합니다. 기능별 테이블을 무리하게 하나로 합쳐 기존 기록을 위험에 빠뜨리지 않습니다.

## 기술 구성
- Frontend: Vite + React
- Database, Auth, Realtime: Supabase
- Login: Discord OAuth via Supabase Auth
- Hosting and API: Vercel

## 개발
Node.js 22 이상을 권장합니다. baekya-auction-app/에서 .env.example을 .env로 복사하고 Supabase URL, anon/publishable key, 기본 방 UUID를 설정한 뒤 npm install, npm run dev를 실행하세요.

## 검사
npm run lint, npm run format, npm test, npm run build를 사용할 수 있습니다.

## 보안 및 DB 주의사항
브라우저에는 Supabase anon/publishable key만 사용하세요. service_role, Discord bot token, webhook URL은 서버 환경변수로만 관리합니다. 기존 DB 마이그레이션은 supabase/migrations/와 baekya-auction-app/supabase/migrations/에 나뉘어 보관되어 있습니다. 운영 DB에 적용된 파일은 삭제·이름 변경·재실행하지 말고, 새 DB 변경은 신규 마이그레이션으로 추가하세요.
