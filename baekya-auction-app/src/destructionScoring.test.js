import test from 'node:test';
import assert from 'node:assert/strict';
import { positionScore, tierBand, assignDestructionPositions, calculateTeamScore, seasonGameAdvantage, calculatePlayerScore } from './destructionScoring.js';

test('all divisions in a tier share the unified position point table', () => {
  assert.deepEqual(['TOP','JUNGLE','MID','ADC','SUPPORT'].map(p => positionScore('마스터',p)), [42,46,42,46,34]);
  assert.deepEqual(['TOP','JUNGLE','MID','ADC','SUPPORT'].map(p => positionScore('챌린저',p)), [42,46,42,46,34]);
  assert.deepEqual(['TOP','JUNGLE','MID','ADC','SUPPORT'].map(p => positionScore('다이아몬드 I',p)), [33,36,33,36,26]);
  assert.deepEqual(['TOP','JUNGLE','MID','ADC','SUPPORT'].map(p => positionScore('에메랄드 II',p)), [24,26,24,26,19]);
});

test('all divisions of each rank share one tier band', () => {
  assert.equal(tierBand('다이아몬드 II'),'DIAMOND');
  assert.equal(tierBand('에메랄드 I'),'EMERALD');
  assert.equal(tierBand('플래티넘 IV'),'PLATINUM');
  assert.equal(tierBand('골드 II'),'GOLD');
});

test('current-season solo queue games grant advantage only at 500 and 1000 games', () => {
  assert.deepEqual([0,499,500,999,1000,1500].map(seasonGameAdvantage), [0,0,1,1,2,2]);
  assert.equal(calculatePlayerScore({tier:'아이언',position:'TOP',games:500}).totalScore, 4);
  assert.equal(calculatePlayerScore({tier:'아이언',position:'TOP',games:1000}).totalScore, 3);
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
  assert.deepEqual(result.members.map(p=>p.score),[5,4,3,2,5]);
  assert.equal(result.totalScore,19);
});

test('team eligibility requires five verified players and a total at most 100', () => {
  const five=[{tier:'아이언'},{tier:'아이언'},{tier:'아이언'},{tier:'아이언'},{tier:'아이언'}];
  assert.equal(calculateTeamScore(five).eligible,true);
  assert.equal(calculateTeamScore(five.slice(0,4)).eligible,false);
  assert.equal(calculateTeamScore([{tier:'언랭크'},...five.slice(1)]).eligible,false);
  const master=calculateTeamScore([{tier:'마스터'},{tier:'마스터'},{tier:'마스터'},{tier:'마스터'},{tier:'마스터'}]);
  assert.equal(master.totalScore,230);
  assert.equal(master.eligible,false);
});
