export function getAuctionDeadline(room) {
  if (!room?.current_player_id) return null;

  const hasBid = Boolean(room.highest_team_id && room.last_bid_at);
  const startedAt = Date.parse(hasBid ? room.last_bid_at : room.auction_started_at || '');
  if (!Number.isFinite(startedAt)) return null;

  const seconds = Number(
    hasBid
      ? room.rebid_seconds ?? 35
      : room.first_bid_seconds ?? 50
  );
  if (!Number.isFinite(seconds) || seconds <= 0) return null;

  return startedAt + seconds * 1000;
}

export function getAuctionSecondsLeft(room, serverNowMs) {
  if (!room) return 0;

  if (room.status === 'paused') {
    const saved = Number(room.paused_remaining_seconds);
    if (room.paused_remaining_seconds != null && Number.isFinite(saved)) {
      return Math.max(0, saved);
    }

    const deadline = getAuctionDeadline(room);
    const pausedAt = Date.parse(room.paused_at || '');
    return deadline != null && Number.isFinite(pausedAt)
      ? Math.max(0, Math.ceil((deadline - pausedAt) / 1000))
      : 0;
  }

  if (room.status !== 'running') return 0;
  const deadline = getAuctionDeadline(room);
  return deadline == null
    ? 0
    : Math.max(0, Math.ceil((deadline - serverNowMs) / 1000));
}
