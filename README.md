# BAEKYA AUCTION

백야 게임 커뮤니티의 실시간 팀 경매 웹 앱입니다. 실제 앱은 baekya-auction-app/에 있으며 Vercel Root Directory도 이 경로를 사용합니다.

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
