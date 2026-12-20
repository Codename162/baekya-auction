export const AUCTION_GRADE_OPTIONS = Object.freeze(['GOD', 'S', 'A', 'B', 'C', 'D']);

export const AUCTION_GRADE_START_PRICES = Object.freeze({
  GOD: 10,
  S: 8,
  A: 6,
  B: 4,
  C: 3,
  D: 1
});

export const TEAM_BALANCE_GRADE_DEFAULTS = Object.freeze({
  GOD: 100,
  S: 100,
  A: 80,
  B: 60,
  C: 40,
  D: 20
});

export function getAuctionGradeStartPrice(grade, overrides = {}) {
  const value = overrides?.[grade] ?? AUCTION_GRADE_START_PRICES[grade];
  return Number.isInteger(Number(value)) && Number(value) > 0 ? Number(value) : null;
}

export function getTeamBalanceDefaultScore(grade) {
  return Object.prototype.hasOwnProperty.call(TEAM_BALANCE_GRADE_DEFAULTS, grade)
    ? TEAM_BALANCE_GRADE_DEFAULTS[grade]
    : null;
}
