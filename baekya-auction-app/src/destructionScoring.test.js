import test from 'node:test';
import assert from 'node:assert/strict';
import { positionScore, tierBand, assignDestructionPositions, calculateTeamScore, gameCountPenalty } from './destructionScoring.js';

test('all divisions in a tier share the unified position point table', () => {
  assert.deepEqual(['TOP','JUNGLE','MID','ADC','SUPPORT'].map(p => positionScore('마스터',p)), [42,46,42,46,34]);
  assert.deepEqual(['TOP','JUNGLE','MID','ADC','SUPPORT'].map(p => positionScore('챌린저',p)), [42,46,42,46,34]);
  assert.deepEqual(['TOP','JUNGLE','MID','ADC','SUPPORT'].map(p => positionScore('다이아몬드 I',p)), [33,36,33,36,26]);
  assert.deepEqual(['TOP','JUNGLE','MID','ADC','SUPPORT'].map(p => positionScore('다이아몬드 IV',p)), [33,36,33,36,26]);
  assert.deepEqual(['TOP','JUNGLE','MID','ADC','SUPPORT'].map(p => positionScore('에메랄드 II',p)), [24,26,24,26,19]);
  assert.deepEqual(['TOP','JUNGLE','MID','ADC','SUPPORT'].map(p => positionScore('플래티넘 IV',p)), [20,18,17,14,20]);
  assert.deepEqual(['TOP','JUNGLE','MID','ADC','SUPPORT'].map(p => positionScore('골드 I',p)), [15,13,12,10,15]);
  assert.deepEqual(['TOP','JUNGLE','MID','ADC','SUPPORT'].map(p => positionScore('실버',p)), [11,9,8,6,11]);
  assert.deepEqual(['TOP','JUNGLE','MID','ADC','SUPPORT'].map(p => positionScore('브론즈',p)), [8,6,5,3,8]);
  assert.deepEqual(['TOP','JUNGLE','MID','ADC','SUPPORT'].map(p => positionScore('아이언',p)), [5,4,3,2,5]);
});

test('all divisions of each rank share one tier band', () => {
  assert.equal(tierBand('다이아몬드 II'),'DIAMOND');
  assert.equal(tierBand('다이아몬드 III'),'DIAMOND');
  assert.equal(tierBand('에메랄드 I'),'EMERALD');
  assert.equal(tierBand('플래티넘 IV'),'PLATINUM');
  assert.equal(tierBand('골드 II'),'GOLD');
});

test('five players receive unique roles and role-specific scores', () => {
  const result=assignDestructionPositions([
    {tier:'아이언',preferredPositions:['TOP']},
    {tier:'아이언',preferredPositions:['JUNGLE']},
    {tier:'아이언',preferredPositions:['MID']},
    {tier:'아이언',preferredPositions:['ADC']},
    {tier:'아이언',preferredPositions:['SUPPORT']},
  ]);
  assert.deepEqual(result.members.map(p=>p.assignedPosition),['TOP','JUNGLE','MID','ADC','SUPPORT']);
  assert.deepEqual(result.members.map(p=>p.score),[8,8,8,8,7]);
  assert.equal(result.totalScore,39);
});

test('team eligibility requires five verified players and a total at most 100', () => {
  const five=[{tier:'아이언'},{tier:'아이언'},{tier:'아이언'},{tier:'아이언'},{tier:'아이언'}];
  assert.equal(calculateTeamScore(five).eligible,true);
  assert.equal(calculateTeamScore(five.slice(0,4)).eligible,false);
  assert.equal(calculateTeamScore([{tier:'언랭크'},...five.slice(1)]).eligible,false);
  const master=calculateTeamScore([{tier:'마스터'},{tier:'마스터'},{tier:'마스터'},{tier:'마스터'},{tier:'마스터'}]);
  assert.equal(master.totalScore,300);
  assert.equal(master.eligible,false);
});

test('every tier uses the same current-season solo queue penalty', () => {
  const expected=[4,3,2,1,0];
  for (const tier of ['아이언','브론즈','실버','골드','플래티넘','에메랄드','다이아몬드 I','마스터','그랜드마스터','챌린저']) {
    assert.deepEqual([0,10,25,50,100].map(games => gameCountPenalty(tier, games)), expected);
  }
});

test('lifetime solo queue game advantage applies at 500 and 1000 games', () => {
  const { lifetimeGameAdvantage } = await import('./destructionScoring.js');
  assert.deepEqual([0,499,500,999,1000].map(lifetimeGameAdvantage),[0,0,1,1,2]);
});

test('position score includes the solo queue game penalty in team totals', () => {
  const team = calculateTeamScore([
    { tier:'아이언', games:0 },
    { tier:'아이언', games:100 },
    { tier:'아이언', games:100 },
    { tier:'아이언', games:100 },
    { tier:'아이언', games:100 },
  ]);
  assert.equal(team.totalScore, 23);
  assert.equal(team.players[0].baseScore, 4);
  assert.equal(team.players[0].gamePenalty, 4);
  assert.equal(team.players[0].gameAdvantage, 0);
});
