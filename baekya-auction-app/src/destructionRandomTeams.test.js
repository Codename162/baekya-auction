import test from 'node:test';
import assert from 'node:assert/strict';
import { randomizeDestructionTeams } from './destructionRandomTeams.js';

const player = (id, partyId = null) => ({
  id,
  name: id,
  partyId,
  tier: 'IRON IV',
  peakTier: 'IRON IV',
  games: 100,
  score: 3,
  preferredPositions: [],
});

test('keeps manually formed party members together and fills teams with random solo players', () => {
  const players = [
    player('p1', 'party-a'), player('p2', 'party-a'), player('p3', 'party-a'),
    player('p4', 'party-b'), player('p5', 'party-b'),
    player('s1'), player('s2'), player('s3'), player('s4'), player('s5'),
  ];
  const result = randomizeDestructionTeams({ players, random: () => 0.37 });
  assert.equal(result.ok, true);
  assert.equal(result.teamCount, 2);
  assert.equal(result.teams.every(team => team.members.length === 5), true);
  for (const partyId of ['party-a', 'party-b']) {
    const teamIndexes = result.teams
      .map((team, index) => team.members.some(member => member.partyId === partyId) ? index : -1)
      .filter(index => index >= 0);
    assert.equal(teamIndexes.length, 1);
  }
  assert.equal(result.teams.flatMap(team => team.members).length, 10);
});

test('rejects non-multiple participant counts and duplicate IDs', () => {
  assert.equal(randomizeDestructionTeams({ players: Array.from({ length: 9 }, (_, i) => player(String(i))) }).ok, false);
  const duplicate = randomizeDestructionTeams({ players: Array.from({ length: 10 }, (_, i) => player(i === 9 ? '0' : String(i))) });
  assert.equal(duplicate.ok, false);
});

test('rejects a party larger than the team size', () => {
  const players = Array.from({ length: 10 }, (_, i) => player(String(i), i < 6 ? 'oversized' : null));
  const result = randomizeDestructionTeams({ players });
  assert.equal(result.ok, false);
  assert.match(result.reason, /파티 인원/);
});
