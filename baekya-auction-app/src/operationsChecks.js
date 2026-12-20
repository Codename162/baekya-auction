export function buildOperationsChecks({ room, rooms = [], teams = [], players = [], history = [], profiles = [], workerHealth = null }) {
  const checks = [];
  const add = (id, title, detail, level = 'ok') => checks.push({ id, title, detail, level });
  const nonCaptains = players.filter((player) => !player.is_captain && player.status !== 'withdrawn');
  const unassigned = nonCaptains.filter((player) => !player.team_id && !player.captain_team_id && player.status === 'sold');
  const duplicateDiscordIds = Object.entries(nonCaptains.reduce((acc, player) => {
    if (player.discord_user_id) acc[player.discord_user_id] = (acc[player.discord_user_id] || 0) + 1;
    return acc;
  }, {})).filter(([, count]) => count > 1);
  const missingCaptains = teams.filter((team) => !team.captain_user_id);
  const duplicateCaptains = Object.entries(teams.reduce((acc, team) => { if (team.captain_user_id) acc[team.captain_user_id] = (acc[team.captain_user_id] || 0) + 1; return acc; }, {})).filter(([, count]) => count > 1);
  const teamIds = new Set(teams.map((team) => team.id));
  const invalidTeamLinks = players.filter((player) => player.status !== 'withdrawn' && ((player.team_id && !teamIds.has(player.team_id)) || (player.captain_team_id && !teamIds.has(player.captain_team_id))));
  const negativeBudgets = teams.filter((team) => Number(team.budget) < 0);
  const rosterOverflow = teams.filter((team) => {
    const count = players.filter((player) => player.status !== 'withdrawn' && (player.team_id === team.id || player.captain_team_id === team.id)).length;
    return Number(room?.team_size) > 0 && count > Number(room.team_size);
  });
  const roomIds = new Set(rooms.map((item) => item.id));
  const selectedRoomKnown = !room?.id || roomIds.has(room.id);
  const currentPlayer = room?.current_player_id ? players.find((player) => player.id === room.current_player_id) : null;

  add('room', '선택한 방 데이터', room?.id && selectedRoomKnown ? '현재 방 정보가 목록과 일치합니다.' : room?.id ? '선택한 방이 방 목록에 없습니다. 새로고침 후 다시 확인하세요.' : '방 정보가 아직 로드되지 않았습니다.', room?.id && selectedRoomKnown ? 'ok' : 'warn');
  add('teams', '팀 구성', teams.length >= 2 ? teams.length + '개 팀이 등록되어 있습니다.' : '대회 진행 전 최소 2개 팀이 필요합니다.', teams.length >= 2 ? 'ok' : 'error');
  add('captains', '팀장 지정', missingCaptains.length ? '팀장 미지정: ' + missingCaptains.map((team) => team.name).join(', ') : '모든 팀에 팀장이 지정되어 있습니다.', missingCaptains.length ? 'warn' : 'ok');
  add('captain-duplicates', '팀장 계정 중복', duplicateCaptains.length ? '여러 팀에 중복 지정된 팀장 계정이 ' + duplicateCaptains.length + '개 있습니다.' : '팀장 계정 중복이 없습니다.', duplicateCaptains.length ? 'error' : 'ok');
  add('team-links', '선수 소속 연결', invalidTeamLinks.length ? '존재하지 않는 팀을 가리키는 선수 연결이 ' + invalidTeamLinks.length + '건 있습니다.' : '모든 선수의 팀 연결이 현재 방 팀 목록과 일치합니다.', invalidTeamLinks.length ? 'error' : 'ok');
  add('budget', '팀 잔여 예산', negativeBudgets.length ? '음수 예산 팀: ' + negativeBudgets.map((team) => team.name).join(', ') : '팀 잔여 예산이 음수인 항목이 없습니다.', negativeBudgets.length ? 'error' : 'ok');
  add('roster', '팀 인원 제한', rosterOverflow.length ? '팀당 인원 설정 초과: ' + rosterOverflow.map((team) => team.name).join(', ') : '설정된 팀당 인원 제한을 초과한 팀이 없습니다.', rosterOverflow.length ? 'error' : 'ok');
  add('unassigned', '낙찰 선수 소속', unassigned.length ? '낙찰됐지만 팀 연결이 없는 선수 ' + unassigned.length + '명: ' + unassigned.map((player) => player.name).join(', ') : '낙찰 완료 선수의 팀 연결에 이상이 없습니다.', unassigned.length ? 'error' : 'ok');
  add('duplicates', 'Discord 계정 중복', duplicateDiscordIds.length ? '같은 Discord 계정이 여러 선수로 등록된 항목이 ' + duplicateDiscordIds.length + '개 있습니다.' : '현재 방에서 Discord 연결 중복이 발견되지 않았습니다.', duplicateDiscordIds.length ? 'warn' : 'ok');
  const invalidAuctionState = room?.status === 'running' && (!currentPlayer || currentPlayer.status !== 'auctioning');
  add('auction', '현재 경매 선수', invalidAuctionState ? '경매 진행 중인데 현재 선수 정보가 없거나 경매 상태가 아닙니다.' : room?.status === 'running' ? '현재 경매 선수: ' + currentPlayer.name : '현재 방은 경매 진행 상태가 아닙니다.', invalidAuctionState ? 'error' : 'ok');
  add('history', '낙찰 기록', history.length ? '현재 방에서 ' + history.length + '개의 최근 낙찰 기록을 불러왔습니다.' : '최근 낙찰 기록이 없습니다. 신규 방이면 정상일 수 있습니다.', history.length ? 'ok' : 'warn');
  add('accounts', '로그인 계정 목록', profiles.length ? profiles.length + '개 계정이 조회되었습니다.' : '계정 목록이 비어 있습니다. 권한 또는 데이터 로드를 확인하세요.', profiles.length ? 'ok' : 'warn');
  add('rooms', '전체 방 상태', rooms.length ? rooms.length + '개 방 중 ' + rooms.filter((item) => item.status === 'running').length + '개가 진행 중입니다.' : '방이 아직 생성되지 않았습니다.', rooms.length ? 'ok' : 'warn');

  if (room?.room_type === 'auction') {
    const cronJobs = workerHealth?.cron_jobs || [];
    const timeoutJobs = cronJobs.filter((job) => job.active);
    const cronHealthy = timeoutJobs.length > 0 && timeoutJobs.every((job) => job.last_status === 'succeeded');
    const cronDetail = !workerHealth
      ? '워커 상태를 아직 조회하지 못했습니다. 관리자 권한과 DB 연결을 확인하세요.'
      : !cronJobs.length
        ? '자동 진행 cron 작업이 등록되어 있지 않습니다.'
        : !timeoutJobs.length
          ? '자동 진행 cron 작업이 비활성화되어 있습니다.'
          : timeoutJobs.some((job) => job.last_status && job.last_status !== 'succeeded')
            ? '최근 cron 실행 결과에 실패가 있습니다. 실행 기록을 확인하세요.'
            : '자동 진행 cron이 등록되어 있고 최근 실행이 정상입니다.';
    add('auction-cron', '자동 진행 워커', cronDetail, cronHealthy ? 'ok' : 'error');

    const unresolvedFailures = workerHealth?.recent_failures || [];
    add('auction-worker-failures', '경매 워커 오류', unresolvedFailures.length
      ? '해결되지 않은 워커 오류가 ' + unresolvedFailures.length + '건 있습니다. 최근 오류: ' + unresolvedFailures[0].error_message
      : workerHealth ? '현재 방에 해결되지 않은 워커 오류가 없습니다.' : '워커 오류 내역을 확인할 수 없습니다.',
    unresolvedFailures.length ? 'error' : workerHealth ? 'ok' : 'warn');

    const missingGrades = nonCaptains.filter((player) => {
      if (player.status !== 'available') return false;
      if (player.grade) return false;
      const gameProfiles = Array.isArray(player.game_profiles) ? player.game_profiles : [];
      return !gameProfiles.some((profile) => profile?.grade && (!room.game || profile.game === room.game));
    });
    add('auction-grades', '선수 등급 지정', missingGrades.length
      ? '등급이 지정되지 않은 대기 선수가 ' + missingGrades.length + '명 있습니다.'
      : '대기 선수의 등급이 모두 지정되어 있습니다.',
    missingGrades.length ? 'warn' : 'ok');

    const missingStartPrices = nonCaptains.filter((player) => player.status === 'available' && !(Number(player.start_price) > 0));
    add('auction-start-prices', '선수 시작가 설정', missingStartPrices.length
      ? '시작가가 없거나 0P 이하인 대기 선수가 ' + missingStartPrices.length + '명 있습니다.'
      : '대기 선수의 시작가 설정이 확인되었습니다.',
    missingStartPrices.length ? 'error' : 'ok');

    const invalidTimers = !Number.isInteger(Number(room.first_bid_seconds)) || Number(room.first_bid_seconds) < 1
      || !Number.isInteger(Number(room.rebid_seconds)) || Number(room.rebid_seconds) < 1;
    add('auction-timers', '경매 제한 시간', invalidTimers
      ? '첫 입찰 또는 재입찰 제한 시간이 올바르게 설정되지 않았습니다.'
      : '첫 입찰 ' + room.first_bid_seconds + '초 · 재입찰 ' + room.rebid_seconds + '초로 설정되어 있습니다.',
    invalidTimers ? 'error' : 'ok');

    add('auction-round', '재경매 라운드', '현재 재경매 ' + Math.max(0, Number(room.auction_round || 1) - 1) + '차 진행 상태입니다.', 'ok');
  }
  return checks;
}
