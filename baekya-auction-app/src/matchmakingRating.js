export const RANK_BASES = [
  ['챌린저', 1000], ['그랜드마스터', 900], ['마스터', 800], ['다이아몬드', 700],
  ['에메랄드', 600], ['플래티넘', 500], ['골드', 400], ['실버', 300],
  ['브론즈', 200], ['아이언', 100],
];

export function estimateRankScore(tier = '', leaguePoints = 0) {
  const normalized = String(tier).toLowerCase();
  const base = RANK_BASES.find(([label]) => normalized.includes(label))?.[1] ?? 100;
  const division = normalized.match(/\\b(iv|iii|ii|i)\\b/i)?.[1]?.toUpperCase();
  const bonus = division ? ({ IV: 0, III: 5, II: 10, I: 15 }[division] ?? 0) : Math.min(9, Math.floor(Number(leaguePoints || 0) / 10));
  return base + bonus;
}

export function gradeFromScore(score = 0) {
  if (score >= 850) return 'GOD';
  if (score >= 700) return 'S';
  if (score >= 550) return 'A';
  if (score >= 400) return 'B';
  if (score >= 250) return 'C';
  return 'D';
}

export function visibleMatchGrade(profile) {
  if (!profile) return null;
  const useMatchRating = Number(profile.inhouse_games || 0) >= 5;
  const score = useMatchRating ? Number(profile.inhouse_rating || 0) : Number(profile.rank_score || 0);
  return { grade: gradeFromScore(score), source: useMatchRating ? 'match' : 'tier', score, games: Number(profile.inhouse_games || 0) };
}
