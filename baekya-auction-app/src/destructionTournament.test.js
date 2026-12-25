import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSingleEliminationBracket,
  getBracketProgress,
  validateMatchScore,
} from './destructionTournament.js';

const teams = count => Array.from({ length: count }, (_, index) => ({
  id: `team-${index + 1}`,
  name: `팀 ${index + 1}`,
  totalScore: (count - index) * 5,
}));

test('creates a valid single-elimination bracket for different team counts', () => {
  for (const count of [2, 3, 4, 5, 6, 7, 8, 9, 12, 16]) {
    const result = buildSingleEliminationBracket({
      eventId: 'event-1',
      teams: teams(count),
      idFactory: (() => { let id = 0; return () => `match-${++id}`; })(),
    });
    assert.equal(result.teamCount, count);
    assert.equal(result.matches.length, result.roundCount ? (2 ** result.roundCount) - 1 : 0);
    assert.equal(result.byeCount, (2 ** result.roundCount) - count);
    assert.ok(result.rounds[0].every(match => Boolean(match.team_a_id) || Boolean(match.team_b_id)));
    assert.ok(result.rounds[0].every(match => !(match.team_a_id && match.team_b_id) || match.status === 'scheduled'));
  }
});

test('higher-scored teams receive byes first and advance automatically', () => {
  const result = buildSingleEliminationBracket({
    eventId: 'event-1',
    teams: teams(5),
    idFactory: (() => { let id = 0; return () => `m-${++id}`; })(),
  });
  const firstRound = result.rounds[0];
  assert.equal(firstRound.filter(match => match.status === 'finished').length, 3);
  assert.equal(firstRound[0].winner_team_id, 'team-1');
  assert.equal(firstRound[1].winner_team_id, 'team-2');
  assert.equal(firstRound[2].winner_team_id, 'team-3');
  assert.equal(result.rounds[1][0].team_a_id, 'team-1');
  assert.equal(result.rounds[1][0].team_b_id, 'team-2');
  assert.equal(result.rounds[1][1].team_a_id, 'team-3');
});

test('BO3 result validation accepts only 2:0, 2:1, 1:2, and 0:2 series scores', () => {
  const match = { team_a_id: 'a', team_b_id: 'b' };
  for (const [a, b] of [[2, 0], [2, 1], [1, 2], [0, 2]]) {
    assert.equal(validateMatchScore(a, b, match).valid, true);
  }
  for (const [a, b] of [[0, 0], [1, 1], [1, 0], [0, 1], [2, 2], [3, 0], [-1, 2]]) {
    assert.equal(validateMatchScore(a, b, match).valid, false, `rejected ${a}:${b}`);
  }
  assert.equal(validateMatchScore(1, 2, { team_a_id: 'a' }).valid, false);
  assert.deepEqual(validateMatchScore(2, 1, match), {
    valid: true, scoreA: 2, scoreB: 1, winnerTeamId: 'a',
  });
});

test('bracket progress only counts playable matches and detects champion', () => {
  const matches = [
    { round_number: 1, team_a_id: 'a', team_b_id: 'b', status: 'finished', winner_team_id: 'a' },
    { round_number: 1, team_a_id: 'c', team_b_id: 'd', status: 'live', winner_team_id: null },
    { round_number: 2, team_a_id: 'a', team_b_id: null, status: 'scheduled', winner_team_id: null },
  ];
  assert.deepEqual(getBracketProgress(matches), {
    totalMatches: 3, finishedMatches: 1, liveMatches: 1,
    remainingMatches: 2, championTeamId: null, complete: false,
  });
  matches[2] = { ...matches[2], team_b_id: 'c', status: 'finished', winner_team_id: 'a' };
  assert.equal(getBracketProgress(matches).championTeamId, 'a');
});
