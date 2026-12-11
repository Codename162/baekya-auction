import React, { useEffect, useState } from 'react';
import { Award, Save, Trophy } from 'lucide-react';
import './MatchResults.css';

const emptyStats = () => ({ kills: 0, deaths: 0, assists: 0, damage: 0, vision_score: 0 });

export default function MatchResults({ supabase, room, members, displayName, canManage, onSaved }) {
  const [winner,setWinner] = useState('1');
  const [stats,setStats] = useState({});
  const [result,setResult] = useState(null);
  const [performances,setPerformances] = useState([]);
  const [loading,setLoading] = useState(true);
  const [saving,setSaving] = useState(false);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');

  useEffect(()=>{
    let active=true;
    async function loadResult(){
      setLoading(true);setError('');
      const {data,error:resultError}=await supabase.from('community_match_results')
        .select('id,winner_team_number,created_at').eq('match_room_id',room.id).maybeSingle();
      if(!active)return;
      if(resultError){setError('경기 결과를 불러오지 못했습니다: '+resultError.message);setLoading(false);return;}
      setResult(data || null);
      if(data){
        const {data:rows,error:rowsError}=await supabase.from('community_match_performances')
          .select('*').eq('result_id',data.id);
        if(!active)return;
        if(rowsError)setError('선수별 기록을 불러오지 못했습니다: '+rowsError.message);
        else setPerformances(rows || []);
      }
      setLoading(false);
    }
    loadResult();
    return ()=>{active=false;};
  },[supabase,room.id,room.status]);

  const updateStat=(userId,key,value)=>setStats(current=>({
    ...current,[userId]:{...emptyStats(),...(current[userId]||{}),[key]:Math.max(0,Math.min(key==='damage'?999999:999,Number(value)||0))}
  }));

  async function saveResult(event){
    event.preventDefault();
    setSaving(true);setError('');setNotice('');
    try{
      const payload=members.map(member=>({user_id:member.user_id,...emptyStats(),...(stats[member.user_id]||{})}));
      const {data,error:saveError}=await supabase.rpc('record_community_match_result',{
        p_room_id:room.id,p_winner_team_number:Number(winner),p_performances:payload
      });
      if(saveError)throw saveError;
      setNotice(typeof data==='string'?data:'경기 결과를 저장했습니다.');
      await onSaved?.();
      const {data:next}=await supabase.from('community_match_results')
        .select('id,winner_team_number,created_at').eq('match_room_id',room.id).maybeSingle();
      if(next){
        setResult(next);
        const {data:rows}=await supabase.from('community_match_performances').select('*').eq('result_id',next.id);
        setPerformances(rows || []);
      }
    }catch(e){setError(e.message || '경기 결과를 저장하지 못했습니다.');}
    finally{setSaving(false);}
  }

  if(loading)return <section className="match-result-panel"><p className="tiny">경기 결과를 확인하는 중입니다…</p></section>;
  if(room.status==='finished' && result){
    const winnerPlayers=members.filter(member=>member.team_number===result.winner_team_number);
    return <section className="match-result-panel">
      <div className="match-result-heading"><h4><Trophy size={16}/> 경기 결과</h4><span className="match-result-winner">{result.winner_team_number}팀 승리</span></div>
      <p className="tiny">{new Date(result.created_at).toLocaleString('ko-KR')} · 내전 등급 자동 반영 완료</p>
      <div className="match-result-performances">
        {performances.map(row=>{
          const member=members.find(item=>item.user_id===row.user_id);
          return <div className="match-result-row" key={row.user_id}>
            <strong>{displayName(row.user_id)} <small>{row.team_number}팀</small></strong>
            <span>{row.kills}/{row.deaths}/{row.assists}</span>
            <span>딜 {Number(row.damage).toLocaleString('ko-KR')}</span>
            <span>시야 {row.vision_score}</span>
          </div>;
        })}
      </div>
      {winnerPlayers.length===0 && <p className="tiny">승리 팀 정보가 없습니다.</p>}
    </section>;
  }
  if(room.status!=='started' || !canManage)return null;

  return <section className="match-result-panel">
    <div className="match-result-heading"><h4><Award size={16}/> 경기 결과 및 성적 등록</h4><span className="tiny">내전 성적을 개인 등급에 반영합니다.</span></div>
    <form onSubmit={saveResult} className="match-result-form">
      <label className="field">승리 팀<select value={winner} onChange={event=>setWinner(event.target.value)}>{Array.from({length:room.team_count},(_,index)=><option key={index+1} value={index+1}>{index+1}팀</option>)}</select></label>
      <div className="match-result-player-list">
        {members.map(member=>{
          const current={...emptyStats(),...(stats[member.user_id]||{})};
          return <details className="match-result-player" key={member.user_id}>
            <summary><strong>{displayName(member.user_id)}</strong><span>{member.team_number}팀 · {member.assigned_position || member.primary_position || '포지션 미지정'}</span></summary>
            <div className="match-result-stat-grid">
              {[
                ['kills','킬',999],['deaths','데스',999],['assists','어시스트',999],
                ['damage','챔피언 피해량',999999],['vision_score','시야 점수',999]
              ].map(([key,label,max])=><label className="field" key={key}>{label}<input type="number" min="0" max={max} value={current[key]} onChange={event=>updateStat(member.user_id,key,event.target.value)}/></label>)}
            </div>
          </details>;
        })}
      </div>
      {error && <p className="match-result-error">{error}</p>}
      {notice && <p className="tiny" role="status">{notice}</p>}
      <button className="btn primary" type="submit" disabled={saving}><Save size={15}/>{saving?'저장 중…':'경기 결과 저장 및 등급 반영'}</button>
    </form>
  </section>;
}
