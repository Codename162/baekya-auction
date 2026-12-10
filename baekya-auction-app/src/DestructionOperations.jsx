import React, { useCallback, useEffect, useMemo, useState } from 'react';
import './DestructionOperations.css';
import { Users, Plus, UserPlus, Check, X, LogOut, Trash2, Trophy, Swords, CalendarCheck, AlertTriangle, ShieldAlert, RefreshCw } from 'lucide-react';

const ACTION_LABELS = {
  no_show: '노쇼', withdrawal: '중도 포기', warning: '경고', cancellation: '참가 취소', check_in: '출석 확인',
};
const TIER_KEYS = ['IRON','BRONZE','SILVER','GOLD','PLATINUM','EMERALD','DIAMOND','MASTER','GRANDMASTER','CHALLENGER'];
const TIER_LABELS = {
  IRON: '아이언', BRONZE: '브론즈', SILVER: '실버', GOLD: '골드', PLATINUM: '플래티넘',
  EMERALD: '에메랄드', DIAMOND: '다이아몬드', MASTER: '마스터', GRANDMASTER: '그랜드마스터', CHALLENGER: '챌린저',
};
const TIER_RANK = Object.fromEntries(TIER_KEYS.map((key, index) => [key, index]));
const rankKey = tier => {
  const value = String(tier || '').toUpperCase();
  return [...TIER_KEYS].sort((a,b) => b.length-a.length).find(key => value.includes(key)) ||
    (value.includes('아이언') ? 'IRON' : value.includes('브론즈') ? 'BRONZE' :
      value.includes('실버') ? 'SILVER' : value.includes('골드') ? 'GOLD' :
      value.includes('플래티넘') ? 'PLATINUM' : value.includes('에메랄드') ? 'EMERALD' :
      value.includes('다이아') ? 'DIAMOND' : value.includes('그랜드') ? 'GRANDMASTER' :
      value.includes('챌린저') ? 'CHALLENGER' : value.includes('마스터') ? 'MASTER' : null);
};
const messageFor = error => ({
  approved_registration_required: '참가 승인된 회원만 파티를 만들거나 가입 신청할 수 있습니다.',
  already_in_party: '이미 다른 파티에 가입했거나 가입 신청 중입니다.',
  party_full: '파티 정원이 가득 찼습니다. (5명)',
  party_request_exists: '이미 이 파티에 가입 신청한 상태입니다.',
  event_not_recruiting: '현재 파티 모집 기간이 아닙니다.',
  party_in_bracket: '대진표에 포함된 파티는 해산할 수 없습니다.',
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
  const [penaltyConfig, setPenaltyConfig] = useState({
    target_games: '', per_10_missing_games: '', high_tier_min: 'MASTER', high_tier_bonus: '',
    tier_base_points: Object.fromEntries(TIER_KEYS.map(key => [key, ''])),
  });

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
    const saved = event.rules?.penalty_config || {};
    setPenaltyConfig({
      target_games: saved.target_games ?? '',
      per_10_missing_games: saved.per_10_missing_games ?? '',
      high_tier_min: saved.high_tier_min || 'MASTER',
      high_tier_bonus: saved.high_tier_bonus ?? '',
      tier_base_points: Object.fromEntries(TIER_KEYS.map(key => [key, saved.tier_base_points?.[key] ?? ''])),
    });
  }, [supabase, session?.user?.id, event?.id, event?.rules, isAdmin]);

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
  const approvedRegistration = myRegistration?.verification_status === 'approved' && myRegistration.attendance_status === 'registered';
  const activeMember = m => m.membership_status === 'approved' && ['registered','checked_in'].includes(m.attendance_status || 'registered');
  const readyParties = partyGroups.filter(p => p.members.filter(activeMember).length === 5);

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

  const savePenaltyConfig = async () => {
    const target = Number(penaltyConfig.target_games);
    const per10 = Number(penaltyConfig.per_10_missing_games);
    const bonus = Number(penaltyConfig.high_tier_bonus);
    const bases = Object.fromEntries(TIER_KEYS.map(key => [key, Number(penaltyConfig.tier_base_points[key])]));
    if (String(penaltyConfig.target_games).trim() === '' ||
        String(penaltyConfig.per_10_missing_games).trim() === '' ||
        String(penaltyConfig.high_tier_bonus).trim() === '' ||
        TIER_KEYS.some(key => String(penaltyConfig.tier_base_points[key]).trim() === '') ||
        !Number.isInteger(target) || target < 1 || target > 10000 ||
        !Number.isFinite(per10) || per10 < 0 || !Number.isFinite(bonus) || bonus < 0 ||
        TIER_KEYS.some(key => !Number.isFinite(bases[key]) || bases[key] < 0)) {
      setError('기준 판수, 판수 패널티, 고티어 추가 점수와 모든 티어 기본 점수를 올바르게 입력해 주세요.');
      return;
    }
    setBusy(true); setError(''); setNotice('');
    const rules = { ...(event.rules || {}), penalty_config: {
      target_games: target, per_10_missing_games: per10,
      high_tier_min: penaltyConfig.high_tier_min, high_tier_bonus: bonus,
      tier_base_points: bases,
    }};
    const { error: saveError } = await supabase.from('lol_destruction_events').update({ rules, updated_at: new Date().toISOString() }).eq('id', event.id);
    if (saveError) setError(saveError.message);
    else { setNotice('자동 패널티 계산 기준을 저장했습니다.'); await onRefresh?.(); }
    setBusy(false);
  };

  const calculatePenalties = async () => {
    const cfg = event.rules?.penalty_config;
    if (!cfg || !cfg.target_games || cfg.per_10_missing_games == null || cfg.high_tier_bonus == null ||
        TIER_KEYS.some(key => cfg.tier_base_points?.[key] == null)) {
      setError('먼저 자동 패널티 계산 기준을 모두 설정해 주세요.');
      return;
    }
    setBusy(true); setError(''); setNotice('');
    const rows = registrations.filter(row => row.verification_status === 'approved' && row.attendance_status !== 'cancelled' && row.attendance_status !== 'withdrawn');
    let calculated = 0;
    let skipped = 0;
    for (const row of rows) {
      const key = rankKey(row.tier);
      if (!key) { skipped += 1; continue; }
      const rank = TIER_RANK[key];
      const minRank = TIER_RANK[cfg.high_tier_min] ?? TIER_RANK.MASTER;
      const missing = Math.max(0, Number(cfg.target_games) - Number(row.current_season_solo_games || 0));
      const base = Number(cfg.tier_base_points[key] || 0);
      const gamesPenalty = Math.ceil(missing / 10) * Number(cfg.per_10_missing_games || 0);
      const highTierBonus = rank >= minRank ? Number(cfg.high_tier_bonus || 0) : 0;
      const total = Number((base + gamesPenalty + highTierBonus).toFixed(2));
      const breakdown = { tier: row.tier, tier_key: key, tier_base: base, season_games: Number(row.current_season_solo_games || 0), target_games: Number(cfg.target_games), missing_games: missing, per_10_missing_games: Number(cfg.per_10_missing_games), games_penalty: gamesPenalty, high_tier_min: cfg.high_tier_min, high_tier_bonus: highTierBonus, total };
      const { error: updateError } = await supabase.from('lol_destruction_registrations')
        .update({ penalty_points: total, penalty_breakdown: breakdown, penalty_calculated_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq('id', row.id);
      if (updateError) { setError(updateError.message); setBusy(false); return; }
      calculated += 1;
    }
    setNotice(`패널티 ${calculated}명 계산 완료${skipped ? ` · 티어 분류 불가 ${skipped}명 제외` : ''}.`);
    await onRefresh?.(); await load(); setBusy(false);
  };

  const generateBracket = async () => {
    if (matches.length) { setError('이미 대진표가 있습니다. 기존 대진표를 먼저 확인해 주세요.'); return; }
    if (readyParties.length < 2) { setError('승인된 파티원이 5명인 파티가 최소 2개 필요합니다.'); return; }
    if (!window.confirm(`${readyParties.length}개 파티로 단판 토너먼트 대진표를 생성할까요?`)) return;
    setBusy(true); setError(''); setNotice('');
    const ordered = [...readyParties].sort((a,b) => a.createdAt.localeCompare(b.createdAt));
    const size = 2 ** Math.ceil(Math.log2(ordered.length));
    const roundCount = Math.log2(size);
    const rounds = [];
    for (let round = 1; round <= roundCount; round++) {
      const count = size / (2 ** round);
      rounds.push(Array.from({ length: count }, (_, index) => ({
        id: crypto.randomUUID(), event_id: event.id, round_number: round,
        match_number: index + 1, team_a_id: null, team_b_id: null,
        score_a: 0, score_b: 0, status: 'scheduled', winner_team_id: null,
      })));
    }
    const byeCount = size - ordered.length;
    ordered.forEach((party, index) => {
      const slot = index < byeCount ? index * 2 : byeCount * 2 + (index - byeCount);
      const match = rounds[0][Math.floor(slot / 2)];
      if (slot % 2 === 0) match.team_a_id = party.id;
      else match.team_b_id = party.id;
    });
    for (let round = 0; round < rounds.length - 1; round++) {
      rounds[round].forEach(match => {
        if (Boolean(match.team_a_id) !== Boolean(match.team_b_id)) {
          match.winner_team_id = match.team_a_id || match.team_b_id;
          match.status = 'finished';
          const next = rounds[round + 1][Math.ceil(match.match_number / 2) - 1];
          if (match.match_number % 2 === 1) next.team_a_id = match.winner_team_id;
          else next.team_b_id = match.winner_team_id;
        }
      });
    }
    const { error: insertError } = await supabase.from('lol_destruction_matches').insert(rounds.flat());
    if (insertError) setError(insertError.message);
    else { setNotice('단판 토너먼트 대진표를 생성했습니다. 부전승은 자동 반영했습니다.'); await load(); }
    setBusy(false);
  };

  const saveMatch = async match => {
    const input = scores[match.id] || {};
    const scoreA = Number(input.a ?? match.score_a);
    const scoreB = Number(input.b ?? match.score_b);
    if (!Number.isInteger(scoreA) || !Number.isInteger(scoreB) || scoreA < 0 || scoreB < 0 || scoreA === scoreB) {
      setError('승패를 결정하려면 동점이 아닌 0 이상의 정수 점수를 입력해 주세요.');
      return;
    }
    if (!match.team_a_id || !match.team_b_id) { setError('양 팀이 모두 배정된 경기만 결과를 입력할 수 있습니다.'); return; }
    const winner = scoreA > scoreB ? match.team_a_id : match.team_b_id;
    setBusy(true); setError(''); setNotice('');
    const { error: updateError } = await supabase.from('lol_destruction_matches')
      .update({ score_a: scoreA, score_b: scoreB, winner_team_id: winner, status: 'finished', updated_at: new Date().toISOString() })
      .eq('id', match.id);
    if (updateError) setError(updateError.message);
    else {
      const next = matches.find(m => m.round_number === match.round_number + 1 && m.match_number === Math.ceil(match.match_number / 2));
      let advanceFailed = false;
      if (next) {
        const field = match.match_number % 2 === 1 ? 'team_a_id' : 'team_b_id';
        const { error: advanceError } = await supabase.from('lol_destruction_matches').update({ [field]: winner, updated_at: new Date().toISOString() }).eq('id', next.id);
        if (advanceError) { setError('경기 결과는 저장했지만 다음 라운드 진출팀 반영에 실패했습니다: ' + advanceError.message); advanceFailed = true; }
      }
      if (!advanceFailed) setNotice('경기 결과를 저장하고 승리팀을 다음 라운드에 반영했습니다.');
      await load();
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
  const matchRows = matches.map(match => ({ ...match, teamAName: teamName(match.team_a_id), teamBName: teamName(match.team_b_id) }));
  const canManage = isAdmin;
  const cfgReady = Boolean(event.rules?.penalty_config?.target_games && event.rules?.penalty_config?.per_10_missing_games != null &&
    event.rules?.penalty_config?.high_tier_bonus != null && TIER_KEYS.every(key => event.rules?.penalty_config?.tier_base_points?.[key] != null));

  if (!event) return null;
  return <div className="destruction-operations">
    {error && <div className="alert">{error}</div>}
    {notice && <div className="success">{notice}</div>}

    <section className="destruction-create destruction-parties">
      <div className="destruction-section-heading"><div><strong><Users size={17}/> 회원 파티 모집</strong><p className="tiny">참가 승인된 회원이 직접 파티를 만들고, 다른 회원의 가입 신청을 승인합니다. 파티 정원은 파티장 포함 5명입니다.</p></div><span className="pill">{partyGroups.length}개 파티</span></div>
      {event.status === 'recruiting' && approvedRegistration && !myPartyMembership && <form className="destruction-party-create" onSubmit={createParty}>
        <label className="field">파티 이름<input value={partyName} onChange={e => setPartyName(e.target.value)} maxLength={40} placeholder="예: 달빛 1팀" required/></label>
        <button className="btn primary" disabled={busy || !partyName.trim()}><Plus size={15}/> 파티 만들기</button>
      </form>}
      {myPartyMembership && <p className="tiny">현재 가입 상태: <strong>{myPartyMembership.party_name}</strong> · {myPartyMembership.membership_status === 'pending' ? '파티장 승인 대기' : '파티 소속'}</p>}
      {partyGroups.length === 0 ? <div className="empty">아직 생성된 파티가 없습니다.</div> : <div className="destruction-party-grid">
        {partyGroups.map(party => {
          const approved = party.members.filter(activeMember);
          const pending = party.members.filter(m => m.membership_status === 'pending');
          const mine = party.members.find(m => m.member_user_id === session?.user?.id);
          const isCaptain = party.captainId === session?.user?.id;
          const canJoin = event.status === 'recruiting' && approvedRegistration && !myPartyMembership && approved.length + pending.length < 5;
          return <article className="destruction-party-card" key={party.id}>
            <div className="destruction-section-heading"><div><strong>{party.name}</strong><p className="tiny">{isCaptain ? '내가 만든 파티' : '파티장: ' + (party.members.find(m => m.member_user_id === party.captainId)?.discord_username || '회원')}</p></div><span className="pill">{approved.length}/5명</span></div>
            <div className="destruction-party-roster">
              {party.members.map(member => <div className="destruction-party-member" key={member.membership_id}>
                {member.avatar_url ? <img src={member.avatar_url} alt=""/> : <span className="destruction-avatar destruction-avatar-fallback"><Users size={14}/></span>}
                <div className="grow"><strong>{member.discord_username || '백야 회원'} {member.member_user_id === party.captainId && '👑'}</strong><small>{member.riot_id} · {member.tier} · 시즌 {member.current_season_solo_games}판</small></div>
                <span className={'event-status ' + member.membership_status}>{member.membership_status === 'approved' ? (member.attendance_status === 'no_show' ? '노쇼' : member.attendance_status === 'withdrawn' ? '중도 포기' : member.attendance_status === 'cancelled' ? '취소' : '가입') : member.membership_status === 'pending' ? '대기' : '거절'}</span>
                {isCaptain && member.membership_status === 'pending' && <span className="destruction-party-actions">
                  <button className="btn ghost" type="button" disabled={busy} onClick={() => reviewJoin(member.membership_id,true)} title="승인"><Check size={14}/></button>
                  <button className="btn danger" type="button" disabled={busy} onClick={() => reviewJoin(member.membership_id,false)} title="거절"><X size={14}/></button>
                </span>}
                {mine?.membership_id === member.membership_id && member.member_user_id !== party.captainId && <button className="btn ghost" type="button" disabled={busy} onClick={() => leaveParty(member.membership_id)}><LogOut size={14}/> 나가기</button>}
              </div>)}
            </div>
            {canJoin && <button className="btn ghost" type="button" disabled={busy} onClick={() => joinParty(party.id)}><UserPlus size={14}/> 가입 신청</button>}
            {isCaptain && event.status === 'recruiting' && <button className="btn danger" type="button" disabled={busy} onClick={() => disbandParty(party.id)}><Trash2 size={14}/> 파티 해산</button>}
          </article>;
        })}
      </div>}
    </section>

    <section className="destruction-create destruction-bracket">
      <div className="destruction-section-heading"><div><strong><Trophy size={17}/> 대진표 및 경기 결과</strong><p className="tiny">5명으로 확정된 파티를 기준으로 단판 토너먼트를 자동 생성합니다. 부전승과 다음 라운드 진출을 반영합니다.</p></div>
        {isAdmin && <div className="destruction-inline-actions">
          {event.status === 'recruiting' && <button className="btn ghost" type="button" disabled={busy} onClick={() => setEventStatus('closed')}>모집 마감</button>}
          {event.status === 'closed' && <button className="btn ghost" type="button" disabled={busy} onClick={() => setEventStatus('ongoing')}>대회 시작</button>}
          {event.status !== 'finished' && <button className="btn ghost" type="button" disabled={busy} onClick={() => setEventStatus('finished')}>대회 종료</button>}
        </div>}
      </div>
      {isAdmin && !matches.length && <button className="btn primary" type="button" disabled={busy || !['closed','ongoing'].includes(event.status)} onClick={generateBracket}><Swords size={15}/> 대진표 자동 생성 ({readyParties.length}개 확정 파티)</button>}
      {matches.length === 0 ? <div className="empty">대진표가 아직 생성되지 않았습니다. 모집을 마감한 뒤 관리자가 생성할 수 있습니다.</div> : <div className="destruction-match-list">
        {matchRows.map(match => <article className="destruction-match-card" key={match.id}>
          <div className="destruction-match-title"><strong>{match.round_number}라운드 · {match.match_number}경기</strong><span className="pill">{match.status === 'finished' ? '경기 종료' : match.status === 'live' ? '진행 중' : '예정'}</span></div>
          <div className="destruction-match-teams"><strong>{match.teamAName}</strong><span>{match.score_a} : {match.score_b}</span><strong>{match.teamBName}</strong></div>
          {match.winner_team_id && <p className="tiny">승리: {teamName(match.winner_team_id)}</p>}
          {canManage && match.team_a_id && match.team_b_id && <div className="destruction-match-edit">
            <input type="number" min="0" step="1" value={scores[match.id]?.a ?? match.score_a} onChange={e => setScores(prev => ({ ...prev, [match.id]: { ...(prev[match.id] || {}), a: e.target.value } }))}/>
            <span>:</span>
            <input type="number" min="0" step="1" value={scores[match.id]?.b ?? match.score_b} onChange={e => setScores(prev => ({ ...prev, [match.id]: { ...(prev[match.id] || {}), b: e.target.value } }))}/>
            <button className="btn ghost" type="button" disabled={busy} onClick={() => saveMatch(match)}>결과 저장</button>
          </div>}
        </article>)}
      </div>}
    </section>

    {isAdmin && <section className="destruction-create destruction-penalty-config">
      <div className="destruction-section-heading"><div><strong><ShieldAlert size={17}/> 자동 패널티 계산</strong><p className="tiny">티어 기본 점수 + 기준 판수 미달 패널티 + 지정 티어 이상 추가 패널티. 설정값과 계산 근거를 참가자별로 저장합니다.</p></div><span className="pill">{cfgReady ? '설정 완료' : '기준 설정 필요'}</span></div>
      <div className="destruction-penalty-settings">
        <label className="field">기준 시즌 판수<input type="number" min="1" max="10000" value={penaltyConfig.target_games} onChange={e => setPenaltyConfig(prev => ({ ...prev, target_games: e.target.value }))} placeholder="기준 판수"/></label>
        <label className="field">10판 부족할 때 추가 점수<input type="number" min="0" step="0.1" value={penaltyConfig.per_10_missing_games} onChange={e => setPenaltyConfig(prev => ({ ...prev, per_10_missing_games: e.target.value }))} placeholder="예: 0.5"/></label>
        <label className="field">고티어 추가 적용 기준<select value={penaltyConfig.high_tier_min} onChange={e => setPenaltyConfig(prev => ({ ...prev, high_tier_min: e.target.value }))}>{TIER_KEYS.map(key => <option key={key} value={key}>{TIER_LABELS[key]} 이상</option>)}</select></label>
        <label className="field">고티어 추가 점수<input type="number" min="0" step="0.1" value={penaltyConfig.high_tier_bonus} onChange={e => setPenaltyConfig(prev => ({ ...prev, high_tier_bonus: e.target.value }))} placeholder="추가 점수"/></label>
      </div>
      <div className="destruction-tier-points">{TIER_KEYS.map(key => <label className="field" key={key}>{TIER_LABELS[key]} 기본 점수<input type="number" min="0" step="0.1" value={penaltyConfig.tier_base_points[key]} onChange={e => setPenaltyConfig(prev => ({ ...prev, tier_base_points: { ...prev.tier_base_points, [key]: e.target.value } }))} placeholder="점수"/></label>)}</div>
      <div className="destruction-inline-actions">
        <button className="btn ghost" type="button" disabled={busy} onClick={savePenaltyConfig}>계산 기준 저장</button>
        <button className="btn primary" type="button" disabled={busy || !cfgReady} onClick={calculatePenalties}><RefreshCw size={14}/> 승인 참가자 패널티 자동 계산</button>
      </div>
      <p className="tiny">판수 패널티는 기준 판수보다 적은 판수 10판마다 설정한 점수를 추가하며, 고티어 추가 점수는 지정 티어 이상에 한 번 적용됩니다. 수치는 운영진이 확정한 규칙으로 입력해 주세요.</p>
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
  </div>;
}
