import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateRankScore, gradeFromScore, visibleMatchGrade } from './matchmakingRating.js';

test('initial rank score follows tier and division', () => {
  assert.equal(estimateRankScore('골드 IV'), 400);
  assert.equal(estimateRankScore('골드 I'), 415);
  assert.equal(estimateRankScore('챌린저', 250), 1009);
  assert.equal(estimateRankScore('언랭크'), 100);
});

test('grades follow the six-level ladder', () => {
  assert.equal(gradeFromScore(100), 'D');
  assert.equal(gradeFromScore(250), 'C');
  assert.equal(gradeFromScore(400), 'B');
  assert.equal(gradeFromScore(550), 'A');
  assert.equal(gradeFromScore(700), 'S');
  assert.equal(gradeFromScore(850), 'GOD');
});

test('match grade does not replace tier grade until five recorded games', () => {
  assert.equal(visibleMatchGrade({ rank_score: 720, inhouse_rating: 300, inhouse_games: 4 }).grade, 'S');
  assert.equal(visibleMatchGrade({ rank_score: 720, inhouse_rating: 300, inhouse_games: 5 }).grade, 'C');
});
