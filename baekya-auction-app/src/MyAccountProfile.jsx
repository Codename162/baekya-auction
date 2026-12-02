import React, { useEffect, useState } from 'react';
import { Save, UserRound } from 'lucide-react';

const GAMES = ['리그 오브 레전드','발로란트','오버워치 2','에이펙스 레전드','배틀그라운드','이터널 리턴','팰월드','로블록스','스팀 게임','기타'];
const blank = game => ({ game, position:'', tier:'', favorites:'', notes:'' });

export default function MyAccountProfile({ supabase, session }) {
  const [profile,setProfile] = useState(null);
  const [games,setGames] = useState([]);
  const [loading,setLoading] = useState(true);
  const [saving,setSaving] = useState(false);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!supabase || !session?.user?.id) { setLoading(false); return; }
      const { data, error: e } = await supabase.from('profiles')
        .select('id,discord_username,avatar_url,game_profiles')
        .eq('id',session.user.id).maybeSingle();
      if (cancelled) return;
      if (e) setError('내 프로필을 불러오지 못했습니다: '+e.message);
      else {
        setProfile(data);
        setGames((data?.game_profiles || []).map(g=>({...blank(g.game || '기타'),...g,favorites:Array.isArray(g.favorites)?g.favorites.join(', '):(g.favorites||'')})));
      }
      setLoading(false);
    }
    load();
    return () => { cancelled=true; };
  },[supabase,session?.user?.id]);

  function patch(index,key,value) {
    setGames(old=>old.map((g,i)=>i===index?{...g,[key]:value}:g));
  }
  async function save() {
    if (!session?.user?.id) return;
    const game_profiles = games.map(g=>({
      game:String(g.game||'기타').trim().slice(0,60),
      position:String(g.position||'').trim().slice(0,80),
      tier:String(g.tier||'').trim().slice(0,80),
      favorites:[...new Set(String(g.favorites||'').split(',').map(v=>v.trim()).filter(Boolean))].slice(0,20),
      notes:String(g.notes||'').trim().slice(0,240)
    }));
    setSaving(true);setError('');setNotice('');
    const {data,error:e}=await supabase.from('profiles').update({game_profiles}).eq('id',session.user.id).select('game_profiles').single();
    if(e)setError('프로필 저장에 실패했습니다: '+e.message);
    else {setProfile(old=>({...old,game_profiles:data.game_profiles}));setNotice('내 선수 프로필이 계정에 저장되었습니다. 모든 대회 신청에서 사용할 수 있습니다.');}
    setSaving(false);
  }

  if (!session?.user?.id) return null;
  return <section className="panel account-player-profile">
    <div className="panelhead"><div><h3><UserRound size={18}/> 내 선수 기본 프로필</h3><p className="tiny">한 번 저장하면 새 대회에 참가 신청할 때마다 자동으로 불러옵니다.</p></div><span className="pill">{profile?.discord_username || 'Discord 계정'}</span></div>
    {loading ? <p className="muted">프로필 불러오는 중…</p> : <>
      {games.map((g,i)=><div className="profile-game-editor" key={i}>
        <div className="profile-game-editor-top"><strong>게임 프로필 {i+1}</strong><button type="button" className="btn danger" onClick={()=>setGames(old=>old.filter((_,n)=>n!==i))}>삭제</button></div>
        <label className="field">게임<select value={g.game} onChange={e=>patch(i,'game',e.target.value)}>{[...new Set([...GAMES,g.game])].map(v=><option key={v}>{v}</option>)}</select></label>
        <label className="field">주 포지션 / 역할<input value={g.position||''} maxLength={80} onChange={e=>patch(i,'position',e.target.value)} placeholder="예: 미드 / 타격대 / 지원"/></label>
        <label className="field">티어 / 랭크<input value={g.tier||''} maxLength={80} onChange={e=>patch(i,'tier',e.target.value)} placeholder="예: 다이아몬드 2 / 초월자"/></label>
        <label className="field">선호 캐릭터 / 요원 / 무기<input value={g.favorites||''} maxLength={500} onChange={e=>patch(i,'favorites',e.target.value)} placeholder="쉼표로 구분"/></label>
        <label className="field">추가 소개<textarea value={g.notes||''} maxLength={240} rows={2} onChange={e=>patch(i,'notes',e.target.value)} placeholder="플레이 스타일, 강점 등"/></label>
      </div>)}
      <div className="buttonrow"><button type="button" className="btn ghost" onClick={()=>setGames(old=>[...old,blank('리그 오브 레전드')])}>+ 게임 추가</button><button type="button" className="btn primary" disabled={saving} onClick={save}><Save size={15}/>{saving?'저장 중…':'내 프로필 저장'}</button></div>
      {error&&<div className="alert">{error}</div>}{notice&&<div className="success">{notice}</div>}
    </>}
  </section>;
}
