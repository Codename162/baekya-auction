# BAEKYA AUCTION

백야 게임 커뮤니티를 위한 실시간 팀 경매 웹 애플리케이션입니다.

## 구성

- Frontend: Vite + React
- Database / Auth / Realtime: Supabase
- Login: Discord OAuth through Supabase Auth
- Hosting: Vercel
- Notifications: Vercel Functions + Discord Webhooks

실제 서비스 코드는 baekya-auction-app/에 있습니다. Vercel 프로젝트의 Root Directory는 baekya-auction-app이어야 합니다.

## 로컬 개발

Node.js 22 이상을 권장합니다.

    cd baekya-auction-app
    cp .env.example .env
    npm ci
    npm run dev

.env에는 Supabase URL, 브라우저용 anon/publishable key, 기본 방 UUID만 입력합니다. service_role 키나 Discord webhook URL은 VITE_ 접두사를 붙여 브라우저에 노출하지 마세요.

## 품질 검사

    npm run lint
    npm run format:check
    npm test
    npm run build

## 핵심 기능

- Discord OAuth 로그인 및 사용자 프로필
- 게임별 선수 프로필과 등급 관리
- 방별 참가 신청 및 관리자 승인
- 게임별 등급을 반영한 경매 시작가
- 팀장 입찰, 낙찰, 예산 관리 및 경매 되돌리기
- 실시간 방/참가자 상태 갱신
- 랜덤 선수 진행 및 자동 경매 처리
- 관리자 운영 도구와 기록 조회
- Discord 알림 및 팀 결과 전송

## 데이터베이스 마이그레이션 주의사항

기존 운영 이력을 보존하기 위해 저장소에는 기존 supabase/migrations/와 baekya-auction-app/supabase/m���q�^