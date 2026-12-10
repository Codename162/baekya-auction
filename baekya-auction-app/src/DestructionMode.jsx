import React, { useCallback, useEffect, useState } from 'react';
import { Swords, RefreshCw, UserPlus, ShieldCheck, Trophy, Users, Check, X } from 'lucide-react';

export default function DestructionMode({ supabase, session, profile }) {
  const isAdmin = profile?.role === 'admin';
  const [events,setEvents] = useState([]);
  const [selected,setSelected] = useState('');
  const [registrations,setRegistrations] = useState([]);
  const [teams,setTeams] = useState([]);
  const [title,setTitle] = useState('백야 롤 멸망전');
  const [season,setSeason] = useState('현재 시즌');
  const [riotId,setRiotId] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const [riotCheckBusy,setRiotCheckBusy] = useState(false);
  const [riotCheckResult,setRiotCheckResult] = useState('');

  const load = useCallback(async () => {
    if (!supabase || !session?.user?.id) return;
    const {data,error:loadError}=await supabase.from('lol_destruction_events').select('*').order('created_at',{ascending:false});
    if(loadError){setError('멸망전 데이터를 불러오지 못했습니다. DB 마이그레이션과 로그인 권한을 확인해 주세요.');return;}
    setEvents(data||[]);
    const current=selected && (data||[]).some(e=>e.id===selected) ? selected : data?.[0]?.id || '';
    setSelected(current);
    if(current){
      const [r,t]=await Promise.all([
        supabase.from('lol_destruction_registrations').select('*').eq('event_id',current).order('created_at'),
        supabase.from('lol_destruction_teams').select('*').eq('event_id',current).order('created_at')
      ]);
      if(r.error) setError(r.error.message); else setRegistrations(r.data||[]);
      if(t.error) setError(t.error.message); else setTeams(t.data||[]);
    } else {setRegistrations([]);setTeams([]);}
  },[supabase,session?.user?.id,selected]);

  useEffect(()=>{load();},[load]);
  useEffect(()=>{
    const handler=e=>{if(String(e.detail?.table||'').startsWith('lol_destruction_')) load();};
    window.addEventListener('baekya:data-changed',handler);
    return ()=>window.removeEventListener('baekya:data-changed',handler);
  },[load]);

  const checkRiotApi = async () => {
    setRiotCheckBusy(true);setRiotCheckResult('');setError('');setNotice('');
    const {data,error:invokeError}=await supabase.functions.invoke('riot-api-check',{method:'GET'});
    if(invokeError) {
      setError('Riot API 연결 확인 실패: '+(invokeError.message || '함수 호출 오류'));
    } else if(data?.ok) {
      setRiotCheckResult('연결 성공 · KR 서버 · '+new Date(data.checked_at).toLocaleString('ko-KR'));
    } else {
      const messages = {
        riot_api_key_missing:'Supabase Secrets에 RIOT_API_KEY가 없습니다.',
        riot_forbidden:'Riot API 요청 권한이 거부되었습니다.',
        riot_unauthorized:'Riot API 인증이 거부되었습니다.',
        riot_rate_limited:'Riot API 요청 한도에 도달했습니다. 잠시 후 다시 시도해 주세요.',
        riot_api_unreachable:'Riot API 서버에 연결할 수 없습니다.'
      };
      setError(messages[data?.error] || 'Riot API 연결에 실패했습니다.');
    }
    setRiotCheckBusy(false);
  };
  const createEvent=async e=>{
    e.preventDefault();setBusy(true);setError('');setNotice('');
    const {data,error:err}=await supabase.from('lol_destruction_events').insert({title:title.trim(),season_label:season.trim(),created_by:session.user.id}).select().single();
    if(err)setError(err.message);else{setSelected(data.id);setNotice('멸망전 대회를 생성했습니다.');setTitle('백야 롤 멸망전');await load();}
    setBusy(false);
  };
  const apply=async e=>{
    e.preventDefault();if(!selected||!riotId.trim())return;
    setBusy(true);setError('');setNotice('');
    try {
      const {data,error:invokeError}=await supabase.functions.invoke('riot-profile-sync',{
        body:{eventId:selected,riotId:riotId.trim()}
      });
      const messages={
        riot_id_invalid:'Riot ID 형식이 올바르지 않습니다. 게임이름#태그 형식으로 입력해 주세요.',
        riot_account_not_found:'해당 Riot ID를 찾을 수 없습니다. 게임이름과 태그를 확인해 주세요.',
        riot_api_key_missing:'Supabase Secrets에 RIOT_API_KEY가 없습니다.',
        riot_key_invalid_or_expired:'Riot API 키가 만료됐거나 유효하지 않습니다. 개발 키를 새로 발급해 등록해 주세요.',
        riot_rate_limited:'Riot API 요청 한도에 도달했습니다. 잠시 후 다시 시도해 주세요.',
        registration_exists:'이미 이 대회에 참가 신청한 기록이 있습니다.',
        event_not_open:'현재 참가 신청을 받지 않는 대회입니다.',
        riot_api_unavailable:'Riot API에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.',
        registration_save_failed:'조회는 완료했지만 참가 신청 저장에 실패했습니다. 운영진에게 알려 주세요.'
      };
      const formatRiotError = payload => {
        const stages = {
          account_lookup:'Riot ID 계정 조회',
          summoner_lookup:'소환사 정보 조회',
          league_lookup:'솔로 랭크 티어 조회',
          match_history_lookup:'이번 시즌 랭크 판수 조회'
        };
        if (payload?.error === 'riot_forbidden' || payload?.error === 'riot_unauthorized') {
          const stage = stages[payload.stage] || payload.stage || '알 수 없는';
          const status = payload.riot_status || (payload.error === 'riot_forbidden' ? 403 : 401);
          return `Riot API ${stage} 단계에서 HTTP ${status} 응답을 받았습니다. 키 자체의 문제인지 해당 API 접근 권한/경로 문제인지 추가 확인이 필요합니다.`;
        }
        return messages[payload?.error] || 'Riot 정보 조회 또는 참가 신청에 실패했습니다.';
      };
      if(invokeError) {
        let payload=null;
        try { payload=await invokeError.context?.json(); } catch {}
        throw new Error(payload?.error ? formatRiotError(payload) : (invokeError.message||'Riot API 조회에 실패했습니다.'));
      }
      if(!data?.ok) throw new Error(formatRiotError(data));
      const p=data.profile;
      setNotice('Riot API 조회 및 참가 신청 완료: '+p.tier+' · 이번 시즌 솔로랭크 '+p.soloGames+'판. 계정 소유권은 별도 확인 대기 상태입니다.');
      setRiotId('');
      await load();
    } catch(err) {
      setError(err.message||'참가 신청 중 오류가 발생했습니다.');
    } finally {
      setBusy(false);
    }
  };
  const review=async (row,status,penalty=row.penalty_points)=>{
    setBusy(true);setError('');setNotice('');
    const {error:err}=await supabase.from('lol_destruction_registrations').update({verification_status:status,penalty_points:Number(penalty),verified_by:session.user.id,verified_at:new Date().toISOString(),updated_at:new Date().toISOString()}).eq('id',row.id);
    if(err)setError(err.message);else{setNotice(status==='approved'?'참가자를 승인했습니다.':'참가 신청을 반려했습니다.');await load();}
    setBusy(false);
  };
  const updatePenalty=async(row,value)=>{
    const {error:err}=await supabase.from('lol_destruction_registrations').update({penalty_points:Number(value),updated_at:new Date().toISOString()}).eq('id',row.id);
    if(err)setError(err.message);else await load();
  };
  const current=events.find(e=>e.id===selected);
  const mine=registrations.find(r=>r.user_id===session?.user?.id);
  const approved=registrations.filter(r=>r.verification_status==='approved').length;
  return <section className="panel destruction-panel">
    <div className="panelhead"><div><p className="eyebrow">BAEKYA · LOL DESTRUCTION</p><h3><Swords size={20}/> 롤 멸망전</h3><p className="tiny">이번 시즌 솔로 랭크 판수와 티어를 확인해 참가자를 관리합니다.</p></div><button className="btn ghost" type="button" onClick={load}><RefreshCw size={15}/> 새로고침</button></div>
    {error&&<div className="alert">{error}</div>}{notice&&<div className="success">{notice}</div>}
    {isAdmin&&<div className="destruction-create">
      <strong>Riot API 연결 확인 · 관리자</strong>
      <p className="tiny">Supabase 서버에 보관된 Riot API 키로 KR 서버 연결을 확인합니다. 키 값은 화면이나 브라우저에 표시되지 않습니다.</p>
      <button className="btn ghost" type="button" onClick={checkRiotApi} disabled={riotCheckBusy}><RefreshCw size={15}/> {riotCheckBusy?"연결 확인 중…":"Riot API 연결 테스트"}</button>
      {riotCheckResult&&<p className="tiny">{riotCheckResult}</p>}
    </div>}
    {isAdmin&&<form className="destruction-create" onSubmit={createEvent}>
      <strong>새 멸망전 만들기 · 관리자</strong>
      <div className="settings-grid"><label className="field">대회 이름<input value={title} onChange={e=>setTitle(e.target.value)} minLength={2} maxLength={120} required/></label><label className="field">시즌<input value={season} onChange={e=>setSeason(e.target.value)} maxLength={60} required/></label></div>
      <button className="btn primary" disabled={busy}>대회 생성</button>
    </form>}
    <div className="destruction-overview">
      <label className="field">대회 선택<select value={selected} onChange={e=>setSelected(e.target.value)}><option value="">대회 선택</option>{events.map(e=><option key={e.id} value={e.id}>{e.title} · {e.season_label}</option>)}</select></label>
      {current&&<div className="destruction-stats"><span><Trophy size={15}/> {current.status==='recruiting'?'참가 접수 중':current.status}</span><span><Users size={15}/> 신청 {registrations.length}명</span><span><ShieldCheck size={15}/> 승인 {approved}명</span></div>}
    </div>
    {current&&!mine&&current.status==='recruiting'&&<form className="destruction-apply" onSubmit={apply}>
      <strong><UserPlus size={17}/> Riot ID 자동 조회 참가 신청</strong>
      <label className="field">라이엇 ID<input value={riotId} onChange={e=>setRiotId(e.target.value)} placeholder="게임이름#태그" minLength={3} maxLength={80} required/></label>
      <p className="tiny">신청 시 Riot API에서 현재 솔로랭크 티어와 2026 시즌 3 시작 이후 솔로랭크 판수를 자동 조회합니다. 티어와 판수는 직접 입력할 수 없습니다.</p>
      <button className="btn primary" disabled={busy||!riotId.trim()}>{busy?'Riot 정보 조회 중…':'Riot 정보 조회 후 참가 신청'}</button>
    </form>}
    {mine&&<div className="destruction-mine"><strong>내 참가 신청</strong><span>{mine.riot_id} · {mine.tier} · 이번 시즌 {mine.current_season_solo_games}판</span><span className={'event-status '+mine.verification_status}>{mine.verification_status==='approved'?'승인 완료':mine.verification_status==='rejected'?'반려':'확인 대기'}</span>{mine.verification_status==='approved'&&<span>패널티 {Number(mine.penalty_points).toFixed(1)}점</span>}</div>}
    {current&&<div className="destruction-list"><div className="panelhead"><h4>참가자 명단</h4><span className="pill">{registrations.length}명</span></div>
      {registrations.length===0?<div className="empty">아직 참가 신청자가 없습니다.</div>:registrations.map(row=><article className="destruction-row" key={row.id}><div className="grow"><strong>{row.riot_id}</strong><small>{row.tier} · 이번 시즌 솔로 랭크 {row.current_season_solo_games}판</small></div><span className={'event-status '+row.verification_status}>{row.verification_status==='approved'?'승인':row.verification_status==='rejected'?'반려':'대기'}</span>{isAdmin&&<div className="destruction-review"><label className="field">패널티 점수<input type="number" min="0" step="0.5" defaultValue={row.penalty_points} onBlur={e=>Number(e.target.value)!==Number(row.penalty_points)&&updatePenalty(row,e.target.value)}/></label><button className="btn primary" type="button" disabled={busy} onClick={()=>review(row,'approved') }><Check size={14}/> 승인</button><button className="btn danger" type="button" disabled={busy} onClick={()=>review(row,'rejected')}><X size={14}/> 반려</button></div>}</article>)}
    </div>}
    <p className="tiny destruction-note">티어와 판수는 Riot 공개 API에서 자동 조회됩니다. Riot ID 검색은 계정 소유권 인증을 의미하지 않으므로, 운영진 승인 전까지 소유권 확인 대기 상태로 처리됩니다.</p>
  </section>;
}
