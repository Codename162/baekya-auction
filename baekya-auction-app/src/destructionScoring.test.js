import test from 'node:test';
import assert from 'node:assert/strict';
import { positionScore, tierBand, assignDestructionPositions, calculateTeamScore, gameCountPenalty } from './destructionScoring.js';

test('position point table matches the published tiers and lanes', () => {
  assert.deepEqual(['TOP','JUNGLE','MID','ADC','SUPPORT'].map(p => positionScore('마스터',p)), [45,42,42,45,36]);
  assert.deepEqual(['TOP','JUNGLE','MID','ADC','SUPPORT'].map(p => positionScore('다이아몬드 I',p)), [38,35,35,38,30]);
  assert.deepEqual(['TOP','JUNGLE','MID','ADC','SUPPORT'].map(p => positionScore('다이아몬드 IV',p)), [33,30,30,33,26]);
  assert.deepEqual(['TOP','JUNGLE','MID','ADC','SUPPORT'].map(p => positionScore('에메랄드 II',p)), [28,25,25,28,21]);
  assert.deepEqual(['TOP','JUNGLE','MID','ADC','SUPPORT'].map(p => positionScore('플래티넘 IV',p)), [18,16,16,18,13]);
  assert.deepEqual(['TOP','JUNGLE','MID','ADC','SUPPORT'].map(p => positionScore('골드 I',p)), [15,14,14,15,11]);
  assert.deepEqual(['TOP','JUNGLE','MID','ADC','SUPPORT'].map(p => positionScore('실버',p)), [10,9,9,10,7]);
  assert.deepEqual(['TOP','JUNGLE','MID','ADC','SUPPORT'].map(p => positionScore('브론즈',p)), [7,6,6,7,4]);
  assert.deepEqual(['TOP','JUNGLE','MID','ADC','SUPPORT'].map(p => positionScore('아이언',p)), [4,4,4,4,3]);
});

test('Diamond, Emerald, Platinum and Gold divisions are grouped into I-II and III-IV', () => {
  assert.equal(tierBand('다이아몬드 II'),'DIAMOND_12');
  assert.equal(tierBand('다이아몬드 III'),'DIAMOND_34');
  assert.equal(tierBand('에메랄드 I'),'EMERALD_12');
  assert.equal(tierBand('플래티넘 IV'),'PLATINUM_34');
  assert.equal(tierBand('골드 II'),'GOLD_12');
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

test('official solo queue game-count penalties follow the accepted tier brackets', () => {
  assert.deepEqual([0,10,25,50,100].map(games => gameCountPenalty('아이언', games)), [4,3,2,1,0]);
  assert.deepEqual([0,10,25,50,100].map(games => gameCountPenalty('실버', games)), [6,4,3,1,0]);
  assert.deepEqual([0,10,25,50,100].map(games => gameCountPenalty('플래티넘', games)), [10,7,4,2,0]);
  assert.deepEqual([0,10,25,50,100].map(games => gameCountPenalty('다이아몬드 I', games)), [14,10,6,3,0]);
  assert.deepEqual([0,10,25,50,100].map(games => gameCountPenalty('마스터', games)), [18,13,8,4,0]);
  assert.deepEqual([0,10,25,50,100].map(games => gameCountPenalty('그랜드마스터', games)), [20,15,10,5,0]);
  assert.deepEqual([0,10,25,50,100].map(games => gameCountPenalty('챌린저', games)), [20,15,10,5,0]);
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
});
