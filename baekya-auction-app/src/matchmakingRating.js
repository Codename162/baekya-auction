export const RANK_BASES = [
  ['챌린저', 1000], ['그랜드마스터', 900], ['마스터', 800], ['다이아몬드', 700],
  ['에메랄드', 600], ['플래티넘', 500], ['골드', 400], ['실버', 300],
  ['브론즈', 200], ['아이언', 100],
];

export function estimateRankScore(tier = '', leaguePoints = 0) {
  const normalized = String(tier).toLowerCase();
  const base = RANK_BASES.find(([label]) => normalized.includes(label))?.[1] ?? 100;
  const division = normalized.match(/(iv|iii|ii|i)$/i)?.[1]?.toUpperCase();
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

const GAME_RANK_BASES = {
  '리그 오브 레전드': [['챌린저',1000],['그랜드마스터',900],['마스터',800],['다이아몬드',700],['에메랄드',600],['플래티넘',500],['골드',400],['실버',300],['브론즈',200],['아이언',100]],
  '발로란트': [['레디언트',1000],['불멸',850],['초월자',700],['다이아몬드',600],['플래티넘',500],['골드',400],['실버',300],['브론즈',200],['아이언',100]],
  '오버워치 2': [['챔피언',1000],['그랜드마스터',850],['마스터',700],['다이아몬드',550],['플래티넘',400],['골드',300],['실버',200],['브론즈',100]],
  '에이펙스 레전드': [['프레데터',1000],['마스터',850],['다이아몬드',600],['플래티넘',500],['골드',400],['실버',300],['브론즈',200]],
  '배틀그라운드': [['서바이버',1000],['마스터',850],['엘리트',700],['다이아몬드',550],['플래티넘',400],['골드',300],['실버',200],['브론즈',100]],
  '이터널 리턴': [['이터니티',1000],['데미갓',850],['미스릴',700],['다이아몬드',600],['플래티넘',500],['골드',400],['실버',300],['브론즈',200],['아이언',100]],
};

export function estimateGameRankScore(game, tier = '', division = '', grade = '') {
  const normalized = String(tier || '').toLowerCase();
  const base = (GAME_RANK_BASES[game] || []).find(([label]) => normalized.includes(label.toLowerCase()))?.[1]
    ?? (game === '기타' ? ({ GOD:950, S:800, A:650, B:500, C:350, D:200 }[grade] ?? 100) : 100);
  const div = String(division || normalized.match(/(iv|iii|ii|i|[1-5])$/i)?.[1] || '').toUpperCase();
  let bonus = 0;
  if (game === '발로란트') bonus = ({ '1':0, '2':5, '3':10 }[div] ?? 0);
  else if (game === '오버워치 2' || game === '배틀그라운드') bonus = ({ '5':0, '4':5, '3':10, '2':15, '1':20 }[div] ?? 0);
  else bonus = ({ IV:0, '4':0, III:5, '3':5, II:10, '2':10, I:15, '1':15 }[div] ?? 0);
  return base + bonus;
}
