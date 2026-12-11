export function seedTournamentTeams(teams = []) {
  return [...teams].sort((a, b) => {
    const scoreA = Number(a.totalScore ?? a.evaluation?.totalScore ?? 0);
    const scoreB = Number(b.totalScore ?? b.evaluation?.totalScore ?? 0);
    if (scoreA !== scoreB) return scoreB - scoreA;
    return String(a.name || a.id).localeCompare(String(b.name || b.id), 'ko');
  });
}

export function validateMatchScore(scoreA, scoreB, match) {
  const a = Number(scoreA);
  const b = Number(scoreB);
  if (!match?.team_a_id || !match?.team_b_id) {
    return { valid: false, reason: '양 팀이 모두 배정된 경기만 결과를 입력할 수 있습니다.' };
  }
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0) {
    return { valid: false, reason: '점수는 0 이상의 정수로 입력해 주세요.' };
  }
  if (a === b) return { valid: false, reason: '동점은 저장할 수 없습니다. 승패를 결정해 주세요.' };
  return { valid: true, scoreA: a, scoreB: b, winnerTeamId: a > b ? match.team_a_id : match.team_b_id };
}

export function buildSingleEliminationBracket({ eventId, teams = [], idFactory = () => crypto.randomUUID() } = {}) {
  if (!eventId) throw new Error('대회 정보가 없습니다.');
  if (teams.length < 2) throw new Error('대진표를 만들려면 팀이 최소 2개 필요합니다.');
  const uniqueIds = new Set(teams.map(team => team.id));
  if (uniqueIds.size !== teams.length || teams.some(team => !team.id)) {
    throw new Error('팀 정보가 중복되었거나 올바르지 않습니다.');
  }

  const seeded = seedTournamentTeams(teams);
  const size = 2 ** Math.ceil(Math.log2(seeded.length));
  const roundCount = Math.log2(size);
  const byeCount = size - seeded.length;
  const firstRoundPairs = [];

  for (let index = 0; index < byeCount; index += 1) {
    firstRoundPairs.push([seeded[index], null]);
  }
  const remaining = seeded.slice(byeCount);
  for (let index = 0; index < remaining.length; index += 2) {
    firstRoundPairs.push([remaining[index], remaining[index + 1] || null]);
  }

  const rounds = Array.from({ length: roundCount }, (_, roundIndex) => {
    const matchCount = size / (2 ** (roundIndex + 1));
    return Array.from({ length: matchCount }, (_, matchIndex) => ({
      id: idFactory(),
      event_id: eventId,
      round_number: roundIndex + 1,
      match_number: matchIndex + 1,
      team_a_id: null,
      team_b_id: null,
      score_a: 0,
      score_b: 0,
      status: 'scheduled',
      winner_team_id: null,
      scheduled_at: null,
    }));
  });

  firstRoundPairs.forEach(([teamA, teamB], index) => {
    const match = rounds[0][index];
    match.team_a_id = teamA?.id || null;
    match.team_b_id = teamB?.id || null;
    if (Boolean(match.team_a_id) !== Boolean(match.team_b_id)) {
      match.winner_team_id = match.team_a_id || match.team_b_id;
      match.status = 'finished';
    }
  });

  for (let roundIndex = 0; roundIndex < rounds.length - 1; roundIndex += 1) {
    rounds[roundIndex].forEach(match => {
      if (!match.winner_team_id) return;
      const nextMatch = rounds[roundIndex + 1][Math.ceil(match.match_number / 2) - 1];
      if (match.match_number % 2 === 1) nextMatch.team_a_id = match.winner_team_id;
      else nextMatch.team_b_id = match.winner_team_id;
    });
  }

  return {
    rounds,
    matches: rounds.flat(),
    teamCount: seeded.length,
    roundCount,
    byeCount,
    seededTeamIds: seeded.map(team => team.id),
  };
}

export function getBracketProgress(matches = []) {
  const playable = matches.filter(match => match.team_a_id && match.team_b_id);
  const finished = matches.filter(match => match.status === 'finished');
  const live = matches.filter(match => match.status === 'live');
  const championMatch = matches.reduce((latest, match) => (
    !latest || match.round_number > latest.round_number ? match : latest
  ), null);
  const championTeamId = championMatch?.status === 'finished' ? championMatch.winner_team_id : null;
  return {
    totalMatches: playable.length,
    finishedMatches: finished.length,
    liveMatches: live.length,
    remainingMatches: Math.max(0, playable.length - finished.length),
    championTeamId,
    complete: Boolean(championTeamId),
  };
}
