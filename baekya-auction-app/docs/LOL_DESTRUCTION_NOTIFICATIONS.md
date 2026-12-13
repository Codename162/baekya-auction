# 멸망전 자동 알림 설정

## 사이트 내부 알림
알림은 로그인한 본인 계정에만 표시됩니다. DB 트리거가 상태 변경을 감지해 생성하며, dedupe key로 중복을 방지합니다.

자동 알림:
- 참가 신청 접수, 승인, 반려 (관리자에게 신규 신청 도착 알림 포함)
- 파티 가입 요청, 승인, 거절
- AI 팀 배정, 출석 확인, 노쇼 처리
- 모집 마감, 대회 시작, 대회 종료
- 경기 일정 등록·변경, 경기 시작, 결과 확인 요청·이의·확정
- 체크인 15분 전·시작 시점, 경기 30분 전·5분 전

## Discord 공개 채널 알림
공개 채널에는 개인 정보나 참가자별 승인·출석 상태를 전송하지 않습니다. 다음 공용 정보만 발송합니다.
- 참가 모집 마감 / 대회 시작 / 대회 종료
- 경기 일정 등록·변경 / 경기 시작 / 경기 결과 확정

DB 트리거가 Discord outbox에 이벤트를 적재합니다. 전송 worker는 서버 전용 API이며 CRON_SECRET 인증을 요구합니다. Vercel Hobby 요금제는 1분 주기 Cron을 지원하지 않으므로, Pro Cron 또는 별도 신뢰 가능한 스케줄러를 구성하기 전까지 자동 발송은 보류됩니다. 전송 실패는 지수형 대기 시간으로 재시도하며, 8회 실패하면 failed 상태로 보관합니다. Discord 멘션은 기본 차단됩니다.

### Vercel 환경변수 (Production)
Vercel 프로젝트 Settings → Environment Variables에 다음 값을 등록하세요.

- `CRON_SECRET`: Vercel Cron 요청 인증용 긴 무작위 문자열
- `SUPABASE_SERVICE_ROLE_KEY`: 운영 Supabase 프로젝트의 service_role 비밀 키
- `DISCORD_EVENT_WEBHOOK_URL`: 멸망전 공지 전용 Discord 채널 Webhook URL

기존 `VITE_SUPABASE_URL`은 Supabase URL로 재사용합니다. `SUPABASE_SERVICE_ROLE_KEY`와 webhook URL은 반드시 Sensitive/Encrypted로 저장하고 브라우저에 노출되는 `VITE_` 접두사를 붙이지 마세요. `DISCORD_TEAM_WEBHOOK_URL`은 기존 내전 팀 결과 채널용이므로 별도로 유지합니다.

Worker endpoint는 `Authorization: Bearer $CRON_SECRET` 요청만 처리합니다. 필요한 환경변수를 등록하고 지원되는 스케줄러를 구성한 뒤 Production 재배포해야 자동 발송이 시작됩니다. 환경변수가 누락된 상태에서는 발송하지 않고 503을 반환합니다.

## 수동 관리자 공지
기존 `/api/discord-notify` 엔드포인트는 관리자가 직접 보내는 공지용으로 유지합니다. 자동 이벤트 전송과 별개입니다.
