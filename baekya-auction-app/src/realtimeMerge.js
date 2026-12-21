const DEFAULT_LIMIT = Number.POSITIVE_INFINITY;

export function mergeRealtimeRows(rows = [], payload = {}, options = {}) {
  const current = Array.isArray(rows) ? rows : [];
  const event = String(payload.eventType || payload.event_type || '').toUpperCase();
  const incoming = event === 'DELETE' ? payload.old : payload.new;
  if (!incoming?.id || !['INSERT', 'UPDATE', 'DELETE'].includes(event)) return current;

  const index = current.findIndex(row => row.id === incoming.id);
  let next = current;
  if (event === 'DELETE') {
    if (index < 0) return current;
    next = current.filter(row => row.id !== incoming.id);
  } else if (index >= 0) {
    next = current.map((row, rowIndex) => rowIndex === index ? { ...row, ...incoming } : row);
  } else {
    next = [...current, incoming];
  }

  const { sortBy, descending = false, limit = DEFAULT_LIMIT } = options;
  if (sortBy) {
    next = [...next].sort((a, b) => {
      const left = a?.[sortBy];
      const right = b?.[sortBy];
      const leftValue = typeof left === 'number' ? left : Date.parse(left ?? '') || String(left ?? '');
      const rightValue = typeof right === 'number' ? right : Date.parse(right ?? '') || String(right ?? '');
      const comparison = leftValue < rightValue ? -1 : leftValue > rightValue ? 1 : 0;
      return descending ? -comparison : comparison;
    });
  }
  return Number.isFinite(limit) ? next.slice(0, Math.max(0, limit)) : next;
}

export function withRosterCounts(teams = [], players = []) {
  return teams.map(team => ({
    ...team,
    roster_count: players.filter(player =>
      player.team_id === team.id || player.captain_team_id === team.id
    ).length
  }));
}

export function isNewRealtimeInsert(rows = [], payload = {}) {
  return String(payload.eventType || payload.event_type || '').toUpperCase() === 'INSERT'
    && Boolean(payload.new?.id)
    && !rows.some(row => row.id === payload.new.id);
}
