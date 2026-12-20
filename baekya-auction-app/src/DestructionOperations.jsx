import React, { useCallback, useEffect, useMemo, useState } from 'react';
import './DestructionOperations.css';
import { calculateTeamScore, SCORING_RULES, positionScore, gameCountPenalty, lifetimeGameAdvantage } from './destructionScoring.js';
import { buildSingleEliminationBracket, getBracketProgress, validateMatchScore } from './destructionTournament.js';
import { balanceDestructionTeams } from './destructionTeamBalancer.js';
import { Users, Plus, UserPlus, Check, X, LogOut, Trash2, Trophy, Swords, CalendarCheck, ShieldAlert, RefreshCw, Play, Clock } from 'lucide-react';

const toLocalDateTimeInput = value => {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const pad = number => String(number).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const ACTION_LABELS = {
  no_show: '노쇼', withdrawal: '중도 포기', warning: '경고', cancellation: '참가 취소', check_in: '출석 확인',
};
const messageFor = error => ({
  approved_registration_required: '참가 승인된 회원만 파티를 만들거나 가입 신청할 수 있습니다.',
  already_in_party: '이미 다른 파티에 가입했거나 가입 신청 중입니다.',
  party_full: '파티 정원이 가득 찼습니다. (5명)',
  party_request_exists: '이미 이 파티에 가입 신청한 상태입니다.',
  event_not_recruiting: '현재 파티 모집 기간이 아닙니다.',
  party_in_bracket: '대진표에 포함된 파티는 해산할 수 없습니다.',
  event_must_be_closed: '모집을 마감한 뒤 AI 팀 편성을 확정할 수 있습니다.',
  pending_party_requests: '아직 처리되지 않은 파티 가입 신청이 있습니다. 먼저 승인 또는 거절해 주세요.',
  each_team_must_have_five_members: '모든 팀은 정확히 5명이어야 합니다.',
  duplicate_or_invalid_registration_assignment: '참가자가 중복 배정되었거나 팀 구성이 올바르지 않습니다.',
  team_member_not_eligible: '승인되지 않았거나 참가 가능한 상태가 아닌 회원이 포함되어 있습니다.',
  approved_participant_missing: '승인된 참가자 중 팀에 배정되지 않은 회원이 있습니다.',
  party_member_missing: '기존 파티원이 편성안에서 누락되었습니다.',
  party_would_be_split: '기존 파티원이 서로 다른 팀으로 나뉘었습니다.',
  matches_already_created: '대진표가 생성된 뒤에는 AI 팀 편성을 변경할 수 없습니다.',
  team_score_exceeds_limit: '100점을 초과하는 팀이 포함되어 있어 편성을 확정할 수 없습니다.',
  unverified_player_score: '티어 또는 포지션 점수를 확인할 수 없는 참가자가 있습니다.',
  checkin_not_available: '현재 체크인을 진행할 수 없는 대회 상태입니다.',
  checkin_window_not_configured: '운영진이 체크인 시간을 아직 설정하지 않았습니다.',
  checkin_not_open: '체크인 시작 시간이 되지 않았습니다.',
  checkin_window_closed: '체크인 마감 시간이 지났습니다.',
  registration_not_checkin_eligible: '현재 출석 확인이 가능한 참가 상태가 아닙니다.',
  checkin_approved_registration_required: '참가 승인된 회원만 체크인할 수 있습니다.',
  invalid_match_score: '경기 점수는 동점이 아닌 0 이상의 정수로 입력해 주세요.',
  match_not_found: '경기 정보를 찾을 수 없습니다.',
  match_not_live: '경기가 시작된 뒤에만 결과를 제출할 수 있습니다.',
  match_not_ready: '양 팀이 모두 배정된 경기만 결과를 제출할 수 있습니다.',
  match_result_already_reported: '이미 결과가 제출되었거나 확정된 경기입니다.',
  opponent_confirmation_required: '결과를 제출한 팀이 아닌 상대 팀만 확인할 수 있습니다.',
  no_pending_match_result: '상대 팀이 제출한 확인 대기 결과가 없습니다.',
  next_match_already_started: '다음 라운드 경기가 이미 시작되어 결과를 확정할 수 없습니다.',
  reported_score_missing: '제출된 점수가 없어 결과를 확정할 수 없습니다.',
  forbidden: '권한이 없습니다.',
})[String(error?.message || '').split(':').pop().trim()] || error?.message || '요청을 처리하지 못했습니다.';

export default function DestructionOperations({ supabase, session, profile, event, registrations = [], onRefresh }) {
  const isAdmin = profile?.role === 'admin';
  const [parties, setParties] = useState([]);
  const [matches, setMatches] = useState([]);
  const [actions, setActions] = useState([]);
  const [partyName, setPartyName] = useState('');
  const [reason, setReason] = useState('');
  const [actionType, setActionType] = useState('warning');
  const [selectedRegistration, setSelectedRegistration] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [scores, setScores] = useState({});
  const [scheduleInputs, setScheduleInputs] = useState({});
  const [balanceDraft, setBalanceDraft] = useState(null);
  const [reportScores, setReportScores] = useState({});
  const [checkInOpen, setCheckInOpen] = useState('');
  const [checkInClose, setCheckInClose] = useState('');
  const [activeOpsTab, setActiveOpsTab] = useState('party');

  const load = useCallback(async () => {
    if (!event?.id || !session?.user?.id) { setParties([]); setMatches([]); return; }
    const [partyResult, matchResult, actionResult] = await Promise.all([
      supabase.rpc('get_lol_destruction_parties', { p_event_id: event.id }),
      supabase.from('lol_destruction_matches').select('*').eq('event_id', event.id)
        .order('round_number').order('match_number'),
      isAdmin
        ? supabase.from('lol_destruction_disciplinary_actions').select('*').eq('event_id', event.id).order('created_at', { ascending: false }).limit(100)
        : Promise.resolve({ data: [], error: null }),
    ]);
    if (partyResult.error) setError(messageFor(partyResult.error));
    else setParties(partyResult.data || []);
    if (matchResult.error) setError(matchResult.error.message);
    else setMatches(matchResult.data || []);
    if (actionResult.error) setError(actionResult.error.message);
    else setActions(actionResult.data || []);
  }, [supabase, session?.user?.id, event?.id, event?.rules, isAdmin]);

  useEffect(() => { setActiveOpsTab(event?.status === 'ongoing' ? 'matches' : 'party'); }, [event?.id]);

  useEffect(() => {
    setCheckInOpen(toLocalDateTimeInput(event?.check_in_opens_at));
    setCheckInClose(toLocalDateTimeInput(event?.check_in_closes_at));
  }, [event?.id, event?.check_in_opens_at, event?.check_in_closes_at]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const handler = e => {
      if (String(e.detail?.table || '').startsWith('lol_destruction_')) load();
    };
    window.addEventListener('baekya:data-changed', handler);
    return () => window.removeEventListener('baekya:data-changed', handler);
  }, [load]);

  const partyGroups = useMemo(() => {
    const groups = new Map();
    parties.forEach(row => {
      if (!groups.has(row.team_id)) groups.set(row.team_id, {
        id: row.team_id, eventId: row.event_id, name: row.party_name,
        captainId: row.captain_user_id, createdAt: row.created_at, members: [],
      });
      if (row.membership_id) groups.get(row.team_id).members.push(row);
    });
    return [...groups.values()];
  }, [parties]);
  const myPartyMembership = parties.find(row => row.member_user_id === session?.user?.id &&
    ['pending','approved'].includes(row.membership_status));
  const myRegistration = registrations.find(row => row.user_id === session?.user?.id);
  const approvedRegistration = myRegistration?.verification_status === 'approved' && ['registered', 'checked_in'].includes(myRegistration.attendance_status || 'registered');
  const activeMember = m => m.membership_status === 'approved' && ['registered','checked_in'].includes(m.attendance_status || 'registered');
  const teamEvaluations = useMemo(() => partyGroups.map(party => {
    const active = party.members.filter(activeMember);
    const evaluation = calculateTeamScore(active.map(member => {
      const registration = registrations.find(row => row.id === member.registration_id);
      return {
        member_user_id: member.member_user_id,
        riot_id: member.riot_id,
        tier: registration?.tier || member.tier,
        peakTier: registration?.peak_tier || member.peak_tier,
        games: registration?.current_season_solo_games ?? member.current_season_solo_games,
        lifetimeGames: registration?.lifetime_solo_games ?? member.lifetime_solo_games ?? 0,
        preferredPositions: registration?.preferred_positions || [],
      };
    }));
    return { ...party, activeMembers: active, evaluation };
  }), [partyGroups, registrations, activeMember]);
  const readyParties = teamEvaluations.filter(p => p.evaluation.eligible);
  const pendingPartyRequests = parties.filter(row => row.membership_status === 'pending').length;
  const checkedInCount = registrations.filter(row => row.verification_status === 'approved' && row.attendance_status === 'checked_in').length;
  const eligibleApprovedCount = registrations.filter(row => row.verification_status === 'approved' && ['registered','checked_in'].includes(row.attendance_status || 'registered')).length;
  const finishedMatchCount = matches.filter(match => match.status === 'finished').length;
  const liveMatchCount = matches.filter(match => match.status === 'live').length;
  const nextOperation = event.status === 'recruiting'
    ? (isAdmin && registrations.some(row => row.verification_status === 'pending') ? '참가 신청 검토' : '5인 파티 구성')
    : event.status === 'closed' && !matches.length ? 'AI 팀 편성 확정 및 대진표 생성'
      : liveMatchCount ? '경기 결과 제출·상대 팀 확인'
        : matches.length && finishedMatchCount === matches.length ? '대회 결과 확인 완료'
          : '체크인 및 경기 일정 확인';

  const runRpc = async (name, args, successText) => {
    setBusy(true); setError(''); setNotice('');
    const { data, error: rpcError } = await supabase.rpc(name, args);
    if (rpcError) setError(messageFor(rpcError));
    else { setNotice(successText); await load(); onRefresh?.(); }
    setBusy(false);
    return !rpcError ? data : null;
  };

  const createParty = async e => {
    e.preventDefault();
    if (!partyName.trim()) return;
    const result = await runRpc('create_lol_destruction_party', { p_event_id: event.id, p_name: partyName.trim() }, '파티를 만들고 파티장으로 등록했습니다.');
    if (result) setPartyName('');
  };
  const joinParty = id => runRpc('request_lol_destruction_party_join', { p_team_id: id }, '파티 가입 신청을 보냈습니다. 파티장의 승인을 기다려 주세요.');
  const reviewJoin = (id, approve) => runRpc('review_lol_destruction_party_member', { p_membership_id: id, p_approve: approve }, approve ? '파티 가입을 승인했습니다.' : '파티 가입 신청을 거절했습니다.');
  const leaveParty = id => {
    if (!window.confirm('이 파티에서 나갈까요?')) return;
    runRpc('leave_lol_destruction_party', { p_membership_id: id }, '파티에서 나왔습니다.');
  };
  const disbandParty = id => {
    if (!window.confirm('파티를 해산할까요? 파티원도 모두 파티에서 나가게 됩니다.')) return;
    runRpc('disband_lol_destruction_party', { p_team_id: id }, '파티를 해산했습니다.');
  };



  const applyAutoBalance = async () => {
    if (!balanceDraft) return;
    if (event.status !== 'closed') {
      setError('참가 모집을 마감한 뒤 AI 팀 편성을 확정할 수 있습니다.');
      return;
    }
    if (balanceDraft.unverifiedCount > 0 || balanceDraft.eligibleTeams !== balanceDraft.teamCount) {
      setError('모든 참가자의 티어를 확인하고 모든 팀이 100점 이하일 때 확정할 수 있습니다.');
      return;
    }
    if (!window.confirm(`AI가 구성한 ${balanceDraft.teamCount}개 팀을 확정할까요? 기존 파티원은 같은 팀에 유지되며, 파티 구성은 새 AI 팀으로 전환됩니다.`)) return;
    setBusy(true); setError(''); setNotice('');
    const { data, error: applyError } = await supabase.rpc('apply_lol_destruction_ai_teams', {
      p_event_id: event.id,
      p_teams: balanceDraft.teams.map(team => ({
        registration_ids: team.members.map(member => member.id),
        assigned_positions: Object.fromEntries(team.members.map(member => [member.id, member.assignedPosition])),
      })),
    });
    if (applyError) {
      setError(messageFor(applyError));
    } else {
      setNotice(`AI 팀 편성 확정 완료 · ${data?.team_count ?? balanceDraft.teamCount}팀 · ${data?.member_count ?? balanceDraft.totalPlayers}명`);
      setBalanceDraft(null);
      await load();
      onRefresh?.();
    }
    setBusy(false);
  };

  const previewAutoBalance = () => {
    if (matches.length) {
      setError('대진표가 생성된 뒤에는 팀 구성을 변경할 수 없습니다.');
      return;
    }
    const partyByRegistration = new Map();
    partyGroups.forEach(party => {
      party.members.filter(activeMember).forEach(member => {
        partyByRegistration.set(member.registration_id, { partyId: party.id, partyName: party.name });
      });
    });
    const candidates = registrations.filter(row =>
      row.verification_status === 'approved' &&
      ['registered', 'checked_in'].includes(row.attendance_status || 'registered')
    );
    const players = [];
    const unverified = [];
    candidates.forEach(row => {
      const effectiveTier = row.peak_tier || row.tier;
      const averageBaseScore = ['TOP','JUNGLE','MID','ADC','SUPPORT'].reduce((sum, position) => sum + (positionScore(effectiveTier, position) || 0), 0) / 5;
      const games = Number(row.current_season_solo_games ?? 0);
      const gamePenalty = gameCountPenalty(effectiveTier, games);
      const lifetimeGames = Number(row.lifetime_solo_games ?? 0);
      const gameAdvantage = lifetimeGameAdvantage(lifetimeGames);
      const averageScore = averageBaseScore + gamePenalty - gameAdvantage;
      if (!averageBaseScore || gamePenalty === null) {
        unverified.push(row.riot_id || row.id);
        return;
      }
      const party = partyByRegistration.get(row.id);
      players.push({
        id: row.id,
        userId: row.user_id,
        name: partyGroups.flatMap(group => group.members).find(member => member.registration_id === row.id)?.discord_username || row.riot_id,
        tier: row.tier,
        peakTier: row.peak_tier,
        score: averageScore,
        baseScore: averageBaseScore,
        gamePenalty,
        gameAdvantage,
        lifetimeGames,
        games,
        preferredPositions: row.preferred_positions || [],
        partyId: party?.partyId || null,
        partyName: party?.partyName || '',
      });
    });
    const result = balanceDestructionTeams({ players, teamLimit: SCORING_RULES.teamLimit });
    if (!result.ok) {
      setBalanceDraft(null);
      setError(result.reason);
      return;
    }
    setError('');
    setBalanceDraft({ ...result, unverifiedCount: unverified.length, candidateCount: candidates.length });
    setNotice(`AI 팀 편성 미리보기 완료 · ${result.teamCount}팀 · 파티 유지 ${result.teams.reduce((sum, team) => sum + team.partyIds.length, 0)}개${unverified.length ? ` · 정보 확인 필요 ${unverified.length}명 제외` : ''}`);
  };

  const generateBracket = async () => {
    if (matches.length) { setError('이미 대진표가 있습니다. 기존 대진표를 먼저 확인해 주세요.'); return; }
    if (readyParties.length < 2) { setError('승인된 파티원이 5명인 파티가 최소 2개 필요합니다.'); return; }
    if (!window.confirm(`${readyParties.length}개 파티로 단판 토너먼트 대진표를 생성할까요? 상위 점수 팀은 부전승 우선권을 받습니다.`)) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const bracket = buildSingleEliminationBracket({
        eventId: event.id,
        teams: readyParties.map(party => ({
          id: party.id, name: party.name, totalScore: party.evaluation.totalScore,
        })),
      });
      const { error: insertError } = await supabase.from('lol_destruction_matches').insert(bracket.matches);
      if (insertError) setError(insertError.message);
      else {
        setNotice(`단판 토너먼트 대진표 생성 완료 · ${bracket.teamCount}팀 · ${bracket.roundCount}라운드 · 부전승 ${bracket.byeCount}팀`);
        await load();
      }
    } catch (bracketError) {
      setError(bracketError.message || '대진표를 생성하지 못했습니다.');
    }
    setBusy(false);
  };

  const saveMatch = async match => {
    if (match.status === 'finished') {
      setError('이미 확정된 경기입니다. 결과를 중복 변경하지 않도록 잠금 처리했습니다.');
      return;
    }
    const input = scores[match.id] || {};
    const result = validateMatchScore(input.a ?? match.score_a, input.b ?? match.score_b, match);
    if (!result.valid) { setError(result.reason); return; }
    const next = matches.find(item => item.round_number === match.round_number + 1 && item.match_number === Math.ceil(match.match_number / 2));
    if (next && next.status !== 'scheduled') {
      setError('다음 라운드 경기가 이미 시작되었거나 종료되어 이전 경기 결과를 변경할 수 없습니다.');
      return;
    }
    setBusy(true); setError(''); setNotice('');
    const { error: updateError } = await supabase.from('lol_destruction_matches')
      .update({
        score_a: result.scoreA, score_b: result.scoreB,
        winner_team_id: result.winnerTeamId, status: 'finished',
        reported_score_a: result.scoreA, reported_score_b: result.scoreB,
        result_reported_by: null, result_reported_team_id: null, result_reported_at: null,
        result_status: 'confirmed', result_confirmed_by: session.user.id,
        result_confirmed_at: new Date().toISOString(), result_note: null,
        updated_at: new Date().toISOString(),
      }).eq('id', match.id);
    if (updateError) setError(updateError.message);
    else {
      let advanceFailed = false;
      if (next) {
        const field = match.match_number % 2 === 1 ? 'team_a_id' : 'team_b_id';
        const { error: advanceError } = await supabase.from('lol_destruction_matches')
          .update({ [field]: result.winnerTeamId, updated_at: new Date().toISOString() }).eq('id', next.id);
        if (advanceError) {
          setError('경기 결과는 저장했지만 다음 라운드 진출팀 반영에 실패했습니다: ' + advanceError.message);
          advanceFailed = true;
        }
      } else {
        await supabase.from('lol_destruction_events').update({
          status: 'finished', updated_at: new Date().toISOString(),
        }).eq('id', event.id);
      }
      if (!advanceFailed) setNotice('경기 결과 확정 · 승리팀이 다음 라운드에 자동 진출했습니다.');
      await load(); onRefresh?.();
    }
    setBusy(false);
  };

  const reportMatchResult = async match => {
    const input = reportScores[match.id] || {};
    if (String(input.a ?? '') === '' || String(input.b ?? '') === '') {
      setError('양 팀의 점수를 모두 입력해 주세요.');
      return;
    }
    const result = validateMatchScore(input.a, input.b, match);
    if (!result.valid) { setError(result.reason); return; }
    setBusy(true); setError(''); setNotice('');
    const { error: reportError } = await supabase.rpc('submit_lol_destruction_match_result', {
      p_match_id: match.id,
      p_score_a: result.scoreA,
      p_score_b: result.scoreB,
      p_note: null,
    });
    if (reportError) setError(messageFor(reportError));
    else {
      setNotice('경기 결과를 제출했습니다. 상대 팀의 확인을 기다립니다.');
      await load(); onRefresh?.();
    }
    setBusy(false);
  };

  const confirmMatchResult = async (match, confirm) => {
    if (!window.confirm(confirm ? '상대 팀이 제출한 경기 결과가 맞습니까?' : '제출된 경기 결과에 이의를 제기할까요?')) return;
    setBusy(true); setError(''); setNotice('');
    const { error: confirmError } = await supabase.rpc('confirm_lol_destruction_match_result', {
      p_match_id: match.id,
      p_confirm: confirm,
      p_note: confirm ? null : '상대 팀이 제출한 점수에 이의가 있습니다.',
    });
    if (confirmError) setError(messageFor(confirmError));
    else {
      setNotice(confirm
        ? '경기 결과를 확인했습니다. 승리팀이 다음 라운드로 자동 진출합니다.'
        : '결과에 이의를 제기했습니다. 운영진이 최종 결과를 확인합니다.');
      await load(); onRefresh?.();
    }
    setBusy(false);
  };

  const startMatch = async match => {
    if (!match.team_a_id || !match.team_b_id || match.status !== 'scheduled') return;
    setBusy(true); setError(''); setNotice('');
    const { error: matchError } = await supabase.from('lol_destruction_matches')
      .update({ status: 'live', updated_at: new Date().toISOString() }).eq('id', match.id);
    if (matchError) setError(matchError.message);
    else {
      if (event.status === 'closed') {
        await supabase.from('lol_destruction_events').update({
          status: 'ongoing', updated_at: new Date().toISOString(),
        }).eq('id', event.id);
      }
      setNotice(`${match.round_number}라운드 ${match.match_number}경기를 시작했습니다.`);
      await load(); onRefresh?.();
    }
    setBusy(false);
  };

  const saveSchedule = async match => {
    const value = scheduleInputs[match.id] ?? (match.scheduled_at ? toLocalDateTimeInput(match.scheduled_at) : '');
    const scheduledAt = value ? new Date(value).toISOString() : null;
    if (value && !Number.isFinite(Date.parse(value))) {
      setError('경기 일정을 올바르게 입력해 주세요.');
      return;
    }
    setBusy(true); setError(''); setNotice('');
    const { error: scheduleError } = await supabase.from('lol_destruction_matches')
      .update({ scheduled_at: scheduledAt, updated_at: new Date().toISOString() }).eq('id', match.id);
    if (scheduleError) setError(scheduleError.message);
    else { setNotice('경기 일정을 저장했습니다.'); await load(); }
    setBusy(false);
  };

  const saveCheckInWindow = async () => {
    if (!checkInOpen || !checkInClose) {
      setError('체크인 시작과 마감 시간을 모두 설정해 주세요.');
      return;
    }
    const opensAt = new Date(checkInOpen);
    const closesAt = new Date(checkInClose);
    if (!Number.isFinite(opensAt.getTime()) || !Number.isFinite(closesAt.getTime()) || closesAt <= opensAt) {
      setError('체크인 마감 시간은 시작 시간보다 늦어야 합니다.');
      return;
    }
    setBusy(true); setError(''); setNotice('');
    const { error: updateError } = await supabase.from('lol_destruction_events').update({
      check_in_opens_at: opensAt.toISOString(),
      check_in_closes_at: closesAt.toISOString(),
      updated_at: new Date().toISOString(),
    }).eq('id', event.id);
    if (updateError) setError(updateError.message);
    else {
      setNotice('체크인 시간을 저장했습니다. 마감 후 미체크인 승인 참가자는 자동으로 노쇼 처리됩니다.');
      await onRefresh?.();
    }
    setBusy(false);
  };

  const checkIn = async () => {
    setBusy(true); setError(''); setNotice('');
    const { data, error: checkInError } = await supabase.rpc('check_in_lol_destruction_event', {
      p_event_id: event.id,
    });
    if (checkInError) setError(messageFor(checkInError));
    else {
      setNotice(data?.already_checked_in ? '이미 출석 확인이 완료되었습니다.' : '출석 체크인이 완료되었습니다.');
      await load(); onRefresh?.();
    }
    setBusy(false);
  };

  const setEventStatus = async status => {
    setBusy(true); setError(''); setNotice('');
    const { error: updateError } = await supabase.from('lol_destruction_events')
      .update({ status, updated_at: new Date().toISOString() }).eq('id', event.id);
    if (updateError) setError(updateError.message);
    else { setNotice(status === 'closed' ? '참가 모집을 마감했습니다.' : status === 'ongoing' ? '대회를 시작했습니다.' : '대회 상태를 변경했습니다.'); await onRefresh?.(); }
    setBusy(false);
  };

  const recordAction = async () => {
    if (!selectedRegistration) { setError('대상 참가자를 선택해 주세요.'); return; }
    setBusy(true); setError(''); setNotice('');
    const { error: actionError } = await supabase.rpc('record_lol_destruction_action', {
      p_registration_id: selectedRegistration, p_action_type: actionType, p_reason: reason.trim(),
    });
    if (actionError) setError(messageFor(actionError));
    else { setNotice(`${ACTION_LABELS[actionType]} 기록을 저장했습니다.`); setReason(''); await load(); await onRefresh?.(); }
    setBusy(false);
  };

  const teamName = id => partyGroups.find(p => p.id === id)?.name || '미정';
  const myTeamId = partyGroups.find(party => party.members.some(member =>
    member.member_user_id === session?.user?.id && member.membership_status === 'approved'
  ))?.id || null;
  const matchRows = matches.map(match => ({
    ...match,
    teamAName: teamName(match.team_a_id),
    teamBName: teamName(match.team_b_id),
    mySide: myTeamId && match.team_a_id === myTeamId ? 'a' : myTeamId && match.team_b_id === myTeamId ? 'b' : null,
  }));
  const bracketRounds = [...new Set(matchRows.map(match => match.round_number))]
    .sort((a, b) => a - b)
    .map(roundNumber => ({
      roundNumber,
      matches: matchRows.filter(match => match.round_number === roundNumber),
    }));
  const bracketProgress = getBracketProgress(matches);
  const canManage = isAdmin;

  if (!event) return null;
  return <div className="destruction-operations">
    {error && <div className="alert">{error}</div>}
    {notice && <div className="success">{notice}</div>}
    <nav className="destruction-ops-tabs" aria-label="운영 단계">
      <button type="button" className={activeOpsTab === 'party' ? 'active' : ''} aria-pressed={activeOpsTab === 'party'} onClick={() => setActiveOpsTab('party')}><Users size={14}/> 파티 구성 <small>{partyGroups.length}</small></button>
      {isAdmin && <button type="button" className={activeOpsTab === 'teams' ? 'active' : ''} aria-pressed={activeOpsTab === 'teams'} onClick={() => setActiveOpsTab('teams')}><Swords size={14}/> AI 팀 편성 <small>{readyParties.length}</small></button>}
      <button type="button" className={activeOpsTab === 'matches' ? 'active' : ''} aria-pressed={activeOpsTab === 'matches'} onClick={() => setActiveOpsTab('matches')}><Trophy size={14}/> 출석·경기 <small>{finishedMatchCount}/{matches.length}</small></button>
      {isAdmin && <button type="button" className={activeOpsTab === 'admin' ? 'active' : ''} aria-pressed={activeOpsTab === 'admin'} onClick={() => setActiveOpsTab('admin')}><ShieldAlert size={14}/> 운영 관리</button>}
    </nav>
    <section className="destruction-flow-overview" aria-label="운영 진행 현황">
      <div className="destruction-flow-top"><div><span className="destruction-guide-kicker">EVENT WORKFLOW</span><strong>진행 현황</strong></div><span className="destruction-flow-next">다음 단계 · {nextOperation}</span></div>
      <div className="destruction-flow-metrics">
        <div><strong>{registrations.length}</strong><span>전체 신청</span></div>
        <div><strong>{eligibleApprovedCount}</strong><span>참가 가능</span></div>
        <div><strong>{partyGroups.length}</strong><span>생성 파티</span></div>
        <div><strong>{readyParties.length}</strong><span>팀 기준 통과</span></div>
        <div><strong>{checkedInCount}/{eligibleApprovedCount}</strong><span>출석 확인</span></div>
        <div><strong>{finishedMatchCount}/{matches.length}</strong><span>경기 완료</span></div>
      </div>
      {(pendingPartyRequests > 0 || (isAdmin && registrations.some(row => row.verification_status === 'pending'))) && <p className="destruction-flow-alert">
        {pendingPartyRequests > 0 ? `파티 가입 승인 대기 ${pendingPartyRequests}건` : ''}
        {pendingPartyRequests > 0 && isAdmin && registrations.some(row => row.verification_status === 'pending') ? ' · ' : ''}
        {isAdmin && registrations.some(row => row.verification_status === 'pending') ? `참가 신청 검토 대기 ${registrations.filter(row => row.verification_status === 'pending').length}명` : ''}
      </p>}
    </section>

    {activeOpsTab === 'party' && <>
    <section className="destruction-create destruction-parties">
      <div className="destruction-section-heading"><div><strong><Users size={17}/> 회원 파티 모집</strong><p className="tiny">참가 승인된 회원이 직접 파티를 만들고, 다른 회원의 가입 신청을 승인합니다. 파티 정원은 파티장 포함 5명입니다.</p></div><span className="pill">{partyGroups.length}개 파티</span></div>
      {event.status === 'recruiting' && approvedRegistration && !myPartyMembership && <form className="destruction-party-create" onSubmit={createParty}>
        <label className="field">파티 이름<input value={partyName} onChange={e => setPartyName(e.target.value)} maxLength={40} placeholder="예: 달빛 1팀" required/></label>
        <button className="btn primary" disabled={busy || !partyName.trim()}><Plus size={15}/> 파티 만들기</button>
      </form>}
      {myPartyMembership && <p className="tiny">현재 가입 상태: <strong>{myPartyMembership.party_name}</strong> · {myPartyMembership.membership_status === 'pending' ? '파티장 승인 대기' : '파티 소속'}</p>}
      {partyGroups.length === 0 ? <div className="empty">아직 생성된 파티가 없습니다.</div> : <div className="destruction-party-grid">
        {teamEvaluations.map(party => {
          const approved = party.activeMembers;
          const scoreByUser = new Map(party.evaluation.players.map(item => [item.member_user_id, item]));
          const pending = party.members.filter(m => m.membership_status === 'pending');
          const mine = party.members.find(m => m.member_user_id === session?.user?.id);
          const isCaptain = party.captainId === session?.user?.id;
          const canJoin = event.status === 'recruiting' && approvedRegistration && !myPartyMembership && approved.length + pending.length < 5;
          return <article className="destruction-party-card" key={party.id}>
            <div className="destruction-section-heading"><div><strong>{party.name}</strong><p className="tiny">{isCaptain ? '내가 만든 파티' : '파티장: ' + (party.members.find(m => m.member_user_id === party.captainId)?.discord_username || '회원')}</p><p className="destruction-party-scoreline">{party.evaluation.totalScore === null ? '팀 점수 산정 대기' : `팀 총점 ${party.evaluation.totalScore}/100점`} · <strong className={party.evaluation.eligible ? 'score-approved' : 'score-ineligible'}>{party.evaluation.eligible ? '참가 기준 통과' : party.evaluation.complete ? (party.evaluation.valid ? '100점 초과' : '점수 확인 필요') : '5명 구성 필요'}</strong></p></div><span className="pill">{approved.length}/5명</span></div>
            <div className="destruction-party-roster">
              {party.members.map(member => <div className="destruction-party-member" key={member.membership_id}>
                {member.avatar_url ? <img src={member.avatar_url} alt=""/> : <span className="destruction-avatar destruction-avatar-fallback"><Users size={14}/></span>}
                <div className="grow"><strong>{member.discord_username || '백야 회원'} {member.member_user_id === party.captainId && '👑'}</strong><small>{member.riot_id} · 최고 {member.peak_tier || member.tier}</small>{scoreByUser.get(member.member_user_id)?.score != null && <small>{({TOP:'탑',JUNGLE:'정글',MID:'미드',ADC:'원딜',SUPPORT:'서폿'})[scoreByUser.get(member.member_user_id).assignedPosition]} · {scoreByUser.get(member.member_user_id).score}점</small>}</div>
                <span className={'event-status ' + member.membership_status}>{member.membership_status === 'approved' ? (member.attendance_status === 'no_show' ? '노쇼' : member.attendance_status === 'withdrawn' ? '중도 포기' : member.attendance_status === 'cancelled' ? '취소' : '가입') : member.membership_status === 'pending' ? '대기' : '거절'}</span>
                {isCaptain && member.membership_status === 'pending' && <span className="destruction-party-actions">
                  <button className="btn ghost" type="button" disabled={busy} onClick={() => reviewJoin(member.membership_id,true)} title="승인"><Check size={14}/></button>
                  <button className="btn danger" type="button" disabled={busy} onClick={() => reviewJoin(member.membership_id,false)} title="거절"><X size={14}/></button>
                </span>}
                {event.status === 'recruiting' && mine?.membership_id === member.membership_id && member.member_user_id !== party.captainId && <button className="btn ghost" type="button" disabled={busy} onClick={() => leaveParty(member.membership_id)}><LogOut size={14}/> 나가기</button>}
              </div>)}
            </div>
            {canJoin && <button className="btn ghost" type="button" disabled={busy} onClick={() => joinParty(party.id)}><UserPlus size={14}/> 가입 신청</button>}
            {isCaptain && event.status === 'recruiting' && <button className="btn danger" type="button" disabled={busy} onClick={() => disbandParty(party.id)}><Trash2 size={14}/> 파티 해산</button>}
          </article>;
        })}
      </div>}
    </section>

    </>}

    {activeOpsTab === 'teams' && <>
    {isAdmin && !matches.length && <section className="destruction-create destruction-ai-balance">
      <div className="destruction-section-heading"><div><strong><Users size={17}/> AI 자동 팀 편성</strong><p className="tiny">승인된 참가자를 대상으로 티어별 포지션 점수와 희망 포지션을 반영합니다. 미리보기에서는 기존 파티를 해체하지 않고 같은 파티원을 한 팀으로 유지합니다.</p></div><span className="pill">5명 × 팀 수</span></div>
      <div className="destruction-inline-actions">
        <button className="btn primary" type="button" disabled={busy} onClick={previewAutoBalance}><Swords size={15}/> AI 팀 밸런스 미리보기</button>
        {balanceDraft && <button className="btn ghost" type="button" onClick={() => setBalanceDraft(null)}>미리보기 닫기</button>}
        {balanceDraft && <button className="btn primary" type="button" disabled={busy || event.status !== 'closed' || balanceDraft.unverifiedCount > 0 || balanceDraft.eligibleTeams !== balanceDraft.teamCount} onClick={applyAutoBalance}>AI 팀 편성 확정</button>}
      </div>
      {balanceDraft && <>
        <div className="destruction-balance-summary">
          <span><strong>{balanceDraft.totalPlayers}명</strong><small>편성 참가자</small></span>
          <span><strong>{balanceDraft.teamCount}팀</strong><small>자동 구성</small></span>
          <span><strong>{balanceDraft.scoreSpread}점</strong><small>팀 점수 차이</small></span>
          <span><strong>{balanceDraft.eligibleTeams}/{balanceDraft.teamCount}</strong><small>100점 이하 팀</small></span>
          {balanceDraft.unverifiedCount > 0 && <span><strong>{balanceDraft.unverifiedCount}명</strong><small>티어·판수 확인 필요</small></span>}
        </div>
        <div className="destruction-ai-team-grid">
          {balanceDraft.teams.map(team => <article className="destruction-ai-team" key={team.teamNumber}>
            <div className="destruction-section-heading"><strong>AI {team.teamNumber}팀</strong><span className={'event-status ' + (team.eligible ? 'approved' : 'rejected')}>{team.totalScore}/100점 · {team.eligible ? '기준 통과' : '점수 초과'}</span></div>
            {team.members.map(member => <div className="destruction-ai-member" key={member.id}>
              <span className="destruction-ai-role">{({ TOP:'탑', JUNGLE:'정글', MID:'미드', ADC:'원딜', SUPPORT:'서폿' })[member.assignedPosition]}</span>
              <span className="grow"><strong>{member.name}</strong><small>{member.partyName ? `파티 · ${member.partyName}` : '개인 참가'}{member.positionPreferenceMatched ? ' · 희망 포지션 반영' : ' · 포지션 조정'}</small></span>
              <strong>{member.baseScore} + {member.gamePenalty} - {member.gameAdvantage} = {member.score}점</strong><small>{member.games}판 · 시즌 패널티 / 누적 {member.lifetimeGames}판 어드밴티지</small>
            </div>)}
          </article>)}
        </div>
        <p className="tiny">모집 마감 후 모든 팀이 100점 이하이고 참가 정보가 확인되면 확정할 수 있습니다. 기존 파티원은 함께 유지되며, 확정 시 파티 명단이 AI 팀으로 전환됩니다. 개인 점수는 통합 티어·배정 포지션 점수에 이번 시즌 공통 패널티를 더하고, 전체 누적 솔로 랭크 판수 어드밴티지를 차감해 계산합니다.</p>
      </>}
    </section>}

    </>}

    {activeOpsTab === 'matches' && <>
    <section className="destruction-create destruction-checkin">
      <div className="destruction-section-heading"><div><strong><CalendarCheck size={17}/> 출석 체크인</strong><p className="tiny">운영진이 체크인 시간을 설정하면 참가자는 직접 출석 확인을 할 수 있고, 마감 후 미체크인 승인 참가자는 1분 단위로 자동 노쇼 처리됩니다.</p></div>
        <span className="pill">{registrations.filter(row => row.verification_status === 'approved' && row.attendance_status === 'checked_in').length}/{registrations.filter(row => row.verification_status === 'approved' && !['cancelled','withdrawn','no_show'].includes(row.attendance_status)).length}명 출석</span>
      </div>
      {isAdmin && <div className="destruction-checkin-settings">
        <label className="field">체크인 시작<input type="datetime-local" value={checkInOpen} onChange={e => setCheckInOpen(e.target.value)}/></label>
        <label className="field">체크인 마감<input type="datetime-local" value={checkInClose} onChange={e => setCheckInClose(e.target.value)}/></label>
        <button className="btn primary" type="button" disabled={busy} onClick={saveCheckInWindow}>체크인 시간 저장</button>
      </div>}
      {!isAdmin && myRegistration?.verification_status === 'approved' && myRegistration.attendance_status === 'checked_in' && <p className="success">출석 체크인이 완료되었습니다.</p>}
      {!isAdmin && myRegistration?.verification_status === 'approved' && myRegistration.attendance_status === 'no_show' && <p className="alert">체크인 마감 시간 내 출석 확인이 없어 노쇼 처리되었습니다. 운영진에게 문의해 주세요.</p>}
      {!isAdmin && myRegistration?.verification_status === 'approved' && ['registered', null, undefined].includes(myRegistration.attendance_status) && ['closed', 'ongoing'].includes(event.status) && event.check_in_opens_at && event.check_in_closes_at && Date.now() >= new Date(event.check_in_opens_at).getTime() && Date.now() <= new Date(event.check_in_closes_at).getTime() && <button className="btn primary" type="button" disabled={busy} onClick={checkIn}><Check size={15}/> 출석 체크인</button>}
      {event.check_in_opens_at && event.check_in_closes_at && <p className="tiny">체크인 시간: {new Date(event.check_in_opens_at).toLocaleString('ko-KR')} ~ {new Date(event.check_in_closes_at).toLocaleString('ko-KR')}</p>}
    </section>

    <section className="destruction-create destruction-bracket">
      <div className="destruction-section-heading"><div><strong><Trophy size={17}/> 대진표 및 경기 결과</strong><p className="tiny">AI 편성 팀으로 단판 토너먼트를 생성합니다. 참가자는 결과를 제출하고 상대 팀이 확인하면 승리팀이 자동 진출합니다.</p></div>
        {isAdmin && <div className="destruction-inline-actions">
          {event.status === 'recruiting' && <button className="btn ghost" type="button" disabled={busy} onClick={() => setEventStatus('closed')}>모집 마감</button>}
          {event.status === 'closed' && <button className="btn ghost" type="button" disabled={busy} onClick={() => setEventStatus('ongoing')}>대회 시작</button>}
          {event.status !== 'finished' && <button className="btn ghost" type="button" disabled={busy} onClick={() => setEventStatus('finished')}>대회 종료</button>}
        </div>}
      </div>
      {isAdmin && !matches.length && <button className="btn primary" type="button" disabled={busy || !['closed','ongoing'].includes(event.status)} onClick={generateBracket}><Swords size={15}/> 대진표 자동 생성 ({readyParties.length}개 확정 파티)</button>}
      {matches.length > 0 && <div className="destruction-bracket-progress">
        <div><strong>{bracketProgress.finishedMatches}/{bracketProgress.totalMatches}</strong><small>경기 완료</small></div>
        <div><strong>{bracketProgress.liveMatches}</strong><small>진행 중</small></div>
        <div><strong>{bracketProgress.remainingMatches}</strong><small>남은 경기</small></div>
        {bracketProgress.complete && <div className="destruction-champion"><Trophy size={16}/> 우승 · {teamName(bracketProgress.championTeamId)}</div>}
      </div>}
      {matches.length === 0 ? <div className="empty">대진표가 아직 생성되지 않았습니다. 모집을 마감한 뒤 관리자가 생성할 수 있습니다.</div> : <div className="destruction-bracket-grid">
        {bracketRounds.map(round => <section className="destruction-bracket-round" key={round.roundNumber}>
          <h4>{round.roundNumber}라운드</h4>
          <div className="destruction-match-list">
        {round.matches.map(match => {
          const bye = match.status === 'finished' && (!match.team_a_id || !match.team_b_id);
          const scheduleValue = scheduleInputs[match.id] ?? (match.scheduled_at ? toLocalDateTimeInput(match.scheduled_at) : '');
          return <article className="destruction-match-card" key={match.id}>
            <div className="destruction-match-title"><strong>{match.round_number}라운드 · {match.match_number}경기</strong><span className="pill">{bye ? '부전승' : match.status === 'finished' ? '경기 종료' : match.status === 'live' && match.result_status === 'pending' ? '결과 확인 대기' : match.status === 'live' ? '진행 중' : '예정'}</span></div>
            <div className="destruction-match-teams"><strong>{match.teamAName}</strong><span>{match.score_a} : {match.score_b}</span><strong>{match.teamBName}</strong></div>
            {match.scheduled_at && <p className="tiny"><Clock size={13}/> {new Date(match.scheduled_at).toLocaleString('ko-KR')}</p>}
            {match.winner_team_id && !bye && <p className="tiny">승리: {teamName(match.winner_team_id)}</p>}
            {match.result_status === 'pending' && <p className="tiny">제출 결과: {teamName(match.result_reported_team_id)} · {match.reported_score_a} : {match.reported_score_b} · 상대 팀 확인 대기</p>}
            {match.result_status === 'disputed' && <p className="tiny">결과 이의 제기 · 운영진 확인 필요</p>}
            {!canManage && match.mySide && match.status === 'live' && match.result_status !== 'confirmed' && <>
              {match.result_status === 'pending' && match.result_reported_team_id === (match.mySide === 'a' ? match.team_a_id : match.team_b_id)
                ? <p className="tiny">우리 팀이 제출한 결과입니다. 상대 팀의 확인을 기다리고 있습니다.</p>
                : match.result_status === 'pending'
                  ? <div className="destruction-match-edit">
                    <strong>상대 팀 제출 결과 {match.reported_score_a} : {match.reported_score_b}</strong>
                    <button className="btn primary" type="button" disabled={busy} onClick={() => confirmMatchResult(match, true)}>결과 확인</button>
                    <button className="btn danger" type="button" disabled={busy} onClick={() => confirmMatchResult(match, false)}>이의 제기</button>
                  </div>
                  : <div className="destruction-match-edit">
                    <input aria-label="우리 경기 결과 왼쪽 점수" type="number" min="0" step="1" value={reportScores[match.id]?.a ?? ''} onChange={e => setReportScores(prev => ({ ...prev, [match.id]: { ...(prev[match.id] || {}), a: e.target.value } }))}/>
                    <span>:</span>
                    <input aria-label="우리 경기 결과 오른쪽 점수" type="number" min="0" step="1" value={reportScores[match.id]?.b ?? ''} onChange={e => setReportScores(prev => ({ ...prev, [match.id]: { ...(prev[match.id] || {}), b: e.target.value } }))}/>
                    <button className="btn primary" type="button" disabled={busy} onClick={() => reportMatchResult(match)}>경기 결과 제출</button>
                  </div>}
            </>}
            {canManage && !bye && match.team_a_id && match.team_b_id && <>
              {match.status === 'scheduled' && <div className="destruction-match-edit">
                <input aria-label="경기 시작 일정" type="datetime-local" value={scheduleValue} onChange={e => setScheduleInputs(prev => ({ ...prev, [match.id]: e.target.value }))}/>
                <button className="btn ghost" type="button" disabled={busy} onClick={() => saveSchedule(match)}>일정 저장</button>
                <button className="btn primary" type="button" disabled={busy} onClick={() => startMatch(match)}><Play size={14}/> 경기 시작</button>
              </div>}
              {match.status !== 'finished' && <div className="destruction-match-edit">
                <input aria-label="왼쪽 팀 점수" type="number" min="0" step="1" value={scores[match.id]?.a ?? match.score_a} onChange={e => setScores(prev => ({ ...prev, [match.id]: { ...(prev[match.id] || {}), a: e.target.value } }))}/>
                <span>:</span>
                <input aria-label="오른쪽 팀 점수" type="number" min="0" step="1" value={scores[match.id]?.b ?? match.score_b} onChange={e => setScores(prev => ({ ...prev, [match.id]: { ...(prev[match.id] || {}), b: e.target.value } }))}/>
                <button className="btn ghost" type="button" disabled={busy} onClick={() => saveMatch(match)}>결과 확정</button>
              </div>}
            </>}
          </article>;
        })}
          </div>
        </section>)}
      </div>}
    </section>

    </>}

    {isAdmin && activeOpsTab === 'admin' && <>
    {isAdmin && <section className="destruction-create destruction-penalty-config">
      <div className="destruction-section-heading"><div><strong>白夜 POINT SYSTEM</strong><p className="tiny">팀당 제한 점수 100점 · 세부 단계 없이 티어별 동일 점수를 적용합니다.</p></div><span className="pill">100 PT</span></div>
      <div className="destruction-tier-points">
        {Object.entries(SCORING_RULES.positionPoints).map(([tier, values]) => <div className="field" key={tier}><strong>{SCORING_RULES.tierLabels[tier]}</strong><span>{values.join(' · ')}</span></div>)}
      </div>
      <div className="destruction-game-penalties">
        <strong>모든 티어 공통 · 이번 시즌 솔로 랭크 판수 패널티</strong>
        <p className="tiny">일반 게임·자유 랭크·칼바람 제외. 모든 티어에 동일하게 적용합니다.</p>
        <div className="destruction-penalty-table">
          <div className="destruction-penalty-row"><strong>공통 패널티</strong>{['0~9판 +4점','10~24판 +3점','25~49판 +2점','50~99판 +1점','100판 이상 0점'].map((label,index)=><span key={index}>{label}</span>)}</div>
        </div>
        <strong>전체 누적 솔로 랭크 판수 어드밴티지</strong>
        <div className="destruction-penalty-table">
          <div className="destruction-penalty-row"><strong>500~999판</strong><span>-1점</span></div>
          <div className="destruction-penalty-row"><strong>1,000판 이상</strong><span>-2점</span></div>
        </div>
      </div>
      <p className="tiny">최종 개인 점수 = 통합 티어의 배정 포지션 점수 + 이번 시즌 판수 패널티 - 전체 누적 솔로 랭크 판수 어드밴티지. 5인 팀 총합 100점 이하 승인 가능, 초과 시 승인 불가.</p>
    </section>}

    {isAdmin && <section className="destruction-create destruction-discipline">
      <div className="destruction-section-heading"><div><strong><CalendarCheck size={17}/> 참가자 운영 및 이력</strong><p className="tiny">노쇼, 중도 포기, 경고, 참가 취소, 출석 확인을 기록하고 참가자 상태에 반영합니다.</p></div></div>
      <div className="destruction-discipline-form">
        <label className="field">참가자<select value={selectedRegistration} onChange={e => setSelectedRegistration(e.target.value)}><option value="">참가자 선택</option>{registrations.map(row => <option key={row.id} value={row.id}>{row.riot_id} · {row.tier}</option>)}</select></label>
        <label className="field">처리<select value={actionType} onChange={e => setActionType(e.target.value)}>{Object.entries(ACTION_LABELS).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <label className="field">사유<input value={reason} onChange={e => setReason(e.target.value)} maxLength={500} placeholder="처리 사유 (선택)"/></label>
        <button className="btn primary" type="button" disabled={busy || !selectedRegistration} onClick={recordAction}>기록 저장</button>
      </div>
      <div className="destruction-action-log">{actions.length ? actions.map(item => {
        const row = registrations.find(r => r.id === item.registration_id);
        return <div className="destruction-action-row" key={item.id}><strong>{ACTION_LABELS[item.action_type] || item.action_type}</strong><span>{row?.riot_id || '참가자'}</span><small>{item.reason || '사유 없음'} · {new Date(item.created_at).toLocaleString('ko-KR')}</small></div>;
      }) : <p className="tiny">아직 운영 기록이 없습니다.</p>}</div>
    </section>}
    </>}
  </div>;
}
