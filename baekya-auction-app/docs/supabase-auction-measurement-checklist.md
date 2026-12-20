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
