const TIER_BASE = { IRON: 1, BRONZE: 5, SILVER: 9, GOLD: 13, PLATINUM: 17, EMERALD: 21, DIAMOND: 25 };
const TIER_LABELS = { IRON:'아이언', BRONZE:'브론즈', SILVER:'실버', GOLD:'골드', PLATINUM:'플래티넘', EMERALD:'에메랄드', DIAMOND:'다이아몬드', MASTER:'마스터', GRANDMASTER:'그랜드마스터', CHALLENGER:'챌린저' };
const DIVISION_POINTS = { IV: 0, III: 1, II: 2, I: 3 };
const GAME_BRACKETS = [
  { min: 0, max: 9, index: 0, label: '0~9판' },
  { min: 10, max: 24, index: 1, label: '10~24판' },
  { min: 25, max: 49, index: 2, label: '25~49판' },
  { min: 50, max: 99, index: 3, label: '50~99판' },
  { min: 100, max: Infinity, index: 4, label: '100판 이상' },
];
const PENALTIES = {
  IRON: [4,3,2,1,0], BRONZE: [4,3,2,1,0],
  SILVER: [6,4,3,1,0], GOLD: [6,4,3,1,0],
  PLATINUM: [10,7,4,2,0], EMERALD: [10,7,4,2,0],
  DIAMOND: [14,10,6,3,0], MASTER: [18,13,8,4,0],
  GRANDMASTER: [20,15,10,5,0], CHALLENGER: [20,15,10,5,0],
};

export function parseRank(tier) {
  const value = String(tier || '').trim().toUpperCase();
  const keys = ['GRANDMASTER','CHALLENGER','MASTER','DIAMOND','EMERALD','PLATINUM','GOLD','SILVER','BRONZE','IRON'];
  const korean = { '그랜드마스터':'GRANDMASTER','챌린저':'CHALLENGER','마스터':'MASTER','다이아몬드':'DIAMOND','다이아':'DIAMOND','에메랄드':'EMERALD','플래티넘':'PLATINUM','골드':'GOLD','실버':'SILVER','브론즈':'BRONZE','아이언':'IRON' };
  const key = keys.find(item => value.includes(item)) || Object.entries(korean).find(([label]) => value.includes(label))?.[1] || null;
  if (!key) return null;
  const divisionMatch = value.match(/(?:^|\s)(IV|III|II|I|[1-4])(?:\s|$)/);
  let division = divisionMatch?.[1] || '';
  if (/^[1-4]$/.test(division)) division = ({ 4:'IV', 3:'III', 2:'II', 1:'I' })[division];
  return { key, division: ['IRON','BRONZE','SILVER','GOLD','PLATINUM','EMERALD','DIAMOND'].includes(key) ? division : '' };
}

export function tierScore(tier) {
  const parsed = parseRank(tier);
  if (!parsed) return null;
  if (parsed.key === 'MASTER') return 32;
  if (parsed.key === 'GRANDMASTER') return 36;
  if (parsed.key === 'CHALLENGER') return 40;
  if (!parsed.division) return null;
  return TIER_BASE[parsed.key] + DIVISION_POINTS[parsed.division];
}

export function gameCountPenalty(tier, games) {
  const parsed = parseRank(tier);
  if (games === null || games === undefined || games === '') return null;
  const count = Number(games);
  if (!parsed || !Number.isFinite(count) || count < 0) return null;
  const bracket = GAME_BRACKETS.find(item => count >= item.min && count <= item.max);
  return bracket ? PENALTIES[parsed.key][bracket.index] : null;
}

export function calculatePlayerScore({ tier, peakTier, games, currentSeasonSoloGames } = {}) {
  const effectiveTier = peakTier || tier;
  const points = tierScore(effectiveTier);
  const gameCount = games ?? currentSeasonSoloGames;
  const penalty = gameCountPenalty(effectiveTier, gameCount);
  if (points === null || penalty === null) {
    return { valid: false, effectiveTier, tierScore: points, gamePenalty: penalty, totalScore: null, reason: points === null ? '티어 확인 필요' : '시즌 판수 확인 필요' };
  }
  return {
    valid: true,
    effectiveTier,
    tierScore: points,
    gamePenalty: penalty,
    totalScore: points + penalty,
    games: Number(gameCount),
    gameBracket: GAME_BRACKETS.find(item => Number(gameCount) >= item.min && Number(gameCount) <= item.max)?.label,
  };
}

export function calculateTeamScore(members = []) {
  const players = members.map(member => ({
    ...member,
    score: calculatePlayerScore({
      tier: member.tier,
      peakTier: member.peakTier ?? member.peak_tier,
      games: member.games ?? member.current_season_solo_games,
    }),
  }));
  const complete = players.length === 5;
  const valid = complete && players.every(player => player.score.valid);
  const totalScore = valid ? players.reduce((sum, player) => sum + player.score.totalScore, 0) : null;
  return { players, complete, valid, totalScore, eligible: valid && totalScore <= 100, limit: 100 };
}

export const SCORING_RULES = {
  version: 2,
  teamSize: 5,
  teamLimit: 100,
  tierLabels: TIER_LABELS,
  tierPoints: {
    IRON: 'IV 1 · III 2 · II 3 · I 4',
    BRONZE: 'IV 5 · III 6 · II 7 · I 8',
    SILVER: 'IV 9 · III 10 · II 11 · I 12',
    GOLD: 'IV 13 · III 14 · II 15 · I 16',
    PLATINUM: 'IV 17 · III 18 · II 19 · I 20',
    EMERALD: 'IV 21 · III 22 · II 23 · I 24',
    DIAMOND: 'IV 25 · III 26 · II 27 · I 28',
    MASTER: 32, GRANDMASTER: 36, CHALLENGER: 40,
  },
  gamePenalties: {
    '아이언·브론즈': [4,3,2,1,0],
    '실버·골드': [6,4,3,1,0],
    '플래티넘·에메랄드': [10,7,4,2,0],
    '다이아몬드': [14,10,6,3,0],
    '마스터': [18,13,8,4,0],
    '그랜드마스터·챌린저': [20,15,10,5,0],
  },
  gameBrackets: ['0~9판','10~24판','25~49판','50~99판','100판 이상'],
};
