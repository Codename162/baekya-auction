const TIER_LABELS = { IRON:'아이언', BRONZE:'브론즈', SILVER:'실버', GOLD:'골드', PLATINUM:'플래티넘', EMERALD:'에메랄드', DIAMOND:'다이아', MASTER:'마스터' };
const POSITIONS = ['TOP','JUNGLE','MID','ADC','SUPPORT'];
const POSITION_LABELS = { TOP:'탑', JUNGLE:'정글', MID:'미드', ADC:'원딜', SUPPORT:'서폿' };
const POINTS = {
  MASTER: [45,42,42,45,36],
  DIAMOND_12: [38,35,35,38,30], DIAMOND_34: [33,30,30,33,26],
  EMERALD_12: [28,25,25,28,21], EMERALD_34: [24,22,22,24,18],
  PLATINUM_12: [21,19,19,21,15], PLATINUM_34: [18,16,16,18,13],
  GOLD_12: [15,14,14,15,11], GOLD_34: [13,12,12,13,9],
  SILVER: [10,9,9,10,7], BRONZE: [7,6,6,7,4], IRON: [4,4,4,4,3],
};
const POSITION_INDEX = Object.fromEntries(POSITIONS.map((p,i)=>[p,i]));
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
  const parsed=parseRank(tier); if(!parsed)return null;
  if(parsed.key==='MASTER')return 'MASTER';
  if(['IRON','BRONZE','SILVER'].includes(parsed.key))return parsed.key;
  if(!parsed.division)return null;
  const high=['I','II'].includes(parsed.division);
  return parsed.key+'_'+(high?'12':'34');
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
    const scores=players.map((p,i)=>positionScore(p.peakTier||p.peak_tier||p.tier,roles[i]));
    if(scores.some(x=>x===null))continue;
    const total=scores.reduce((a,b)=>a+b,0);
    const cost=pref*100+total;
    if(!best||cost<best.cost)best={cost,pref,roles,scores,total};
  }
  if(!best)return {members:players.map(p=>({...p,assignedPosition:null,score:null})),cost:0};
  return {cost:best.pref,members:players.map((p,i)=>({...p,assignedPosition:best.roles[i],score:best.scores[i],positionPreferenceMatched:Array.isArray(p.preferredPositions)&&p.preferredPositions.length>0&&preferenceCost(p,best.roles[i])<4})),totalScore:best.total};
}
export function calculatePlayerScore({tier,peakTier,position}={}) {
  const effectiveTier=peakTier||tier;
  const points=positionScore(effectiveTier,position);
  return {valid:points!==null,effectiveTier,position,positionScore:points,totalScore:points,reason:points===null?'티어 또는 포지션 확인 필요':null};
}
export function calculateTeamScore(members=[]) {
  const assigned=assignDestructionPositions(members);
  const complete=members.length===5;
  const valid=complete&&assigned.members.every(p=>Number.isFinite(p.score));
  const totalScore=valid?assigned.totalScore:null;
  return {players:assigned.members,complete,valid,totalScore,eligible:valid&&totalScore<=100,limit:100};
}
export const SCORING_RULES = {
  version:3, teamSize:5, teamLimit:100, positions:POSITION_LABELS,
  tierLabels:TIER_LABELS, positionPoints:POINTS,
};
