import test from 'node:test';
import assert from 'node:assert/strict';
import { buildOperationsChecks } from './operationsChecks.js';

test('reports missing teams and captains before event starts', () => {
  const checks = buildOperationsChecks({ room: { id: 'r1', status: 'setup', team_size: 5 }, rooms: [{ id: 'r1' }], teams: [{ id: 't1', name: '1팀' }], players: [], history: [], profiles: [] });
  assert.equal(checks.find((item) => item.id === 'teams').level, 'error');
  assert.equal(checks.find((item) => item.id === 'captains').level, 'warn');
});

test('detects overfilled roster and duplicate linked Discord accounts', () => {
  const checks = buildOperationsChecks({
    room: { id: 'r1', status: 'setup', team_size: 2 }, rooms: [{ id: 'r1' }],
    teams: [{ id: 't1', name: '1팀', captain_user_id: 'u1' }],
    players: [
      { id: 'p1', name: '가', team_id: 't1', discord_user_id: 'u2' },
      { id: 'p2', name: '나', team_id: 't1', discord_user_id: 'u2' },
      { id: 'p3', name: '다', team_id: 't1', discord_user_id: 'u3' }
    ], history: [], profiles: []
  });
  assert.equal(checks.find((item) => item.id === 'roster').level, 'error');
  assert.equal(checks.find((item) => item.id === 'duplicates').level, 'warn');
});

test('detects sold players without a team and missing active auction player', () => {
  const checks = buildOperationsChecks({
    room: { id: 'r1', status: 'running', current_player_id: 'missing', team_size: 5 },
    rooms: [{ id: 'r1' }], teams: [{ id: 't1', name: '1팀', captain_user_id: 'u1' }],
    players: [{ id: 'p1', name: '미배정', status: 'sold', is_captain: false }], history: [], profiles: [{ id: 'u1' }]
  });
  assert.equal(checks.find((item) => item.id === 'unassigned').level, 'error');
  assert.equal(checks.find((item) => item.id === 'auction').level, 'error');
});

test('flags duplicate captains, invalid team links, and negative budgets', () => {
  const checks = buildOperationsChecks({
    room: { id: 'r1', status: 'setup', team_size: 5 },
    rooms: [{ id: 'r1' }],
    teams: [
      { id: 't1', name: '1팀', captain_user_id: 'u1', budget: 30 },
      { id: 't2', name: '2팀', captain_user_id: 'u1', budget: -1 }
    ],
    players: [{ id: 'p1', name: '잘못된 소속', status: 'available', team_id: 'missing-team' }],
    history: [], profiles: []
  });
  assert.equal(checks.find((item) => item.id === 'captain-duplicates').level, 'error');
  assert.equal(checks.find((item) => item.id === 'team-links').level, 'error');
  assert.equal(checks.find((item) => item.id === 'budget').level, 'error');
});

test('treats a running auction without a valid auctioning player as an error', () => {
  const checks = buildOperationsChecks({
    room: { id: 'r1', status: 'running', current_player_id: 'p1', team_size: 5 },
    rooms: [{ id: 'r1' }],
    teams: [{ id: 't1', name: '1팀', captain_user_id: 'u1' }, { id: 't2', name: '2팀', captain_user_id: 'u2' }],
    players: [{ id: 'p1', name: '대기 선수', status: 'available' }],
    history: [], profiles: [{ id: 'u1' }]
  });
  assert.equal(checks.find((item) => item.id === 'auction').level, 'error');
});


test('ignores withdrawn players when checking stale team links and roster limits', () => {
  const checks = buildOperationsChecks({
    room: { id: 'r1', status: 'setup', team_size: 1 },
    rooms: [{ id: 'r1' }],
    teams: [{ id: 't1', name: '1팀', captain_user_id: 'u1', budget: 20 }],
    players: [
      { id: 'p1', name: '참가 제외 선수', status: 'withdrawn', team_id: 'deleted-team', captain_team_id: 'missing-team' },
      { id: 'p2', name: '정상 선수', status: 'available', team_id: 't1' }
    ],
    history: [],
    profiles: [{ id: 'u1' }]
  });

  assert.equal(checks.find((item) => item.id === 'team-links').level, 'ok');
  assert.equal(checks.find((item) => item.id === 'roster').level, 'ok');
});


test('reports missing or failing auction worker cron and unresolved worker failures', () => {
  const base = {
    room: { id: 'r1', room_type: 'auction', status: 'running', current_player_id: 'p1', team_size: 5, first_bid_seconds: 50, rebid_seconds: 35, auction_round: 2 },
    rooms: [{ id: 'r1' }],
    teams: [{ id: 't1', name: '1팀', captain_user_id: 'u1' }, { id: 't2', name: '2팀', captain_user_id: 'u2' }],
    players: [{ id: 'p1', name: '경매중', status: 'auctioning', start_price: 8 }],
    history: [],
    profiles: []
  };
  const checks = buildOperationsChecks({
    ...base,
    workerHealth: {
      cron_jobs: [{ active: true, last_status: 'failed' }],
      recent_failures: [{ error_message: 'test worker failure' }]
    }
  });
  assert.equal(checks.find((item) => item.id === 'auction-cron').level, 'error');
  assert.equal(checks.find((item) => item.id === 'auction-worker-failures').level, 'error');
  assert.equal(checks.find((item) => item.id === 'auction-timers').level, 'ok');
});

test('warns when auction worker health is unavailable and flags missing starting prices', () => {
  const checks = buildOperationsChecks({
    room: { id: 'r1', room_type: 'auction', status: 'setup', team_size: 5, first_bid_seconds: 50, rebid_seconds: 35 },
    rooms: [{ id: 'r1' }],
    teams: [{ id: 't1', name: '1팀', captain_user_id: 'u1' }, { id: 't2', name: '2팀', captain_user_id: 'u2' }],
    players: [{ id: 'p1', name: '가격 누락', status: 'available', start_price: null }],
    history: [],
    profiles: [],
    workerHealth: { cron_jobs: [], recent_failures: [] }
  });
  assert.equal(checks.find((item) => item.id === 'auction-cron').level, 'error');
  assert.equal(checks.find((item) => item.id === 'auction-start-prices').level, 'error');
});


test('flags missing auction grades without treating a matching game profile as missing', () => {
  const checks = buildOperationsChecks({
    room: { id: 'r1', room_type: 'auction', game: '리그 오브 레전드', status: 'setup', team_size: 5, first_bid_seconds: 50, rebid_seconds: 35 },
    rooms: [{ id: 'r1' }],
    teams: [{ id: 't1', name: '1팀', captain_user_id: 'u1' }, { id: 't2', name: '2팀', captain_user_id: 'u2' }],
    players: [
      { id: 'p1', name: '등급 누락', status: 'available', start_price: 1, game_profiles: [] },
      { id: 'p2', name: '등급 있음', status: 'available', start_price: 1, game_profiles: [{ game: '리그 오브 레전드', grade: 'S' }] }
    ],
    history: [],
    profiles: [],
    workerHealth: { cron_jobs: [{ active: true, last_status: 'succeeded' }], recent_failures: [] }
  });
  assert.equal(checks.find((item) => item.id === 'auction-grades').level, 'warn');
  assert.match(checks.find((item) => item.id === 'auction-grades').detail, /1명/);
});
