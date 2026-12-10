import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Trophy, Swords, RefreshCw, Shuffle, Medal, CheckCircle2 } from 'lucide-react';

const roundName = (round, total) => round === total ? '결승' : round === total - 1 ? '준결승' : round === total - 2 ? '8강' : `${round}라운드`;

export default function DestructionTournament({ supabase, event, isAdmin }) {
  const [teams, setTeams] = useState([]);
  const [members, setMembers] = useState([]);
  const [profiles, setProfiles] = useState({});
  const [matches, setMatches] = useState([]);
  const [scores, setScores] = useState({});
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    if (!event?.id) return;
    const [teamResult, memberResult, matchResult] = await Promise.all([
      supabase.from('lol_destruction_teams').select('*').eq('event_id',event.id).order('created_at'),
      supabase.from('lol_destruction_team_members').select('*'),
      supabase.from('lol_destruction_matches').select('*').eq('event_id',event.id).order('round_number').order('match_number'),
    ]);
    if (teamResult.error) setError(teamResult.error.message);
    if (memberResult.error) setError(memberResult.error.message);
    if (matchResult.error) setError(matchResult.error.message);
    const nextTeams=teamResult.data||[];
    const nextMembers=(memberResult.data||[]).filter(m=>nextTeams.some(t=>t.id===m.team_id));
    const nextMatches=matchResult.data||[];
    setTeams(nextTeams); setMembers(nextMembers); setMatches(nextMatches);
    const ids=[...new Set(nextMembers.map(m=>m.user_id).filter(Boolean))];
    if(ids.length){
      const p=await supabase.from('profiles').select('id,discord_username,avatar_url').in('id',ids);
      if(p.error) setError(p.error.message);
      setProfiles(Object.fromEntries((p.data||[]).map(x=>[x.id,x])));
    } else setProfiles({});
    setScores(prev=>Object.fromEntries(nextMatches.map(m=>[m.id,prev[m.id]||{a:String(m.score_a||0),b:String(m.score_b||0)}])));
  },[supabase,event?.id]);

  useEffect(()=>{load();},[load]);
  useEffect(()=>{
    const handler=e=>{if(String(e.detail?.table||'').startsWith('lol_destruction_')) load();};
    window.addEventListener('baekya:data-changed',handler);
    return()=>window.removeEventListener('baekya:data-changed',handler);
  },[load]);

  const teamById=useMemo(()=>Object.fromEntries(teams.map(t=>[t.id,t])),[teams]);
  const memberGroups=useMemo(()=>members.reduce((a,m)=>{(a[m.team_id]||=[]).push(m);return a;},{}),[members]);
  const rounds=useMemo(()=>[...new Set(matches.map(m=>m.round_number))].sort((a,b)=>a-b),[matches]);
  const finalMatch=matches.find(m=>m.status==='finished' && m.team_a_id && m.team_b_id && m.round_number===Math.max(0,...rounds));
  const champion=finalMatch?.winner_team_id?teamById[finalMatch.winner_team_id]:null;

  const generate=async()=>{
    setBusy('generate');setError('');setNotice('');
    const {data,error:e}=await supabase.rpc('generate_lol_destruction_bracket',{p_event_id:event.id});
    if(e) setError(e.message.includes('bracket_already_exists')?'이미 대진표가 생성되어 있어. 기존 대진 기록을 보존했어.':e.message.includes('at_least_two')?'공식 승인된 팀이 최소 2개 필요해.':e.message);
    else {setNotice(`무작위 대진표 생성 완료 · ${data}개 1라운드 경기`);await load();}
    setBusy('');
  };
  const saveResult=async match=>{
    const value=scores[match.id]||{a:'0',b:'0'};
    const a=Number(value.a),b=Number(value.b);
    if(!Number.isInteger(a)||!Number.isInteger(b)||a<0||b<0||a===b){setError('점수는 0 이상의 정수이며 동점일 수 없어.');return;}
    setBusy(match.id);setError('');setNotice('');
    const {error:e}=await supabase.rpc('record_lol_destruction_match_result',{p_match_id:match.id,p_score_a:a,p_score_b:b});
    if(e)setError(e.message.includes('match_already_finished')?'이미 결과가 확정된 경기야.':e.message);
    else {setNotice('경기 결과를 저장하고 다음 라운드를 갱신했어.');await load();}
    setBusy('');
  };

  return <section className="destruction-tournament">
    <div className="panelhead"><div><h4><Trophy size={17}/> 대진표 · 경기 결과</h4><p className="tiny">운영진 승인으로 확정된 파티가 대회 팀으로 등록돼. 무작위 단판 토너먼트로 진행해.</p></div><button className="btn ghost" type="button" onClick={load}><RefreshCw size={14}/> 새로고침</button></div>
    {error&&<div className="alert">{error}</div>}{notice&&<div className="success">{notice}</div>}
    {isAdmin&&matches.length===0&&<button className="btn primary" type="button" disabled={Boolean(busy)||teams.length<2} onClick={generate}><Shuffle size={15}/>{busy==='generate'?'대진 생성 중…':'승인된 팀으로 대진표 생성'}</button>}
    {teams.length>0&&<div className="destruction-tournament-teams"><strong>공식 참가 팀 · {teams.length}팀</strong><div className="destruction-team-grid">{teams.map(team=><article className="destruction-team-card" key={team.id}><strong>{team.name}</strong><small>{memberGroups[team.id]?.length||0}/5명</small>{(memberGroups[team.id]||[]).map(member=><span key={member.id}>{profiles[member.user_id]?.discord_username||'백야 회원'}</span>)}</article>)}</div></div>}
    {champion&&<div className="destruction-champion"><Medal size={22}/><div><small>최종 우승</small><strong>{champion.name}</strong></div><CheckCircle2 size={18}/></div>}
    {matches.length>0?<div className="destruction-bracket">{rounds.map(round=><section className="destruction-round" key={round}><h5>{roundName(round,Math.max(...rounds))}</h5>{matches.filter(m=>m.round_number===round).map(match=>{
      const a=teamById[match.team_a_id],b=teamById[match.team_b_id],winner=teamById[match.winner_team_id],editable=isAdmin&&match.status!=='finished'&&a&&b;
      return <article className="destruction-match-card" key={match.id}><div className="destruction-match-title"><span>{round}라운드 · {match.match_number}경기</span><span className={'event-status '+match.status}>{match.status==='finished'?'경기 종료':match.status==='live'?'진행 중':'예정'}</span></div><div className={'destruction-match-team '+(winner?.id===a?.id?'winner':'')}><strong>{a?.name||'대기'}</strong>{match.status==='finished'&&<b>{match.score_a}</b>}</div>{b?<div className={'destruction-match-team '+(winner?.id===b?.id?'winner':'')}><strong>{b.name}</strong>{match.status==='finished'&&<b>{match.score_b}</b>}</div>:<div className="destruction-match-bye">부전승</div>}{editable&&<div className="destruction-score-editor"><label>홈<input type="number" min="0" step="1" value={scores[match.id]?.a??'0'} onChange={e=>setScores(prev=>({...prev,[match.id]:{...(prev[match.id]||{}),a:e.target.value}}))}/></label><label>원정<input type="number" min="0" step="1" value={scores[match.id]?.b??'0'} onChange={e=>setScores(prev=>({...prev,[match.id]:{...(prev[match.id]||{}),b:e.target.value}}))}/></label><button className="btn primary" type="button" disabled={busy===match.id} onClick={()=>saveResult(match)}>{busy===match.id?'저장 중…':'결과 확정'}</button></div>}</article>;
    })}</section>)}</div>:<div className="empty">아직 대진표가 없어. 파티가 운영진 승인을 받아 공식 팀으로 등록되면 대진표를 생성할 수 있어.</div>}
  </section>;
}
