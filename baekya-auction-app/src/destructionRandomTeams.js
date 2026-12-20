import { assignDestructionPositions } from './destructionScoring.js';

const shuffle = (items, random = Math.random) => {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const target = Math.floor(random() * (index + 1));
    [result[index], result[target]] = [result[target], result[index]];
  }
  return result;
};

export function randomizeDestructionTeams({
  players = [],
  teamSize = 5,
  teamLimit = 100,
  maxSearchNodes = 100000,
  random = Math.random,
} = {}) {
  if (!Number.isInteger(teamSize) || teamSize < 2) {
    return { ok: false, reason: '팀 정원 설정이 올바르지 않습니다.' };
  }
  if (players.length < teamSize * 2) {
    return { ok: false, reason: `최소 ${teamSize * 2}명의 참가자가 필요합니다.` };
  }
  if (players.length % teamSize !== 0) {
    return { ok: false, reason: `현재 ${players.length}명입니다. ${teamSize}명 단위로 참가자를 확정해야 팀 편성이 가능합니다.` };
  }

  const seen = new Set();
  const normalized = players.map(player => ({
    ...player,
    id: String(player.id || ''),
    score: Number(player.score),
  }));
  for (const player of normalized) {
    if (!player.id || seen.has(player.id) || !Number.isFinite(player.score) || player.score < 0) {
      return { ok: false, reason: '참가자 ID가 중복되었거나 점수 정보가 올바르지 않습니다.' };
    }
    seen.add(player.id);
  }

  const partyMap = new Map();
  const soloPlayers = [];
  normalized.forEach(player => {
    if (!player.partyId) {
      soloPlayers.push(player);
      return;
    }
    if (!partyMap.has(player.partyId)) partyMap.set(player.partyId, []);
    partyMap.get(player.partyId).push(player);
  });
  const parties = [...partyMap.entries()].map(([id, members]) => ({ id, members, size: members.length }));
  if (parties.some(party => party.size > teamSize)) {
    return { ok: false, reason: '기존 파티 인원이 팀 정원을 초과합니다. 파티 구성을 조정해 주세요.' };
  }

  const teamCount = normalized.length / teamSize;
  let bins = null;
  let visited = 0;
  const placeParties = (groups, draft, index = 0) => {
    if (index === groups.length) return true;
    visited += 1;
    if (visited > maxSearchNodes) return false;
    const party = groups[index];
    const candidates = shuffle(
      draft.map((bin, binIndex) => ({ bin, binIndex }))
        .filter(({ bin }) => bin.size + party.size <= teamSize),
      random,
    );
    const tried = new Set();
    for (const { bin, binIndex } of candidates) {
      if (tried.has(bin.size)) continue;
      tried.add(bin.size);
      bin.parties.push(party);
      bin.size += party.size;
      if (placeParties(groups, draft, index + 1)) return true;
      bin.parties.pop();
      bin.size -= party.size;
    }
    return false;
  };

  const shuffledParties = shuffle(parties, random);
  for (let attempt = 0; attempt < 30 && !bins; attempt += 1) {
    const draft = Array.from({ length: teamCount }, () => ({ parties: [], members: [], size: 0 }));
    if (placeParties(shuffledParties, draft)) bins = draft;
    if (visited > maxSearchNodes) break;
  }
  if (!bins) {
    return {
      ok: false,
      reason: visited > maxSearchNodes
        ? '파티 조합이 복잡해 팀을 나누지 못했습니다. 파티 구성을 조정해 주세요.'
        : '기존 파티를 유지하면서 5명씩 나눌 수 없습니다. 파티 구성을 조정해 주세요.',
    };
  }

  bins.forEach(bin => {
    bin.members = bin.parties.flatMap(party => party.members);
  });
  const shuffledSoloPlayers = shuffle(soloPlayers, random);
  shuffledSoloPlayers.forEach(player => {
    const available = bins
      .map((bin, binIndex) => ({ bin, binIndex }))
      .filter(({ bin }) => bin.size < teamSize);
    if (!available.length) return;
    const { bin } = available[Math.floor(random() * available.length)];
    bin.members.push(player);
    bin.size += 1;
  });

  if (bins.some(bin => bin.size !== teamSize)) {
    return { ok: false, reason: '남은 참가자를 모든 팀에 배치하지 못했습니다. 참가 인원과 파티 구성을 확인해 주세요.' };
  }

  const teams = bins.map((bin, index) => {
    const members = shuffle(bin.members, random);
    const positioned = assignDestructionPositions(members);
    const totalScore = Number((positioned.totalScore ?? members.reduce((sum, member) => sum + member.score, 0)).toFixed(2));
    return {
      teamNumber: index + 1,
      totalScore,
      eligible: totalScore <= teamLimit,
      positionPreferenceCost: positioned.cost,
      members: positioned.members,
      partyIds: bin.parties.map(party => party.id),
    };
  });

  const scores = teams.map(team => team.totalScore);
  const averageScore = scores.reduce((sum, score) => sum + score, 0) / scores.length;
  const variance = scores.reduce((sum, score) => sum + ((score - averageScore) ** 2), 0) / scores.length;
  return {
    ok: true,
    teamSize,
    teamCount,
    teams,
    totalPlayers: normalized.length,
    averageTeamScore: Number(averageScore.toFixed(2)),
    scoreSpread: Number((Math.max(...scores) - Math.min(...scores)).toFixed(2)),
    scoreStandardDeviation: Number(Math.sqrt(variance).toFixed(2)),
    eligibleTeams: teams.filter(team => team.eligible).length,
    totalSearchNodes: visited,
  };
}
