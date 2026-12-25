import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarDays, Check, Clock, Play, Plus, RefreshCw, X } from 'lucide-react';
import './DestructionScrims.css';

const formatDate = value => value
  ? new Date(value).toLocaleString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' })
  : '일정 미정';

const STATUS = { scheduled: '예정', live: '진행 중', finished: '완료', cancelled: '취소' };

export default function DestructionScrims({ supabase, session, profile, event, teams = [] }) {
  const isAdmin = profile?.role === 'admin';
  const [rows, setRows] = useState([]);
  const [teamA, setTeamA] = useState('');
  const [teamB, setTeamB] = useState('');
  const [scheduledAt, setScheduledAt] = useState('');
  const [note, setNote] = useState('');
  const [winners, setWinners] = useState({});
  const [busy, setBusy] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const teamMap = useMemo(() => new Map(teams.map(team => [team.id, team.name])), [teams]);
  const canSchedule = isAdmin && ['closed', 'ongoing'].includes(event?.status) && teams.length >= 2;

  const load = useCallback(async () => {
    if (!event?.id || !session?.user?.id) return;
    const { data, error: loadError } = await supabase
      .from('lol_destruction_scrims')
      .select('*')
      .eq('event_id', event.id)
      .order('scheduled_at', { ascending: true });
    if (loadError) setError('스크림 일정을 불러오지 못했습니다: ' + loadError.message);
    else setRows(data || []);
  }, [supabase, event?.id, session?.user?.id]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const handler = e => {
      if (e.detail?.table === 'lol_destruction_scrims') load();
    };
    window.addEventListener('baekya:data-changed', handler);
    return () => window.removeEventListener('baekya:data-changed', handler);
  }, [load]);

  const createScrim = async e => {
    e.preventDefault();
    if (!['closed', 'ongoing'].includes(event?.status) || teams.length < 2) {
      setError('참가 모집을 마감하고 5인 팀 편성을 완료한 뒤 스크림을 등록해 주세요.');
      return;
    }
    if (!teamA || !teamB || teamA === teamB || !scheduledAt) {
      setError('서로 다른 두 팀과 스크림 날짜·시간을 선택해 주세요.');
      return;
    }
    const date = new Date(scheduledAt);
    if (!Number.isFinite(date.getTime())) {
      setError('스크림 날짜와 시간을 올바르게 입력해 주세요.');
      return;
    }
    setBusy(true); setError(''); setNotice('');
    const { error: insertError } = await supabase.from('lol_destruction_scrims').insert({
      event_id: event.id,
      team_a_id: teamA,
      team_b_id: teamB,
      scheduled_at: date.toISOString(),
      note: note.trim().slice(0, 300),
      created_by: session.user.id,
    });
    if (insertError) setError('스크림 일정을 저장하지 못했습니다: ' + insertError.message);
    else {
      setNotice('스크림 일정을 등록했습니다.');
      setTeamA(''); setTeamB(''); setScheduledAt(''); setNote('');
      await load();
    }
    setBusy(false);
  };

  const updateStatus = async (scrim, status, winnerTeamId = null) => {
    if (status === 'finished' && ![scrim.team_a_id, scrim.team_b_id].includes(winnerTeamId)) {
      setError('스크림 승리 팀을 선택해 주세요.');
      return;
    }
    setBusyId(scrim.id); setError(''); setNotice('');
    const { error: updateError } = await supabase.from('lol_destruction_scrims')
      .update({
        status,
        winner_team_id: status === 'finished' ? winnerTeamId : null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', scrim.id);
    if (updateError) setError('스크림 상태를 변경하지 못했습니다: ' + updateError.message);
    else {
      setNotice(status === 'live' ? '스크림을 시작했습니다.' : status === 'finished' ? '스크림 결과를 저장했습니다.' : '스크림 일정을 취소했습니다.');
      await load();
    }
    setBusyId('');
  };

  return <section className="destruction-create destruction-scrims">
    <div className="destruction-section-heading">
      <div>
        <strong><CalendarDays size={17}/> 스크림 일정</strong>
        <p className="tiny">팀별 연습 경기 일정을 등록하고 참가자와 진행 상태를 공유합니다.</p>
      </div>
      <div className="destruction-inline-actions">
        <span className="pill">{rows.filter(row => row.status !== 'cancelled').length}개 일정</span>
        <button className="btn ghost" type="button" onClick={load} aria-label="스크림 일정 새로고침"><RefreshCw size={14}/> 새로고침</button>
      </div>
    </div>

    {error && <div className="alert">{error}</div>}
    {notice && <div className="success">{notice}</div>}

    {isAdmin && <form className="destruction-scrim-form" onSubmit={createScrim}>
      <label className="field">A팀
        <select value={teamA} onChange={e => setTeamA(e.target.value)} required>
          <option value="">팀 선택</option>
          {teams.map(team => <option key={team.id} value={team.id}>{team.name}</option>)}
        </select>
      </label>
      <label className="field">B팀
        <select value={teamB} onChange={e => setTeamB(e.target.value)} required>
          <option value="">팀 선택</option>
          {teams.filter(team => team.id !== teamA).map(team => <option key={team.id} value={team.id}>{team.name}</option>)}
        </select>
      </label>
      <label className="field">스크림 날짜 및 시간
        <input type="datetime-local" value={scheduledAt} onChange={e => setScheduledAt(e.target.value)} required/>
      </label>
      <label className="field">메모 (선택)
        <input value={note} onChange={e => setNote(e.target.value)} maxLength={300} placeholder="예: 2세트 진행 / 사용자 지정 서버"/>
      </label>
      <button className="btn primary" type="submit" disabled={busy || !canSchedule || !teamA || !teamB || teamA === teamB || !scheduledAt}>
        <Plus size={15}/> 스크림 일정 등록
      </button>
      {!canSchedule && <p className="tiny">참가 모집을 마감하고 5인 팀 편성을 완료하면 스크림 일정을 등록할 수 있습니다.</p>}
    </form>}

    {rows.length ? <div className="destruction-scrim-list">
      {rows.map(scrim => <article className="destruction-scrim-row" key={scrim.id}>
        <div className="destruction-scrim-main">
          <div className="destruction-scrim-teams">
            <strong>{teamMap.get(scrim.team_a_id) || 'A팀'}</strong>
            <span>VS</span>
            <strong>{teamMap.get(scrim.team_b_id) || 'B팀'}</strong>
          </div>
          <span className={'pill destruction-scrim-status status-' + scrim.status}>{STATUS[scrim.status] || scrim.status}</span>
          <small><Clock size={13}/> {formatDate(scrim.scheduled_at)}</small>
          {scrim.note && <p className="tiny">{scrim.note}</p>}
          {scrim.status === 'finished' && <p className="tiny">승리 · {teamMap.get(scrim.winner_team_id) || '팀 확인'}</p>}
        </div>
        {isAdmin && scrim.status === 'scheduled' && <div className="destruction-scrim-actions">
          <button className="btn primary" type="button" disabled={busyId === scrim.id} onClick={() => updateStatus(scrim, 'live')}><Play size={14}/> 시작</button>
          <button className="btn danger" type="button" disabled={busyId === scrim.id} onClick={() => updateStatus(scrim, 'cancelled')}><X size={14}/> 취소</button>
        </div>}
        {isAdmin && scrim.status === 'live' && <div className="destruction-scrim-actions">
          <select aria-label="스크림 승리 팀" value={winners[scrim.id] || ''} onChange={e => setWinners(prev => ({ ...prev, [scrim.id]: e.target.value }))}>
            <option value="">승리 팀 선택</option>
            <option value={scrim.team_a_id}>{teamMap.get(scrim.team_a_id) || 'A팀'}</option>
            <option value={scrim.team_b_id}>{teamMap.get(scrim.team_b_id) || 'B팀'}</option>
          </select>
          <button className="btn primary" type="button" disabled={busyId === scrim.id || !winners[scrim.id]} onClick={() => updateStatus(scrim, 'finished', winners[scrim.id])}><Check size={14}/> 결과 저장</button>
        </div>}
      </article>)}
    </div> : <div className="empty">등록된 스크림 일정이 없습니다.</div>}
    <p className="tiny">스크림 일정과 결과는 사이트 안에서만 공유됩니다. 디스코드 자동 알림은 발송하지 않습니다.</p>
  </section>;
}
