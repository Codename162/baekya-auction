import React,{useCallback,useEffect,useMemo,useState} from 'react';
import {CalendarClock,Check,Clock,Plus,RefreshCw,ShieldCheck,UserRound,X} from 'lucide-react';

export default function TournamentRegistration({supabase,roomId,room,isAdmin}) {
 const [events,setEvents]=useState([]),[applications,setApplications]=useState([]),[accountProfiles,setAccountProfiles]=useState({});
 const [name,setName]=useState(''),[description,setDescription]=useState(''),[startsAt,setStartsAt]=useState(''),[maxPlayers,setMaxPlayers]=useState('');
 const [userId,setUserId]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const load=useCallback(async()=>{
  if(!supabase||!roomId)return;
  const [{data:ev,error:ee},{data:me}]=await Promise.all([
   supabase.from('tournaments').select('*').eq('room_id',roomId).order('created_at',{ascending:false}),
   supabase.auth.getUser()
  ]);
  if(ee){setError('대회 목록을 불러오지 못했습니다: '+ee.message);return;}
  setEvents(ev||[]);setUserId(me?.user?.id||'');
  const ids=(ev||[]).map(x=>x.id);
  let apps=[];
  if(ids.length){
   const {data,error:ae}=await supabase.from('tournament_applications').select('*').in('tournament_id',ids).order('applied_at');
   if(ae){setError('참가 신청을 불러오지 못했습니다: '+ae.message);return;}
   apps=data||[];
  }
  setApplications(apps);
  const uids=[...new Set([...apps.map(a=>a.user_id),me?.user?.id].filter(Boolean))];
  if(uids.length){
   const {data:profiles}=await supabase.from('profiles').select('id,discord_username,avatar_url,game_profiles').in('id',uids);
   setAccountProfiles(Object.fromEntries((profiles||[]).map(p=>[p.id,p])));
  } else setAccountProfiles({});
 },[supabase,roomId]);
 useEffect(()=>{setError('');setNotice('');load();},[load]);
 useEffect(()=>{if(!supabase||!roomId)return;const c=supabase.channel('tournament-registration-'+roomId).on('postgres_changes',{event:'*',schema:'public',table:'tournaments',filter:'room_id=eq.'+roomId},load).on('postgres_changes',{event:'*',schema:'public',table:'tournament_applications'},load).subscribe();return()=>{supabase.removeChannel(c);};},[supabase,roomId,load]);
 const myProfile=accountProfiles[userId];
 const myApplications=applications.filter(a=>a.user_id===userId);
 async function create(e){
  e.preventDefault();setBusy(true);setError('');setNotice('');
  const {error:e1}=await supabase.from('tournaments').insert({room_id:roomId,created_by:userId,name:name.trim(),game_code:room?.game_code||'multi',description:description.trim(),starts_at:startsAt?new Date(startsAt).toISOString():null,max_players:maxPlayers?Number(maxPlayers):null});
  if(e1)setError('대회 생성 실패: '+e1.message);else{setName('');setDescription('');setStartsAt('');setMaxPlayers('');setNotice('대회를 개설했습니다. 참가 신청을 받을 수 있습니다.');await load();}
  setBusy(false);
 }
 async function apply(event){
  setBusy(true);setError('');setNotice('');
  const {error:e}=await supabase.from('tournament_applications').insert({tournament_id:event.id,user_id:userId,status:'pending',profile_snapshot:{}});
  if(e)setError(e.code==='23505'?'이미 신청한 대회입니다.': '참가 신청 실패: '+e.message);
  else{setNotice('참가 신청이 접수되었습니다. 관리자의 승인을 기다려 주세요.');await load();}
  setBusy(false);
 }
 async function review(application,status){
  setBusy(true);setError('');setNotice('');
  const {data,error:e}=await supabase.rpc('review_tournament_application',{p_application_id:application.id,p_status:status});
  if(e)setError('신청 처리 실패: '+e.message);
  else{setNotice(status==='approved'?'참가를 승인했습니다. 승인 시점의 선수 프로필을 대회 참가자 정보로 저장했습니다.':'참가 신청을 거절했습니다.');await load();}
  setBusy(false);
 }
 return <section className="panel tournament-registration">
  <div className="panelhead"><div><h3><CalendarClock size={18}/> 대회 참가 신청 · 선수 승인</h3><p className="tiny">현재 방의 게임 분류를 기준으로 대회를 만들고, 승인된 선수의 프로필을 대회 기록으로 보관합니다.</p></div><button className="btn ghost" type="button" onClick={load}><RefreshCw size={14}/> 새로고침</button></div>
  {isAdmin&&<form className="tournament-bracket-create" onSubmit={create}>
   <div className="panelhead"><strong>새 대회 개설</strong><span className="pill">관리자 전용</span></div>
   <label className="field">대회 이름<input value={name} onChange={e=>setName(e.target.value)} maxLength={120} placeholder="예: 백야 발로란트 챔피언십" required/></label>
   <label className="field">대회 설명<textarea value={description} onChange={e=>setDescription(e.target.value)} rows={2} maxLength={500} placeholder="참가 조건, 진행 방식 등을 적어 주세요."/></label>
   <div className="settings-grid"><label className="field">시작 일시<input type="datetime-local" value={startsAt} onChange={e=>setStartsAt(e.target.value)}/></label><label className="field">최대 참가 인원<input type="number" min="2" max="500" value={maxPlayers} onChange={e=>setMaxPlayers(e.target.value)} placeholder="제한 없음"/></label></div>
   <button className="btn primary" disabled={busy||!name.trim()}><Plus size={15}/> 대회 개설</button>
  </form>}
  {events.length? <div className="tournament-registration-list">{events.map(event=>{
   const apps=applications.filter(a=>a.tournament_id===event.id),mine=apps.find(a=>a.user_id===userId);
   const statusLabel={recruiting:'모집 중',closed:'모집 마감',ongoing:'진행 중',finished:'종료'}[event.status]||event.status;
   const counts={pending:apps.filter(a=>a.status==='pending').length,approved:apps.filter(a=>a.status==='approved').length,rejected:apps.filter(a=>a.status==='rejected').length};
   return <article className="tournament-registration-card" key={event.id}>
    <div className="panelhead"><div><span className="pill">{statusLabel}</span><h3>{event.name}</h3><p className="tiny">게임: {event.game_code||'multi'}</p><p className="tiny">{event.description||'대회 안내가 없습니다.'}</p></div><div className="tiny">{event.starts_at?new Date(event.starts_at).toLocaleString('ko-KR'):'일정 미정'}</div></div>
    <div className="tournament-live-stats"><div className="stat"><small>신청</small><strong>{apps.length}</strong></div><div className="stat"><small>승인</small><strong>{counts.approved}</strong></div><div className="stat"><small>대기</small><strong>{counts.pending}</strong></div></div>
    {userId&&!isAdmin&&<div className="buttonrow">{mine?<span className="pill">{({pending:'승인 대기',approved:'참가 승인',rejected:'신청 거절',withdrawn:'신청 취소'})[mine.status]}</span>:<><button type="button" className="btn primary" disabled={busy||event.status!=='recruiting'||!myProfile?.game_profiles?.length||(event.max_players&&counts.approved>=event.max_players)} onClick={()=>apply(event)}>이 대회 참가 신청</button>{!myProfile?.game_profiles?.length&&<p className="tiny">참가 신청 전에 선수 프로필에서 게임별 티어와 역할을 저장해 주세요.</p>}</>}</div>}
    {apps.some(a=>a.status==='approved')&&<div className="tournament-application-list"><h4>승인된 참가자</h4>{apps.filter(a=>a.status==='approved').map(a=>{const snap=a.profile_snapshot||{},games=snap.game_profiles||[];return <div className="playerrow" key={a.id}><div className="grow"><strong>{snap.discord_username||'Discord 참가자'}</strong><small>{games.map(g=>[g.game,g.tier,g.position].filter(Boolean).join(' / ')).join(' · ')||'프로필 정보 없음'}</small></div><span className="pill"><ShieldCheck size={13}/> 참가 승인</span></div>;})}</div>}
    {isAdmin&&<div className="tournament-application-list">{apps.map(a=>{
      const p=accountProfiles[a.user_id]||{},snapshot=a.profile_snapshot||{},games=snapshot.game_profiles||p.game_profiles||[];
      return <div className="playerrow" key={a.id}><div className="grow"><strong>{snapshot.discord_username||p.discord_username||'Discord 사용자'}</strong><small>{a.status==='approved'?'승인 완료':a.status==='rejected'?'거절':a.status==='withdrawn'?'취소':'승인 대기'} · {games.map(g=>[g.game,g.tier,g.position].filter(Boolean).join(' / ')).join(' · ')||'등록된 게임 프로필 없음'}</small></div>{a.status==='pending'&&<><button className="btn primary" type="button" disabled={busy} onClick={()=>review(a,'approved')}><Check size={14}/> 승인</button><button className="btn danger" type="button" disabled={busy} onClick={()=>review(a,'rejected')}><X size={14}/> 거절</button></>}{a.status==='approved'&&<span className="pill"><ShieldCheck size={13}/> 프로필 보관됨</span>}</div>;
    })}</div>}
    {isAdmin&&<div className="buttonrow"><label className="field">모집 상태<select value={event.status} disabled={busy} onChange={async e=>{setBusy(true);const {error:e1}=await supabase.from('tournaments').update({status:e.target.value}).eq('id',event.id);if(e1)setError(e1.message);else await load();setBusy(false);}}>{[['recruiting','모집 중'],['closed','모집 마감'],['ongoing','진행 중'],['finished','종료']].map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label></div>}
   </article>;
  })}</div>:<div className="empty"><Clock size={22}/> 아직 개설된 대회가 없습니다.</div>}
  {error&&<div className="alert">{error}</div>}{notice&&<div className="success">{notice}</div>}
 </section>;
}
