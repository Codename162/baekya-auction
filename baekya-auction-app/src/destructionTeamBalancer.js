import { assignDestructionPositions, positionScore } from './destructionScoring.js';

const POSITIONS = ['TOP', 'JUNGLE', 'MID', 'ADC', 'SUPPORT'];

const permutations = values => {
  if (values.length <= 1) return [values];
  return values.flatMap((value, index) => permutations([
    ...values.slice(0, index), ...values.slice(index + 1),
  ]).map(rest => [value, ...rest]));
};

const playerPreferenceCost = (player, position) => {
  const preferred = Array.isArray(player.preferredPositions)
    ? player.preferredPositions.map(value => String(value).toUpperCase()).filter(value => POSITIONS.includes(value))
    : [];
  if (!preferred.length) return 2;
  const index = preferred.indexOf(position);
  return index < 0 ? 4 : index;
};

function assignPositions(players) {
  let best = null;
  for (const arrangement of permutations(POSITIONS)) {
    const cost = players.reduce((sum, player, index) => (
      sum + playerPreferenceCost(player, arrangement[index])
    ), 0);
    if (!best || cost < best.cost) best = { cost, arrangement };
  }
  return {
    cost: best?.cost ?? 0,
    members: players.map((player, index) => ({
      ...player,
      assignedPosition: best.arrangement[index],
      positionPreferenceMatched: Array.isArray(player.preferredPositions) && player.preferredPositions.length > 0
        && playerPreferenceCost(player, best.arrangement[index]) < 4,
    })),
  };
}

export function balanceDestructionTeams({
  players = [],
  teamSize = 5,
  teamLimit = 100,
  maxSearchNodes = 100000,
} = {}) {
  if (!Number.isInteger(teamSize) || teamSize < 2) {
    return { ok: false, reason: '팀 정원 설정이 올바르지 않습니다.' };
  }
  if (players.length < teamSize * 2) {
    return { ok: false, reason: `최소 ${teamSize * 2}명의 참가자가 필요합니다.` };
  }
  if (players.length % teamSize !== 0) {
    return { ok: false, reason: `현재 ${players.length}명입니다. ${teamSize}명 단위로 참가자를 확정해야 자동 편성이 가능합니다.` };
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

  const grouped = new Map();
  normalized.forEach(player => {
    const groupKey = player.partyId ? `party:${player.partyId}` : `solo:${player.id}`;
    if (!grouped.has(groupKey)) grouped.set(groupKey, []);
    grouped.get(groupKey).push(player);
  });
  const groups = [...grouped.entries()].map(([id, members]) => ({
    id,
    members,
    size: members.length,
    score: members.reduce((sum, member) => sum + member.score, 0),
  }));
  if (groups.some(group => group.size > teamSize)) {
    return { ok: false, reason: '함께 편성할 파티 인원이 팀 정원을 초과합니다.' };
  }

  groups.sort((a, b) => b.size - a.size || b.score - a.score || a.id.localeCompare(b.id));
  const teamCount = normalized.length / teamSize;
  const bins = Array.from({ length: teamCount }, () => ({ groups: [], size: 0, score: 0 }));
  let visited = 0;

  const place = index => {
    if (index === groups.length) return bins.every(bin => bin.size === teamSize);
    visited += 1;
    if (visited > maxSearchNodes) return false;
    const group = groups[index];
    const candidates = bins
      .map((bin, teamIndex) => ({ bin, teamIndex }))
      .filter(({ bin }) => bin.size + group.size <= teamSize)
      .sort((a, b) => a.bin.score - b.bin.score || a.bin.size - b.bin.size);
    const tried = new Set();
    for (const { bin, teamIndex } of candidates) {
      const signature = `${bin.size}:${bin.score.toFixed(3)}`;
      if (tried.has(signature)) continue;
      tried.add(signature);
      bin.groups.push(group);
      bin.size += group.size;
      bin.score += group.score;
      if (place(index + 1)) return true;
      bin.groups.pop();
      bin.size -= group.size;
      bin.score -= group.score;
    }
    return false;
  };

  if (!place(0)) {
    return {
      ok: false,
      reason: visited > maxSearchNodes
        ? '편성 조합이 너무 복잡합니다. 파티 구성을 조정한 뒤 다시 시도해 주세요.'
        : '현재 파티 구성으로는 모든 팀을 5명씩 나눌 수 없습니다. 일부 파티를 나누거나 합쳐 주세요.',
    };
  }

  const teamRows = bins.map((bin, index) => {
    const members = bin.groups.flatMap(group => group.members)
      .sort((a, b) => b.score - a.score || String(a.name || a.id).localeCompare(String(b.name || b.id), 'ko'));
    const positioned = assignDestructionPositions(members);
    return {
      teamNumber: index + 1,
      totalScore: Number((positioned.totalScore ?? bin.score).toFixed(2)),
      eligible: (positioned.totalScore ?? bin.score) <= teamLimit,
      positionPreferenceCost: positioned.cost,
      members: positioned.members,
      partyIds: bin.groups.filter(group => group.id.startsWith('party:')).map(group => group.id.slice(6)),
    };
  });

  const teamScores = teamRows.map(team => team.totalScore);
  const averageScore = teamScores.reduce((sum, score) => sum + score, 0) / teamScores.length;
  const scoreSpread = Math.max(...teamScores) - Math.min(...teamScores);
  const variance = teamScores.reduce((sum, score) => sum + ((score - averageScore) ** 2), 0) / teamScores.length;

  return {
    ok: true,
    teamSize,
    teamCount,
    teams: teamRows,
    totalPlayers: normalized.length,
    averageTeamScore: Number(averageScore.toFixed(2)),
    scoreSpread: Number(scoreSpread.toFixed(2)),
    scoreStandardDeviation: Number(Math.sqrt(variance).toFixed(2)),
    eligibleTeams: teamRows.filter(team => team.eligible).length,
    totalSearchNodes: visited,
  };
}

export const DESTRUCTION_POSITIONS = POSITIONS;
