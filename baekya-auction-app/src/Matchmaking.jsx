import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarDays, Check, Gamepad2, Plus, RefreshCw, Shuffle, Users, X } from 'lucide-react';
import './Matchmaking.css';
import MatchReplays from './MatchReplays.jsx';

const GAMES = ['리그 오브 레전드', '발로란트', '오버워치 2', '에이펙스 레전드', '배틀그라운드', '이터널 리턴', '기타'];
const localDateTime = date => {
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};
const defaultSchedule = () => {
  const date = new Date();
  date.setHours(date.getHours()+1,0,0,0);
  return localDateTime(date);
};
const statusText = status => ({ recruiting:'모집 중', closed:'모집 마감', started:'팀 배정 완료', cancelled:'취소됨' }[status] || status);
const memberStatusText = status => ({ pending:'승인 대기', approved:'참가 확정', rejected:'반려', left:'참가 취소' }[status] || status);

export default function Matchmaking({ supabase, session, profile }) {
  const [rooms,setRooms] = useState([]);
  const [members,setMembers] = useState([]);
  const [profiles,setProfiles] = useState([]);
  const [filter,setFilter] = useState('all');
  const [loading,setLoading] = useState(true);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const [createOpen,setCreateOpen] = useState(false);
  const [form,setForm] = useState({ game:'리그 오브 레전드', title:'', scheduledAt:defaultSchedule(), teamSize:5, teamCount:2, description:'' });

  const load = useCallback(async () => {
    if (!supabase) return;
    setLoading(true);
    setError('');
    const [roomResult,memberResult] = await Promise.all([
      supabase.from('community_match_rooms').select('*').order('created_at',{ascending:false}).limit(100),
      supabase.from('community_match_members').select('*').order('joined_at')
    ]);
    if (roomResult.error || memberResult.error) {
      setError('내전 매칭 정보를 불러오지 못했습니다: '+(roomResult.error || memberResult.error).message);
      setLoading(false);
      return;
    }
    const nextRooms = roomResult.data || [];
    const nextMembers = memberResult.data || [];
    const ids = [...new Set(nextMembers.map(member=>member.user_id).filter(Boolean))];
    let nextProfiles = [];
    if (ids.length) {
      const profileResult = await supabase.from('profiles').select('id,discord_username,avatar_url,game_profiles').in('id',ids);
      if (profileResult.error) {
        setError('참가자 프로필을 불러오지 못했습니다: '+profileResult.error.message);
        setLoading(false);
        return;
      }
      nextProfiles = profileResult.data || [];
    }
    setRooms(nextRooms);
    setMembers(nextMembers);
    setProfiles(nextProfiles);
    setLoading(false);
  },[supabase]);

  useEffect(()=>{ load(); },[load]);
  useEffect(()=>{
    if (!supabase) return undefined;
    const channel = supabase.channel('baekya-community-matchmaking')
      .on('postgres_changes',{event:'*',schema:'public',table:'community_match_rooms'},load)
      .on('postgres_changes',{event:'*',schema:'public',table:'community_match_members'},load)
      .subscribe();
    return ()=>{ supabase.removeChannel(channel); };
  },[supabase,load]);

  const profileById = useMemo(()=>Object.fromEntries(profiles.map(item=>[item.id,item])),[profiles]);
  const myId = session?.user?.id;
  const visibleRooms = useMemo(()=>rooms.filter(room=>filter==='all' || room.status===filter),[rooms,filter]);
  const membersFor = roomId => members.filter(member=>member.match_room_id===roomId);
  const myMembership = roomId => members.find(member=>member.match_room_id===roomId && member.user_id===myId && ['pending','approved'].includes(member.status));
  const displayName = userId => profileById[userId]?.discord_username || (userId===myId ? profile?.discord_username : '') || '백야 멤버';

  async function runAction(task,successText) {
    setBusy(true); setError(''); setNotice('');
    try {
      const {data,error:actionError}=await task();
      if(actionError) throw actionError;
      setNotice(typeof data==='string' ? data : successText);
      await load();
    } catch(e) { setError(e.message || '요청을 처리하지 못했습니다.'); }
    finally { setBusy(false); }
  }

  async function createRoom(event) {
    event.preventDefault();
    const title=form.title.trim();
    if(title.length<2) { setError('방 제목은 2자 이상 입력해 주세요.'); return; }
    if(new Date(form.scheduledAt).getTime()<=Date.now()) { setError('내전 시작 시간은 현재 이후로 설정해 주세요.'); return; }
    await runAction(()=>supabase.rpc('create_community_match',{
      p_game:form.game,p_title:title,p_scheduled_at:new Date(form.scheduledAt).toISOString(),
      p_team_size:Number(form.teamSize),p_team_count:Number(form.teamCount),p_description:form.description.trim()
    }),'내전 방을 만들었습니다.');
    setCreateOpen(false);
    setForm(current=>({...current,title:'',description:'',scheduledAt:defaultSchedule()}));
  }

  const apply = roomId => runAction(()=>supabase.rpc('apply_community_match',{p_room_id:roomId}),'참가 신청을 완료했습니다.');
  const review = (memberId,status) => runAction(()=>supabase.rpc('review_community_match_application',{p_member_id:memberId,p_status:status}),status==='approved'?'참가 신청을 승인했습니다.':'참가 신청을 반려했습니다.');
  const leave = roomId => {
    if(window.confirm('이 내전 방에서 나갈까요?')) runAction(()=>supabase.rpc('leave_community_match',{p_room_id:roomId}),'내전 방에서 나왔습니다.');
  };
  const closeRoom = (roomId,status) => {
    const label=status==='closed'?'모집을 마감':'방을 취소';
    if(window.confirm(`정말 ${label}할까요?`)) runAction(()=>supabase.rpc('close_community_match',{p_room_id:roomId,p_status:status}),status==='closed'?'모집을 마감했습니다.':'내전 방을 취소했습니다.');
  };
  const assignTeams = roomId => {
    if(window.confirm('승인된 참가자를 무작위로 팀 배정할까요? 배정 후에는 참가 신청과 참가 취소가 잠깁니다.'))
      runAction(()=>supabase.rpc('assign_community_match_teams',{p_room_id:roomId}),'무작위 팀 배정을 완료했습니다.');
  };

  const formatSchedule = value => new Date(value).toLocaleString('ko-KR',{month:'numeric',day:'numeric',weekday:'short',hour:'2-digit',minute:'2-digit'});
  const renderMember = (member,room) => {
    const account=profileById[member.user_id];
    const selectedGame=(account?.game_profiles || []).find(item=>item.game===room.game);
    const tier=selectedGame?.rank || selectedGame?.tier || '';
    return <div className="match-member" key={member.id}>
      <div className="match-member-avatar">{account?.avatar_url ? <img src={account.avatar_url} alt="" onError={event=>{event.currentTarget.style.display='none';}}/> : displayName(member.user_id).slice(0,1)}</div>
      <div className="match-member-info"><strong>{displayName(member.user_id)}{member.member_role==='host'?' · 방장':''}</strong><small>{tier || '티어 미등록'}{selectedGame?.position ? ' · '+selectedGame.position : ''}</small></div>
      {member.team_number && <span className="match-team-pill">{member.team_number}팀</span>}
      {member.status==='pending' && <span className="match-pending-pill">승인 대기</span>}
    </div>;
  };

  return <section className="matchmaking-page">
    <div className="matchmaking-intro panel">
      <div><p className="eyebrow">BAEKYA COMMUNITY · PLAY TOGETHER</p><h3>함께할 멤버를 모집하고 내전을 시작하세요.</h3><p className="muted">백야 회원이 직접 방을 만들고 참가 신청을 받아 팀을 구성할 수 있습니다.</p></div>
      <button className="btn primary" type="button" onClick={()=>setCreateOpen(value=>!value)}><Plus size={16}/>{createOpen?'작성 닫기':'내전 방 만들기'}</button>
    </div>

    {createOpen && <form className="panel matchmaking-create" onSubmit={createRoom}>
      <div className="panelhead"><div><h3>새 내전 방 만들기</h3><p className="tiny">방을 만든 회원이 방장이 되며 참가 신청을 승인할 수 있습니다.</p></div></div>
      <div className="match-form-grid">
        <label className="field">게임<select value={form.game} onChange={event=>setForm(current=>({...current,game:event.target.value}))}>{GAMES.map(game=><option key={game}>{game}</option>)}</select></label>
        <label className="field">방 제목<input value={form.title} onChange={event=>setForm(current=>({...current,title:event.target.value}))} maxLength={60} placeholder="예: 오늘 밤 백야 롤 내전" required/></label>
        <label className="field">시작 예정 시간<input type="datetime-local" value={form.scheduledAt} min={localDateTime(new Date())} onChange={event=>setForm(current=>({...current,scheduledAt:event.target.value}))} required/></label>
        <label className="field">팀당 인원<select value={form.teamSize} onChange={event=>setForm(current=>({...current,teamSize:Number(event.target.value)}))}>{[2,3,4,5,6,7,8,9,10].map(value=><option key={value} value={value}>{value}명</option>)}</select></label>
        <label className="field">팀 수<select value={form.teamCount} onChange={event=>setForm(current=>({...current,teamCount:Number(event.target.value)}))}>{[2,3,4,5].map(value=><option key={value} value={value}>{value}팀</option>)}</select></label>
        <label className="field match-description-field">상세 안내<textarea rows={3} maxLength={500} value={form.description} onChange={event=>setForm(current=>({...current,description:event.target.value}))} placeholder="참가 조건, 음성 채팅 여부, 진행 방식 등을 적어 주세요."/></label>
      </div>
      <div className="match-create-foot"><span className="tiny">최대 모집 인원: {Number(form.teamSize)*Number(form.teamCount)}명 (방장 포함)</span><button className="btn primary" disabled={busy}><Plus size={15}/> 방 만들기</button></div>
    </form>}

    <div className="matchmaking-toolbar">
      <div><h3>내전 모집 목록</h3><p className="tiny">참가 신청은 방장의 승인 후 확정됩니다.</p></div>
      <div className="match-filter-row">
        {[['all','전체'],['recruiting','모집 중'],['closed','마감'],['started','팀 배정'],['cancelled','취소']].map(([value,label])=><button key={value} type="button" className={filter===value?'active':''} onClick={()=>setFilter(value)}>{label}</button>)}
        <button className="btn ghost match-refresh" type="button" onClick={load} disabled={loading}><RefreshCw size={15}/></button>
      </div>
    </div>

    {error && <div className="alert">{error}</div>}
    {notice && <div className="success">{notice}</div>}
    {loading ? <div className="panel empty">내전 방을 불러오는 중입니다…</div> : visibleRooms.length===0 ? <div className="panel empty">표시할 내전 방이 없습니다. 첫 번째 내전 방을 만들어 보세요.</div> : <div className="match-room-list">
      {visibleRooms.map(room=>{
        const list=membersFor(room.id);
        const approved=list.filter(member=>member.status==='approved');
        const pending=list.filter(member=>member.status==='pending');
        const mine=myMembership(room.id);
        const isHost=room.host_user_id===myId;
        const canManage=isHost || profile?.role==='admin';
        const full=approved.length>=room.team_size*room.team_count;
        const teams=Array.from({length:room.team_count},(_,index)=>({number:index+1,players:approved.filter(member=>member.team_number===index+1)}));
        return <article className="panel match-room-card" key={room.id}>
          <div className="match-room-top"><div className="match-game-label"><Gamepad2 size={14}/>{room.game}</div><span className={'match-status status-'+room.status}>{statusText(room.status)}</span></div>
          <div className="match-room-heading"><div><h3>{room.title}</h3><p><CalendarDays size={14}/>{formatSchedule(room.scheduled_at)} <span>·</span> <Users size={14}/>{approved.length}/{room.team_size*room.team_count}명</p></div></div>
          {room.description && <p className="match-room-description">{room.description}</p>}
          <div className="match-room-progress"><span style={{width:(approved.length/(room.team_size*room.team_count)*100)+'%'}}/></div>
          {room.status==='started' ? <div className="match-teams">{teams.map(team=><div className="match-team" key={team.number}><strong>{team.number}팀</strong>{team.players.length ? team.players.map(member=>renderMember(member,room)) : <small>배정된 참가자가 없습니다.</small>}</div>)}</div> : <div className="match-roster">
            <div className="match-roster-heading"><strong>참가 확정 {approved.length}명</strong>{pending.length>0 && <span>{pending.length}명 승인 대기</span>}</div>
            {approved.map(member=>renderMember(member,room))}
            {pending.length>0 && <div className="match-pending-list"><strong>참가 신청 대기</strong>{pending.map(member=><div className="match-pending-row" key={member.id}>{renderMember(member,room)}{canManage && <div className="match-review-actions"><button type="button" className="btn primary" disabled={busy} onClick={()=>review(member.id,'approved')}><Check size={14}/> 승인</button><button type="button" className="btn danger" disabled={busy} onClick={()=>review(member.id,'rejected')}><X size={14}/> 반려</button></div>}</div>)}</div>}
          </div>}
          <div className="match-room-footer">
            <span className="tiny">방장: {displayName(room.host_user_id)}</span>
            <div className="match-room-actions">
              {!isHost && !mine && room.status==='recruiting' && <button className="btn primary" type="button" disabled={busy || full} onClick={()=>apply(room.id)}>{full?'인원 마감':'참가 신청'}</button>}
              {!isHost && mine && room.status==='recruiting' && <><span className="match-my-status">{memberStatusText(mine.status)}</span><button className="btn ghost" type="button" disabled={busy} onClick={()=>leave(room.id)}>나가기</button></>}
              {canManage && room.status==='recruiting' && <><button className="btn ghost" type="button" disabled={busy} onClick={()=>closeRoom(room.id,'closed')}>모집 마감</button><button className="btn danger" type="button" disabled={busy} onClick={()=>closeRoom(room.id,'cancelled')}>방 취소</button></>}
              {canManage && ['recruiting','closed'].includes(room.status) && approved.length>=2 && pending.length===0 && <button className="btn primary" type="button" disabled={busy} onClick={()=>assignTeams(room.id)}><Shuffle size={15}/> 무작위 팀 배정</button>}{canManage && ['recruiting','closed'].includes(room.status) && pending.length>0 && <small className="tiny">팀 배정 전 승인 대기 신청 {pending.length}건을 먼저 처리해 주세요.</small>}
            </div>
          </div>
          {room.status==='started' && <MatchReplays supabase={supabase} session={session} room={room} canManage={canManage} canUpload={canManage || approved.some(member=>member.user_id===myId)} />}
        </article>;
      })}
    </div>}
  </section>;
}
