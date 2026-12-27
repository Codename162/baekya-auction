import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Archive, CalendarDays, Check, Gamepad2, Link2, Plus, RefreshCw, Settings2, Shuffle, Swords, Users, X } from 'lucide-react';
import './Matchmaking.css';
import MatchReplays from './MatchReplays.jsx';
import MatchResults from './MatchResults.jsx';
import { estimateGameRankScore, gradeFromScore, visibleMatchGrade } from './matchmakingRating.js';

const GAMES = ['리그 오브 레전드', '발로란트', '오버워치 2', '에이펙스 레전드', '배틀그라운드', '이터널 리턴', '기타'];
const POSITION_OPTIONS = {
  '리그 오브 레전드': ['탑','정글','미드','원딜','서포터'],
  '발로란트': ['타격대','척후대','감시자','전략가'],
  '오버워치 2': ['돌격','공격','지원'],
  '에이펙스 레전드': ['돌격','정찰','지원','컨트롤'],
  '배틀그라운드': ['오더','엔트리','저격','서포트'],
  '이터널 리턴': ['딜러','탱커','서포터','브루저'],
};
const localDateTime = date => {
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};
const defaultSchedule = () => {
  const date = new Date();
  date.setHours(date.getHours()+1,0,0,0);
  return localDateTime(date);
};
const statusText = status => ({ recruiting:'모집 중', closed:'모집 마감', started:'팀 배정 완료', finished:'경기 종료', cancelled:'취소됨' }[status] || status);
const memberStatusText = status => ({ pending:'승인 대기', approved:'참가 확정', rejected:'반려', left:'참가 취소' }[status] || status);
const gradeLabel = grade => grade==='GOD'?'GOD':grade ? grade+'등급' : '등급 산정 중';

export default function Matchmaking({ supabase, session, profile }) {
  const [rooms,setRooms] = useState([]);
  const [members,setMembers] = useState([]);
  const [profiles,setProfiles] = useState([]);
  const [matchProfiles,setMatchProfiles] = useState([]);
  const [riotProfiles,setRiotProfiles] = useState([]);
  const [filter,setFilter] = useState('all');
  const [expandedFinishedRooms,setExpandedFinishedRooms] = useState({});
  const [loading,setLoading] = useState(true);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const [createOpen,setCreateOpen] = useState(false);
  const [roomSettingsId,setRoomSettingsId] = useState(null);
  const [roomSettingsCount,setRoomSettingsCount] = useState(2);
  const [riotId,setRiotId] = useState('');
  const [riotBusy,setRiotBusy] = useState(false);
  const [riotMessage,setRiotMessage] = useState('');
  const [riotError,setRiotError] = useState('');
  const [applyRoomId,setApplyRoomId] = useState(null);
  const [positionChoices,setPositionChoices] = useState({});
  const [form,setForm] = useState({ game:'리그 오브 레전드', title:'', scheduledAt:defaultSchedule(), teamSize:5, teamCount:2, description:'' });
  const loadSequence = useRef(0);
  const realtimeRefreshTimer = useRef(null);

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!supabase) return;
    const requestId = ++loadSequence.current;
    if (!silent) setLoading(true);
    setError('');
    const roomResult = await supabase.from('community_match_rooms')
      .select('id,host_user_id,game,title,scheduled_at,team_size,team_count,description,status,created_at')
      .neq('status','cancelled')
      .order('created_at',{ascending:false}).limit(100);
    if (requestId !== loadSequence.current) return;
    if (roomResult.error) {
      setError('내전 매칭 방을 불러오지 못했습니다: '+roomResult.error.message);
      setLoading(false);
      return;
    }
    const nextRooms = roomResult.data || [];
    const roomIds = nextRooms.map(room => room.id);
    const memberResult = roomIds.length
      ? await supabase.from('community_match_members').select('*').in('match_room_id',roomIds).order('joined_at')
      : { data: [], error: null };
    if (requestId !== loadSequence.current) return;
    if (memberResult.error) {
      setError('내전 참가자 목록을 불러오지 못했습니다: '+memberResult.error.message);
      setLoading(false);
      return;
    }
    const nextMembers = memberResult.data || [];
    const ids = [...new Set([...nextMembers.map(member=>member.user_id),session?.user?.id].filter(Boolean))];
    let nextProfiles = [];
    let nextMatchProfiles = [];
    let nextRiotProfiles = [];
    if (ids.length) {
      const [profileResult,riotProfileResult,matchProfileResult] = await Promise.all([
        supabase.from('profiles').select('id,discord_username,avatar_url,game_profiles').in('id',ids),
        supabase.from('community_match_player_profiles').select('*').in('user_id',ids),
        supabase.from('community_match_game_player_profiles').select('*').in('user_id',ids)
      ]);
      if (requestId !== loadSequence.current) return;
      if (profileResult.error) {
        setError('참가자 프로필을 불러오지 못했습니다: '+profileResult.error.message);
        setLoading(false);
        return;
      }
      if (riotProfileResult.error || matchProfileResult.error) {
        setError('게임별 매칭 프로필을 불러오지 못했습니다: '+(riotProfileResult.error || matchProfileResult.error).message);
        setLoading(false);
        return;
      }
      nextProfiles = profileResult.data || [];
      nextRiotProfiles = riotProfileResult.data || [];
      nextMatchProfiles = matchProfileResult.data || [];
    }
    if (requestId !== loadSequence.current) return;
    setRooms(nextRooms);
    setMembers(nextMembers);
    setProfiles(nextProfiles);
    setMatchProfiles(nextMatchProfiles);
    setRiotProfiles(nextRiotProfiles);
    setLoading(false);
  },[supabase,session?.user?.id]);

  useEffect(()=>{ load(); },[load]);
  useEffect(()=>{
    if (!supabase) return undefined;
    const scheduleRefresh = () => {
      if (realtimeRefreshTimer.current) return;
      realtimeRefreshTimer.current = window.setTimeout(() => {
        realtimeRefreshTimer.current = null;
        load({ silent: true });
      }, 80);
    };
    const channel = supabase.channel('baekya-community-matchmaking-' + (session?.user?.id || 'guest'))
      .on('postgres_changes',{event:'*',schema:'public',table:'community_match_rooms'},scheduleRefresh)
      .on('postgres_changes',{event:'*',schema:'public',table:'community_match_members'},scheduleRefresh)
      .on('postgres_changes',{event:'*',schema:'public',table:'community_match_player_profiles'},scheduleRefresh)
      .on('postgres_changes',{event:'*',schema:'public',table:'community_match_game_player_profiles'},scheduleRefresh)
      .on('postgres_changes',{event:'*',schema:'public',table:'community_match_results'},scheduleRefresh)
      .subscribe();
    return ()=>{
      if (realtimeRefreshTimer.current) window.clearTimeout(realtimeRefreshTimer.current);
      realtimeRefreshTimer.current = null;
      supabase.removeChannel(channel);
    };
  },[supabase,load,session?.user?.id]);

  const profileById = useMemo(()=>Object.fromEntries(profiles.map(item=>[item.id,item])),[profiles]);
  const matchProfileById = useMemo(()=>Object.fromEntries(matchProfiles.map(item=>[`${item.user_id}:${item.game}`,item])),[matchProfiles]);
  const riotProfileById = useMemo(()=>Object.fromEntries(riotProfiles.map(item=>[item.user_id,item])),[riotProfiles]);
  const myId = session?.user?.id;
  const myRiotProfile = riotProfileById[myId];
  const myGameRating = matchProfileById[`${myId}:리그 오브 레전드`] || myRiotProfile;
  const visibleRooms = useMemo(()=>rooms.filter(room=>filter==='all' || room.status===filter).sort((a,b)=>Number(a.status==='finished')-Number(b.status==='finished')),[rooms,filter]);
  const finishedRoomCount = rooms.filter(room=>room.status==='finished').length;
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

  async function syncRiotProfile(event) {
    event.preventDefault();
    if(!riotId.trim()) {setRiotError('Riot ID를 닉네임#태그 형식으로 입력해 주세요.');return;}
    setRiotBusy(true);setRiotError('');setRiotMessage('');
    try{
      const {data,error:invokeError}=await supabase.functions.invoke('riot-profile-sync',{
        body:{action:'matchmaking_sync',riotId:riotId.trim()}
      });
      if(invokeError) throw invokeError;
      if(!data?.ok) {
        const messages={
          riot_id_invalid:'Riot ID 형식이 올바르지 않습니다. 닉네임#태그를 확인해 주세요.',
          riot_resource_not_found:'Riot 계정을 찾을 수 없습니다.',
          riot_forbidden:'라이엇 API 키의 권한 또는 접근 경로를 확인해야 합니다.',
          riot_rate_limited:'라이엇 API 요청이 많습니다. 잠시 후 다시 시도해 주세요.',
          matchmaking_riot_account_change_requires_admin:'이미 연결한 라이엇 계정은 운영진 확인 없이 변경할 수 없습니다.',
          riot_account_change_requires_admin:'롤 멸망전과 연결된 라이엇 계정은 운영진 확인 없이 변경할 수 없습니다.',
          riot_account_linked_to_other_user:'다른 백야 계정에 연결된 Riot 계정입니다.'
        };
        throw new Error(messages[data?.error] || data?.error || '라이엇 정보를 불러오지 못했습니다.');
      }
      setRiotMessage(`${data.profile.riotId} · ${data.profile.tier} · 이번 시즌 솔랭 ${data.profile.soloGames}판 확인 완료`);
      setRiotId(data.profile.riotId);
      await load();
    }catch(e){
      setRiotError(e.message || '라이엇 계정 연동에 실패했습니다.');
    }finally{setRiotBusy(false);}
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

  async function saveRoomSettings(roomId) {
    const room=rooms.find(item=>item.id===roomId);
    if(!room) return;
    const nextCount=Number(roomSettingsCount);
    const activeCount=membersFor(roomId).filter(member=>['approved','pending'].includes(member.status)).length;
    if(!Number.isInteger(nextCount) || nextCount<2 || nextCount>10) {
      setError('팀 수는 2~10팀 사이로 설정해 주세요.');
      return;
    }
    if(activeCount>room.team_size*nextCount) {
      setError(`현재 확정 및 대기 인원은 ${activeCount}명입니다. 최소 ${Math.ceil(activeCount/room.team_size)}팀 이상으로 설정해 주세요.`);
      return;
    }
    await runAction(()=>supabase.rpc('update_community_match_room_settings',{p_room_id:roomId,p_team_count:nextCount}),'내전 방 설정을 저장했습니다.');
    setRoomSettingsId(null);
  }

  const updatePosition = (roomId,key,value) => setPositionChoices(current=>({
    ...current,[roomId]:{primary:'',secondary:'',...(current[roomId]||{}),[key]:value}
  }));
  const saveHostPosition = roomId => {
    const room=rooms.find(item=>item.id===roomId);
    const positions=positionChoices[roomId] || {};
    if(POSITION_OPTIONS[room?.game]?.length && !positions.primary) {
      setError('원하는 주 포지션을 선택해 주세요.');
      return;
    }
    if(positions.primary && positions.primary===positions.secondary) {
      setError('주 포지션과 부 포지션은 다르게 선택해 주세요.');
      return;
    }
    runAction(()=>supabase.rpc('update_community_match_host_positions',{
      p_room_id:roomId,p_primary_position:positions.primary || null,p_secondary_position:positions.secondary || null
    }),'방장 포지션을 저장했습니다.');
    setApplyRoomId(null);
  };
  const apply = roomId => {
    const room=rooms.find(item=>item.id===roomId);
    const positions=positionChoices[roomId] || {};
    if(POSITION_OPTIONS[room?.game]?.length && !positions.primary) {
      setError('원하는 주 포지션을 선택해 주세요.');
      return;
    }
    if(positions.primary && positions.primary===positions.secondary) {
      setError('주 포지션과 부 포지션은 다르게 선택해 주세요.');
      return;
    }
    runAction(()=>supabase.rpc('apply_community_match',{
      p_room_id:roomId,p_primary_position:positions.primary || null,p_secondary_position:positions.secondary || null
    }),'참가 신청을 완료했습니다.');
    setApplyRoomId(null);
  };
  const review = (memberId,status) => runAction(()=>supabase.rpc('review_community_match_application',{p_member_id:memberId,p_status:status}),status==='approved'?'참가 신청을 승인했습니다.':'참가 신청을 반려했습니다.');
  const leave = roomId => {
    if(window.confirm('이 내전 방에서 나갈까요?')) runAction(()=>supabase.rpc('leave_community_match',{p_room_id:roomId}),'내전 방에서 나왔습니다.');
  };
  const closeRoom = (roomId,status) => {
    const label=status==='closed'?'모집을 마감':'방을 취소';
    if(window.confirm(`정말 ${label}할까요?`)) runAction(()=>supabase.rpc('close_community_match',{p_room_id:roomId,p_status:status}),status==='closed'?'모집을 마감했습니다.':'내전 방을 취소했습니다.');
  };
  const assignTeams = roomId => {
    if(window.confirm('라이엇 티어, 내전 성적 기반 등급, 희망 포지션을 분석해 AI가 팀을 자동 편성할까요? 팀장은 배정하지 않습니다.'))
      runAction(()=>supabase.rpc('assign_community_match_teams',{p_room_id:roomId}),'AI 팀 밸런싱을 완료했습니다.');
  };
  const finishRoom = roomId => {
    if(window.confirm('내전을 종료할까요? 종료 후에는 참가 신청이나 팀 변경을 할 수 없으며, 팀 구성과 경기 기록은 그대로 보존됩니다.'))
      runAction(()=>supabase.rpc('finish_community_match',{p_room_id:roomId}),'내전을 종료했습니다. 기록은 보존됩니다.');
  };

  const formatSchedule = value => new Date(value).toLocaleString('ko-KR',{month:'numeric',day:'numeric',weekday:'short',hour:'2-digit',minute:'2-digit'});
  const renderMember = (member,room) => {
    const account=profileById[member.user_id];
    const rating=matchProfileById[`${member.user_id}:${room.game}`];
    const riot=room.game==='리그 오브 레전드' ? riotProfileById[member.user_id] : null;
    const selectedGame=(account?.game_profiles || []).find(item=>item.game===room.game);
    const tier=(rating?.tier && rating.tier!=='언랭크' ? rating.tier : '') || riot?.tier || selectedGame?.rank || selectedGame?.tier || '';
    const initialTier=selectedGame?.rank || selectedGame?.tier || '';
    const playedGames=Number(rating?.inhouse_games || 0);
    const hasStoredRating=rating && (rating.tier!=='언랭크' || playedGames>=5);
    const grade=(hasStoredRating ? visibleMatchGrade(rating) : null) || (initialTier ? {grade:gradeFromScore(estimateGameRankScore(room.game,initialTier,selectedGame?.division,selectedGame?.grade)),source:'tier'} : null);
    const provisionalText=playedGames<5 ? `임시 등급 · ${playedGames}/5경기` : `내전 성적 · ${playedGames}경기`;
    const position=member.assigned_position || member.primary_position || member.secondary_position || selectedGame?.position || '';
    return <div className="match-member" key={member.id}>
      <div className="match-member-avatar">{account?.avatar_url ? <img src={account.avatar_url} alt="" onError={event=>{event.currentTarget.style.display='none';}}/> : displayName(member.user_id).slice(0,1)}</div>
      <div className="match-member-info">
        <strong>{displayName(member.user_id)}{member.member_role==='host'?' · 방장':''}</strong>
        <small>{tier || '티어 미등록'}{position ? ' · '+position : ''}{member.secondary_position && member.secondary_position!==position ? ' (부 '+member.secondary_position+')' : ''}</small>
        <small className="match-rating-progress">{provisionalText}</small>
      </div>
      {grade && <span className={'match-grade grade-'+grade.grade.toLowerCase()} title={grade.source==='match'?'내전 성적 기반 등급':'라이엇 티어 기반 초기 등급'}>{gradeLabel(grade.grade)}</span>}
      {member.team_number && <span className="match-team-pill">{member.team_number}팀</span>}
      {member.status==='pending' && <span className="match-pending-pill">승인 대기</span>}
    </div>;
  };

  const myGameProfile=(profileById[myId]?.game_profiles || []).find(item=>item.game==='리그 오브 레전드');
  const myInitialTier=myGameProfile?.rank || myGameProfile?.tier || '';
  const hasMyStoredRating=myGameRating && (myGameRating.tier!=='언랭크' || Number(myGameRating.inhouse_games || 0)>=5);
  const myGrade=(hasMyStoredRating ? visibleMatchGrade(myGameRating) : null) || (myInitialTier ? {grade:gradeFromScore(estimateGameRankScore('리그 오브 레전드',myInitialTier,myGameProfile?.division,myGameProfile?.grade)),source:'tier'} : null);

  const showRiotLink = (createOpen && form.game === '리그 오브 레전드') || visibleRooms.some(room => room.game === '리그 오브 레전드');

  return <section className="matchmaking-page">
    {showRiotLink && (
    <section className="panel match-riot-card">
      <div className="match-riot-heading">
        <div><p className="eyebrow">RIOT GAMES · PLAYER DATA</p><h3><Link2 size={17}/> 라이엇 계정 연동</h3><p className="tiny">내전 팀 밸런싱의 초기 실력 기준으로 솔로 랭크 티어를 사용합니다.</p></div>
        {myRiotProfile && <span className="match-riot-linked">연동 완료</span>}
      </div>
      <form className="match-riot-form" onSubmit={syncRiotProfile}>
        <label className="field">Riot ID<input value={riotId || myRiotProfile?.riot_id || ''} onChange={event=>setRiotId(event.target.value)} placeholder="소환사이름#태그" maxLength={80} required/></label>
        <button className="btn primary" type="submit" disabled={riotBusy}><RefreshCw size={15}/>{riotBusy?'라이엇 조회 중…':myRiotProfile?'전적 갱신':'라이엇 계정 연동'}</button>
      </form>
      {riotError && <p className="match-riot-error">{riotError}</p>}
      {riotMessage && <p className="match-riot-success" role="status">{riotMessage}</p>}
      <p className="tiny match-riot-footnote">신규 참가자는 개인별 첫 5경기까지 라이엇 티어를 기준으로 임시 등급을 산정합니다. 매 경기 결과가 등록되면 내전 점수가 누적되고, 5경기 완료 후부터 내전 성적 기반 등급으로 전환됩니다.</p>
      {myRiotProfile ? <div className="match-riot-stats">
        <div><small>현재 솔로 랭크</small><strong>{myRiotProfile.tier}</strong></div>
        <div><small>이번 시즌 솔랭</small><strong>{Number(myRiotProfile.current_season_solo_games).toLocaleString('ko-KR')}판</strong></div>
        <div><small>랭크 승률</small><strong>{myRiotProfile.ranked_wins+myRiotProfile.ranked_losses ? Math.round(myRiotProfile.ranked_wins/(myRiotProfile.ranked_wins+myRiotProfile.ranked_losses)*100)+'%' : '기록 없음'}</strong></div>
        <div><small>백야 내전 등급</small><strong>{gradeLabel(myGrade?.grade)}</strong><small>{Number(myGameRating?.inhouse_games || 0)>=5?'내전 성적 반영 · '+Number(myGameRating.inhouse_games)+'경기':'임시 등급 · '+Number(myGameRating?.inhouse_games || 0)+'/5경기'}</small></div>
      </div> : <p className="tiny match-riot-footnote">Riot ID 공개 API 조회로 초기 티어를 확인합니다. Riot Sign On 본인 인증은 포함되지 않으며, 내전 5경기 이상부터 자체 등급이 실적을 반영합니다.</p>}
    </section>
    )}

    <div className="matchmaking-intro panel">
      <div><p className="eyebrow">BAEKYA COMMUNITY · PLAY TOGETHER</p><h3>함께할 멤버를 모집하고 내전을 시작하세요.</h3><p className="muted">원하는 포지션으로 신청하고, 팀장은 따로 두지 않은 채 AI가 밸런스를 맞춰 팀을 구성합니다.</p></div>
      <button className="btn primary" type="button" onClick={()=>setCreateOpen(value=>!value)}><Plus size={16}/>{createOpen?'작성 닫기':'내전 방 만들기'}</button>
    </div>

    {createOpen && <form className="panel matchmaking-create" onSubmit={createRoom}>
      <div className="panelhead"><div><h3>새 내전 방 만들기</h3><p className="tiny">방장은 모집과 경기 진행만 관리하며, 팀장은 지정하지 않습니다.</p></div></div>
      <div className="match-form-grid">
        <label className="field">게임<select value={form.game} onChange={event=>setForm(current=>({...current,game:event.target.value}))}>{GAMES.map(game=><option key={game}>{game}</option>)}</select></label>
        <label className="field">방 제목<input value={form.title} onChange={event=>setForm(current=>({...current,title:event.target.value}))} maxLength={60} placeholder="예: 오늘 밤 백야 롤 내전" required/></label>
        <label className="field">시작 예정 시간<input type="datetime-local" value={form.scheduledAt} min={localDateTime(new Date())} onChange={event=>setForm(current=>({...current,scheduledAt:event.target.value}))} required/></label>
        <label className="field">팀당 인원<select value={form.teamSize} onChange={event=>setForm(current=>({...current,teamSize:Number(event.target.value)}))}>{[2,3,4,5,6,7,8,9,10].map(value=><option key={value} value={value}>{value}명</option>)}</select></label>
        <label className="field match-description-field">상세 안내<textarea rows={3} maxLength={500} value={form.description} onChange={event=>setForm(current=>({...current,description:event.target.value}))} placeholder="참가 조건, 음성 채팅 여부, 진행 방식 등을 적어 주세요."/></label>
      </div>
      <div className="match-create-foot"><span className="tiny">초기 모집 인원: {Number(form.teamSize)*2}명 (2팀 기준, 방장 포함)</span><button className="btn primary" disabled={busy}><Plus size={15}/> 방 만들기</button></div>
    </form>}

    <div className="matchmaking-toolbar">
      <div><h3>내전 목록</h3><p className="tiny">모집·진행 중인 내전과 종료된 내전 기록을 구분해 확인할 수 있습니다.</p></div>
      <div className="match-filter-row">
        {[['all','전체'],['recruiting','모집 중'],['closed','마감'],['started','팀 배정'],['finished','경기 종료']].map(([value,label])=><button key={value} type="button" className={filter===value?'active':''} onClick={()=>setFilter(value)}>{label}</button>)}
        <button className="btn ghost match-refresh" type="button" onClick={load} disabled={loading}><RefreshCw size={15}/></button>
      </div>
    </div>

    {error && <div className="alert">{error}</div>}
    {notice && <div className="success">{notice}</div>}
    {loading ? <div className="panel empty">내전 방을 불러오는 중입니다…</div> : visibleRooms.length===0 ? <div className="panel empty">표시할 내전 방이 없습니다. 첫 번째 내전 방을 만들어 보세요.</div> : <div className="match-room-list">
      {visibleRooms.map((room,roomIndex)=>{
        const list=membersFor(room.id);
        const approved=list.filter(member=>member.status==='approved');
        const pending=list.filter(member=>member.status==='pending');
        const mine=myMembership(room.id);
        const isHost=room.host_user_id===myId;
        const canManage=isHost || profile?.role==='admin';
        const full=approved.length>=room.team_size*room.team_count;
        const teams=Array.from({length:room.team_count},(_,index)=>({number:index+1,players:approved.filter(member=>member.team_number===index+1)}));
        const roleOptions=POSITION_OPTIONS[room.game] || [];
        const selected=positionChoices[room.id] || {primary:'',secondary:''};
        const firstInGroup = roomIndex===0 || visibleRooms[roomIndex-1]?.status!==room.status;
        return <div className="match-room-entry" key={room.id}>
          {firstInGroup && room.status==='finished' && <div className="match-list-section-heading match-list-section-archive"><div><span className="match-list-section-icon"><Archive size={15}/></span><div><strong>종료된 내전</strong><small>완료된 경기와 팀 전적을 다시 확인할 수 있습니다.</small></div></div><span>{finishedRoomCount}개</span></div>}
          {firstInGroup && room.status!=='finished' && filter==='all' && <div className="match-list-section-heading"><div><span className="match-list-section-icon"><Swords size={15}/></span><div><strong>모집 및 진행 중</strong><small>참가 신청과 팀 편성이 진행되는 내전입니다.</small></div></div><span>{visibleRooms.filter(item=>item.status!=='finished').length}개</span></div>}
          <article className={`panel match-room-card ${room.status==='finished'?'match-room-card-finished':''}`}>
          {room.status==='finished' ? <>
            <div className="match-finished-summary">
              <div className="match-finished-main">
                <div className="match-finished-kicker"><span className="match-finished-dot"/> MATCH COMPLETED <span className="match-status status-finished">경기 종료</span></div>
                <h3>{room.title}</h3>
                <div className="match-finished-meta">
                  <span><Gamepad2 size={13}/>{room.game}</span>
                  <span><CalendarDays size={13}/>{formatSchedule(room.scheduled_at)}</span>
                  <span><Users size={13}/>{approved.length}명 참가</span>
                  <span>{room.team_count}팀 구성</span>
                </div>
              </div>
              <button className="btn ghost match-finished-toggle" type="button" aria-expanded={Boolean(expandedFinishedRooms[room.id])} onClick={()=>setExpandedFinishedRooms(current=>({...current,[room.id]:!current[room.id]}))}>
                {expandedFinishedRooms[room.id]?'기록 접기':'경기 기록 보기'}
                <span className={expandedFinishedRooms[room.id]?'is-open':''}>⌄</span>
              </button>
            </div>
            {expandedFinishedRooms[room.id] && <div className="match-finished-content">
              {room.description && <p className="match-room-description">{room.description}</p>}
              <div className="match-teams">{teams.map(team=><div className="match-team" key={team.number}><strong>{team.number}팀</strong>{team.players.length ? team.players.map(member=>renderMember(member,room)) : <small>배정된 참가자가 없습니다.</small>}</div>)}</div>
              <div className="match-finished-host">방장: {displayName(room.host_user_id)}</div>
              <MatchResults supabase={supabase} room={room} canManage={canManage} onSaved={load}/>
              <MatchReplays supabase={supabase} session={session} room={room} canManage={canManage} canUpload={canManage || approved.some(member=>member.user_id===myId)} />
            </div>}
          </> : <>
            <div className="match-room-top"><div className="match-game-label"><Gamepad2 size={14}/>{room.game}</div><span className={'match-status status-'+room.status}>{statusText(room.status)}</span></div>
            <div className="match-room-heading"><div><h3>{room.title}</h3><p><CalendarDays size={14}/>{formatSchedule(room.scheduled_at)} <span>·</span> <Users size={14}/>{approved.length}/{room.team_size*room.team_count}명</p></div></div>
            {room.description && <p className="match-room-description">{room.description}</p>}
            <div className="match-room-progress"><span style={{width:(approved.length/(room.team_size*room.team_count)*100)+'%'}}/></div>
            {room.status==='started' ? <div className="match-teams">{teams.map(team=><div className="match-team" key={team.number}><strong>{team.number}팀</strong>{team.players.length ? team.players.map(member=>renderMember(member,room)) : <small>배정된 참가자가 없습니다.</small>}</div>)}</div> : <div className="match-roster">
              <div className="match-roster-heading"><strong>참가 확정 {approved.length}명</strong>{pending.length>0 && <span>{pending.length}명 승인 대기</span>}</div>
              {approved.map(member=>renderMember(member,room))}
              {pending.length>0 && <div className="match-pending-list"><strong>참가 신청 대기</strong>{pending.map(member=><div className="match-pending-row" key={member.id}>{renderMember(member,room)}{canManage && <div className="match-review-actions"><button type="button" className="btn primary" disabled={busy} onClick={()=>review(member.id,'approved')}><Check size={14}/> 승인</button><button type="button" className="btn danger" disabled={busy} onClick={()=>review(member.id,'rejected')}><X size={14}/> 반려</button></div>}</div>)}</div>}
            </div>}
            {applyRoomId===room.id && (isHost || !mine) && room.status==='recruiting' && <div className="match-apply-panel">
              <strong>희망 포지션 선택</strong>
              {roleOptions.length ? <div className="match-position-grid">
                <label className="field">주 포지션<select value={selected.primary} onChange={event=>updatePosition(room.id,'primary',event.target.value)}><option value="">선택해 주세요</option>{roleOptions.map(role=><option key={role}>{role}</option>)}</select></label>
                <label className="field">부 포지션 (선택)<select value={selected.secondary} onChange={event=>updatePosition(room.id,'secondary',event.target.value)}><option value="">선택 안 함</option>{roleOptions.filter(role=>role!==selected.primary).map(role=><option key={role}>{role}</option>)}</select></label>
              </div> : <p className="tiny">이 게임은 별도 포지션을 선택하지 않아도 참가 신청할 수 있습니다.</p>}
              <div className="match-apply-actions"><button className="btn primary" type="button" disabled={busy} onClick={()=>isHost?saveHostPosition(room.id):apply(room.id)}>{isHost?'방장 포지션 저장':'포지션 확정 후 신청'}</button><button className="btn ghost" type="button" onClick={()=>setApplyRoomId(null)}>취소</button></div>
            </div>}
            {roomSettingsId===room.id && canManage && ['recruiting','closed'].includes(room.status) && <div className="match-room-settings-panel">
              <div className="match-room-settings-heading"><strong><Settings2 size={15}/> 내전 방 설정</strong><span>현재 참가자 수에 맞춰 팀 수를 조정할 수 있습니다.</span></div>
              <label className="field">팀 수
                <select value={roomSettingsCount} onChange={event=>setRoomSettingsCount(Number(event.target.value))}>
                  {Array.from({length:9},(_,index)=>index+2).map(value=><option key={value} value={value}>{value}팀 · 최대 {value*room.team_size}명</option>)}
                </select>
              </label>
              <div className="match-room-settings-actions">
                <button className="btn primary" type="button" disabled={busy} onClick={()=>saveRoomSettings(room.id)}>설정 저장</button>
                <button className="btn ghost" type="button" disabled={busy} onClick={()=>setRoomSettingsId(null)}>취소</button>
              </div>
            </div>}
            <div className="match-room-footer">
              <span className="tiny">방장: {displayName(room.host_user_id)}</span>
              <div className="match-room-actions">
                {isHost && room.status==='recruiting' && <button className="btn ghost" type="button" disabled={busy} onClick={()=>{setError('');setPositionChoices(current=>({...current,[room.id]:{primary:mine?.primary_position || '',secondary:mine?.secondary_position || ''}}));setApplyRoomId(applyRoomId===room.id?null:room.id);}}>{applyRoomId===room.id?'포지션 닫기':mine?.primary_position?'포지션 변경':'내 포지션 선택'}</button>}
                {!isHost && !mine && room.status==='recruiting' && <button className="btn primary" type="button" disabled={busy || full} onClick={()=>{setError('');setApplyRoomId(applyRoomId===room.id?null:room.id);}}>{full?'인원 마감':applyRoomId===room.id?'신청 닫기':'참가 신청'}</button>}
                {!isHost && mine && room.status==='recruiting' && <><span className="match-my-status">{memberStatusText(mine.status)}</span><button className="btn ghost" type="button" disabled={busy} onClick={()=>leave(room.id)}>나가기</button></>}
                {canManage && ['recruiting','closed'].includes(room.status) && <button className="btn ghost" type="button" disabled={busy} onClick={()=>{setError('');setRoomSettingsCount(room.team_count);setRoomSettingsId(roomSettingsId===room.id?null:room.id);}}><Settings2 size={14}/>{roomSettingsId===room.id?'설정 닫기':'방 설정'}</button>}{canManage && room.status==='recruiting' && <><button className="btn ghost" type="button" disabled={busy} onClick={()=>closeRoom(room.id,'closed')}>모집 마감</button><button className="btn danger" type="button" disabled={busy} onClick={()=>closeRoom(room.id,'cancelled')}>방 취소</button></>}
                {canManage && ['recruiting','closed'].includes(room.status) && approved.length>=2 && pending.length===0 && <button className="btn primary" type="button" disabled={busy} onClick={()=>assignTeams(room.id)}><Shuffle size={15}/> AI 팀 밸런싱</button>}
                {canManage && ['recruiting','closed'].includes(room.status) && pending.length>0 && <small className="tiny">팀 배정 전 승인 대기 신청 {pending.length}건을 먼저 처리해 주세요.</small>}
                {canManage && room.status==='started' && <button className="btn danger" type="button" disabled={busy} onClick={()=>finishRoom(room.id)}>내전 종료</button>}
              </div>
            </div>
            {room.status==='started' && <MatchResults supabase={supabase} room={room} canManage={canManage} onSaved={load}/>}
            {room.status==='started' && <MatchReplays supabase={supabase} session={session} room={room} canManage={canManage} canUpload={canManage || approved.some(member=>member.user_id===myId)} />}
          </>}
          </article>
        </div>;
      })}
    </div>}
  </section>;
}
