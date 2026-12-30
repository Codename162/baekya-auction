import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatDateTimeLocal, getHeadToHead, getNextRoundNumber, getTeamStandings } from './matchResultsStats.js';
import { CalendarDays, History, Pencil, Save, Swords, Trash2, Trophy } from 'lucide-react';
import './MatchResults.css';

const todayLocal = () => {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const teamOptions = count => Array.from({ length: Number(count) || 0 }, (_, i) => i + 1);

export default function MatchResults({ supabase, room, canManage, onSaved }) {
  const [results, setResults] = useState([]);
  const [roomMembers, setRoomMembers] = useState([]);
  const [roomProfiles, setRoomProfiles] = useState([]);
  const [auditHistory, setAuditHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editSaving, setEditSaving] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const loadSequence = useRef(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [playedAt, setPlayedAt] = useState(todayLocal);
  const [teamA, setTeamA] = useState('1');
  const [teamB, setTeamB] = useState(String(Math.min(2, Number(room.team_count) || 1)));
  const [winner, setWinner] = useState('1');
  const [roundFilter, setRoundFilter] = useState('all');
  const [editingId, setEditingId] = useState(null);
  const [editForm, setEditForm] = useState(null);

  const loadResults = useCallback(async () => {
    const requestId = ++loadSequence.current;
    setLoading(true);
    setError('');
    const resultQuery = supabase.from('community_match_round_results')
      .select('id,round_number,round_label,played_at,team_a_number,team_b_number,winner_team_number,mvp_user_id')
      .eq('match_room_id', room.id).order('round_number', { ascending: true });
    const memberQuery = supabase.from('community_match_members')
      .select('user_id,team_number,status').eq('match_room_id',room.id).eq('status','approved');
    const auditQuery = canManage
      ? supabase.from('community_match_round_result_audit')
          .select('id,result_id,action,old_values,new_values,created_at')
          .eq('match_room_id', room.id).order('created_at', { ascending: false }).limit(20)
      : Promise.resolve({ data: [], error: null });
    const [resultResponse, auditResponse, memberResponse] = await Promise.all([resultQuery, auditQuery, memberQuery]);
    if (requestId !== loadSequence.current) return;
    if (resultResponse.error) setError('경기 기록을 불러오지 못했습니다: ' + resultResponse.error.message);
    else setResults(resultResponse.data || []);
    if (!memberResponse.error) {
      const nextMembers=memberResponse.data||[];
      setRoomMembers(nextMembers);
      const ids=[...new Set(nextMembers.map(item=>item.user_id).filter(Boolean))];
      if(ids.length){
        const {data:profileRows,error:profileError}=await supabase.from('profiles').select('id,discord_username').in('id',ids);
        if(!profileError) setRoomProfiles(profileRows||[]);
      } else setRoomProfiles([]);
    }
    if (!auditResponse.error) setAuditHistory(auditResponse.data || []);
    setLoading(false);
  }, [supabase, room.id, canManage]);

  useEffect(() => { loadResults(); }, [loadResults]);

  useEffect(() => {
    const channel = supabase.channel('community-match-results-' + room.id)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'community_match_round_results',
        filter: 'match_room_id=eq.' + room.id,
      }, loadResults)
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, [supabase, room.id, loadResults]);

  const nextRound = useMemo(() => getNextRoundNumber(results), [results]);
  const standings = useMemo(() => getTeamStandings(results, room.team_count), [results, room.team_count]);
  const headToHead = useMemo(() => getHeadToHead(results), [results]);

  const visibleResults = useMemo(() => roundFilter === 'all' ? results :
    results.filter(row => String(row.round_number) === roundFilter), [results, roundFilter]);
  const canEditResults = canManage && ['started', 'finished'].includes(room.status);
  const profileName = userId => roomProfiles.find(item=>item.id===userId)?.discord_username || '백야 멤버';

  async function saveMvp(resultId,userId) {
    setSaving(true); setError(''); setNotice('');
    const {data,error:saveError}=await supabase.rpc('set_community_match_round_mvp',{p_result_id:resultId,p_user_id:userId||null});
    if(saveError) setError(saveError.message||'MVP 저장에 실패했습니다.');
    else {setNotice(typeof data==='string'?data:'MVP 기록을 저장했습니다.');await loadResults();await onSaved?.();}
    setSaving(false);
  }

  async function saveResult(event) {
    event.preventDefault(); setSaving(true); setError(''); setNotice('');
    try {
      const { data, error: saveError } = await supabase.rpc('record_community_match_round_result', {
        p_room_id: room.id, p_round_number: nextRound, p_round_label: nextRound + '회차',
        p_played_at: new Date(playedAt).toISOString(), p_team_a_number: Number(teamA),
        p_team_b_number: Number(teamB), p_winner_team_number: Number(winner)
      });
      if (saveError) throw saveError;
      setNotice(typeof data === 'string' ? data : '경기 결과를 저장했습니다.');
      await loadResults(); await onSaved?.();
    } catch (e) { setError(e.message || '경기 결과를 저장하지 못했습니다.'); }
    finally { setSaving(false); }
  }

  function beginEdit(row) {
    setError(''); setNotice(''); setEditingId(row.id);
    setEditForm({
      playedAt: formatDateTimeLocal(row.played_at),
      teamA: String(row.team_a_number), teamB: String(row.team_b_number), winner: String(row.winner_team_number)
    });
  }

  function changeEditTeam(field, value) {
    setEditForm(current => {
      const next = { ...current, [field]: value };
      if (field === 'teamA' && value === current.teamB)
        next.teamB = String(teamOptions(room.team_count).find(team => String(team) !== value));
      if (field === 'teamB' && value === current.teamA)
        next.teamA = String(teamOptions(room.team_count).find(team => String(team) !== value));
      if (![next.teamA, next.teamB].includes(next.winner)) next.winner = next.teamA;
      return next;
    });
  }

  async function saveEdit(event) {
    event.preventDefault();
    if (!editForm || !editingId) return;
    setEditSaving(true); setError(''); setNotice('');
    try {
      const { data, error: updateError } = await supabase.rpc('manage_community_match_round_result', {
        p_result_id: editingId, p_action: 'update',
        p_played_at: new Date(editForm.playedAt).toISOString(),
        p_team_a_number: Number(editForm.teamA), p_team_b_number: Number(editForm.teamB),
        p_winner_team_number: Number(editForm.winner)
      });
      if (updateError) throw updateError;
      setNotice(typeof data === 'string' ? data : '경기 기록을 수정했습니다.');
      setEditingId(null); setEditForm(null); await loadResults(); await onSaved?.();
    } catch (e) { setError(e.message || '경기 기록을 수정하지 못했습니다.'); }
    finally { setEditSaving(false); }
  }

  async function deleteResult(row) {
    if (deletingId) return;
    if (!window.confirm(row.round_label + ' 기록을 삭제할까요? 삭제 전 내용은 변경 이력에 보관됩니다.')) return;
    setDeletingId(row.id); setError(''); setNotice('');
    try {
      const { data, error: deleteError } = await supabase.rpc('manage_community_match_round_result', {
        p_result_id: row.id, p_action: 'delete', p_played_at: null,
        p_team_a_number: null, p_team_b_number: null, p_winner_team_number: null
      });
      if (deleteError) throw deleteError;
      setNotice(typeof data === 'string' ? data : '경기 기록을 삭제했습니다.');
      if (editingId === row.id) { setEditingId(null); setEditForm(null); }
      await loadResults(); await onSaved?.();
    } catch (e) { setError(e.message || '경기 기록을 삭제하지 못했습니다.'); }
    finally { setDeletingId(null); }
  }

  if (loading) return <section className="match-result-panel"><p className="tiny">팀 전적을 불러오는 중입니다…</p></section>;

  return (
    <section className="match-result-panel">
      <div className="match-result-heading">
        <h4><Trophy size={16} /> 내전 경기 기록</h4><span className="tiny">총 {results.length}경기 등록</span>
      </div>
      <div className="match-result-standings">
        <h5>팀별 누적 전적</h5>
        <div className="match-result-standings-grid">
          {standings.map(row => <div className="match-result-standing" key={row.team}>
            <div className="match-result-standing-title">
              <strong>{row.rank ? row.rank + '위' + (row.tied ? ' · 공동' : '') : '순위 없음'} {row.team}팀</strong><span>{row.wins}승 {row.losses}패</span>
            </div>
            <small>{row.games ? (row.wins / row.games * 100).toFixed(1) : '0.0'}% 승률 · {row.games}경기</small>
            <small className={row.streak?.type === '승' ? 'match-result-streak win' : 'match-result-streak'}>
              {row.streak ? '현재 ' + row.streak.count + (row.streak.type === '승' ? '연승' : '연패') : '기록 없음'}
            </small>
          </div>)}
        </div>
      </div>
      {headToHead.length > 0 && <div className="match-result-head-to-head">
        <h5><Swords size={14} /> 팀 간 상대 전적</h5>
        <div className="match-result-head-to-head-list">
          {headToHead.map(pair => <div className="match-result-head-to-head-row" key={pair.teamA + '-' + pair.teamB}>
            <div className="match-result-head-to-head-team">
              <strong>{pair.teamA}팀</strong>
              <span>{pair.teamAWins}승 {pair.teamBWins}패</span>
            </div>
            <span className="match-result-head-to-head-vs">VS</span>
            <div className="match-result-head-to-head-team match-result-head-to-head-team-right">
              <strong>{pair.teamB}팀</strong>
              <span>{pair.teamBWins}승 {pair.teamAWins}패</span>
            </div>
            <small>맞대결 {pair.games}경기</small>
          </div>)}
        </div>
      </div>}
      {results.length > 0 && <div className="match-result-history">
        <div className="match-result-history-heading">
          <h5><History size={14} /> 경기 기록</h5>
          <select aria-label="회차 필터" value={roundFilter} onChange={event => setRoundFilter(event.target.value)}>
            <option value="all">전체 회차</option>
            {results.map(row => <option key={row.id} value={String(row.round_number)}>{row.round_label}</option>)}
          </select>
        </div>
        {visibleResults.map(row => <div className="match-result-history-item" key={row.id}>
          <div className="match-result-history-row">
            <strong>{row.round_label}</strong><span>{row.team_a_number}팀 vs {row.team_b_number}팀</span>
            <span className="match-result-winner">{row.winner_team_number}팀 승리</span>
            <small><CalendarDays size={12} /> {new Date(row.played_at).toLocaleString('ko-KR')}</small>
            {row.mvp_user_id && <small className="match-result-mvp"><Trophy size={12}/> MVP · {profileName(row.mvp_user_id)}</small>}
            {canEditResults && <label className="match-result-mvp-editor">MVP<select value={row.mvp_user_id||''} disabled={saving} onChange={event=>saveMvp(row.id,event.target.value)}><option value="">미지정</option>{roomMembers.map(member=><option key={member.user_id} value={member.user_id}>{profileName(member.user_id)}{member.team_number?' · '+member.team_number+'팀':''}</option>)}</select></label>}
            {canEditResults && <div className="match-result-actions">
              <button type="button" className="btn ghost" disabled={Boolean(deletingId)} onClick={() => beginEdit(row)} aria-label={row.round_label + ' 수정'}><Pencil size={13} /> 수정</button>
              <button type="button" className="btn ghost danger" disabled={Boolean(deletingId)} onClick={() => deleteResult(row)} aria-label={row.round_label + ' 삭제'}><Trash2 size={13} /> {deletingId === row.id ? '삭제 중…' : '삭제'}</button>
            </div>}
          </div>
          {editingId === row.id && editForm && <form className="match-result-edit-form" onSubmit={saveEdit}>
            <strong>{row.round_label} 수정</strong>
            <label className="field">경기 날짜 및 시간
              <input type="datetime-local" value={editForm.playedAt} onChange={event => setEditForm(current => ({ ...current, playedAt: event.target.value }))} required />
            </label>
            <div className="match-result-entry-grid">
              <label className="field">대결 팀 A
                <select value={editForm.teamA} onChange={event => changeEditTeam('teamA', event.target.value)}>
                  {teamOptions(room.team_count).map(team => <option key={team} value={team}>{team}팀</option>)}
                </select>
              </label>
              <label className="field">대결 팀 B
                <select value={editForm.teamB} onChange={event => changeEditTeam('teamB', event.target.value)}>
                  {teamOptions(room.team_count).map(team => <option key={team} value={team} disabled={String(team) === editForm.teamA}>{team}팀</option>)}
                </select>
              </label>
              <label className="field">승리 팀
                <select value={editForm.winner} onChange={event => setEditForm(current => ({ ...current, winner: event.target.value }))}>
                  <option value={editForm.teamA}>{editForm.teamA}팀</option><option value={editForm.teamB}>{editForm.teamB}팀</option>
                </select>
              </label>
            </div>
            <div className="match-result-edit-actions">
              <button className="btn primary" type="submit" disabled={editSaving}><Save size={14} /> {editSaving ? '수정 중…' : '수정 저장'}</button>
              <button className="btn ghost" type="button" onClick={() => { setEditingId(null); setEditForm(null); }}>취소</button>
            </div>
          </form>}
        </div>)}
      </div>}
      {canManage && auditHistory.length > 0 && <div className="match-result-audit">
        <h5><History size={14} /> 변경 이력 (최근 20건)</h5>
        {auditHistory.map(entry => {
          const old = entry.old_values || {};
          const current = entry.new_values || {};
          return <div className="match-result-audit-row" key={entry.id}>
            <strong>{old.round_label || '경기 기록'}</strong>
            <span>{entry.action === 'updated' ? '수정됨' : '삭제됨'}</span>
            <small>{entry.action === 'updated'
              ? old.team_a_number + '팀 vs ' + old.team_b_number + '팀 → ' + current.team_a_number + '팀 vs ' + current.team_b_number + '팀 · ' + current.winner_team_number + '팀 승리'
              : old.team_a_number + '팀 vs ' + old.team_b_number + '팀 · ' + old.winner_team_number + '팀 승리'}</small>
            <small>{new Date(entry.created_at).toLocaleString('ko-KR')}</small>
          </div>;
        })}
      </div>}
      {canEditResults && <form onSubmit={saveResult} className="match-result-form">
        <h5>새 경기 결과 등록 · {nextRound}회차</h5>
        <label className="field">경기 날짜 및 시간
          <input type="datetime-local" value={playedAt} onChange={event => setPlayedAt(event.target.value)} required />
        </label>
        <div className="match-result-entry-grid">
          <label className="field">대결 팀 A
            <select value={teamA} onChange={event => {
              const value = event.target.value; setTeamA(value);
              if (value === teamB) setTeamB(String(teamOptions(room.team_count).find(team => String(team) !== value)));
              if (![value, teamB].includes(winner)) setWinner(value);
            }}>{teamOptions(room.team_count).map(team => <option key={team} value={team}>{team}팀</option>)}</select>
          </label>
          <label className="field">대결 팀 B
            <select value={teamB} onChange={event => {
              const value = event.target.value; setTeamB(value);
              if (value === teamA) setTeamA(String(teamOptions(room.team_count).find(team => String(team) !== value)));
              if (![teamA, value].includes(winner)) setWinner(teamA);
            }}>{teamOptions(room.team_count).map(team => <option key={team} value={team} disabled={String(team) === teamA}>{team}팀</option>)}</select>
          </label>
          <label className="field">승리 팀
            <select value={winner} onChange={event => setWinner(event.target.value)}>
              <option value={teamA}>{teamA}팀</option><option value={teamB}>{teamB}팀</option>
            </select>
          </label>
        </div>
        <button className="btn primary" type="submit" disabled={saving}><Save size={15} /> {saving ? '저장 중…' : '경기 결과 저장'}</button>
      </form>}
      {error && <p className="match-result-error">{error}</p>}
      {notice && <p className="match-result-notice" role="status">{notice}</p>}
      {!canEditResults && !results.length && <p className="tiny">경기 결과는 내전 시작 후 확인할 수 있습니다.</p>}
    </section>
  );
}
