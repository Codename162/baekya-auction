// Shared frontend grade catalog. Database validation remains authoritative;
// migrations mirror this catalog until the RPC-driven catalog rollout is complete.
export const AUCTION_GRADES = Object.freeze(['GOD', 'S', 'A', 'B', 'C', 'D']);

export const DEFAULT_AUCTION_GRADE_PRICES = Object.freeze({
  GOD: 10,
  S: 8,
  A: 6,
  B: 4,
  C: 3,
  D: 1
});

export const TEAM_BALANCE_SCORE_MIN = 0;
export const TEAM_BALANCE_SCORE_MAX = 150;

export const TEAM_BALANCE_GRADE_DEFAULTS = Object.freeze({
  GOD: 120,
  S: 100,
  A: 80,
  B: 60,
  C: 40,
  D: 20
});

export function isAuctionGrade(value) {
  return AUCTION_GRADES.includes(String(value ?? '').trim().toUpperCase());
}
