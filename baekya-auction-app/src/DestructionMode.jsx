import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Swords, RefreshCw, UserPlus, ShieldCheck, Trophy, Users, Check, X, Search, History, Link2, AlertTriangle, ChevronDown, UserRound } from 'lucide-react';
import './DestructionMode.css';
import DestructionOperations from './DestructionOperations.jsx';
import DestructionExtras from './DestructionExtras.jsx';
import DestructionNotifications from './DestructionNotifications.jsx';


const STATUS_LABELS = { pending: '확인 대기', approved: '승인', rejected: '반려' };
const PAYMENT_STATUS_LABELS = { unpaid: '미납', paid: '납부 확인', waived: '면제', refunded: '환급', forfeited: '몰수' };
const STATUS_FILTERS = [
  { value: 'all', label: '전체 상태' },
  { value: 'pending', label: '확인 대기' },
  { value: 'approved', label: '승인' },
  { value: 'rejected', label: '반려' },
];

const errorMessage = (code) => ({
  riot_id_invalid: 'Riot ID 형식이 올바르지 않습니다. 게임이름#태그 형식으로 입력해 주세요.',
  riot_account_not_found: '해당 Riot ID를 찾을 수 없습니다. 게임이름과 태그를 확인해 주세요.',
  riot_api_key_missing: '서버에 Riot API 키가 등록되지 않았습니다.',
  riot_key_invalid_or_expired: 'Riot API 키가 만료됐거나 유효하지 않습니다.',
  riot_rate_limited: 'Riot API 요청 한도에 도달했습니다. 잠시 후 다시 시도해 주세요.',
  registration_exists: '이미 이 대회에 참가 신청한 기록이 있습니다.',
  event_not_open: '현재 참가 신청을 받지 않는 대회입니다.',
  riot_api_unavailable: 'Riot API에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.',
  registration_save_failed: '조회는 완료했지만 참가 신청 저장에 실패했습니다.',
  preferred_positions_required: '참가 포지션을 하나 선택해 주세요.',
  riot_account_linked_to_other_user: '이 Riot 계정은 이미 다른 Discord 계정에 연결되어 있습니다.',
  riot_account_change_requires_admin: '연결된 Riot 계정이 있습니다. 계정 변경은 운영진에게 요청해 주세요.',
  riot_account_already_registered: '같은 Riot 계정이 이미 이 대회에 등록되어 있습니다.',
  riot_account_relink_required: 'Riot 계정 연결 정보가 없습니다. 운영진에게 계정 재연결을 요청해 주세요.',
  riot_id_already_linked: '해당 Riot ID는 다른 참가자에게 연결되어 있습니다.',
  forbidden: '이 작업을 수행할 권한이 없습니다.',
  registration_not_found: '참가 신청 정보를 찾을 수 없습니다.',
})[code] || '요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.';

const winRate = (wins = 0, losses = 0) => {
  const total = Number(wins) + Number(losses);
  return total ? `${(Number(wins) / total * 100).toFixed(1)}%` : '기록 없음';
};

export default function DestructionMode({ supabase, session, profile }) {
  const isAdmin = profile?.role === 'admin';
  const [events, setEvents] = useState([]);
  const [selected, setSelected] = useState('');
  const [registrations, setRegistrations] = useState([]);
  const [accounts, setAccounts] = useState({});
  const [members, setMembers] = useState({});
  const [history, setHistory] = useState({});
  const [title, setTitle] = useState('백야 롤 멸망전');
  const [season, setSeason] = useState('현재 시즌');
  const [riotId, setRiotId] = useState('');
  const [preferredPositions, setPreferredPositions] = useState([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [expanded, setExpanded] = useState({});
  const [relinkInputs, setRelinkInputs] = useState({});
  const [paymentInputs, setPaymentInputs] = useState({});
  const [busy, setBusy] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [riotCheckBusy, setRiotCheckBusy] = useState(false);
  const [riotCheckResult, setRiotCheckResult] = useState('');
  const [bulkRefreshing, setBulkRefreshing] = useState(false);
  const [bulkProgress, setBulkProgress] = useState('');
  const [activeTab, setActiveTab] = useState('participants');

  const load = useCallback(async (preferredEventId = '') => {
    if (!supabase || !session?.user?.id) return;
    const { data: eventRows, error: eventError } = await supabase
      .from('lol_destruction_events').select('*').order('created_at', { ascending: false });
    if (eventError) {
      setError('멸망전 데이터를 불러오지 못했습니다: ' + eventError.message);
      return;
    }
    const nextEvents = eventRows || [];
    setEvents(nextEvents);
    const eventId = preferredEventId || (nextEvents.some(e => e.id === selected) ? selected : nextEvents[0]?.id || '');
    if (!eventId) {
      setSelected('');
      setRegistrations([]);
      setAccounts({});
      setMembers({});
      setHistory({});
      return;
    }
    setSelected(eventId);
    const { data: rows, error: rowsError } = await supabase
      .from('lol_destruction_registrations').select('*').eq('event_id', eventId).order('created_at', { ascending: false });
    if (rowsError) {
      setError('참가자 명단을 불러오지 못했습니다: ' + rowsError.message);
      return;
    }
    const nextRows = rows || [];
    setRegistrations(nextRows);
    const userIds = [...new Set(nextRows.map(row => row.user_id).filter(Boolean))];
    if (!userIds.length) {
      setAccounts({});
      setMembers({});
      setHistory({});
      return;
    }
    const [accountResult, memberResult, historyResult] = await Promise.all([
      supabase.from('lol_destruction_riot_accounts').select('*').in('user_id', userIds),
      isAdmin
        ? supabase.from('profiles').select('id,discord_username,avatar_url').in('id', userIds)
        : Promise.resolve({ data: [], error: null }),
      isAdmin
        ? supabase.from('lol_destruction_participant_history').select('*').in('user_id', userIds).order('created_at', { ascending: false })
        : Promise.resolve({ data: [], error: null }),
    ]);
    if (accountResult.error) setError('Riot 계정 정보를 불러오지 못했습니다: ' + accountResult.error.message);
    setAccounts(Object.fromEntries((accountResult.data || []).map(row => [row.user_id, row])));
    setMembers(Object.fromEntries((memberResult.data || []).map(row => [row.id, row])));
    const groupedHistory = {};
    (historyResult.data || []).forEach(item => {
      (groupedHistory[item.user_id] ||= []).push(item);
    });
    setHistory(groupedHistory);
  }, [supabase, session?.user?.id, selected, isAdmin]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const handler = event => {
      if (String(event.detail?.table || '').startsWith('lol_destruction_')) load();
    };
    window.addEventListener('baekya:data-changed', handler);
    return () => window.removeEventListener('baekya:data-changed', handler);
  }, [load]);

  const current = events.find(event => event.id === selected);
  const mine = registrations.find(row => row.user_id === session?.user?.id);
  const approved = registrations.filter(row => row.verification_status === 'approved').length;
  const waitingApproval = registrations.filter(row => row.verification_status === 'pending').length;
  const myApproved = mine?.verification_status === 'approved';
  const participantNextStep = !mine
    ? (current?.status === 'recruiting' ? 'Riot ID와 희망 포지션을 등록해 참가 신청을 완료하세요.' : '현재 참가 신청을 받고 있지 않습니다.')
    : mine.verification_status === 'pending' ? '운영진이 신청 정보와 Riot 전적을 확인하고 있습니다.'
      : mine.verification_status === 'rejected' ? '신청이 반려되었습니다. 운영진에게 사유를 확인해 주세요.'
        : mine.attendance_status === 'checked_in' ? '출석 확인 완료! 파티 모집과 팀 편성 안내를 확인하세요.'
          : current?.status === 'recruiting' ? '참가 승인 완료! 팀 편성·경기 탭에서 파티를 만들거나 가입할 수 있습니다.'
            : '팀 편성과 경기 진행 상황을 팀 편성·경기 탭에서 확인하세요.';
  const adminNextStep = waitingApproval > 0
    ? `확인 대기 ${waitingApproval}명의 참가 신청을 검토하세요.`
    : current?.status === 'recruiting' ? '참가 신청을 모으고 파티 구성을 진행하세요.'
      : current?.status === 'closed' ? 'AI 팀 밸런스를 확인하고 팀 편성을 확정하세요.'
        : current?.status === 'ongoing' ? '체크인과 경기 결과를 확인하세요.'
          : '대회 진행 현황과 기록을 확인하세요.';
  const filteredRows = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return registrations.filter(row => {
      if (statusFilter !== 'all' && row.verification_status !== statusFilter) return false;
      if (!query) return true;
      const member = members[row.user_id];
      return [row.riot_id, member?.discord_username, row.tier].some(value =>
        String(value || '').toLocaleLowerCase().includes(query));
    });
  }, [registrations, members, search, statusFilter]);

  const checkRiotApi = async () => {
    setRiotCheckBusy(true); setRiotCheckResult(''); setError(''); setNotice('');
    const { data, error: invokeError } = await supabase.functions.invoke('riot-api-check', { method: 'GET' });
    if (invokeError) setError('Riot API 연결 확인 실패: ' + (invokeError.message || '함수 호출 오류'));
    else if (data?.ok) setRiotCheckResult('연결 성공 · KR 서버 · ' + new Date(data.checked_at).toLocaleString('ko-KR'));
    else setError(errorMessage(data?.error));
    setRiotCheckBusy(false);
  };

  const createEvent = async event => {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    const { data, error: createError } = await supabase.from('lol_destruction_events')
      .insert({ title: title.trim(), season_label: season.trim(), created_by: session.user.id }).select().single();
    if (createError) setError(createError.message);
    else {
      setNotice('멸망전 대회를 생성했습니다.');
      setTitle('백야 롤 멸망전');
      await load(data.id);
    }
    setBusy(false);
  };

  const apply = async event => {
    event.preventDefault();
    if (!selected || !riotId.trim() || preferredPositions.length !== 1) return;
    setBusy(true); setError(''); setNotice('');
    const { data, error: invokeError } = await supabase.functions.invoke('riot-profile-sync', {
      body: { action: 'register', eventId: selected, riotId: riotId.trim(), preferredPositions },
    });
    if (invokeError || !data?.ok) {
      let payload = data;
      if (invokeError) {
        try { payload = await invokeError.context?.json(); } catch { /* ignore non-JSON gateway errors */ }
      }
      setError(payload?.stage
        ? `Riot API ${payload.stage} 단계에서 HTTP ${payload.riot_status || '오류'} 응답을 받았습니다.`
        : errorMessage(payload?.error));
    } else {
      const p = data.profile;
      setNotice(`참가 신청 완료 · ${p.tier} · 시즌 판수 ${p.soloGames}판 · 연간 랭크 승률 ${winRate(p.wins, p.losses)}`);
      setRiotId('');
      setPreferredPositions([]);
      await load(selected);
    }
    setBusy(false);
  };

  const refreshParticipant = async row => {
    setBusyId(row.id); setError(''); setNotice('');
    const { data, error: invokeError } = await supabase.functions.invoke('riot-profile-sync', {
      body: { action: 'refresh', registrationId: row.id },
    });
    if (invokeError || !data?.ok) setError(errorMessage(data?.error || 'riot_api_unavailable'));
    else {
      setNotice(data.tierChanged
        ? `${row.riot_id} 티어 변경 감지: ${data.previousTier} → ${data.profile.tier}`
        : `${row.riot_id} Riot 정보 갱신 완료`);
      await load(selected);
    }
    setBusyId('');
  };

  const refreshStaleParticipants = async () => {
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    const staleRows = registrations.filter(row =>
      ['pending', 'approved'].includes(row.verification_status) &&
      (!row.last_synced_at || new Date(row.last_synced_at).getTime() < cutoff)
    ).slice(0, 5);
    if (!staleRows.length) { setNotice('최근 24시간 이내에 갱신되지 않은 참가자가 없습니다.'); return; }
    setBulkRefreshing(true); setError(''); setNotice('');
    let success = 0; let failed = 0;
    for (let index = 0; index < staleRows.length; index += 1) {
      const row = staleRows[index];
      setBulkProgress('전적 갱신 중 ' + (index + 1) + '/' + staleRows.length + ' · ' + row.riot_id);
      const { data, error: invokeError } = await supabase.functions.invoke('riot-profile-sync', { body: { action: 'refresh', registrationId: row.id } });
      if (!invokeError && data?.ok) success += 1; else failed += 1;
      if (index < staleRows.length - 1) await new Promise(resolve => window.setTimeout(resolve, 1100));
    }
    setBulkProgress(''); setBulkRefreshing(false);
    setNotice('전적 일괄 갱신 완료 · 성공 ' + success + '명 · 실패 ' + failed + '명');
    await load(selected);
  };
  const relinkAccount = async row => {
    const nextRiotId = String(relinkInputs[row.user_id] || '').trim();
    if (!nextRiotId) return;
    setBusyId(row.id); setError(''); setNotice('');
    const { data, error: invokeError } = await supabase.functions.invoke('riot-profile-sync', {
      body: { action: 'admin_relink', userId: row.user_id, riotId: nextRiotId },
    });
    if (invokeError || !data?.ok) setError(errorMessage(data?.error || 'riot_api_unavailable'));
    else {
      setNotice(data.accountChanged ? '참가자의 Riot 계정을 변경하고 변경 이력을 저장했습니다.' : 'Riot 계정을 연결했습니다.');
      setRelinkInputs(prev => ({ ...prev, [row.user_id]: '' }));
      await load(selected);
    }
    setBusyId('');
  };

  const review = async (row, status) => {
    setBusyId(row.id); setError(''); setNotice('');
    const { error: updateError } = await supabase.from('lol_destruction_registrations')
      .update({
        verification_status: status,
        verified_by: session.user.id, verified_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }).eq('id', row.id);
    if (updateError) setError(updateError.message);
    else {
      setNotice(status === 'approved' ? '참가 신청을 승인했습니다.' : '참가 신청을 반려했습니다.');
      await load(selected);
    }
    setBusyId('');
  };

  const savePaymentStatuses = async row => {
    const input = paymentInputs[row.id] || {};
    const entryFeeStatus = input.entryFeeStatus || row.entry_fee_status || 'unpaid';
    const lateDepositStatus = input.lateDepositStatus || row.late_deposit_status || 'unpaid';
    const now = new Date().toISOString();
    setBusyId(row.id); setError(''); setNotice('');
    const { error: updateError } = await supabase.from('lol_destruction_registrations')
      .update({
        entry_fee_status: entryFeeStatus,
        entry_fee_updated_at: now,
        entry_fee_updated_by: session.user.id,
        late_deposit_status: lateDepositStatus,
        late_deposit_updated_at: now,
        late_deposit_updated_by: session.user.id,
        updated_at: now,
      }).eq('id', row.id);
    if (updateError) setError('입금 상태를 저장하지 못했습니다: ' + updateError.message);
    else {
      setNotice('참가비와 지각 보증금 상태를 저장했습니다.');
      await load(selected);
    }
    setBusyId('');
  };

  return <section className="panel destruction-panel">
    <div className="panelhead">
      <div>
        <p className="eyebrow">BAEKYA · LOL DESTRUCTION</p>
        <h3><Swords size={20}/> 롤 멸망전</h3>
        <p className="tiny">시즌 최고 티어와 희망 포지션을 기준으로 백야 포인트를 계산해 참가자를 관리합니다.</p>
      </div>
      <button className="btn ghost" type="button" onClick={() => load(selected)}><RefreshCw size={15}/> 새로고침</button>
    </div>
    <DestructionNotifications supabase={supabase} session={session} />

    {error && <div className="alert">{error}</div>}
    {notice && <div className="success">{notice}</div>}

    {isAdmin && <div className="destruction-create">
      <strong>Riot API 연결 확인 · 관리자</strong>
      <p className="tiny">API 키는 서버에 보관되며 브라우저에 표시되지 않습니다.</p>
      <button className="btn ghost" type="button" onClick={checkRiotApi} disabled={riotCheckBusy}>
        <RefreshCw size={15}/> {riotCheckBusy ? '연결 확인 중…' : 'Riot API 연결 테스트'}
      </button>
      {riotCheckResult && <p className="tiny destruction-api-ok">{riotCheckResult}</p>}
    </div>}

    {isAdmin && <form className="destruction-create" onSubmit={createEvent}>
      <strong>새 멸망전 만들기 · 관리자</strong>
      <div className="settings-grid">
        <label className="field">대회 이름<input value={title} onChange={e => setTitle(e.target.value)} minLength={2} maxLength={120} required/></label>
        <label className="field">시즌<input value={season} onChange={e => setSeason(e.target.value)} maxLength={60} required/></label>
      </div>
      <button className="btn primary" disabled={busy}>대회 생성</button>
    </form>}

    <div className="destruction-overview">
      <label className="field">대회 선택
        <select value={selected} onChange={e => setSelected(e.target.value)}>
          <option value="">대회 선택</option>
          {events.map(event => <option key={event.id} value={event.id}>{event.title} · {event.season_label}</option>)}
        </select>
      </label>
      {current && <div className="destruction-stats">
        <span><Trophy size={15}/> {current.status === 'recruiting' ? '참가 접수 중' : current.status}</span>
        <span><Users size={15}/> 신청 {registrations.length}명</span>
        <span><ShieldCheck size={15}/> 승인 {approved}명</span>
      </div>}
    </div>

    {current && <section className="destruction-user-guide" aria-label="멸망전 진행 안내">
      <div className="destruction-guide-heading">
        <div><span className="destruction-guide-kicker">HOW TO PLAY</span><strong>멸망전 진행 안내</strong></div>
        <span className="destruction-guide-status">{current.status === 'recruiting' ? '참가 모집 중' : current.status === 'closed' ? '모집 마감' : current.status === 'ongoing' ? '대회 진행 중' : current.status === 'finished' ? '대회 종료' : current.status}</span>
      </div>
      <ol className="destruction-guide-steps">
        <li className={mine ? 'complete' : 'current'}><span>1</span><strong>참가 신청</strong><small>Riot ID · 희망 포지션</small></li>
        <li className={myApproved ? 'complete' : mine ? 'current' : ''}><span>2</span><strong>승인·파티</strong><small>신청 확인 · 5인 파티</small></li>
        <li className={['closed','ongoing','finished'].includes(current.status) ? 'current' : ''}><span>3</span><strong>AI 팀 편성</strong><small>점수·포지션 자동 균형</small></li>
        <li className={current.status === 'finished' ? 'complete' : ''}><span>4</span><strong>경기·결과</strong><small>결과 확인 · 자동 진출</small></li>
      </ol>
      <p className="destruction-guide-next"><strong>{isAdmin ? '운영진 다음 할 일' : '내 다음 단계'}</strong>{isAdmin ? adminNextStep : participantNextStep}</p>
      {isAdmin && <div className="destruction-guide-counts"><span>신청 <b>{registrations.length}</b></span><span>승인 <b>{approved}</b></span><span>확인 대기 <b>{waitingApproval}</b></span></div>}
    </section>}

    {current && <nav className="destruction-workspace-tabs" aria-label="멸망전 메뉴">
      <button type="button" className={activeTab === 'participants' ? 'active' : ''} aria-pressed={activeTab === 'participants'} onClick={() => setActiveTab('participants')}><Users size={15}/> 참가 신청·관리</button>
      <button type="button" className={activeTab === 'operations' ? 'active' : ''} aria-pressed={activeTab === 'operations'} onClick={() => setActiveTab('operations')}><Swords size={15}/> 팀 편성·경기</button>
      <button type="button" className={activeTab === 'records' ? 'active' : ''} aria-pressed={activeTab === 'records'} onClick={() => setActiveTab('records')}><History size={15}/> 일정·기록</button>
    </nav>}

    {activeTab === 'participants' && <>
    {current && !mine && current.status === 'recruiting' && <form className="destruction-apply" onSubmit={apply}>
      <strong><UserPlus size={17}/> Riot 계정 연결 및 참가 신청</strong>
      <label className="field">라이엇 ID<input value={riotId} onChange={e => setRiotId(e.target.value)} placeholder="게임이름#태그" minLength={3} maxLength={80} required/></label>
      <div className="field">
        <span>참가 포지션 (1개 필수)</span>
        <div className="destruction-position-options">
          {['TOP','JUNGLE','MID','ADC','SUPPORT'].map(position => (
            <button key={position} type="button" className={preferredPositions[0] === position ? 'selected' : ''} aria-pressed={preferredPositions[0] === position} onClick={() => setPreferredPositions([position])}>
              {({ TOP:'탑', JUNGLE:'정글', MID:'미드', ADC:'원딜', SUPPORT:'서포터' })[position]}
              {preferredPositions[0] === position && <Check size={13}/>}
            </button>
          ))}
        </div>
        <small className="tiny">선택한 한 포지션을 기준으로 AI가 팀을 편성합니다.</small>
      </div>
      <p className="tiny">신청하면 Riot API에서 현재 티어·LP·이번 시즌 솔로 랭크 판수와 누적 승패를 조회합니다. 시즌 최고 티어는 연동 후 조회 때마다 기록해 누적하며, 판수는 솔로 랭크만 계산합니다. Riot 계정은 현재 로그인한 Discord 계정에 연결됩니다.</p>
      <button className="btn primary" disabled={busy || !riotId.trim() || preferredPositions.length === 0}>{busy ? 'Riot 정보 조회 중…' : '정보 조회 후 참가 신청'}</button>
    </form>}

    {mine && <div className="destruction-mine">
      <strong>내 참가 신청</strong>
      <span>{mine.riot_id} · 현재 {mine.tier} · 시즌 최고 {mine.peak_tier || mine.tier}</span>
      <span>참가 포지션: {({ TOP:'탑', JUNGLE:'정글', MID:'미드', ADC:'원딜', SUPPORT:'서포터' })[(mine.preferred_positions || [])[0]] || '미설정'}</span>
      <span>랭크 누적: {mine.wins ?? 0}승 {mine.losses ?? 0}패 · 승률 {winRate(mine.wins, mine.losses)}</span>
      <span className={'event-status ' + mine.verification_status}>{STATUS_LABELS[mine.verification_status]}</span>
      <span>참가비 10,000원 · {PAYMENT_STATUS_LABELS[mine.entry_fee_status || 'unpaid']}</span>
      <span>지각 보증금 5,000원 · {PAYMENT_STATUS_LABELS[mine.late_deposit_status || 'unpaid']}</span>
      <span className="tiny">입금 여부는 운영진 확인 후 반영됩니다. Riot 공개 API는 계정 소유 여부를 별도로 인증하지 않습니다.</span>
    </div>}

    </>}

    {current && activeTab === 'operations' && <DestructionOperations supabase={supabase} session={session} profile={profile} event={current} registrations={registrations} onRefresh={() => load(selected)} />}
    {current && activeTab === 'records' && <DestructionExtras supabase={supabase} session={session} profile={profile} event={current} registrations={registrations} />}

    {current && activeTab === 'participants' && <div className="destruction-list">
      <div className="panelhead">
        <h4>참가자 관리</h4><span className="pill">{filteredRows.length} / {registrations.length}명</span>
      </div>
      {isAdmin && <div className="destruction-bulk-refresh">
        <div><strong>Riot 전적 자동 점검</strong><small>24시간 이상 지난 참가자 전적을 오래된 순서로 최대 5명씩 갱신합니다.</small></div>
        <button className="btn ghost" type="button" disabled={bulkRefreshing} onClick={refreshStaleParticipants}><RefreshCw size={14}/> {bulkRefreshing ? "갱신 중…" : "오래된 전적 갱신"}</button>
        {bulkProgress && <span className="tiny">{bulkProgress}</span>}
      </div>}
      {isAdmin && <div className="destruction-filters">
        <label className="destruction-search"><Search size={16}/><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Discord 닉네임 · Riot ID · 티어 검색"/></label>
        <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
          {STATUS_FILTERS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select>
      </div>}
      {filteredRows.length === 0 ? <div className="empty">조건에 맞는 참가자가 없습니다.</div> : filteredRows.map(row => {
        const member = members[row.user_id];
        const account = accounts[row.user_id];
        const logs = history[row.user_id] || [];
        const isExpanded = Boolean(expanded[row.id]);
        const tierChanged = Boolean(row.tier_changed_at || (row.tier_at_registration && row.tier_at_registration !== row.tier));
        const totalGames = Number(row.wins || 0) + Number(row.losses || 0);
        return <article className="destruction-row destruction-participant" key={row.id}>
          <div className="destruction-participant-main">
            {member?.avatar_url
              ? <img className="destruction-avatar" src={member.avatar_url} alt="" />
              : <span className="destruction-avatar destruction-avatar-fallback"><UserRound size={18}/></span>}
            <div className="grow">
              <strong>{member?.discord_username || 'Discord 참가자'} <span className="destruction-muted">· {row.riot_id}</span></strong>
              <div className="destruction-metrics">
                <span className={tierChanged ? 'destruction-tier-changed' : ''}>시즌 최고 {row.peak_tier || row.tier}</span>
                <span>현재 {row.tier}</span>
                <span>연간 {row.wins ?? 0}승 / {row.losses ?? 0}패</span>
                <span>연간 승률 {winRate(row.wins, row.losses)}</span>
                <span>이번 시즌 솔로 {row.current_season_solo_games ?? 0}판</span>
                <span>이번 시즌 어드밴티지 {Number(row.current_season_solo_games ?? 0) >= 1000 ? '-2점' : Number(row.current_season_solo_games ?? 0) >= 500 ? '-1점' : '없음'}</span>
                <span>LP {row.league_points ?? 0}</span>
              </div>
              <div className="destruction-meta">
                <span>등록 {new Date(row.created_at).toLocaleDateString('ko-KR')}</span>
                <span>최근 조회 {row.last_synced_at ? new Date(row.last_synced_at).toLocaleString('ko-KR') : '기록 없음'}</span>
                {tierChanged && <span className="destruction-warning"><AlertTriangle size={12}/> 등록 후 티어 변경 감지</span>}
                {!account && <span className="destruction-warning">계정 연결 이전 신청 기록</span>}
              </div>
            </div>
            <span className={'event-status ' + row.verification_status}>{STATUS_LABELS[row.verification_status]}</span>
            {isAdmin && row.verification_status === 'pending' && <div className="destruction-quick-review">
              <button className="btn primary" type="button" disabled={busyId === row.id} onClick={() => review(row, 'approved')}><Check size={13}/> 승인</button>
              <button className="btn danger" type="button" disabled={busyId === row.id} onClick={() => review(row, 'rejected')}><X size={13}/> 반려</button>
            </div>}
            <span className="tiny">{({ registered: '참가 확정', checked_in: '출석 확인', no_show: '노쇼', withdrawn: '중도 포기', cancelled: '참가 취소' })[row.attendance_status] || '참가 상태 확인 중'}</span>
            <button className="btn ghost destruction-expand" type="button" onClick={() => setExpanded(prev => ({ ...prev, [row.id]: !prev[row.id] }))} aria-expanded={isExpanded}>
              <ChevronDown size={16}/>
            </button>
          </div>
          {isExpanded && <div className="destruction-detail">
            <div className="destruction-detail-grid">
              <div><small>Discord 사용자 ID</small><code>{row.user_id}</code></div>
              <div><small>Riot PUUID</small><code>{row.puuid || account?.puuid || '기존 기록에는 없음'}</code></div>
              <div><small>2026 랭크 누적 전적</small><strong>{totalGames ? `${row.wins ?? 0}승 ${row.losses ?? 0}패 · ${winRate(row.wins, row.losses)}` : '기록 없음'}</strong></div>
              <div><small>이번 시즌 최고 티어</small><strong>{row.peak_tier || row.tier}</strong></div>
              <div><small>희망 포지션</small><strong>{(row.preferred_positions || []).map(position => ({ TOP:'탑', JUNGLE:'정글', MID:'미드', ADC:'원딜', SUPPORT:'서포터' })[position] || position).join(' · ') || '자유 포지션'}</strong></div>
              <div><small>현재 티어</small><strong>{row.tier}</strong></div>
              <div><small>이번 시즌 솔로 랭크</small><strong>{row.current_season_solo_games ?? 0}판</strong></div>
              <div><small>이번 시즌 솔로 랭크 어드밴티지</small><strong>{Number(row.current_season_solo_games ?? 0) >= 1000 ? '-2점' : Number(row.current_season_solo_games ?? 0) >= 500 ? '-1점' : '없음'}</strong></div>
              <div><small>최초 등록 티어</small><strong>{row.tier_at_registration || row.tier}</strong></div>
            </div>
            {isAdmin && <div className="destruction-payment-controls">
              <strong>참가비 및 보증금 관리</strong>
              <div className="destruction-payment-grid">
                <label className="field">참가비 · 10,000원
                  <select value={paymentInputs[row.id]?.entryFeeStatus ?? row.entry_fee_status ?? 'unpaid'} onChange={e => setPaymentInputs(prev => ({ ...prev, [row.id]: { ...(prev[row.id] || {}), entryFeeStatus: e.target.value } }))}>
                    <option value="unpaid">미납</option><option value="paid">납부 확인</option><option value="waived">면제</option>
                  </select>
                </label>
                <label className="field">지각 보증금 · 5,000원
                  <select value={paymentInputs[row.id]?.lateDepositStatus ?? row.late_deposit_status ?? 'unpaid'} onChange={e => setPaymentInputs(prev => ({ ...prev, [row.id]: { ...(prev[row.id] || {}), lateDepositStatus: e.target.value } }))}>
                    <option value="unpaid">미납</option><option value="paid">납부 확인</option><option value="refunded">환급</option><option value="forfeited">몰수</option><option value="waived">면제</option>
                  </select>
                </label>
              </div>
              <button className="btn primary" type="button" disabled={busyId === row.id} onClick={() => savePaymentStatuses(row)}>입금 상태 저장</button>
              <p className="tiny">실제 결제는 처리하지 않으며, 운영진이 입금 내역을 확인한 뒤 수동으로 표시합니다.</p>
            </div>}
            {isAdmin && <div className="destruction-admin-actions">
              <button className="btn ghost" type="button" disabled={busyId === row.id} onClick={() => refreshParticipant(row)}>
                <RefreshCw size={14}/> {busyId === row.id ? '조회 중…' : 'Riot 정보 다시 조회'}
              </button>
              <button className="btn primary" type="button" disabled={busyId === row.id} onClick={() => review(row, 'approved')}><Check size={14}/> 승인</button>
              <button className="btn danger" type="button" disabled={busyId === row.id} onClick={() => review(row, 'rejected')}><X size={14}/> 반려</button>
            </div>}
            {isAdmin && <div className="destruction-relink">
              <label className="field">Riot 계정 변경
                <input value={relinkInputs[row.user_id] || ''} onChange={e => setRelinkInputs(prev => ({ ...prev, [row.user_id]: e.target.value }))} placeholder="새 게임이름#태그"/>
              </label>
              <button className="btn ghost" type="button" disabled={!relinkInputs[row.user_id]?.trim() || busyId === row.id} onClick={() => relinkAccount(row)}>
                <Link2 size={14}/> 계정 변경 및 이력 저장
              </button>
            </div>}
            {isAdmin && <div className="destruction-history">
              <strong><History size={15}/> 계정·티어 변경 이력</strong>
              {logs.length ? logs.slice(0, 8).map(log => <div className="destruction-history-item" key={log.id}>
                <span>{({ account_linked: '계정 연결', account_changed: '계정 변경', tier_changed: '티어 변경', stats_refreshed: '전적 갱신', status_changed: '상태 변경' })[log.change_type] || log.change_type}</span>
                <small>{new Date(log.created_at).toLocaleString('ko-KR')}</small>
                {log.before_data?.tier && log.after_data?.tier && <small>{log.before_data.tier} → {log.after_data.tier}</small>}
                {log.before_data?.riot_id && <small>{log.before_data.riot_id} → {log.after_data?.riot_id}</small>}
              </div>) : <p className="tiny">아직 저장된 변경 이력이 없습니다.</p>}
            </div>}
            {!isAdmin && <p className="tiny">최근 Riot 조회: {row.last_synced_at ? new Date(row.last_synced_at).toLocaleString('ko-KR') : '기록 없음'}. 계정 변경은 운영진에게 요청해 주세요.</p>}
          </div>}
        </article>;
      })}
    </div>}
    <p className="tiny destruction-note">Riot 공개 API는 Riot ID와 전적 정보를 조회하지만 계정 소유 여부를 별도로 인증하지는 않습니다.</p>
  </section>;
}
