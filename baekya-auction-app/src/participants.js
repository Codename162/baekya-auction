export function classifyRoomPlayers(players = [], { game = null, captainUserIds = [] } = {}) {
  const captainIds = new Set(captainUserIds.filter(Boolean));
  const result = {
    total: players.length,
    withdrawn: [],
    captains: [],
    tempParticipant: [],
    missingProfile: [],
    eligible: []
  };

  for (const player of players) {
    if (player.status === 'withdrawn') {
      result.withdrawn.push(player);
      continue;
    }

    if (player.is_captain || (player.discord_user_id && captainIds.has(player.discord_user_id))) {
      result.captains.push(player);
      continue;
    }

    const hasGameProfile = !game || (
      typeof player.has_game_profile === 'boolean'
        ? player.has_game_profile
        : Array.isArray(player.game_profiles) && player.game_profiles.some(item => item?.game === game)
    );

    // A room without a selected game keeps the legacy eligibility rule:
    // every non-captain, non-withdrawn player remains eligible.
    if (hasGameProfile) {
      result.eligible.push(player);
      continue;
    }

    if (!player.discord_user_id) {
      result.tempParticipant.push(player);
    } else {
      result.missingProfile.push(player);
    }
  }

  result.registered = result.total - result.withdrawn.length;
  return result;
}

export function countApplicants(requests = [], roomId = null) {
  const scoped = roomId
    ? requests.filter(request => request.room_id === roomId)
    : requests;
  const active = scoped.filter(request =>
    request.status === 'pending' || request.status === 'approved'
  );
  const uniqueUsers = new Set(active.map(request => request.user_id).filter(Boolean));
  const pendingUsers = new Set(
    scoped.filter(request => request.status === 'pending')
      .map(request => request.user_id).filter(Boolean)
  );
  return {
    totalCount: uniqueUsers.size,
    pendingCount: pendingUsers.size
  };
}

export function formatRoomSummary(classification, applicantSummary = { pendingCount: 0 }, { targetLabel = '경매 대상' } = {}) {
  const parts = [];
  if (classification.captains.length) parts.push(`팀장 ${classification.captains.length}`);
  parts.push(`${targetLabel} ${classification.eligible.length}`);
  if (classification.missingProfile.length) {
    parts.push(`프로필 미등록 ${classification.missingProfile.length}`);
  }
  if (classification.tempParticipant.length) {
    parts.push(`임시 참가자 ${classification.tempParticipant.length}`);
  }
  if (classification.withdrawn.length) parts.push(`참가 취소 ${classification.withdrawn.length}`);
  const pending = applicantSummary?.pendingCount || 0;
  return `등록 선수 ${classification.registered}명 (${parts.join(' · ')})${pending ? ` · 승인 대기 ${pending}명` : ''}`;
}
