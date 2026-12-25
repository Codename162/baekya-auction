import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarClock, Trophy, Activity, History, Bell, Medal, Save } from 'lucide-react';
import './DestructionExtras.css';
import DestructionScrims from './DestructionScrims.jsx';
import DestructionMvp from './DestructionMvp.jsx';

const TIER_SCORE = { IRON:1, BRONZE:2, SILVER:3, GOLD:4, PLATINUM:5, EMERALD:6, DIAMOND:7, MASTER:8, GRANDMASTER:9, CHALLENGER:10 };
const KOREAN_TIERS = { 아이언:'IRON', 브론즈:'BRONZE', 실버:'SILVER', 골드:'GOLD', 플래티넘:'PLATINUM', 에메랄드:'EMERALD', 다이아몬드:'DIAMOND', 마스터:'MASTER', 그랜드마스터:'GRANDMASTER', 챌린저:'CHALLENGER' };
const tierValue = value => {
  const text = String(value || '').toUpperCase();
  const key = Object.keys(TIER_SCORE).find(item => text.includes(item)) || Object.entries(KOREAN_TIERS).find(([label]) => text.includes(label))?.[1];
  return TIER_SCORE[key] || 0;
};
const localDateTime = value => {
  if (!value) return '';
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0,16);
};
const fmtDate = value => value ? new Date(value).toLocaleString('ko-KR', { month:'long', day:'numeric', weekday:'short', hour:'2-digit', minute:'2-digit' }) : '일정 미정';

export default function DestructionExtras({ supabase, session, profile, event, registrations = [] }) {
  const isAdmin = profile?.role === 'admin';
  const [parties, setParties] = useState([]);
  const [matches, setMatches] = useState([]);
  const [allEvents, setAllEvents] = useState([]);
  const [allMatches, setAllMatches] = useState([]);
  const [allTeams, setAllTeams] = useState([]);
  const [actions, setActions] = useState([]);
  const [history, setHistory] = useState([]);
  const [scheduleInputs, setScheduleInputs] = useState({});
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [clock, setClock] = useState(Date.now());

  const load = useCallback(async () => {
    if (!event?.id || !session?.user?.id) return;
    const [partyRes, matchRes, eventRes, allMatchRes, teamRes, actionRes, historyRes] = await Promise.all([
      supabase.rpc('get_lol_destruction_parties', { p_event_id:event.id }),
      supabase.from('lol_destruction_matches').select('*').eq('event_id',event.id).order('round_number').order('match_number'),
      supabase.from('lol_destruction_events').select('id,title,season_label,status,created_at').order('created_at',{ascending:false}),
      supabase.from('lol_destruction_matches').select('*').order('round_number'),
      supabase.from('lol_destruction_teams').select('id,event_id,name'),
      supabase.from('lol_destruction_disciplinary_actions').select('*').eq('event_id',event.id).order('created_at',{ascending:false}).limit(100),
      isAdmin ? supabase.from('lol_destruction_participant_history').select('*').order('created_at',{ascending:false}).limit(100) : Promise.resolve({data:[],error:null}),
    ]);
    if (partyRes.error) setError(partyRes.error.message); else setParties(partyRes.data || []);
    if (matchRes.error) setError(matchRes.error.message); else setMatches(matchRes.data || []);
    if (!eventRes.error) setAllEvents(eventRes.data || []);
    if (!allMatchRes.error) setAllMatches(allMatchRes.data || []);
    if (!teamRes.error) setAllTeams(teamRes.data || []);
    if (!actionRes.error) setActions(actionRes.data || []);
    if (!historyRes.error) setHistory(historyRes.data || []);
  }, [supabase,event?.id,session?.user?.id,isAdmin]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { const timer = window.setInterval(() => setClock(Date.now()), 30000); return () => window.clearInterval(timer); }, []);
  useEffect(() => {
    const handler = e => { if (String(e.detail?.table || '').startsWith('lol_destruction_')) load(); };
    window.addEventListener('baekya:data-changed',handler);
    return () => window.removeEventListener('baekya:data-changed',handler);
  },[load]);

  const groups = useMemo(() => {
    const map = new Map();
    parties.forEach(row => {
      if (!map.has(row.team_id)) map.set(row.team_id,{id:row.team_id,name:row.party_name,captain:row.captain_user_id,members:[]});
      if (row.membership_id && row.membership_status === 'approved') map.get(row.team_id).members.push(row);
    });
    return [...map.values()];
  },[parties]);
  const teamMap = useMemo(() => new Map(groups.map(g => [g.id,g])),[groups]);
  const matchRows = matches.map(m => ({...m,a:teamMap.get(m.team_a_id),b:teamMap.get(m.team_b_id)}));
  const scheduled = matchRows.filter(m => m.scheduled_at).sort((a,b) => new Date(a.scheduled_at)-new Date(b.scheduled_at));
  const upcoming = scheduled.filter(m => new Date(m.scheduled_at).getTime() >= clock);
  const soon = upcoming.filter(m => new Date(m.scheduled_at).getTime()-clock <= 30*60*1000);
  const stats = useMemo(() => {
    const rows = new Map();
    const ensure = member => {
      if (!rows.has(member.member_user_id)) rows.set(member.member_user_id,{id:member.member_user_id,name:member.discord_username || member.riot_id || '참가자',riot:member.riot_id,wins:0,losses:0,games:0,tier:member.tier});
      return rows.get(member.member_user_id);
    };
    matchRows.filter(m=>m.status==='finished' && m.a && m.b).forEach(m => {
      const aWon = m.winner_team_id === m.team_a_id;
      m.a.members.filter(member => ['registered','checked_in'].includes(member.attendance_status || 'registered')).forEach(member => { const r=ensure(member); r.games++; if(aWon) r.wins++; else r.losses++; });
      m.b.members.filter(member => ['registered','checked_in'].includes(member.attendance_status || 'registered')).forEach(member => { const r=ensure(member); r.games++; if(!aWon) r.wins++; else r.losses++; });
    });
    return [...rows.values()].sort((a,b)=>b.wins-a.wins || (b.wins/(b.games||1))-(a.wins/(a.games||1)));
  },[matchRows]);
  const teamPower = groups.map(group => {
    const members = group.members.filter(m => ['registered','checked_in'].includes(m.attendance_status || 'registered'));
    const tiers = members.map(m=>tierValue(m.tier)).filter(Boolean);
    return {...group,count:members.length,avgTier:tiers.length ? tiers.reduce((a,b)=>a+b,0)/tiers.length : 0,
      totalTier:tiers.reduce((a,b)=>a+b,0)};
  }).sort((a,b)=>b.totalTier-a.totalTier);
  const winners = useMemo(() => {
    const byEvent = new Map();
    allEvents.forEach(e => {
      const rows = allMatches.filter(m=>m.event_id===e.id && m.status==='finished');
      if (!rows.length) return;
      const finalRound = Math.max(...rows.map(m=>m.round_number));
      const final = rows.find(m=>m.round_number===finalRound);
      if (!final?.winner_team_id) return;
      byEvent.set(e.id,{event:e,teamId:final.winner_team_id,match:final});
    });
    return [...byEvent.values()];
  },[allEvents,allMatches]);
  const allTeamNames = useMemo(() => new Map(allTeams.map(team => [team.id,team.name])),[allTeams]);
  const saveSchedule = async match => {
    const value = scheduleInputs[match.id] ?? localDateTime(match.scheduled_at);
    if (!value) { setError('경기 예정 시간을 선택해 주세요.'); return; }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) { setError('올바른 날짜와 시간을 입력해 주세요.'); return; }
    setBusyId(match.id); setError(''); setNotice('');
    const {error: updateError} = await supabase.from('lol_destruction_matches')
      .update({scheduled_at:date.toISOString(),updated_at:new Date().toISOString()}).eq('id',match.id);
    if (updateError) setError(updateError.message);
    else { setNotice('경기 일정을 저장했습니다.'); await load(); }
    setBusyId('');
  };

  return <section className="destruction-extras">
    {error && <div className="alert">{error}</div>}
    {notice && <div className="success">{notice}</div>}
    <DestructionScrims
      supabase={supabase}
      session={session}
      profile={profile}
      event={event}
      teams={groups.filter(group => group.members.length === 5).map(group => ({ id: group.id, name: group.name }))}
    />
    <DestructionMvp supabase={supabase} session={session} event={event} teams={groups} registrations={registrations} />
    <div className="destruction-extra-grid">
      <section className="destruction-create">
        <div className="destruction-section-heading"><div><strong><CalendarClock size={17}/> 경기 일정 및 알림</strong><p className="tiny">경기 시간을 등록하면 참가자 화면에 일정과 임박 안내가 표시됩니다.</p></div><span className="pill">{scheduled.length}개 일정</span></div>
        {soon.length>0 && <div className="destruction-reminder"><Bell size={16}/> 30분 이내 시작 예정: {soon.map(m=>`R${m.round_number} 경기 ${m.match_number}`).join(', ')}</div>}
        {matchRows.length ? <div className="destruction-schedule-list">{matchRows.map(match=><article className="destruction-schedule-row" key={match.id}>
          <div className="grow"><strong>ROUND {match.round_number} · MATCH {match.match_number}</strong><span>{match.a?.name || '대기'} vs {match.b?.name || '대기'}</span><small>{fmtDate(match.scheduled_at)}</small></div>
          {isAdmin && match.team_a_id && match.team_b_id && match.status!=='finished' && <div className="destruction-schedule-edit"><input type="datetime-local" value={scheduleInputs[match.id] ?? localDateTime(match.scheduled_at)} onChange={e=>setScheduleInputs(v=>({...v,[match.id]:e.target.value}))}/><button className="btn ghost" type="button" disabled={busyId===match.id} onClick={()=>saveSchedule(match)}><Save size={14}/> 저장</button></div>}
        </article>)}</div> : <p className="empty">대진표가 생성되면 경기 일정을 등록할 수 있습니다.</p>}
        <p className="tiny">현재는 사이트 내 일정·임박 안내입니다. 디스코드 자동 발송은 별도 봇 또는 웹훅 연결이 필요합니다.</p>
      </section>
      <section className="destruction-create">
        <div className="destruction-section-heading"><div><strong><Activity size={17}/> 팀 전력 비교</strong><p className="tiny">현재 파티의 티어와 포지션별 백야 포인트 기준으로 비교합니다.</p></div></div>
        {teamPower.length ? <div className="destruction-power-list">{teamPower.map(team=><div className="destruction-power-row" key={team.id}><div className="grow"><strong>{team.name}</strong><small>{team.count}/5명 · 평균 티어 지수 {team.avgTier.toFixed(1)} </small></div><span className="pill">전력 {team.totalTier}</span></div>)}</div> : <p className="empty">파티 데이터가 없습니다.</p>}
      </section>
    </div>
    <section className="destruction-create">
      <div className="destruction-section-heading"><div><strong><Medal size={17}/> 참가자 시즌 통계</strong><p className="tiny">대진표에 등록된 파티의 완료 경기 결과를 기준으로 계산합니다.</p></div><span className="pill">{stats.length}명</span></div>
      {stats.length ? <div className="destruction-stats-table"><div className="destruction-stats-head"><span>참가자</span><span>티어</span><span>경기</span><span>승</span><span>패</span><span>승률</span></div>{stats.map((row,i)=><div className="destruction-stats-line" key={row.id}><strong>{i+1}. {row.name}</strong><span>{row.tier || '미확인'}</span><span>{row.games}</span><span>{row.wins}</span><span>{row.losses}</span><span>{row.games ? (row.wins/row.games*100).toFixed(1)+'%' : '—'}</span></div>)}</div> : <p className="empty">경기가 종료되면 개인 통계가 자동 집계됩니다.</p>}
    </section>
    <section className="destruction-create">
      <div className="destruction-section-heading"><div><strong><Trophy size={17}/> 백야 멸망전 명예의 전당</strong><p className="tiny">종료된 대회의 최종 라운드 승리팀을 우승팀으로 기록합니다.</p></div><span className="pill">{winners.length}개 대회</span></div>
      {winners.length ? <div className="destruction-hall-list">{winners.map(item=><article className="destruction-hall-row" key={item.event.id}><Trophy size={20}/><div className="grow"><strong>{allTeamNames.get(item.teamId) || '우승팀 기록'}</strong><small>{item.event.title} · {item.event.season_label || '시즌 미정'}</small></div><span>{new Date(item.match.updated_at || item.match.created_at).toLocaleDateString('ko-KR')}</span></article>)}</div> : <p className="empty">첫 대회 우승팀이 결정되면 이곳에 기록됩니다.</p>}
    </section>
    {isAdmin && <section className="destruction-create">
      <div className="destruction-section-heading"><div><strong><History size={17}/> 운영 변경 기록</strong><p className="tiny">참가자 징계 및 계정·티어 변경 기록을 모아 확인합니다.</p></div><span className="pill">{actions.length+history.length}건</span></div>
      {[...actions.map(x=>({...x,kind:'discipline'})),...history.map(x=>({...x,kind:'profile'}))].sort((a,b)=>new Date(b.created_at)-new Date(a.created_at)).slice(0,50).map(row=><div className="destruction-audit-row" key={row.kind+row.id}><strong>{row.kind==='discipline' ? ({no_show:'노쇼',withdrawal:'중도 포기',warning:'경고',cancellation:'참가 취소',check_in:'출석 확인'}[row.action_type] || row.action_type) : ({account_linked:'계정 연결',account_changed:'계정 변경',tier_changed:'티어 변경',stats_refreshed:'전적 갱신',status_changed:'상태 변경'}[row.change_type] || row.change_type)}</strong><span>{row.reason || row.after_data?.riot_id || row.after_data?.tier || '운영 기록'}</span><small>{new Date(row.created_at).toLocaleString('ko-KR')}</small></div>)}
      {!actions.length && !history.length && <p className="empty">아직 기록이 없습니다.</p>}
    </section>}
  </section>;
}
