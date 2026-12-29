export function buildPersonalActivity({ userId, members = [], roundResults = [], tournamentParticipants = [], tournamentResults = [], auctionHistory = [] }) {
  const ownMembers = members.filter(row => row.user_id === userId && row.status === 'approved');
  const memberByRoom = new Map(ownMembers.map(row => [row.match_room_id, row]));
  let wins = 0;
  let losses = 0;
  const activity = [];

  for (const result of roundResults) {
    const member = memberByRoom.get(result.match_room_id);
    if (result.mvp_user_id === userId) activity.push({
      id: 'match-mvp-' + result.id, type: 'mvp', title: '내전 MVP 선정',
      detail: result.round_label || (Number(result.round_number) + '회차'),
      created_at: result.played_at || result.created_at, outcome: 'mvp'
    });
    if (!member || ![Number(result.team_a_number), Number(result.team_b_number)].includes(Number(member.team_number))) continue;
    const won = Number(member.team_number) === Number(result.winner_team_number);
    if (won) wins += 1;
    else losses += 1;
    activity.push({
      id: 'round-' + result.id,
      type: 'match',
      title: won ? '내전 승리' : '내전 결과',
      detail: result.round_label || (Number(result.round_number) + '회차'),
      created_at: result.played_at || result.created_at,
      outcome: won ? 'win' : 'loss'
    });
  }

  for (const row of tournamentParticipants.filter(item => item.user_id === userId)) {
    activity.push({
      id: 'tournament-' + row.id,
      type: 'tournament',
      title: row.outcome === 'win' ? '대회 승리' : row.outcome === 'loss' ? '대회 참가' : '대회 무승부',
      detail: [row.team_name, row.member_name].filter(Boolean).join(' · '),
      created_at: row.created_at,
      outcome: row.outcome
    });
    if (row.outcome === 'win') wins += 1;
    else if (row.outcome === 'loss') losses += 1;
  }

  for (const row of tournamentResults.filter(item => item.mvp_user_id === userId)) {
    activity.push({
      id: 'mvp-' + row.id,
      type: 'mvp',
      title: 'MVP 선정',
      detail: row.title || row.winner || '대회 MVP',
      created_at: row.created_at,
      outcome: 'mvp'
    });
  }

  for (const row of auctionHistory) {
    activity.push({
      id: 'auction-' + row.id,
      type: 'auction',
      title: '경매 낙찰',
      detail: [row.team_name, row.price == null ? '' : Number(row.price) + 'P'].filter(Boolean).join(' · '),
      created_at: row.created_at,
      outcome: 'sold'
    });
  }

  activity.sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
  return {
    games: wins + losses,
    wins,
    losses,
    winRate: wins + losses ? Math.round(wins / (wins + losses) * 1000) / 10 : 0,
    mvpCount: activity.filter(item => item.type === 'mvp').length,
    auctionCount: auctionHistory.length,
    activity: activity.slice(0, 40)
  };
}

export function buildDestructionStandings(events = [], teams = [], matches = []) {
  return events.map(event => {
    const eventTeams = teams.filter(team => team.event_id === event.id);
    const standings = eventTeams.map(team => ({
      teamId: team.id,
      name: team.name,
      played: 0,
      wins: 0,
      losses: 0,
      points: 0
    }));
    const byId = new Map(standings.map(row => [row.teamId, row]));
    for (const match of matches.filter(row => row.event_id === event.id && (row.status === 'finished' || row.result_status === 'confirmed'))) {
      const a = byId.get(match.team_a_id);
      const b = byId.get(match.team_b_id);
      if (!a || !b || !match.winner_team_id) continue;
      a.played += 1;
      b.played += 1;
      if (match.winner_team_id === a.teamId) {
        a.wins += 1; a.points += 3; b.losses += 1;
      } else if (match.winner_team_id === b.teamId) {
        b.wins += 1; b.points += 3; a.losses += 1;
      }
    }
    standings.sort((a, b) => b.points - a.points || b.wins - a.wins || a.name.localeCompare(b.name, 'ko'));
    return { ...event, standings };
  }).sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
}

export function buildTeamBalance(rooms = [], members = [], ratings = []) {
  const ratingByUserGame = new Map(ratings.map(row => [row.user_id + ':' + row.game, Number(row.inhouse_rating ?? row.rank_score ?? 100)]));
  return rooms.map(room => {
    const roomMembers = members.filter(row => row.match_room_id === room.id && row.status === 'approved' && row.team_number != null);
    const teams = new Map();
    for (const member of roomMembers) {
      const key = Number(member.team_number);
      if (!teams.has(key)) teams.set(key, { teamNumber: key, members: 0, totalRating: 0 });
      const team = teams.get(key);
      team.members += 1;
      team.totalRating += ratingByUserGame.get(member.user_id + ':' + room.game) ?? 100;
    }
    const summary = [...teams.values()].map(team => ({
      ...team,
      averageRating: team.members ? Math.round(team.totalRating / team.members * 10) / 10 : 0
    })).sort((a, b) => a.teamNumber - b.teamNumber);
    const values = summary.map(team => team.averageRating);
    return {
      id: room.id,
      title: room.title,
      game: room.game,
      status: room.status,
      teams: summary,
      ratingGap: values.length > 1 ? Math.round((Math.max(...values) - Math.min(...values)) * 10) / 10 : 0,
      memberCount: roomMembers.length
    };
  }).filter(room => room.teams.length > 0);
}

export function buildUpcomingSchedule({ matchRooms = [], destructionEvents = [], destructionMatches = [], now = Date.now() }) {
  const rows = [];
  for (const room of matchRooms) {
    if (!room.scheduled_at || !['recruiting', 'closed', 'started'].includes(room.status)) continue;
    const time = new Date(room.scheduled_at).getTime();
    if (!Number.isFinite(time) || time < now - 6 * 60 * 60 * 1000) continue;
    rows.push({ id: 'room-' + room.id, title: room.title, type: '내전', status: room.status, scheduled_at: room.scheduled_at, game: room.game });
  }
  for (const event of destructionEvents) {
    if (!event.check_in_opens_at || !['recruiting', 'closed', 'ongoing'].includes(event.status)) continue;
    const time = new Date(event.check_in_opens_at).getTime();
    if (!Number.isFinite(time) || time < now - 6 * 60 * 60 * 1000) continue;
    rows.push({ id: 'checkin-' + event.id, title: event.title, type: '멸망전 체크인', status: event.status, scheduled_at: event.check_in_opens_at, game: '리그 오브 레전드' });
  }
  for (const match of destructionMatches) {
    if (!match.scheduled_at || !['scheduled', 'live'].includes(match.status)) continue;
    const time = new Date(match.scheduled_at).getTime();
    if (!Number.isFinite(time) || time < now - 6 * 60 * 60 * 1000) continue;
    rows.push({ id: 'destruction-match-' + match.id, title: '멸망전 경기 · ' + match.match_number, type: '경기 일정', status: match.status, scheduled_at: match.scheduled_at, game: '리그 오브 레전드' });
  }
  return rows.sort((a, b) => new Date(a.scheduled_at).getTime() - new Date(b.scheduled_at).getTime()).slice(0, 20);
}
