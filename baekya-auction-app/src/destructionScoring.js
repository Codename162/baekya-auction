const TIER_LABELS = { IRON:'아이언', BRONZE:'브론즈', SILVER:'실버', GOLD:'골드', PLATINUM:'플래티넘', EMERALD:'에메랄드', DIAMOND:'다이아몬드', MASTER:'마스터 이상' };
const POSITIONS = ['TOP','JUNGLE','MID','ADC','SUPPORT'];
const POSITION_LABELS = { TOP:'탑', JUNGLE:'정글', MID:'미드', ADC:'원딜', SUPPORT:'서폿' };
const POINTS = {
  MASTER: [42,46,42,46,34],
  DIAMOND: [33,36,33,36,26],
  EMERALD: [24,26,24,26,19],
  PLATINUM: [20,18,17,14,20],
  GOLD: [15,13,12,10,15],
  SILVER: [11,9,8,6,11],
  BRONZE: [8,6,5,3,8],
  IRON: [5,4,3,2,5],
};
const POSITION_INDEX = Object.fromEntries(POSITIONS.map((p,i)=>[p,i]));
const GAME_BRACKETS = [
  { min: 0, max: 9, label: '0~9판', index: 0 },
  { min: 10, max: 24, label: '10~24판', index: 1 },
  { min: 25, max: 49, label: '25~49판', index: 2 },
  { min: 50, max: 99, label: '50~99판', index: 3 },
  { min: 100, max: Infinity, label: '100판 이상', index: 4 },
];
const GAME_PENALTIES = { ALL_TIERS: [4,3,2,1,0] };
const LIFETIME_GAME_ADVANTAGES = [{ min:1000, points:2 }, { min:500, points:1 }];
export function gamePenaltyBand(tier) {
  return parseRank(tier) ? 'ALL_TIERS' : null;
}
export function gameCountPenalty(tier, games = 0) {
  const count = Math.max(0, Math.floor(Number(games) || 0));
  const bracket = GAME_BRACKETS.find(item => count >= item.min && count <= item.max);
  return parseRank(tier) && bracket ? GAME_PENALTIES.ALL_TIERS[bracket.index] : null;
}
export function lifetimeGameAdvantage(games = 0) {
  const count = Math.max(0, Math.floor(Number(games) || 0));
  return LIFETIME_GAME_ADVANTAGES.find(item => count >= item.min)?.points || 0;
}
export function parseRank(tier) {
  const value=String(tier||'').trim().toUpperCase();
  const keys=['GRANDMASTER','CHALLENGER','MASTER','DIAMOND','EMERALD','PLATINUM','GOLD','SILVER','BRONZE','IRON'];
  const korean={'그랜드마스터':'GRANDMASTER','챌린저':'CHALLENGER','마스터':'MASTER','다이아몬드':'DIAMOND','다이아':'DIAMOND','에메랄드':'EMERALD','플래티넘':'PLATINUM','골드':'GOLD','실버':'SILVER','브론즈':'BRONZE','아이언':'IRON'};
  const key=keys.find(item=>value.includes(item))||Object.entries(korean).find(([label])=>value.includes(label))?.[1]||null;
  if(!key)return null;
  const divisionMatch=value.match(/(?:^|\s)(IV|III|II|I|[1-4])(?:\s|$)/);
  let division=divisionMatch?.[1]||'';
  if(/^[1-4]$/.test(division))division=({'4':'IV','3':'III','2':'II','1':'I'})[division];
  const normalizedKey=['GRANDMASTER','CHALLENGER'].includes(key)?'MASTER':key;
  return {key:normalizedKey,division};
}
export function tierBand(tier) {
  const parsed=parseRank(tier);
  return parsed ? parsed.key : null;
}
export function positionScore(tier, position) {
  const band=tierBand(tier), index=POSITION_INDEX[String(position||'').toUpperCase()];
  return band && index!==undefined ? POINTS[band][index] : null;
}
const preferenceCost=(player,position)=>{
  const prefs=Array.isArray(player.preferredPositions)?player.preferredPositions.map(x=>String(x).toUpperCase()):[];
  if(!prefs.length)return 2;
  const i=prefs.indexOf(position); return i<0?4:i;
};
const permutations=values=>values.length<=1?[values]:values.flatMap((v,i)=>permutations([...values.slice(0,i),...values.slice(i+1)]).map(rest=>[v,...rest]));
export function assignDestructionPositions(players=[]) {
  if(players.length!==5)return {members:players.map(p=>({...p,assignedPosition:null,score:null})),cost:0};
  let best=null;
  for(const roles of permutations(POSITIONS)){
    const pref=players.reduce((sum,p,i)=>sum+preferenceCost(p,roles[i]),0);
    const baseScores=players.map((p,i)=>positionScore(p.peakTier||p.peak_tier||p.tier,roles[i]));
    const penalties=players.map(p=>gameCountPenalty(p.peakTier||p.peak_tier||p.tier, p.games ?? p.currentSeasonSoloGames ?? p.current_season_solo_games ?? 0));
    const advantages=players.map(p=>lifetimeGameAdvantage(p.lifetimeGames ?? p.lifetime_solo_games ?? 0));
    if(baseScores.some(x=>x===null)||penalties.some(x=>x===null))continue;
    const scores=baseScores.map((score,i)=>score+penalties[i]-advantages[i]);
    const total=scores.reduce((a,b)=>a+b,0);
    const cost=pref*100+total;
    if(!best||cost<best.cost)best={cost,pref,roles,scores,baseScores,penalties,advantages,total};
  }
  if(!best)return {members:players.map(p=>({...p,assignedPosition:null,score:null})),cost:0};
  return {cost:best.pref,members:players.map((p,i)=>({...p,assignedPosition:best.roles[i],score:best.scores[i],baseScore:best.baseScores[i],gamePenalty:best.penalties[i],gameAdvantage:best.advantages[i],lifetimeGames:Number(p.lifetimeGames ?? p.lifetime_solo_games ?? 0),games:Number(p.games ?? p.currentSeasonSoloGames ?? p.current_season_solo_games ?? 0),positionPreferenceMatched:Array.isArray(p.preferredPositions)&&p.preferredPositions.length>0&&preferenceCost(p,best.roles[i])<4})),totalScore:best.total};
}
export function calculatePlayerScore({tier,peakTier,position,games=0,lifetimeGames=0}={}) {
  const effectiveTier=peakTier||tier;
  const points=positionScore(effectiveTier,position);
  const penalty=gameCountPenalty(effectiveTier,games);
  const valid=points!==null&&penalty!==null;
  const advantage=lifetimeGameAdvantage(lifetimeGames);
  return {valid,effectiveTier,position,positionScore:points,gamePenalty:penalty,gameAdvantage:advantage,games:Number(games)||0,lifetimeGames:Number(lifetimeGames)||0,totalScore:valid?points+penalty-advantage:null,reason:valid?null:'티어 또는 판수 정보 확인 필요'};
}
export function calculateTeamScore(members=[]) {
  const assigned=assignDestructionPositions(members);
  const complete=members.length===5;
  const valid=complete&&assigned.members.every(p=>Number.isFinite(p.score));
  const totalScore=valid?assigned.totalScore:null;
  return {players:assigned.members,complete,valid,totalScore,eligible:valid&&totalScore<=100,limit:100};
}
export const SCORING_RULES = {
  version:5, teamSize:5, teamLimit:100, positions:POSITION_LABELS,
  tierLabels:TIER_LABELS, positionPoints:POINTS, gameBrackets:GAME_BRACKETS, gamePenalties:GAME_PENALTIES, lifetimeGameAdvantages:LIFETIME_GAME_ADVANTAGES,
};
