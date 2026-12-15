export function formatDateTimeLocal(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return localDate.toISOString().slice(0, 16);
}

export function getNextRoundNumber(results) {
  return results.reduce((max, result) => Math.max(max, Number(result.round_number) || 0), 0) + 1;
}

export function getTeamStandings(results, teamCount) {
  const rows = Array.from({ length: Number(teamCount) || 0 }, (_, index) => ({
    team: index + 1,
    games: 0,
    wins: 0,
    losses: 0,
    streak: null,
    rank: null,
    tied: false,
  }));

  const orderedResults = [...results].sort(
    (a, b) =>
      new Date(a.played_at) - new Date(b.played_at) ||
      Number(a.round_number) - Number(b.round_number),
  );

  orderedResults.forEach((result) => {
    [result.team_a_number, result.team_b_number].forEach((teamNumber) => {
      const row = rows[Number(teamNumber) - 1];
      if (!row) return;

      const won = Number(teamNumber) === Number(result.winner_team_number);
      row.games += 1;
      if (won) row.wins += 1;
      else row.losses += 1;

      row.streak = {
        type: won ? '승' : '패',
        count: row.streak?.type === (won ? '승' : '패') ? row.streak.count + 1 : 1,
      };
    });
  });

  rows.sort((a, b) => {
    const aRate = a.games ? a.wins / a.games : -1;
    const bRate = b.games ? b.wins / b.games : -1;
    return b.wins - a.wins || bRate - aRate || a.team - b.team;
  });

  let previousKey = null;
  let rank = 0;
  rows.forEach((row, index) => {
    if (!row.games) return;
    const rate = Math.round((row.wins / row.games) * 10000);
    const key = `${row.wins}:${rate}`;
    if (key !== previousKey) rank = index + 1;
    row.rank = rank;
    row.tied = rows.some(
      (other) =>
        other.team !== row.team &&
        other.games > 0 &&
        other.wins === row.wins &&
        Math.round((other.wins / other.games) * 10000) === rate,
    );
    previousKey = key;
  });

  return rows;
}

export function getHeadToHead(results) {
  const pairs = new Map();

  results.forEach((result) => {
    const teamA = Math.min(Number(result.team_a_number), Number(result.team_b_number));
    const teamB = Math.max(Number(result.team_a_number), Number(result.team_b_number));
    const key = `${teamA}-${teamB}`;
    const pair = pairs.get(key) || {
      teamA,
      teamB,
      games: 0,
      teamAWins: 0,
      teamBWins: 0,
    };

    pair.games += 1;
    if (Number(result.winner_team_number) === teamA) pair.teamAWins += 1;
    else pair.teamBWins += 1;
    pairs.set(key, pair);
  });

  return [...pairs.values()].sort(
    (a, b) => a.teamA - b.teamA || a.teamB - b.teamB,
  );
}
