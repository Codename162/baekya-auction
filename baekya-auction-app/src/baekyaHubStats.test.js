import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDestructionStandings, buildPersonalActivity, buildTeamBalance, buildUpcomingSchedule } from './baekyaHubStats.js';

test('personal activity aggregates approved match results, tournament outcomes, MVP and auction wins', () => {
  const stats = buildPersonalActivity({
    userId: 'u1',
    members: [{ user_id: 'u1', match_room_id: 'r1', status: 'approved', team_number: 1 }],
    roundResults: [{ id: '1', match_room_id: 'r1', round_number: 1, round_label: '1회차', team_a_number: 1, team_b_number: 2, winner_team_number: 1 }],
    tournamentParticipants: [{ id: 'p1', user_id: 'u1', outcome: 'loss', team_name: '2팀', created_at: '2026-01-01' }],
    tournamentResults: [{ id: 't1', mvp_user_id: 'u1', tournament_name: '결승', created_at: '2026-01-02' }],
    auctionHistory: [{ id: 1, team_name: '달빛', price: 20, created_at: '2026-01-03' }]
  });
  assert.equal(stats.games, 2);
  assert.equal(stats.wins, 1);
  assert.equal(stats.losses, 1);
  assert.equal(stats.winRate, 50);
  assert.equal(stats.mvpCount, 1);
  assert.equal(stats.auctionCount, 1);
  assert.equal(stats.activity.length, 4);
});

test('destruction standings award three points to the confirmed winner', () => {
  const [event] = buildDestructionStandings(
    [{ id: 'e1', title: '시즌 1' }],
    [{ id: 'a', event_id: 'e1', name: '달팀' }, { id: 'b', event_id: 'e1', name: '별팀' }],
    [{ id: 'm1', event_id: 'e1', team_a_id: 'a', team_b_id: 'b', winner_team_id: 'a', status: 'finished' }]
  );
  assert.equal(event.standings[0].name, '달팀');
  assert.equal(event.standings[0].points, 3);
  assert.equal(event.standings[1].losses, 1);
});

test('team balance compares team average in-house ratings', () => {
  const [room] = buildTeamBalance(
    [{ id: 'r1', title: '내전', game: '리그 오브 레전드', status: 'started' }],
    [
      { match_room_id: 'r1', user_id: 'u1', status: 'approved', team_number: 1 },
      { match_room_id: 'r1', user_id: 'u2', status: 'approved', team_number: 2 }
    ],
    [
      { user_id: 'u1', game: '리그 오브 레전드', inhouse_rating: 120 },
      { user_id: 'u2', game: '리그 오브 레전드', inhouse_rating: 110 }
    ]
  );
  assert.equal(room.ratingGap, 10);
  assert.equal(room.teams[0].averageRating, 120);
});

test('upcoming schedule combines matchmaking and destruction check-in reminders', () => {
  const schedule = buildUpcomingSchedule({
    now: Date.parse('2026-12-01T00:00:00Z'),
    matchRooms: [{ id: 'r1', title: '롤 내전', status: 'recruiting', scheduled_at: '2026-12-02T00:00:00Z', game: '리그 오브 레전드' }],
    destructionEvents: [{ id: 'e1', title: '멸망전', status: 'recruiting', check_in_opens_at: '2026-12-03T00:00:00Z' }],
    destructionMatches: []
  });
  assert.equal(schedule.length, 2);
});
