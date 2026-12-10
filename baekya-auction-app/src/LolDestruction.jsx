import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createClient } from '@supabase/supabase-js';
import { Swords, ShieldCheck, LogIn, LogOut, Plus, Users, RefreshCw, AlertCircle, Trophy, UserRound, CheckCircle2 } from 'lucide-react';

const LOL_URL = import.meta.env.VITE_LOL_SUPABASE_URL;
const LOL_KEY = import.meta.env.VITE_LOL_SUPABASE_ANON_KEY;
const lolDb = LOL_URL && LOL_KEY ? createClient(LOL_URL, LOL_KEY) : null;
const TIERS = ['IRON','BRONZE','SILVER','GOLD','PLATINUM','EMERALD','DIAMOND','MASTER','GRANDMASTER','CHALLENGER'];
const TIER_LABELS = { IRON:'아이언', BRONZE:'브론즈', SILVER:'실버', GOLD:'골드', PLATINUM:'플래티넘', EMERALD:'에메랄드', DIAMOND:'다이아몬드', MASTER:'마스터', GRANDMASTER:'그랜드마스터', CHALLENGER:'챌린저' };
const BASE = { IRON:1, BRONZE:2, SILVER:3, GOLD:4, PLATINUM:6, EMERALD:8, DIAMOND:11, MASTER:15, GRANDMASTER:19, CHALLENGER:24 };
const POSITIONS = ['TOP','JUNGLE','MID','ADC','SUPPORT'];
const POSITION_LABELS = { TOP:'탑', JUNGLE:'정글', MID:'미드', ADC:'원딜', SUPPORT:'서포터' };
function scorePlayer(profile) {
  if (!profile) return null;
  const tier = profile.solo_tier;
  const games = Math.max(0, Number(profile.season_solo_games || 0));
  const gamesPenalty = games < 10 ? 5 : games < 20 ? 4 : games < 40 ? 3 : games < 60 ? 2 : games < 100 ? 1 : 0;
  const tierPenalty = games < 20 ? (['PLATINUM','EMERALD'].includes(tier) ? 1 : tier === 'DIAMOND' ? 2 : tier === 'MASTER' ? 3 : tier === 'GRANDMASTER' ? 4 : tier === 'CHALLENGER' ? 5 : 0) : 0;
  return { base: BASE[tier] || 0, gamesPenalty, tierPenalty, total: (BASE[tier] || 0) + gamesPenalty + tierPenalty };
}
export default function LolDestruction() {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [role, setRole] = useState('MEMBER');
  const [tournaments, setTournaments] = useState([]);
  const [tournamentId, setTournamentId] = useState('');
  const [teams, setTeams] = useState([]);
  const [members, setMembers] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [teamName, setTeamName] = useState('');
  const [tournamentTitle, setTournamentTitle] = useState('백야 롤 멸망전');
  const [form, setForm] = useState({ discord_name:'', riot_id:'', riot_tag:'', solo_tier:'GOLD', solo_division:'', season_solo_games:'0', main_position:'TOP', sub_position:'JUNGLE' });
  const isOperator = ['ADMIN','OPERATOR'].includes(role);
  const load = useCallback(async () => {
    if (!lolDb) return;
    const [{ data: ts, error: te }, { data: ps, error: pe }] = await Promise.all([
      lolDb.from('tournaments').select('*').order('created_at', { ascending:false }),
      session ? lolDb.from('player_profiles').select('*').eq('user_id', session.user.id).maybeSingle() : Promise.resolve({data:null,error:null})
    ]);
    if (te) setError(te.message); else {
      setTournaments(ts || []);
      const active = (ts || []).find(t => t.status === 'RECRUITING') || (ts || [])[0];
      if (active && !tournamentId) setTournamentId(active.id);
    }
    if (pe) setError(pe.message);
    if (ps) {
      setProfile(ps);
      setForm({ discord_name:ps.discord_name || session?.user?.user_metadata?.full_name || '', riot_id:ps.riot_id || '', riot_tag:ps.riot_tag || '', solo_tier:ps.solo_tier || 'GOLD', solo_division:ps.solo_division || '', season_solo_games:String(ps.season_solo_games ?? 0), main_position:ps.main_position || 'TOP', sub_position:ps.sub_position || 'JUNGLE' });
    }
    if (session) {
      const { data: rr } = await lolDb.from('user_roles').select('role').eq('user_id', session.user.id).maybeSingle();
      setRole(rr?.role || 'MEMBER');
    }
  }, [session, tournamentId]);
  const loadTournament = useCallback(async () => {
    if (!lolDb || !tournamentId) { setTeams([]); setMembers([]); return; }
    const [{ data: teamRows, error: teamError }, { data: memberRows, error: memberError }] = await Promise.all([
      lolDb.from('teams').select('*').eq('tournament_id', tournamentId).order('created_at'),
      lolDb.from('team_members').select('*')
    ]);
    if (teamError) setError(teamError.message);
    if (memberError) setError(memberError.message);
    setTeams(teamRows || []);
    setMembers(memberRows || []);
  }, [tournamentId]);
  useEffect(() => {
    if (!lolDb) return;
    const { data:{ subscription } } = lolDb.auth.onAuthStateChange((_event, next) => setSession(next));
    lolDb.auth.getSession().then(({data}) => setSession(data.session));
    return () => subscription.unsubscribe();
  }, []);
  useEffect(() => { if (session) load(); }, [session, load]);
  useEffect(() => { loadTournament(); }, [loadTournament]);
  const myTeam = teams.find(t => t.captain_user_id === session?.user?.id || members.some(m => m.team_id === t.id && m.user_id === session?.user?.id && m.status === 'ACTIVE'));
  const rosterCount = teamId => members.filter(m => m.team_id === teamId && m.status === 'ACTIVE').length;
  const myScore = scorePlayer(profile);
  async function signIn() {
    setError('');
    const { error: e } = await lolDb.auth.signInWithOAuth({ provider:'discord', options:{ redirectTo: window.location.origin + '/lol-destruction' } });
    if (e) setError('롤 멸망전 Discord 로그인을 시작하지 못했습니다: ' + e.message);
  }
  async function signOut() { await lolDb.auth.signOut(); setSession(null); setProfile(null); setRole('MEMBER'); }
  async function saveProfile(e) {
    e.preventDefault(); setBusy(true); setError(''); setNotice('');
    const payload = { user_id:session.user.id, discord_name:form.discord_name.trim(), riot_id:form.riot_id.trim(), riot_tag:form.riot_tag.trim(), solo_tier:form.solo_tier, solo_division:form.solo_division.trim() || null, season_solo_games:Math.max(0,Number(form.season_solo_games)||0), main_position:form.main_position, sub_position:form.sub_position || null, riot_verified:false, verification_method:'MANUAL_REVIEW' };
    const { data, error:e } = await lolDb.from('player_profiles').upsert(payload).select().single();
    if (e) setError(e.message); else { setProfile(data); setNotice('선수 프로필을 저장했어. 랭크와 판수는 운영자 검증 전까지 수동 입력 상태야.'); }
    setBusy(false);
  }
  async function createTournament(e) {
    e.preventDefault(); setBusy(true); setError(''); 
    const { data, error:e2 } = await lolDb.from('tournaments').insert({ title:tournamentTitle.trim(), season_label:'현재 시즌', created_by:session.user.id }).select().single();
    if (e2) setError(e2.message); else { setTournaments(v=>[data,...v]); setTournamentId(data.id); setNotice('멸망전 모집이 생성됐어.'); }
    setBusy(false);
  }
  async function createTeam(e) {
    e.preventDefault();
    if (!profile) { setError('먼저 선수 프로필을 저장해 줘.'); return; }
    if (!tournamentId) { setError('현재 모집 중인 멸망전이 없어.'); return; }
    if (teams.some(t=>t.captain_user_id===session.user.id)) { setError('이미 팀을 등록했어.'); return; }
    setBusy(true); setError('');
    const { data, error:e2 } = await lolDb.from('teams').insert({ tournament_id:tournamentId, name:teamName.trim(), captain_user_id:session.user.id, status:'PENDING' }).select().single();
    if (e2) setError(e2.message); else {
      const { error:joinError } = await lolDb.from('team_members').insert({ team_id:data.id, user_id:session.user.id, member_role:'CAPTAIN', status:'ACTIVE' });
      if (joinError) setError('팀은 생성됐지만 팀장 등록에 실패했어: ' + joinError.message);
      else { setTeamName(''); setNotice('팀 신청이 접수됐어. 팀원 5명 구성을 완료한 뒤 운영자 승인을 기다려 줘.'); }
      await loadTournament();
    }
    setBusy(false);
  }
  async function joinTeam(team) {
    if (!profile) { setError('먼저 선수 프로필을 저장해 줘.'); return; }
    if (myTeam) { setError('이미 다른 팀에 참여 중이야.'); return; }
    if (rosterCount(team.id) >= 5) { setError('팀 정원이 이미 5명이야.'); return; }
    setBusy(true); setError('');
    const { error:e } = await lolDb.from('team_members').insert({ team_id:team.id, user_id:session.user.id, member_role:'PLAYER', status:'ACTIVE' });
    if (e) setError(e.message); else setNotice('팀 참가가 완료됐어.');
    await loadTournament(); setBusy(false);
  }
  async function approveTeam(team) {
    setBusy(true); setError('');
    const { error:e } = await lolDb.from('teams').update({ status:'APPROVED', approved_by:session.user.id, approved_at:new Date().toISOString() }).eq('id',team.id);
    if (e) setError(e.message); else setNotice('팀 신청을 승인했어.');
    await loadTournament(); setBusy(false);
  }
  const selectedTournament = tournaments.find(t=>t.id===tournamentId);
  const teamRows = useMemo(()=>teams.map(t=>({ ...t, count:rosterCount(t.id) })),[teams,members]);
  if (!lolDb) return <section className="panel lol-destruction"><div className="panelhead"><h3>롤 멸망전 연결 준비 중</h3></div><p className="muted">Vercel 환경변수 VITE_LOL_SUPABASE_URL 및 VITE_LOL_SUPABASE_ANON_KEY 설정이 필요해.</p></section>;
  return <section className="lol-destruction">
    <div className="panel lol-banner"><div className="lol-brand"><span className="lol-mark"><Swords size={23}/></span><div><p className="eyebrow">BAEKYA COMMUNITY · LEAGUE OF LEGENDS</p><h2>롤 멸망전</h2><p className="muted">이번 시즌 솔로 랭크 기준으로 팀 밸런스를 관리합니다.</p></div></div><div className="lol-auth">{session ? <><span className="pill">{session.user.user_metadata?.full_name || session.user.email}</span><button className="btn ghost" onClick={signOut}><LogOut size={15}/> 로그아웃</button></> : <button className="btn primary" onClick={signIn}><LogIn size={16}/> Discord 로그인</button>}</div></div>
    {error && <div className="alert"><AlertCircle size={16}/>{error}</div>}{notice && <div className="notice"><CheckCircle2 size={16}/>{notice}</div>}
    {!session ? <div className="panel lol-login"><h3>멸망전 참가하기</h3><p className="muted">경매 시스템과 별도인 멸망전 전용 데이터베이스에 Discord로 로그인합니다. 최초 로그인 시 이 서비스에 별도 계정이 생성될 수 있어요.</p><button className="btn primary" onClick={signIn}>Discord로 로그인</button></div> : <>
      <div className="lol-grid">
        <section className="panel"><div className="panelhead"><div><h3><UserRound size={17}/> 선수 프로필</h3><p className="tiny">Riot ID, 주·부 포지션, 이번 시즌 솔로 랭크 티어와 판수를 입력해.</p></div><span className="pill">{profile?.riot_verified ? 'Riot 검증' : '수동 검토'}</span></div>
          <form className="adminform" onSubmit={saveProfile}>
            <label className="field">Discord 표시 이름<input required maxLength={60} value={form.discord_name} onChange={e=>setForm(v=>({...v,discord_name:e.target.value}))}/></label>
            <div className="lol-form-row"><label className="field">Riot ID<input required maxLength={32} value={form.riot_id} onChange={e=>setForm(v=>({...v,riot_id:e.target.value}))} placeholder="예: Baekya"/></label><label className="field">태그<input required maxLength={8} value={form.riot_tag} onChange={e=>setForm(v=>({...v,riot_tag:e.target.value}))} placeholder="KR1"/></label></div>
            <div className="lol-form-row"><label className="field">솔로 랭크 티어<select value={form.solo_tier} onChange={e=>setForm(v=>({...v,solo_tier:e.target.value}))}>{TIERS.map(t=><option key={t} value={t}>{TIER_LABELS[t]}</option>)}</select></label><label className="field">세부 단계<input value={form.solo_division} onChange={e=>setForm(v=>({...v,solo_division:e.target.value}))} placeholder="예: II"/></label></div>
            <div className="lol-form-row"><label className="field">이번 시즌 솔로 랭크 판수<input type="number" min="0" max="5000" value={form.season_solo_games} onChange={e=>setForm(v=>({...v,season_solo_games:e.target.value}))}/></label><label className="field">주 포지션<select value={form.main_position} onChange={e=>setForm(v=>({...v,main_position:e.target.value}))}>{POSITIONS.map(p=><option key={p} value={p}>{POSITION_LABELS[p]}</option>)}</select></label></div>
            <label className="field">부 포지션<select value={form.sub_position} onChange={e=>setForm(v=>({...v,sub_position:e.target.value}))}><option value="">없음</option>{POSITIONS.filter(p=>p!==form.main_position).map(p=><option key={p} value={p}>{POSITION_LABELS[p]}</option>)}</select></label>
            {myScore && <div className="lol-score"><strong>예상 밸런스 점수: {myScore.total.toFixed(1)}</strong><small>티어 {myScore.base}점 + 판수 패널티 {myScore.gamesPenalty}점 + 고티어 패널티 {myScore.tierPenalty}점</small></div>}
            <button className="btn primary" disabled={busy}>{busy?'저장 중…':'프로필 저장'}</button>
          </form>
        </section>
        <section className="panel"><div className="panelhead"><div><h3><Trophy size={17}/> 대회 및 팀 모집</h3><p className="tiny">팀은 5명 구성, 운영자 승인 후 공식 참가팀이 돼.</p></div><span className="pill">{tournaments.length}개 대회</span></div>
          {isOperator && !tournaments.some(t=>t.status==='RECRUITING') && <form className="adminform" onSubmit={createTournament}><label className="field">새 멸망전 이름<input value={tournamentTitle} onChange={e=>setTournamentTitle(e.target.value)} required/></label><button className="btn primary" disabled={busy}><Plus size={15}/> 모집 생성</button></form>}
          <label className="field">대회 선택<select value={tournamentId} onChange={e=>setTournamentId(e.target.value)}><option value="">대회 선택</option>{tournaments.map(t=><option key={t.id} value={t.id}>{t.title} · {t.status}</option>)}</select></label>
          {selectedTournament && <p className="tiny">팀 평균 점수 차이 허용 범위: {Number(selectedTournament.max_team_score_spread).toFixed(2)}점 · 상태: {selectedTournament.status}</p>}
          <form className="adminform" onSubmit={createTeam}><label className="field">팀 이름<input value={teamName} onChange={e=>setTeamName(e.target.value)} placeholder="예: 백야 1팀" required maxLength={40}/></label><button className="btn primary" disabled={busy || !profile || !selectedTournament || selectedTournament.status!=='RECRUITING'}><Plus size={15}/> 5인 팀 신청</button></form>
          <div className="lol-team-list">{teamRows.map(team=><article className="lol-team-card" key={team.id}><div className="lol-team-heading"><div><strong>{team.name}</strong><small>{team.count}/5명 · 팀장 {team.captain_user_id===session.user.id?'나':team.captain_user_id.slice(0,8)}</small></div><span className={'status '+(team.status==='APPROVED'?'live':'')}>{team.status==='APPROVED'?'승인 완료':'승인 대기'}</span></div><div className="lol-team-actions">{team.status==='PENDING' && !myTeam && team.count<5 && <button className="btn ghost" disabled={busy} onClick={()=>joinTeam(team)}>팀 참가</button>}{isOperator && team.status==='PENDING' && <button className="btn primary" disabled={busy || team.count!==5} onClick={()=>approveTeam(team)}><ShieldCheck size={15}/> 승인</button>}</div></article>)}</div>
          {!teams.length && <div className="empty">아직 등록된 팀이 없어. 첫 팀을 신청해 줘.</div>}
        </section>
      </div>
      <section className="panel lol-rules"><div className="panelhead"><div><h3>팀 점수 산정 기준</h3><p className="tiny">현재 시즌 솔로 랭크 판수만 반영하며 일반·자유 랭크 등은 제외해.</p></div><span className="pill">운영 규정</span></div><div className="lol-tier-grid">{TIERS.map(t=><div key={t}><strong>{TIER_LABELS[t]}</strong><span>{BASE[t]}점</span></div>)}</div><p className="tiny">판수 패널티: 0–9판 +5 · 10–19판 +4 · 20–39판 +3 · 40–59판 +2 · 60–99판 +1 · 100판 이상 +0. 20판 미만 고티어 추가 패널티: 플래티넘·에메랄드 +1, 다이아 +2, 마스터 +3, 그랜드마스터 +4, 챌린저 +5.</p><p className="tiny">Riot API/RSO 연동 전까지 입력 정보는 자동 검증되지 않아. 운영자가 확인한 뒤 승인해야 해.</p></section>
    </>}
  </section>;
}
