# Supabase 경매 안정화 측정 체크리스트

운영 DB에 SQL을 적용하거나 부하를 주기 전에, 같은 시간대·같은 접속자 수로 기준선을 기록한다. 대시보드 숫자는 실제 화면에서 확인해 기록하며 추정값으로 채우지 않는다.

## 1. Reports — 기준선과 변경 후 비교

- [ ] 기간을 테스트 시작 전후 동일하게 설정한다.
- [ ] Database: CPU 사용률(평균/피크), DB 연결 수(평균/피크), active/idle 연결을 기록한다.
- [ ] API: 초당 요청 수, 전체 요청 수, p50/p95 응답 시간, 4xx/5xx 비율을 기록한다.
- [ ] Realtime: 동시 연결 수(평균/피크), 초당 메시지 수, 메시지 총량, 채널 join/leave를 기록한다.
- [ ] 테스트 시작/종료 시각과 VU 수(30명/50명)를 기록한다.
- [ ] 변경 후 같은 조건으로 반복해 비교한다.

## 2. Logs — 오류 확인

Logs Explorer에서 동일한 테스트 구간을 선택한다.

- [ ] API/PostgREST의 HTTP 429, 500, 502, 503 응답과 timeout을 확인한다.
- [ ] Postgres의 ERROR, deadlock detected, lock timeout, statement timeout을 확인한다.
- [ ] Realtime의 channel join 실패, timeout, disconnect, authorization/RLS 오류를 확인한다.
- [ ] 각 오류의 timestamp, request/trace ID, endpoint/table, SQLSTATE를 기록한다.
- [ ] 로그 샘플 수가 전체 요청을 대표하는지 확인한다. 특정 로그 종류에 오류가 없다는 이유로 전체 API 오류가 없다고 결론 내리지 않는다.

## 3. pg_stat_statements — 상위 쿼리

SQL Editor에서 읽기 전용으로 실행한다. 확장 미설치 또는 권한 오류가 나면 결과를 그대로 기록한다.

```sql
SELECT
  calls,
  round(total_exec_time::numeric, 1) AS total_ms,
  round(mean_exec_time::numeric, 2) AS mean_ms,
  rows,
  left(query, 500) AS query
FROM pg_stat_statements
ORDER BY total_exec_time DESC
LIMIT 20;
```

- [ ] 테스트 직전/직후 같은 기간의 calls, total_exec_time, mean_exec_time을 비교한다.
- [ ] 호출 횟수가 많고 누적 시간이 큰 쿼리부터 확인한다.
- [ ] 통계가 누적값인지, reset 시각이 언제인지 함께 기록한다.

## 4. Realtime 요금제 한도

- [ ] Project Settings / Usage / Realtime에서 현재 플랜과 프로젝트별 한도를 확인한다.
- [ ] 동시 Realtime 연결 한도, 초당 메시지 처리량, 채널 join rate, 월간 메시지 한도를 기록한다.
- [ ] 사용량이 한도의 몇 %인지 테스트 전후 기록한다.
- [ ] 조직 플랜의 일반 한도와 프로젝트의 별도 제한을 혼동하지 않는다.

## 5. pg_cron 워커 등록 여부

SQL Editor에서 실행한다.

```sql
select jobname, schedule, active
from cron.job
order by jobname;
```

경매 워커 확인:

```sql
select jobid, jobname, schedule, active, command
from cron.job
where jobname = 'baekya-auction-timeout-worker';
```

최근 실행 이력(권한/보존 기간에 따라 조회가 제한될 수 있음):

```sql
select jobid, status, start_time, end_time, return_message
from cron.job_run_details
where jobid = (
  select jobid from cron.job
  where jobname = 'baekya-auction-timeout-worker'
  order by jobid desc
  limit 1
)
order by start_time desc
limit 30;
```

- [ ] job이 정확히 한 개 등록되어 있는지 확인한다.
- [ ] active=true인지 확인한다.
- [ ] schedule이 의도한 주기인지 확인한다.
- [ ] 최근 실행이 성공하고 반복 오류/장시간 실행이 없는지 확인한다.

## 6. Migration history — 중복 버전 확인

```sql
select version, name
from supabase_migrations.schema_migrations
where version in ('20261220000100', '20261220000200', '20261220000300')
order by version, name;
```

동일 version 파일이 둘 이상인 경우 어떤 파일이 운영 DB에 반영되었는지 확인하기 전에는 `supabase db push`를 실행하지 않는다. 운영 적용된 migration 파일은 수정·이름 변경·재실행하지 않는다.

## 7. 입찰 1건당 요청 수 비교

| 구간 | 이전 코드 기준 | 변경 코드 기준 |
|---|---:|---:|
| Realtime 이벤트 1건 / 브라우저 1개 | 최대 약 8개 DB 조회 | 상태 payload 병합 시 0개 전체 조회 |
| Realtime 이벤트 1건 / 브라우저 50개 | 최대 약 400개 DB 조회 | 상태 payload 병합 시 0개 전체 조회 |
| 초기 진입/재동기화 | 여러 REST 조회 | snapshot RPC 1회(신규 RPC migration 적용 후) |
| 경매 중 방 상태 안전 확인 | 기존 전체 재조회에 의존 | 방 1행 조회를 8초 주기로 수행 |
| 서버 시각 동기화 | 30초마다 4회 RPC/브라우저 | 현재 코드 기준 30초마다 4회 RPC/브라우저 |

요청 수는 코드 경로의 예상치이며 측정값이 아니다. 예를 들어 50개 브라우저에서 8초 간격의 방 상태 조회는 평균 약 6.25 req/s이고, 30초마다 4회인 시간 동기화는 평균 약 6.67 RPC/s를 추가한다. 동기화 타이머가 겹치면 순간 피크는 더 높을 수 있다.

## 8. 테스트 중지 조건

- [ ] CPU/DB 연결이 프로젝트 한도에 근접하거나 계속 상승하면 중지한다.
- [ ] 429/5xx/timeout이 반복되면 VU를 늘리지 말고 원인을 먼저 조사한다.
- [ ] 운영 프로젝트에서 부하 테스트·입찰 자동화·테스트 쓰기를 하지 않는다.


## 9. 현재 확인한 운영 RLS 상태 (읽기 전용 조회)

2026-12-21 확인한 `pg_policies` 결과 기준:

| 테이블 | SELECT 정책 | 판정 |
|---|---|---|
| `profiles` | `profiles readable by authenticated`, `USING (true)` | 모든 로그인 사용자가 전체 profiles 행을 읽을 수 있음 |
| `rooms` | `authenticated users can view room listings`, `USING (true)` | 로그인 사용자가 방 목록/행을 읽을 수 있음 |
| `teams` | `has_room_part_access(room_id)` | 승인된 방 참가자만 읽음 |
| `players` | `has_room_part_access(room_id)` | 승인된 방 참가자만 읽음 |
| `bids` | `has_room_part_access(room_id)` | 승인된 방 참가자만 읽음 |
| `auction_history` | `has_room_part_access(room_id)` | 승인된 방 참가자만 읽음 |

운영 스키마에서 `profiles.game_profiles jsonb`와 `players.game_profiles jsonb`가 모두 확인됐다. 따라서 `profiles` 전체 SELECT 정책은 Riot ID가 포함될 수 있는 `profiles.game_profiles`를 모든 authenticated 사용자에게 노출할 수 있는 실제 위험이다. 이는 단순히 방 참가자 RLS만으로 막히지 않는다.

### 권장 수정 설계 (별도 보안 검토 후 적용)

1. `profiles`의 테이블 전체 SELECT 권한을 회수하고, 닉네임/아바타/역할 등 UI에 필요한 안전한 컬럼만 column-level GRANT 한다.
2. `profiles` SELECT RLS는 본인 행 + 같은 승인 방의 멤버/팀장/관리자에게 필요한 공개 프로필 행으로 제한한다.
3. `game_profiles`는 직접 SELECT 권한에서 제외한다. 방 단위 조회가 필요한 Riot ID는 `auth.uid()`와 `has_room_part_access(p_room_id)`를 검증하는 전용 RPC로만 필요한 게임/컬럼을 반환한다.
4. RPC는 `SECURITY DEFINER`를 최소화하고, 불가피하면 고정 `search_path`, 명시적 auth/room 권한 검사, PUBLIC/anon EXECUTE 회수를 적용한다.
5. `rooms`는 방 탐색 화면에서 필요한 공개 메타데이터만 별도 view/RPC로 제공하고, 현재 `USING(true)` 정책을 유지해야 하는지 확인한다.
6. 프론트의 `profiles.select('*')` 사용처를 명시 컬럼으로 바꾼 뒤 권한을 축소한다. Postgres view는 기본적으로 RLS를 우회할 수 있으므로 PG15+에서는 `security_invoker = true`를 명시한다.

이 PR에서는 운영 RLS를 변경하지 않았다. profiles 컬럼 권한 축소는 기존 UI/Discord OAuth/관리자 프로필 편집 경로를 함께 수정하고, 두 계정 이상의 권한 테스트 후 별도 마이그레이션으로 적용해야 한다.


## 10. Discord API endpoint audit

- `api/discord-event-notifications.js`: GET only; requires exact `Bearer CRON_SECRET`; processes a claimed outbox batch capped at 10; title/content are stripped of control characters and length-limited; `allowed_mentions.parse=[]`; Discord `retry-after` and exponential retry delay are honored. This is a scheduled worker, not a user-facing arbitrary-message endpoint. Its effective send rate depends on cron cadence and outbox claim behavior.
- `api/discord-team-results.js`: POST only; validates allowed Vercel origin, validates Supabase JWT, checks `profiles.role='admin'`, bounds team count/team size and text lengths, and blocks Discord mentions with `allowed_mentions.parse=[]`. No persistent per-user/IP rate limiter was found in this endpoint.
- `api/discord-notify.js`: POST only; validates JWT and admin role, bounds title/content lengths, and blocks mentions. No persistent rate limiter was found.

### Follow-up recommendation

Use a persistent rate-limit primitive shared across Vercel instances (DB RPC/table or managed Redis), keyed by authenticated user and action, with a small burst allowance and clear 429 + Retry-After response. Do not use a process-local Map as the only control because serverless instances are ephemeral and horizontally scaled. Keep the CRON_SECRET worker separate from the interactive user rate limit. No rate-limit schema or production endpoint behavior was changed in this PR.


## 11. 100P 경매 예산 시뮬레이션 (규칙 변경 없음)

현재 시작가: GOD 10P / S 8P / A 6P / B 4P / C 3P / D 1P. 입찰 상승 폭은 1~5P이며, 남은 팀원 자리마다 최소 1P를 남긴다.

팀 정원이 5명이고 시작 예산이 100P일 때:
- 첫 번째 선수를 낙찰한 직후 최소 4P를 남겨야 하므로 첫 낙찰의 이론상 상한은 96P다.
- 첫 선수를 30P에 낙찰하면, 남은 4명을 위한 예산은 70P이고 이 중 4P는 최소 예비비이므로 남은 4명에게 추가로 쓸 수 있는 금액은 최대 66P다.
- 첫 선수를 40P에 낙찰하면 남은 4명에게 추가로 쓸 수 있는 금액은 최대 56P다.
- 첫 선수를 50P에 낙찰하면 남은 4명에게 추가로 쓸 수 있는 금액은 최대 46P다.
- 시작가 합계 예시(GOD+S+A+B+C)는 31P다. 모든 선수를 시작가에 낙찰하면 69P가 남지만, 실제 입찰가는 경쟁에 따라 크게 달라진다.

| 첫 선수 낙찰가 | 남은 4명에 쓸 수 있는 최대 금액(1P씩 보존 후) |
|---:|---:|
| 20P | 76P |
| 30P | 66P |
| 40P | 56P |
| 50P | 46P |
| 60P | 36P |
| 70P | 26P |
| 80P | 16P |
| 90P | 6P |

**검토 제안:** 현재 규칙은 한 명에게 90P까지 몰아줄 수 있어 초반 고가 낙찰이 발생하면 후속 팀 구성이 경직될 수 있다. 실제 선수 등급 분포, 팀 정원, 평균 입찰가 데이터를 받은 뒤 첫 선수/전체 선수의 소프트 상한(예: 35~45P 범위)이나 등급별 시작가를 검토할 수 있다. 이 PR에서는 가격 상한·시작가·입찰 폭을 변경하지 않는다.


## 12. TeamBalance GOD 기본 점수와 DB 제약 불일치

읽기 전용 운영 조회에서 `players_skill_score_check`가 `skill_score >= 0 AND skill_score <= 100`인 것을 확인했다. 그런데 프론트의 기존 TeamBalance 기본 점수는 GOD=120이었다. 이 상태에서는 GOD 기본값을 저장할 때 DB check constraint 위반이 발생할 수 있다.

이 PR은 GOD=120을 유지하고 입력 범위를 0~150으로 통일한다.
- Frontend: `TEAM_BALANCE_SCORE_MAX = 150`
- RPC: `update_auction_player_skill_scores`에서 0~150 검증
- 신규 migration: `20261221000800_allow_god_team_balance_score.sql`에서 기존 check constraint를 0~150으로 교체

검증: GOD=120 저장 성공, 150 저장 성공, 151/음수/소수/중복 player_id/다른 방 player_id는 거부되어야 한다. 롤백은 이전 check constraint 0~100으로 복구하고, 그 전에 GOD 선수의 skill_score가 100을 초과한 값이 없는지 확인한다.
