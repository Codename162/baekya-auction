import test from 'node:test';
import assert from 'node:assert/strict';
import { balanceDestructionTeams } from './destructionTeamBalancer.js';

const player = (id, score, preferredPositions = [], partyId = null) => ({
  id, name: id, score, tier: '아이언', preferredPositions, partyId,
});

test('balances ten solo players into two five-player teams with unique roles', () => {
  const players = Array.from({ length: 10 }, (_, index) => player(`p${index + 1}`, 10 + index * 2));
  const result = balanceDestructionTeams({ players });
  assert.equal(result.ok, true);
  assert.equal(result.teams.length, 2);
  assert.ok(result.teams.every(team => team.members.length === 5));
  assert.ok(result.teams.every(team => new Set(team.members.map(member => member.assignedPosition)).size === 5));
  assert.ok(result.scoreSpread <= 10);
});

test('keeps pre-made parties together while balancing the remaining solo players', () => {
  const players = [
    ...Array.from({ length: 2 }, (_, i) => player(`a${i}`, 18 + i, ['TOP'], 'party-a')),
    ...Array.from({ length: 2 }, (_, i) => player(`b${i}`, 17 + i, ['JUNGLE'], 'party-b')),
    ...Array.from({ length: 6 }, (_, i) => player(`s${i}`, 10 + i)),
  ];
  const result = balanceDestructionTeams({ players });
  assert.equal(result.ok, true);
  for (const partyId of ['party-a', 'party-b']) {
    const teams = new Set(result.teams.filter(team => team.members.some(member => member.partyId === partyId)).map(team => team.teamNumber));
    assert.equal(teams.size, 1);
  }
});

test('respects first and second preferred positions when possible', () => {
  const roles = ['TOP', 'JUNGLE', 'MID', 'ADC', 'SUPPORT'];
  const players = roles.map((role, index) => player(`p${index}`, 10, [role, roles[(index + 1) % 5]]));
  const result = balanceDestructionTeams({ players: [...players, ...roles.map((role, index) => player(`q${index}`, 10, [role]))] });
  assert.equal(result.ok, true);
  for (const team of result.teams) {
    assert.ok(team.members.every(member => member.positionPreferenceMatched));
  }
});

test('rejects incomplete team sizes, duplicate ids, invalid scores, and impossible party packing', () => {
  assert.equal(balanceDestructionTeams({ players: Array.from({ length: 11 }, (_, i) => player(`p${i}`, 10)) }).ok, false);
  assert.equal(balanceDestructionTeams({ players: [player('x', 10), player('x', 11), ...Array.from({length:8},(_,i)=>player(`p${i}`,10))] }).ok, false);
  assert.equal(balanceDestructionTeams({ players: Array.from({ length: 10 }, (_, i) => player(`p${i}`, i === 0 ? NaN : 10)) }).ok, false);
  const impossible = [
    ...Array.from({ length: 4 }, (_, i) => player(`a${i}`, 10, [], 'a')),
    ...Array.from({ length: 4 }, (_, i) => player(`b${i}`, 10, [], 'b')),
    ...Array.from({ length: 2 }, (_, i) => player(`c${i}`, 10, [], 'c')),
  ];
  assert.equal(balanceDestructionTeams({ players: impossible }).ok, false);
});
