import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatDateTimeLocal,
  getHeadToHead,
  getNextRoundNumber,
  getTeamStandings,
} from './matchResultsStats.js';

const results = [
  { round_number: 1, played_at: '2026-12-01T10:00:00Z', team_a_number: 1, team_b_number: 2, winner_team_number: 1 },
  { round_number: 2, played_at: '2026-12-01T11:00:00Z', team_a_number: 1, team_b_number: 2, winner_team_number: 1 },
  { round_number: 3, played_at: '2026-12-01T12:00:00Z', team_a_number: 1, team_b_number: 3, winner_team_number: 3 },
];

test('team standings calculate wins, losses, streaks, and ranks', () => {
  const standings = getTeamStandings(results, 4);
  const teamOne = standings.find((row) => row.team === 1);
  const teamTwo = standings.find((row) => row.team === 2);
  const teamThree = standings.find((row) => row.team === 3);
  const teamFour = standings.find((row) => row.team === 4);

  assert.deepEqual(
    { games: teamOne.games, wins: teamOne.wins, losses: teamOne.losses, streak: teamOne.streak },
    { games: 3, wins: 2, losses: 1, streak: { type: '패', count: 1 } },
  );
  assert.equal(teamTwo.streak.type, '패');
  assert.equal(teamThree.streak.type, '승');
  assert.equal(teamFour.rank, null);
  assert.equal(teamFour.streak, null);
  assert.equal(standings[0].team, 1);
  assert.equal(standings[0].rank, 1);
});

test('teams with no matches are not incorrectly shown as tied first place', () => {
  const standings = getTeamStandings([], 4);
  assert.ok(standings.every((row) => row.rank === null && row.tied === false));
});

test('equal recorded results share a rank', () => {
  const standings = getTeamStandings([
    { round_number: 1, played_at: '2026-12-01T10:00:00Z', team_a_number: 1, team_b_number: 2, winner_team_number: 1 },
    { round_number: 2, played_at: '2026-12-01T11:00:00Z', team_a_number: 3, team_b_number: 4, winner_team_number: 3 },
  ], 4);
  assert.equal(standings.find((row) => row.team === 1).rank, 1);
  assert.equal(standings.find((row) => row.team === 3).rank, 1);
  assert.equal(standings.find((row) => row.team === 1).tied, true);
});

test('head-to-head results are grouped consistently regardless of team order', () => {
  const headToHead = getHeadToHead([
    { team_a_number: 2, team_b_number: 1, winner_team_number: 1 },
    { team_a_number: 1, team_b_number: 2, winner_team_number: 2 },
    { team_a_number: 3, team_b_number: 1, winner_team_number: 3 },
  ]);
  assert.deepEqual(headToHead, [
    { teamA: 1, teamB: 2, games: 2, teamAWins: 1, teamBWins: 1 },
    { teamA: 1, teamB: 3, games: 1, teamAWins: 0, teamBWins: 1 },
  ]);
});

test('head-to-head ignores invalid or incomplete match rows', () => {
  const headToHead = getHeadToHead([
    { team_a_number: 1, team_b_number: 2, winner_team_number: 2 },
    { team_a_number: 1, team_b_number: 1, winner_team_number: 1 },
    { team_a_number: 1, team_b_number: 3, winner_team_number: 2 },
    { team_a_number: null, team_b_number: 3, winner_team_number: 3 },
  ]);

  assert.deepEqual(headToHead, [
    { teamA: 1, teamB: 2, games: 1, teamAWins: 0, teamBWins: 1 },
  ]);
});

test('next round number uses the highest existing round', () => {
  assert.equal(getNextRoundNumber([{ round_number: 1 }, { round_number: 4 }, { round_number: 2 }]), 5);
  assert.equal(getNextRoundNumber([]), 1);
});

test('date-time input uses local time and rejects invalid dates', () => {
  const value = '2026-12-01T10:15:00.000Z';
  const expectedDate = new Date(value);
  const expected = new Date(expectedDate.getTime() - expectedDate.getTimezoneOffset() * 60000)
    .toISOString().slice(0, 16);
  assert.equal(formatDateTimeLocal(value), expected);
  assert.equal(formatDateTimeLocal('not-a-date'), '');
});
