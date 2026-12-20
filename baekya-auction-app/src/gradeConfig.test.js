import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUCTION_GRADE_OPTIONS,
  AUCTION_GRADE_START_PRICES,
  TEAM_BALANCE_GRADE_DEFAULTS,
  getAuctionGradeStartPrice,
  getTeamBalanceDefaultScore
} from './gradeConfig.js';

test('defines the complete auction grade list and GOD starting price', () => {
  assert.deepEqual(AUCTION_GRADE_OPTIONS, ['GOD', 'S', 'A', 'B', 'C', 'D']);
  assert.equal(AUCTION_GRADE_START_PRICES.GOD, 10);
  assert.deepEqual(Object.keys(AUCTION_GRADE_START_PRICES), AUCTION_GRADE_OPTIONS);
});

test('keeps all team balance defaults inside the editable 0-100 range', () => {
  assert.deepEqual(Object.keys(TEAM_BALANCE_GRADE_DEFAULTS), AUCTION_GRADE_OPTIONS);
  assert.ok(Object.values(TEAM_BALANCE_GRADE_DEFAULTS).every((score) => Number.isInteger(score) && score >= 0 && score <= 100));
  assert.equal(TEAM_BALANCE_GRADE_DEFAULTS.GOD, 100);
});

test('uses valid room price overrides and rejects invalid prices', () => {
  assert.equal(getAuctionGradeStartPrice('GOD'), 10);
  assert.equal(getAuctionGradeStartPrice('GOD', { GOD: 14 }), 14);
  assert.equal(getAuctionGradeStartPrice('GOD', { GOD: 0 }), null);
});

test('does not silently assign a fallback score to an unknown grade', () => {
  assert.equal(getTeamBalanceDefaultScore('GOD'), 100);
  assert.equal(getTeamBalanceDefaultScore('S'), 100);
  assert.equal(getTeamBalanceDefaultScore('UNKNOWN'), null);
});
