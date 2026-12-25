import { useCallback, useEffect, useState } from 'react';
import { CalendarDays, Edit3, Megaphone, Save, Trash2, Trophy, X, Medal } from 'lucide-react';
import './AdminRecords.css';

const dateOnly = () => new Date().toLocaleDateString('en-CA');
const localDateTime = (value) => {
  if (!value) return '';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '' : new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const emptyResult = () => ({ title: '백야 내전', event_date: dateOnly(), team_a: '', team_b: '', score_a: '0', score_b: '0', mvp: '', notes: '' });
const emptyAnnouncement = () => ({ title: '', content: '', event_date: '', signup_deadline: '', status: 'draft' });

export default function AdminRecords({ supabase, roomId, room, rooms = [], session, mode, readOnly = false }) {
  const [results, setResults] = useState([]);
  const [tournamentRoomId, setTournamentRoomId] = useState(roomId || '');
  const [mvpMembers, setMvpMembers] = useState([]);
  const [mvpMembersLoading, setMvpMembersLoading] = useState(false);
  const [teamAPlayerIds, setTeamAPlayerIds] = useState([]);
  const [teamBPlayerIds, setTeamBPlayerIds] = useState([]);
  const [podiums, setPodiums] = useState([]);
  const [podiumForm, setPodiumForm] = useState({ tournament_name: '백야 내전', event_date: dateOnly(), first_team: '', second_team: '', third_team: '' });
  const [editingPodium, setEditingPodium] = useState(null);
  const [announcements, setAnnouncements] = useState([]);
  const [resultForm, setResultForm] = useState(emptyResult());
  const [announcementForm, setAnnouncementForm] = useState(emptyAnnouncement());
  const [editingResult, setEditingResult] = useState(null);
  const [editingAnnouncement, setEditingAnnouncement] = useState(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    const activeRoomId = mode === 'tournament' ? tournamentRoomId : roomId;
    if (!activeRoomId && mode === 'tournament') { setResults([]); setPodiums([]); return; }
    if (!supabase || (!activeRoomId && mode !== 'events')) return;
    setLoading(true); setError('');
    try {
      const table = mode === 'tournament' ? 'tournament_results' : mode === 'events' ? 'community_announcements' : 'event_announcements';
      let query = supabase.from(table).select('*');
      if (mode !== 'events') query = query.eq('room_id', activeRoomId);
      else if (readOnly) query = query.in('status', ['published', 'closed']);
      const { data, error: queryError } = await query.order(mode === 'tournament' ? 'event_date' : 'created_at', { ascending: false });
      if (queryError) throw queryError;
      if (mode === 'tournament') {
        setResults(data || []);
        const { data: podiumRows, error: podiumError } = await supabase.from('tournament_podiums').select('*').eq('room_id', activeRoomId).order('event_date', { ascending: false });
        if (podiumError) throw podiumError;
        setPodiums(podiumRows || []);
      } else setAnnouncements(data || []);
    } catch (e) { setError('목록을 불러오지 못했습니다: ' + (e.message || '권한 또는 데이터베이스 설정을 확인해 주세요.')); }
    finally { setLoading(false); }
  }, [mode, tournamentRoomId, roomId, supabase, readOnly]);

  useEffect(() => {
    setError(''); setNotice(''); setEditingResult(null); setEditingAnnouncement(null);
    setResultForm(emptyResult()); setAnnouncementForm(emptyAnnouncement()); load();
  }, [roomId, tournamentRoomId, mode, load]);

  useEffect(() => {
    if (mode === 'tournament') setTournamentRoomId(roomId || '');
  }, [roomId, mode]);

  useEffect(() => {
    if (mode !== 'tournament' || !tournamentRoomId || !supabase) {
      setMvpMembers([]);
      return;
    }
    let cancelled = false;
    setMvpMembersLoading(true);
    supabase.from('players').select('*').eq('room_id', tournamentRoomId).order('created_at', { ascending: true })
      .then(({ data, error: memberError }) => {
        if (cancelled) return;
        if (memberError) {
          setError('선택한 방의 멤버를 불러오지 못했습니다: ' + memberError.message);
          setMvpMembers([]);
          return;
        }
        setMvpMembers((data || []).filter(member => !['withdrawn', 'removed'].includes(String(member.status || '').toLowerCase())));
      })
      .finally(() => { if (!cancelled) setMvpMembersLoading(false); });
    return () => { cancelled = true; };
  }, [supabase, mode, tournamentRoomId]);


  useEffect(() => {
    const watchedTable = mode === 'tournament' ? 'tournament_results' : mode === 'events' ? 'community_announcements' : 'event_announcements';
    const handleRealtime = event => {
      if ([watchedTable, 'tournament_podiums', 'tournament_result_participants'].includes(event.detail?.table)) load();
    };
    window.addEventListener('baekya:data-changed', handleRealtime);
    return () => window.removeEventListener('baekya:data-changed', handleRealtime);
  }, [load, mode]);

  function resetResult() { setResultForm(emptyResult()); setEditingResult(null); setTeamAPlayerIds([]); setTeamBPlayerIds([]); }
  function resetPodium() { setPodiumForm({ tournament_name: '백야 내전', event_date: dateOnly(), first_team: '', second_team: '', third_team: '' }); setEditingPodium(null); }
  function resetAnnouncement() { setAnnouncementForm(emptyAnnouncement()); setEditingAnnouncement(null); }

  async function saveResult(e) {
    e.preventDefault();
    if (!resultForm.team_a.trim() || !resultForm.team_b.trim()) { setError('두 팀 이름을 모두 입력해 주세요.'); return; }
    const a = Number(resultForm.score_a), b = Number(resultForm.score_b);
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0) { setError('점수는 0 이상의 정수로 입력해 주세요.'); return; }
    const winner = a === b ? '무승부' : a > b ? resultForm.team_a.trim() : resultForm.team_b.trim();
    const mvpMember = mvpMembers.find(member => String(member.name || member.discord_username || member.riot_id || '').trim() === resultForm.mvp.trim());
    const participants = [
      ...teamAPlayerIds.map(id => ({ player_id: id, team_name: resultForm.team_a.trim() })),
      ...teamBPlayerIds.map(id => ({ player_id: id, team_name: resultForm.team_b.trim() }))
    ];
    const payload = { room_id: tournamentRoomId, title: resultForm.title.trim() || '대회 전적', event_date: resultForm.event_date || dateOnly(), team_a: resultForm.team_a.trim(), team_b: resultForm.team_b.trim(), score_a: a, score_b: b, winner, mvp: resultForm.mvp.trim(), notes: resultForm.notes.trim() };
    setSaving(true); setError(''); setNotice('');
    try {
      const { error: saveError } = await supabase.rpc('save_tournament_result', {
        p_result_id: editingResult || null, p_room_id: tournamentRoomId, p_title: payload.title,
        p_event_date: payload.event_date, p_team_a: payload.team_a, p_team_b: payload.team_b,
        p_score_a: a, p_score_b: b, p_winner: winner, p_mvp: payload.mvp,
        p_mvp_player_id: mvpMember?.id || null, p_notes: payload.notes, p_participants: participants
      });
      if (saveError) throw saveError;
      if (session?.access_token) fetch('/api/discord-notify', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.access_token }, body: JSON.stringify({ kind: 'match', title: '대회 전적 업데이트: ' + payload.title, content: payload.team_a + ' ' + payload.score_a + ' : ' + payload.score_b + ' ' + payload.team_b + (payload.mvp ? '\\nMVP: ' + payload.mvp : '') }) }).catch(() => {});
      setNotice(editingResult ? '대회 전적과 참가자 기록을 수정했습니다.' : '대회 전적과 참가자 기록을 저장했습니다.'); resetResult(); await load();
    } catch (e2) { setError('저장하지 못했습니다: ' + e2.message); }
    finally { setSaving(false); }
  }

  async function editResult(item) {
    setEditingResult(item.id);
    setResultForm({ title: item.title || '', event_date: item.event_date || dateOnly(), team_a: item.team_a || '', team_b: item.team_b || '', score_a: String(item.score_a ?? 0), score_b: String(item.score_b ?? 0), mvp: item.mvp || '', notes: item.notes || '' });
    const { data: participantRows, error: participantError } = await supabase.from('tournament_result_participants').select('player_id,team_name').eq('result_id', item.id);
    if (participantError) setError('참가자 기록을 불러오지 못했습니다: ' + participantError.message);
    else {
      setTeamAPlayerIds((participantRows || []).filter(row => row.team_name === item.team_a).map(row => row.player_id));
      setTeamBPlayerIds((participantRows || []).filter(row => row.team_name === item.team_b).map(row => row.player_id));
      setError('');
    }
    setNotice('');
  }

  async function savePodium(e) {
    e.preventDefault();
    if (!tournamentRoomId || !podiumForm.tournament_name.trim() || !podiumForm.first_team.trim()) { setError('대회명과 우승 팀을 입력해 주세요.'); return; }
    if (new Set([podiumForm.first_team, podiumForm.second_team, podiumForm.third_team].map(v => v.trim()).filter(Boolean)).size !== [podiumForm.first_team, podiumForm.second_team, podiumForm.third_team].filter(v => v.trim()).length) { setError('시상 순위에 같은 팀을 중복 지정할 수 없습니다.'); return; }
    setSaving(true); setError(''); setNotice('');
    const payload = { room_id: tournamentRoomId, tournament_name: podiumForm.tournament_name.trim(), event_date: podiumForm.event_date || dateOnly(), first_team: podiumForm.first_team.trim(), second_team: podiumForm.second_team.trim(), third_team: podiumForm.third_team.trim(), created_by: session?.user?.id || null, updated_at: new Date().toISOString() };
    const query = editingPodium ? supabase.from('tournament_podiums').update(payload).eq('id', editingPodium).eq('room_id', tournamentRoomId) : supabase.from('tournament_podiums').upsert(payload, { onConflict: 'room_id,tournament_name,event_date' });
    const { error: podiumSaveError } = await query;
    setSaving(false);
    if (podiumSaveError) setError('시상 기록을 저장하지 못했습니다: ' + podiumSaveError.message);
    else { setNotice('대회 시상 기록을 저장했습니다.'); resetPodium(); await load(); }
  }

  function editPodium(item) { setEditingPodium(item.id); setPodiumForm({ tournament_name: item.tournament_name, event_date: item.event_date, first_team: item.first_team, second_team: item.second_team || '', third_team: item.third_team || '' }); }

  async function deletePodium(item) {
    if (!window.confirm('「' + item.tournament_name + '」 시상 기록을 삭제할까요?')) return;
    const { error: deleteError } = await supabase.from('tournament_podiums').delete().eq('id', item.id).eq('room_id', tournamentRoomId);
    if (deleteError) setError('시상 기록을 삭제하지 못했습니다: ' + deleteError.message);
    else { setNotice('시상 기록을 삭제했습니다.'); await load(); }
  }

  async function deleteResult(item) {
    if (!window.confirm('「' + item.title + '」 전적을 삭제할까요?')) return;
    setSaving(true); setError(''); setNotice('');
    const { error: deleteError } = await supabase.from('tournament_results').delete().eq('id', item.id).eq('room_id', tournamentRoomId);
    setSaving(false);
    if (deleteError) setError('삭제하지 못했습니다: ' + deleteError.message);
    else { setNotice('전적을 삭제했습니다.'); await load(); if (editingResult === item.id) resetResult(); }
  }

  async function saveAnnouncement(e) {
    e.preventDefault();
    if (!announcementForm.title.trim() || !announcementForm.content.trim()) { setError('공지 제목과 내용을 입력해 주세요.'); return; }
    const payload = { ...(mode !== 'events' ? { room_id: roomId } : {}), title: announcementForm.title.trim(), content: announcementForm.content.trim(), event_date: announcementForm.event_date ? new Date(announcementForm.event_date).toISOString() : null, signup_deadline: announcementForm.signup_deadline ? new Date(announcementForm.signup_deadline).toISOString() : null, status: announcementForm.status, created_by: session?.user?.id || null, updated_at: new Date().toISOString() };
    setSaving(true); setError(''); setNotice('');
    try {
      let query;
      const table = mode === 'events' ? 'community_announcements' : 'event_announcements';
      if (editingAnnouncement) {
        query = supabase.from(table).update(payload).eq('id', editingAnnouncement);
        if (mode !== 'events') query = query.eq('room_id', roomId);
      } else query = supabase.from(table).insert(payload);
      const { error: saveError } = await query;
      if (saveError) throw saveError;
      if (payload.status === 'published' && session?.access_token) fetch('/api/discord-notify', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.access_token }, body: JSON.stringify({ kind: 'announcement', title: payload.title, content: payload.content + (payload.event_date ? '\\n일정: ' + new Date(payload.event_date).toLocaleString('ko-KR') : '') }) }).catch(() => {});
      setNotice(editingAnnouncement ? '이벤트 공지를 수정했습니다.' : '이벤트 공지를 게시판에 저장했습니다.'); resetAnnouncement(); await load();
    } catch (e2) { setError('저장하지 못했습니다: ' + e2.message); }
    finally { setSaving(false); }
  }

  function editAnnouncement(item) {
    setEditingAnnouncement(item.id);
    setAnnouncementForm({ title: item.title || '', content: item.content || '', event_date: localDateTime(item.event_date), signup_deadline: localDateTime(item.signup_deadline), status: item.status || 'draft' });
    setError(''); setNotice('');
  }

  async function deleteAnnouncement(item) {
    if (!window.confirm('「' + item.title + '」 공지를 삭제할까요?')) return;
    setSaving(true); setError(''); setNotice('');
    let deleteQuery = supabase.from(mode === 'events' ? 'community_announcements' : 'event_announcements').delete().eq('id', item.id);
    if (mode !== 'events') deleteQuery = deleteQuery.eq('room_id', roomId);
    const { error: deleteError } = await deleteQuery;
    setSaving(false);
    if (deleteError) setError('삭제하지 못했습니다: ' + deleteError.message);
    else { setNotice('이벤트 공지를 삭제했습니다.'); await load(); if (editingAnnouncement === item.id) resetAnnouncement(); }
  }


  const isTournament = mode === 'tournament';
  const tournamentRoom = rooms.find(item => item.id === tournamentRoomId) || room;
  const standings = isTournament ? Object.values(results.reduce((acc, item) => {
    [item.team_a, item.team_b].filter(Boolean).forEach(name => {
      if (!acc[name]) acc[name] = { name, played: 0, wins: 0, draws: 0, losses: 0, pointsFor: 0, pointsAgainst: 0, mvps: 0 };
      acc[name].played += 1;
      acc[name].mvps += item.mvp ? 0 : 0;
    });
    if (item.team_a && acc[item.team_a]) { acc[item.team_a].pointsFor += Number(item.score_a || 0); acc[item.team_a].pointsAgainst += Number(item.score_b || 0); }
    if (item.team_b && acc[item.team_b]) { acc[item.team_b].pointsFor += Number(item.score_b || 0); acc[item.team_b].pointsAgainst += Number(item.score_a || 0); }
    if (item.winner === '무승부') { if (acc[item.team_a]) acc[item.team_a].draws += 1; if (acc[item.team_b]) acc[item.team_b].draws += 1; }
    else if (item.winner && acc[item.winner]) { acc[item.winner].wins += 1; const loser = item.winner === item.team_a ? item.team_b : item.team_a; if (acc[loser]) acc[loser].losses += 1; }
    if (item.mvp) { const key = item.mvp.trim(); if (key) { if (!acc['__mvp__'+key]) acc['__mvp__'+key] = { name: '__mvp__'+key, mvps: 0 }; acc['__mvp__'+key].mvps += 1; } }
    return acc;
  }, {})).filter(team => !team.name.startsWith('__mvp__')).sort((a,b) => b.wins-a.wins || b.draws-a.draws || (b.pointsFor-b.pointsAgainst)-(a.pointsFor-a.pointsAgainst)) : [];
  const mvpLeaders = isTournament ? Object.entries(results.reduce((acc, item) => { const name=(item.mvp||'').trim(); if(name) acc[name]=(acc[name]||0)+1; return acc; }, {})).sort((a,b)=>b[1]-a[1]).slice(0,5) : [];
  return <section className="admin-records">
    <div className="admin-records-heading"><div className="admin-records-icon">{isTournament ? <Trophy size={22}/> : <Megaphone size={22}/>}</div><div><h3>{isTournament ? '대회 전적 관리' : '이벤트 공지 관리'}</h3><p className="tiny">{mode === 'events' ? '전체 서버 공용 게시판 · 경매방/점수방과 독립' : `관리 대상 방: ${tournamentRoom?.name || '미선택'}`} · {readOnly ? '멤버 열람' : '관리자 전용'}</p></div><span className="pill">{isTournament ? results.length + '개 기록' : announcements.length + '개 공지'}</span></div>
    {isTournament && results.length > 0 && <div className="tournament-overview">
      <div className="tournament-summary-grid">
        <div className="stat"><small>등록 경기</small><strong>{results.length}</strong><span>현재 방 기준</span></div>
        <div className="stat"><small>참가 팀</small><strong>{standings.length}</strong><span>기록에 등장한 팀</span></div>
        <div className="stat"><small>등록 MVP</small><strong>{results.filter(r=>r.mvp && r.mvp.trim()).length}</strong><span>MVP가 기록된 경기</span></div>
      </div>
      <div className="tournament-leaderboards">
        <div className="panel"><div className="panelhead"><h3><Trophy size={17}/> 팀 순위</h3><span className="pill">승수 우선</span></div>
          {standings.length ? <div className="playerlist">{standings.map((team,i)=><div className="playerrow" key={team.name}><span className="pill">#{i+1}</span><div className="grow"><strong>{team.name}</strong><small>{team.played}경기 · {team.wins}승 {team.draws}무 {team.losses}패 · 득실 {team.pointsFor-team.pointsAgainst > 0 ? '+' : ''}{team.pointsFor-team.pointsAgainst}</small></div><strong className="winning">{team.wins*3+team.draws}점</strong></div>)}</div> : <div className="empty">순위 데이터가 없습니다.</div>}
        </div>
        <div className="panel"><div className="panelhead"><h3><Medal size={17}/> MVP 순위</h3><span className="pill">상위 5명</span></div>
          {mvpLeaders.length ? <div className="playerlist">{mvpLeaders.map(([name,count],i)=><div className="playerrow" key={name}><span className="pill">#{i+1}</span><div className="grow"><strong>{name}</strong><small>대회 MVP 선정</small></div><strong className="winning">{count}회</strong></div>)}</div> : <div className="empty">아직 MVP 기록이 없습니다.</div>}
        </div>
      </div>
    </div>}
    {isTournament ? <>
      <div className="panel tournament-room-picker">
        <label>대회 기록 방 선택
          <select value={tournamentRoomId} onChange={event => { setTournamentRoomId(event.target.value); setEditingResult(null); setResultForm(emptyResult()); setTeamAPlayerIds([]); setTeamBPlayerIds([]); setError(''); setNotice(''); }}>
            <option value="">방을 선택해 주세요</option>
            {rooms.map(item => <option key={item.id} value={item.id}>{item.name} · {item.room_type === 'balance' ? '점수 팀배정' : '선수 경매'}</option>)}
          </select>
        </label>
        <p className="tiny">선택한 방의 전적만 표시되며, MVP는 해당 방에 등록된 멤버 중에서 선택할 수 있습니다.</p>
      </div>
      <section className="panel tournament-podium-panel">
        <div className="panelhead"><div><h3><Trophy size={17}/> 대회 시상 기록</h3><p className="tiny">대회가 끝나면 우승·준우승·3위 팀을 등록해 명예 기록으로 보관합니다.</p></div><span className="pill">{podiums.length}개 대회</span></div>
        {!readOnly && <form className="admin-form-grid tournament-podium-form" onSubmit={savePodium}>
          <label>대회명<input value={podiumForm.tournament_name} onChange={e=>setPodiumForm(v=>({...v,tournament_name:e.target.value}))} maxLength={120} required/></label>
          <label>진행 날짜<input type="date" value={podiumForm.event_date} onChange={e=>setPodiumForm(v=>({...v,event_date:e.target.value}))} required/></label>
          <label>우승 팀<input value={podiumForm.first_team} onChange={e=>setPodiumForm(v=>({...v,first_team:e.target.value}))} placeholder="1위 팀" required/></label>
          <label>준우승 팀<input value={podiumForm.second_team} onChange={e=>setPodiumForm(v=>({...v,second_team:e.target.value}))} placeholder="2위 팀"/></label>
          <label>3위 팀<input value={podiumForm.third_team} onChange={e=>setPodiumForm(v=>({...v,third_team:e.target.value}))} placeholder="3위 팀"/></label>
          <div className="admin-form-actions"><button className="btn primary" type="submit" disabled={saving}>{editingPodium ? '시상 기록 수정' : '시상 기록 저장'}</button>{editingPodium && <button className="btn ghost" type="button" onClick={resetPodium}>취소</button>}</div>
        </form>}
        {podiums.length ? <div className="tournament-podium-list">{podiums.map(item=><article className="tournament-podium-row" key={item.id}>
          <div className="grow"><strong>{item.tournament_name}</strong><small>{item.event_date}</small></div>
          <div className="podium-places"><span>🥇 {item.first_team}</span>{item.second_team && <span>🥈 {item.second_team}</span>}{item.third_team && <span>🥉 {item.third_team}</span>}</div>
          {!readOnly && <div className="admin-form-actions"><button className="btn ghost" type="button" onClick={()=>editPodium(item)}>수정</button><button className="btn danger" type="button" onClick={()=>deletePodium(item)}>삭제</button></div>}
        </article>)}</div> : <div className="empty">아직 등록된 시상 기록이 없습니다.</div>}
      </section>
      {!readOnly && <form className="panel admin-record-form" onSubmit={saveResult}>
        <div className="panelhead"><div><h3>{editingResult ? '전적 수정' : '전적 등록'}</h3><p className="tiny">경기 결과와 MVP를 저장하면 아래 기록에 반영됩니다.</p></div>{editingResult && <button className="btn ghost" type="button" onClick={resetResult}><X size={15}/> 취소</button>}</div>
        <div className="admin-form-grid">
          <label>대회 / 경기명<input value={resultForm.title} onChange={e=>setResultForm(v=>({...v,title:e.target.value}))} placeholder="예: 백야 롤 내전 1경기" maxLength={120}/></label>
          <label>진행 날짜<input type="date" value={resultForm.event_date} onChange={e=>setResultForm(v=>({...v,event_date:e.target.value}))} required/></label>
          <label>1팀 이름<input value={resultForm.team_a} onChange={e=>setResultForm(v=>({...v,team_a:e.target.value}))} placeholder="예: 1팀" maxLength={80} required/></label>
          <label>1팀 점수<input type="number" min="0" step="1" value={resultForm.score_a} onChange={e=>setResultForm(v=>({...v,score_a:e.target.value}))} required/></label>
          <label>2팀 이름<input value={resultForm.team_b} onChange={e=>setResultForm(v=>({...v,team_b:e.target.value}))} placeholder="예: 2팀" maxLength={80} required/></label>
          <label>2팀 점수<input type="number" min="0" step="1" value={resultForm.score_b} onChange={e=>setResultForm(v=>({...v,score_b:e.target.value}))} required/></label>
          <label className="admin-form-wide">MVP
            <select value={resultForm.mvp} onChange={e=>setResultForm(v=>({...v,mvp:e.target.value}))} disabled={!tournamentRoomId || mvpMembersLoading || mvpMembers.length === 0}>
              <option value="">MVP 선택 안 함</option>
              {resultForm.mvp && !mvpMembers.some(member => String(member.name || member.discord_username || member.riot_id || '').trim() === resultForm.mvp) && <option value={resultForm.mvp}>{resultForm.mvp} · 기존 기록</option>}
              {mvpMembers.map((member,index) => {
                const name = String(member.name || member.discord_username || member.riot_id || (member.user_id ? '멤버 ' + member.user_id.slice(0,8) : '이름 없는 멤버')).trim();
                return <option key={member.id || member.user_id || index} value={name}>{name}</option>;
              })}
            </select>
            <small className="tiny">{!tournamentRoomId ? '먼저 대회 기록 방을 선택해 주세요.' : mvpMembersLoading ? '멤버 목록을 불러오는 중…' : mvpMembers.length ? '선택한 방의 참가 멤버 ' + mvpMembers.length + '명' : '선택한 방에 등록된 멤버가 없습니다.'}</small>
          </label>
          <div className="admin-form-wide result-roster-picker">
            <strong>경기 참가자 연결 <small className="tiny">선택한 멤버의 승패·참가 기록이 개인 프로필에 누적됩니다. 선택은 선택 사항입니다.</small></strong>
            <div className="result-roster-columns">
              <div><b>{resultForm.team_a || '1팀'} 참가자</b>{mvpMembers.map(member=>{const name=String(member.name||member.discord_username||member.riot_id||'이름 없는 멤버').trim();return <label className="result-roster-option" key={member.id}><input type="checkbox" checked={teamAPlayerIds.includes(member.id)} onChange={e=>{if(e.target.checked){setTeamBPlayerIds(ids=>ids.filter(id=>id!==member.id));setTeamAPlayerIds(ids=>ids.includes(member.id)?ids:[...ids,member.id]);}else setTeamAPlayerIds(ids=>ids.filter(id=>id!==member.id));}}/><span>{name}</span></label>;})}</div>
              <div><b>{resultForm.team_b || '2팀'} 참가자</b>{mvpMembers.map(member=>{const name=String(member.name||member.discord_username||member.riot_id||'이름 없는 멤버').trim();return <label className="result-roster-option" key={member.id}><input type="checkbox" checked={teamBPlayerIds.includes(member.id)} onChange={e=>{if(e.target.checked){setTeamAPlayerIds(ids=>ids.filter(id=>id!==member.id));setTeamBPlayerIds(ids=>ids.includes(member.id)?ids:[...ids,member.id]);}else setTeamBPlayerIds(ids=>ids.filter(id=>id!==member.id));}}/><span>{name}</span></label>;})}</div>
            </div>
          </div>
          <label className="admin-form-wide">비고<textarea value={resultForm.notes} onChange={e=>setResultForm(v=>({...v,notes:e.target.value}))} placeholder="세트 결과, 특이사항 등" rows="2" maxLength={1000}/></label>
        </div>
        <div className="admin-form-actions"><button className="btn primary" type="submit" disabled={saving || !tournamentRoomId}><Save size={16}/>{saving ? '저장 중…' : editingResult ? '수정 저장' : '전적 저장'}</button></div>
      </form>}
      <div className="panel"><div className="panelhead"><h3>등록된 전적</h3><button type="button" className="btn ghost" onClick={load} disabled={loading}><CalendarDays size={15}/> 새로고침</button></div>
        {loading ? <p className="muted">불러오는 중…</p> : results.length ? <div className="admin-record-list">{results.map(item=><article className="admin-record-card" key={item.id}><div className="admin-record-card-top"><span className="pill">{item.event_date}</span><span className="tiny">{item.title}</span></div><div className="admin-match-score"><strong>{item.team_a}</strong><b>{item.score_a} : {item.score_b}</b><strong>{item.team_b}</strong></div><p className="admin-record-winner">{item.winner === '무승부' ? '무승부' : '승리: ' + (item.winner || '미정')}{item.mvp ? ' · MVP ' + item.mvp : ''}</p>{item.notes && <p className="admin-record-notes">{item.notes}</p>}{!readOnly && <div className="admin-form-actions"><button className="btn ghost" type="button" disabled={saving} onClick={()=>editResult(item)}><Edit3 size={15}/> 수정</button><button className="btn danger" type="button" disabled={saving} onClick={()=>deleteResult(item)}><Trash2 size={15}/> 삭제</button></div>}</article>)}</div> : <div className="empty">아직 전적이 없습니다.</div>}
      </div>
    </> : <>
      {!readOnly && <form className="panel admin-record-form" onSubmit={saveAnnouncement}>
        <div className="panelhead"><div><h3>{editingAnnouncement ? '공지 수정' : '새 이벤트 공지'}</h3><p className="tiny">이벤트 공지를 게시판에 작성하고 전체 공지 목록으로 관리합니다.</p></div>{editingAnnouncement && <button className="btn ghost" type="button" onClick={resetAnnouncement}><X size={15}/> 취소</button>}</div>
        <div className="admin-form-grid">
          <label className="admin-form-wide">공지 제목<input value={announcementForm.title} onChange={e=>setAnnouncementForm(v=>({...v,title:e.target.value}))} placeholder="예: 백야 롤 내전 참가 모집" maxLength={150} required/></label>
          <label className="admin-form-wide">공지 내용<textarea value={announcementForm.content} onChange={e=>setAnnouncementForm(v=>({...v,content:e.target.value}))} placeholder="일정, 참여 방법, 보상 등을 입력해 주세요." rows="5" maxLength={4000} required/></label>
          <label>이벤트 진행 일시<input type="datetime-local" value={announcementForm.event_date} onChange={e=>setAnnouncementForm(v=>({...v,event_date:e.target.value}))}/></label>
          <label>신청 마감 일시<input type="datetime-local" value={announcementForm.signup_deadline} onChange={e=>setAnnouncementForm(v=>({...v,signup_deadline:e.target.value}))}/></label>
          <label>상태<select value={announcementForm.status} onChange={e=>setAnnouncementForm(v=>({...v,status:e.target.value}))}><option value="draft">작성 중</option><option value="published">공지 완료</option><option value="closed">마감</option></select></label>
        </div>
        <div className="admin-form-actions"><button className="btn primary" type="submit" disabled={saving}><Save size={16}/>{saving ? '저장 중…' : editingAnnouncement ? '수정 저장' : '공지 저장'}</button></div>
      </form>}
      <div className="panel"><div className="panelhead"><h3>이벤트 공지 목록</h3><button type="button" className="btn ghost" onClick={load} disabled={loading}><CalendarDays size={15}/> 새로고침</button></div>
        {loading ? <p className="muted">불러오는 중…</p> : announcements.length ? <div className="admin-record-list">{announcements.map(item=><article className="admin-record-card" key={item.id}><div className="admin-record-card-top"><span className={'pill announcement-status ' + item.status}>{item.status === 'published' ? '공지 완료' : item.status === 'closed' ? '마감' : '작성 중'}</span><span className="tiny">{new Date(item.created_at).toLocaleDateString('ko-KR')} 작성</span></div><h4>{item.title}</h4><p className="admin-announcement-content">{item.content}</p>{item.event_date && <p className="tiny">진행: {new Date(item.event_date).toLocaleString('ko-KR')}</p>}{item.signup_deadline && <p className="tiny">신청 마감: {new Date(item.signup_deadline).toLocaleString('ko-KR')}</p>}{!readOnly && <div className="admin-form-actions"><button className="btn ghost" type="button" disabled={saving} onClick={()=>editAnnouncement(item)}><Edit3 size={15}/> 수정</button><button className="btn danger" type="button" disabled={saving} onClick={()=>deleteAnnouncement(item)}><Trash2 size={15}/> 삭제</button></div>}</article>)}</div> : <div className="empty">아직 공지가 없습니다. 위에서 첫 공지를 작성해 주세요.</div>}
      </div>
    </>}
    {error && <div className="alert">{error}</div>}{notice && <div className="success">{notice}</div>}
  </section>;
}
