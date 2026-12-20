import { AUCTION_GRADE_START_PRICES } from './gradeConfig.js';

export const AUCTION_BUDGET_CANDIDATE_START_PRICES = Object.freeze({
  GOD: 12,
  S: 10,
  A: 8,
  B: 5,
  C: 4,
  D: 2
});

export const AUCTION_BUDGET_SCENARIOS = Object.freeze([
  { id: 'balanced', label: '일반 구성', grades: ['S', 'A', 'B', 'C', 'D'] },
  { id: 'top-heavy', label: '상위 티어 집중', grades: ['GOD', 'S', 'A', 'A', 'B'] },
  { id: 'lower-tier', label: '중하위 티어 구성', grades: ['B', 'C', 'C', 'D', 'D'] }
]);

export function simulateAuctionBudget({
  grades,
  budget = 100,
  teamSize = 5,
  bidMultiplier = 2,
  startPrices = AUCTION_GRADE_START_PRICES
}) {
  if (!Array.isArray(grades) || grades.length !== teamSize) {
    throw new Error('선수 등급 수가 팀당 인원과 일치해야 합니다.');
  }
  if (!Number.isInteger(budget) || budget < teamSize) {
    throw new Error('팀 예산은 팀당 인원 이상이어야 합니다.');
  }
  if (!Number.isFinite(bidMultiplier) || bidMultiplier < 1) {
    throw new Error('입찰 배수는 1 이상이어야 합니다.');
  }

  const players = grades.map((grade, index) => {
    const startPrice = Number(startPrices[grade]);
    if (!Number.isInteger(startPrice) || startPrice < 1) {
      throw new Error('지원하지 않거나 시작가가 없는 등급입니다: ' + grade);
    }
    return { index, grade, startPrice, simulatedPrice: Math.ceil(startPrice * bidMultiplier) };
  }).sort((a, b) => b.simulatedPrice - a.simulatedPrice);

  let remainingBudget = budget;
  const results = players.map((player, index) => {
    const remainingSeatsAfterPurchase = teamSize - index - 1;
    const reserveRequired = remainingSeatsAfterPurchase;
    const canBuy = remainingBudget - player.simulatedPrice >= reserveRequired;
    if (canBuy) remainingBudget -= player.simulatedPrice;
    return {
      ...player,
      reserveRequired,
      canBuy,
      remainingBudgetAfter: remainingBudget
    };
  });

  return {
    budget,
    bidMultiplier,
    totalCost: results.filter(player => player.canBuy).reduce((sum, player) => sum + player.simulatedPrice, 0),
    remainingBudget,
    completed: results.every(player => player.canBuy),
    players: results
  };
}
