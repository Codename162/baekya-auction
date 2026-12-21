import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUCTION_GRADES,
  DEFAULT_AUCTION_GRADE_PRICES,
  TEAM_BALANCE_GRADE_DEFAULTS,
  TEAM_BALANCE_SCORE_MAX,
  isAuctionGrade
} from './auctionGrades.js';

test('the shared grade catalog contains GOD and the existing auction grades', () => {
  assert.deepEqual(AUCTION_GRADES, ['GOD', 'S', 'A', 'B', 'C', 'D']);
  assert.equal(isAuctionGrade('god'), true);
  assert.equal(isAuctionGrade('X'), false);
});

test('default auction prices and TeamBalance skill defaults remain distinct', () => {
  assert.deepEqual(DEFAULT_AUCTION_GRADE_PRICES, { GOD: 10, S: 8, A: 6, B: 4, C: 3, D: 1 });
  assert.deepEqual(TEAM_BALANCE_GRADE_DEFAULTS, { GOD: 120, S: 100, A: 80, B: 60, C: 40, D: 20 });
  assert.equal(TEAM_BALANCE_SCORE_MAX, 150);
});
