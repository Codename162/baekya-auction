import test from 'node:test';
import assert from 'node:assert/strict';
import { calculatePlayerScore, calculateTeamScore, tierScore, gameCountPenalty } from './destructionScoring.js';

test('division rank points increase from IV to I', () => {
  assert.deepEqual(['IV','III','II','I'].map(d => tierScore('아이언 '+d)), [1,2,3,4]);
  assert.deepEqual(['IV','III','II','I'].map(d => tierScore('다이아몬드 '+d)), [25,26,27,28]);
  assert.equal(tierScore('마스터'), 32);
  assert.equal(tierScore('그랜드마스터'), 36);
  assert.equal(tierScore('챌린저'), 40);
});

test('individual game-count penalties depend on tier band', () => {
  assert.equal(gameCountPenalty('아이언 II', 0), 4);
  assert.equal(gameCountPenalty('골드 I', 24), 4);
  assert.equal(gameCountPenalty('에메랄드 I', 50), 2);
  assert.equal(gameCountPenalty('다이아몬드 II', 15), 10);
  assert.equal(gameCountPenalty('마스터', 25), 8);
  assert.equal(gameCountPenalty('챌린저', 100), 0);
});

test('peak rank is used instead of the current lower rank', () => {
  const score = calculatePlayerScore({ tier: '골드 II', peakTier: '다이아몬드 II', games: 15 });
  assert.equal(score.effectiveTier, '다이아몬드 II');
  assert.equal(score.totalScore, 37);
});

test('a team is eligible only with five valid players and at most 100 points', () => {
  const members = [
    { tier:'아이언 IV', games:100 },
    { tier:'아이언 IV', games:100 },
    { tier:'아이언 IV', games:100 },
    { tier:'아이언 IV', games:100 },
    { tier:'아이언 IV', games:100 },
  ];
  assert.equal(calculateTeamScore(members).eligible, true);
  assert.equal(calculateTeamScore(members.slice(0,4)).eligible, false);
  const overLimit = members.map((p,i) => i<2 ? {tier:'챌린저',games:0} : p);
  assert.equal(calculateTeamScore(overLimit).eligible, false);
});

test('missing tier or game count blocks eligibility', () => {
  assert.equal(calculateTeamScore([{tier:'언랭크',games:10}, ...Array(4).fill({tier:'아이언 IV',games:100})]).eligible, false);
  assert.equal(calculateTeamScore([{tier:'아이언 IV'}, ...Array(4).fill({tier:'아이언 IV',games:100})]).eligible, false);
  assert.equal(calculateTeamScore([{tier:'아이언 IV',games:null}, ...Array(4).fill({tier:'아이언 IV',games:100})]).eligible, false);
});
