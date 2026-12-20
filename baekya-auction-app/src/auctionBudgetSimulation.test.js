import test from 'node:test';
import assert from 'node:assert/strict';
import { AUCTION_BUDGET_SCENARIOS, simulateAuctionBudget } from './auctionBudgetSimulation.js';

test('simulates 100P auction budgets with remaining-seat reserve', () => {
  const scenario = AUCTION_BUDGET_SCENARIOS.find(item => item.id === 'balanced');
  const result = simulateAuctionBudget({ grades: scenario.grades, budget: 100, bidMultiplier: 2 });
  assert.equal(result.totalCost, 44);
  assert.equal(result.remainingBudget, 56);
  assert.equal(result.completed, true);
});

test('flags top-heavy budgets that cannot complete at aggressive bidding levels', () => {
  const scenario = AUCTION_BUDGET_SCENARIOS.find(item => item.id === 'top-heavy');
  const result = simulateAuctionBudget({ grades: scenario.grades, budget: 100, bidMultiplier: 3 });
  assert.equal(result.completed, false);
  assert.ok(result.players.some(player => !player.canBuy));
});

test('rejects invalid team composition and missing grade prices', () => {
  assert.throws(() => simulateAuctionBudget({ grades: ['S', 'A'], teamSize: 5 }), /팀당 인원/);
  assert.throws(() => simulateAuctionBudget({ grades: ['X', 'A', 'B', 'C', 'D'] }), /시작가/);
});
