# 경매 안정화 PART 3 구현 매트릭스

운영 DB에는 SQL을 실행하지 않았다. 아래 검증은 CI/정적 검토/읽기 전용 운영 조회를 구분한다.

| 항목 | 문제 | 변경 내용 / 코드·SQL | 롤백 | 검증 상태 |
|---|---|---|---|---|
| A | Realtime 이벤트마다 전체 재조회 | `src/realtimeMerge.js`, `src/realtimeMerge.test.js`, `src/main.jsx`에서 teams/players/bids/history payload 증분 병합. 전체 재조회는 초기/복귀/재연결/정합성 확인에 제한 | PR revert로 기존 loadAll 기반 갱신 복구 | Node 테스트 + CI. 두 브라우저 실시간 동작은 staging 수동 확인 필요 |
| B | 수동 낙찰 후 다음 선수가 시작되지 않음 | `20261221000500_advance_after_manual_award.sql`에서 수동 낙찰 후 `start_next_auction_player` 호출 | 기존 `award_current_player(uuid)` 정의로 복구 | CI SQL lint 아님. 로컬 DB에서 수동 낙찰 후 다음 선수/재경매 확인 필요 |
| C | 입찰/자동/수동 낙찰의 예산 검증 중복 | `20261221000700_unify_auction_capacity_validation.sql`의 `auction_team_capacity_error`를 세 경로에서 공통 사용 | 기존 세 함수 정의 복구 후 helper 제거 | \`scripts/sql/test-auction-capacity-validation.sql\`의 경계값 assertion 추가. 동시 입찰 로컬 테스트 필요 |
| D | 등급/시작가/GOD 기본 점수가 흩어짐 | 프론트 catalog `src/auctionGrades.js`; TeamBalance GOD=120을 유지. 운영 DB에서 `players_skill_score_check`가 0~100인 것을 확인해 `20261221000800_allow_god_team_balance_score.sql`로 0~150 허용, TeamBalance RPC/UI도 0~150 | 21000800의 check constraint를 0~100으로 복구하기 전 GOD 점수 100 초과 행이 없는지 확인. 프론트 변경 revert | 단위 테스트 + CI. 운영 적용 후 GOD=120/150 저장 및 151 거부 테스트 필요. SQL/RPC 전역 grade catalog는 아직 미완료 |
| E | 30개 안팎 테이블 상시 구독 | `SECTION_TABLES`로 activeSection별 구독. 경매는 현재 방의 rooms/teams/players/bids/history. 접근 요청은 관리자/접근 화면에서만 방 필터 | PR revert | CI + 화면별 구독 수/Realtime 채널 검증 필요 |
| F | 초기 로딩 다중 조회 | `20261221000200_auction_load_scaling.sql`의 `get_auction_room_snapshot(uuid)` | RPC 제거 또는 이전 REST 경로로 revert | CI build. 로컬 DB에서 권한/필드/요청 1회 확인 필요 |
| G | 전체 players select * 조회 | overview RPC는 운영 현황에 필요한 필드만 반환하고 game_profiles 전체를 가져오지 않음 | RPC 제거 후 이전 조회 복구 | 로컬 권한별 데이터 범위 확인 필요 |
| H | RLS 과도한 조회 권한 가능성 | 운영 `pg_policies` 읽기 전용 확인: teams/players/bids/history는 `has_room_part_access(room_id)`; profiles SELECT는 `USING(true)`; rooms SELECT도 `USING(true)`. 수정 설계 문서화 | DB 정책 변경 없음 | 읽기 전용 정책 조회 완료. RLS 수정은 별도 PR |
| I | Riot ID 공개 범위 | `profiles.game_profiles`와 `players.game_profiles` 컬럼 존재 확인. profiles 전체 SELECT 정책 위험과 column-level grant/전용 RPC 설계 문서화 | DB 변경 없음 | 실제 컬럼 권한/RLS 변경 전까지 보안 이슈 남음 |
| J | TeamBalance가 skill_score 직접 UPDATE | `20261221000600_team_balance_score_rpc.sql`의 admin 검증 RPC로 변경 | 프론트 이전 direct update + RPC 제거. 단 RLS가 허용하는지 먼저 확인 | CI. 로컬 관리자/비관리자/다른 방 ID 거부 테스트 필요 |
| K | Discord API 입력/멘션/레이트리밋 | 3개 endpoint 감사. mention 차단/길이 제한/인증 기준 확인. interactive endpoint에 영속 rate limiter는 미추가 | 변경 없음 | 코드 검토. persistent DB/Redis rate limit은 후속 |
| L | 방별 경매 시간 설정 UI/이력 | 변경 없음 | 해당 없음 | 후속 |
| M | 100P 가격 형성 | 100P/5인/1P 보존 규칙 시뮬레이션을 측정 문서에 추가. 가격/상한/입찰 폭 변경 없음 | 변경 없음 | 산술 시나리오 문서화. 실제 분포 데이터로 재검증 필요 |
| N | 재경매 정책 옵션 | 변경 없음 | 해당 없음 | 후속 |
| O | 동시 입찰/마감 직전/되돌리기 SQL 자동 테스트 | capacity helper 경계값 SQL assertion 추가, 수동 smoke matrix와 read-only load script 추가. 동시 입찰/마감 직전/되돌리기 fixture 자동 테스트는 미추가 | 해당 없음 | 로컬 DB 자동 테스트 후속 |
| P | 운영 센터 cron/등급/시작가 진단 | 변경 없음 | 해당 없음 | 후속 |
| Q | main.jsx 도메인별 분리 | 변경 없음. 안정화 변경과 구조 리팩터를 같은 PR에 섞지 않음 | 해당 없음 | 별도 리팩터 PR 권장 |
| R | 처리 history ID Set 무한 증가 | `src/main.jsx` Set 크기를 500개로 제한 | PR revert | CI. 장시간 방 세션에서 메모리 관찰 필요 |

## 공통 수동 검증

- [ ] 관리자 + 팀장 계정 2개 이상으로 같은 방 접속 후 deadline tick 동기화
- [ ] 탭 30초 백그라운드 후 복귀 시 최신 입찰/남은 시간 동기화
- [ ] 입찰 없이 50초 유찰 후 다음 선수 진행
- [ ] 입찰 후 35초 자동 낙찰 후 다음 선수 진행
- [ ] 수동 낙찰 후 다음 선수 진행
- [ ] pause/resume 남은 시간 유지
- [ ] 대기 선수 소진 후 유찰자 재경매
- [ ] 마감 시점 다중 계정 동시 접속 중 입찰/진행 지연 확인
- [ ] TeamBalance GOD=120 저장, score=150 저장, score=151 거부
- [ ] 관리자 외 TeamBalance RPC 호출 및 다른 방 player_id 포함 요청 거부

## 부하 측정 제한

현재 Node 스크립트는 최대 50개 Realtime 연결과 읽기 요청만 측정한다. bid write contention, 고유 계정 권한, Realtime event fan-out은 staging 환경에서 별도 검증해야 한다.
