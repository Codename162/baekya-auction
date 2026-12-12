import test from 'node:test';
import assert from 'node:assert/strict';
import { positionScore, tierBand, assignDestructionPositions, calculateTeamScore } from './destructionScoring.js';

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
  assert.deepEqual(result.members.map(p=>p.score),[4,4,4,4,3]);
  assert.equal(result.totalScore,19);
});

test('team eligibility requires five verified players and a total at most 100', () => {
  const five=[{tier:'아이언'},{tier:'아이언'},{tier:'아이언'},{tier:'아이언'},{tier:'아이언'}];
  assert.equal(calculateTeamScore(five).eligible,true);
  assert.equal(calculateTeamScore(five.slice(0,4)).eligible,false);
  assert.equal(calculateTeamScore([{tier:'언랭크'},...five.slice(1)]).eligible,false);
  const master=calculateTeamScore([{tier:'마스터'},{tier:'마스터'},{tier:'마스터'},{tier:'마스터'},{tier:'마스터'}]);
  assert.equal(master.totalScore,210);
  assert.equal(master.eligible,false);
});
