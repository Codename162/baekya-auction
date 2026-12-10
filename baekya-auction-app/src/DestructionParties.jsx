import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Users, UserPlus, Crown, LogOut, UserX, CheckCircle2, XCircle, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';

const STATUS = { recruiting: '모집 중', submitted: '승인 대기', approved: '승인 완료', rejected: '보완 요청' };
const explainError = value => {
  const text = String(value?.message || value || '');
  const key = text.match(/(?:ERROR: )?([a-z_]+)(?:\s|$)/i)?.[1] || '';
  const messages = {
    registration_required: '먼저 해당 대회 참가 신청을 해주세요.',
    already_in_party: '이미 다른 파티에 참여 중입니다.',
    party_full: '파티 정원이 가득 찼습니다.',
    party_not_recruiting: '현재 모집 중인 파티가 아닙니다.',
    party_locked: '운영진 승인 요청 이후에는 파티를 변경할 수 없습니다.',
    party_requires_five_members: '파티원 5명을 모두 모집해야 승인 요청할 수 있습니다.',
    all_members_must_be_approved: '파티원 5명 모두 참가 승인을 받아야 파티 승인 요청을 할 수 있습니다.',
    captain_must_transfer_or_disband: '파티장은 먼저 파티장을 넘기거나 파티를 해산해야 합니다.',
    forbidden: '권한이 없습니다.',
    party_not_submitted: '운영진 승인 대기 상태인 파티만 심사할 수 있습니다.',
  };
  return messages[key] || text || '요청을 처리하지 못했습니다.';
};

export default function DestructionParties({ supabase, event, registrations, session, isAdmin, onRefresh }) {
  const [parties, setParties] = useState([]);
  const [members, setMembers] = useState([]);
  const [profiles, setProfiles] = useState({});
  const [partyName, setPartyName] = useState('');
  const [reviewNotes, setReviewNotes] = useState({});
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    if (!event?.id) { setParties([]); setMembers([]); return; }
    const [partyResult, memberResult] = await Promise.all([
      supabase.from('lol_destruction_parties').select('*').eq('event_id', event.id).order('created_at', { ascending: false }),
      supabase.from('lol_destruction_party_members').select('*').eq('event_id', event.id).order('created_at', { ascending: true }),
    ]);
    if (partyResult.error) setError(partyResult.error.message);
    if (memberResult.error) setError(memberResult.error.message);
    const nextParties = partyResult.data || [];
    const nextMembers = memberResult.data || [];
    setParties(nextParties);
    setMembers(nextMembers);
    const ids = [...new Set([...nextMembers.map(m => m.user_id), ...nextParties.map(p => p.captain_user_id)].filter(Boolean))];
    if (ids.length) {
      const profileResult = await supabase.from('profiles').select('id,discord_username,avatar_url').in('id', ids);
      if (profileResult.error) setError(profileResult.error.message);
      setProfiles(Object.fromEntries((profileResult.data || []).map(p => [p.id, p])));
    } else setProfiles({});
  }, [supabase, event?.id]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const handler = e => {
      if (String(e.detail?.table || '').startsWith('lol_destruction_')) load();
    };
    window.addEventListener('baekya:data-changed', handler);
    return () => window.removeEventListener('baekya:data-changed', handler);
  }, [load]);

  const mineRegistration = registrations.find(r => r.user_id === session?.user?.id);
  const myPartyMember = members.find(m => m.user_id === session?.user?.id);
  const myParty = parties.find(p => p.id === myPartyMember?.party_id);
  const registrationById = useMemo(() => Object.fromEntries(registrations.map(r => [r.id, r])), [registrations]);
  const memberGroups = useMemo(() => members.reduce((acc, m) => {
    (acc[m.party_id] ||= []).push(m);
    return acc;
  }, {}), [members]);

  const call = async (key, rpc, args, success) => {
    setBusy(key); setError(''); setNotice('');
    const { data, error: callError } = await supabase.rpc(rpc, args);
    if (callError) setError(explainError(callError));
    else {
      setNotice(success);
      await load();
      onRefresh?.();
      window.dispatchEvent(new CustomEvent('baekya:data-changed', { detail: { table: 'lol_destruction_parties' } }));
    }
    setBusy('');
    return !callError;
  };

  const createParty = async e => {
    e.preventDefault();
    if (!partyName.trim()) return;
    const ok = await call('create', 'create_lol_destruction_party', { p_event_id: event.id, p_name: partyName.trim() }, '파티를 만들었어. 이제 백야 회원을 모집하면 돼.');
    if (ok) setPartyName('');
  };

  const partyMembers = party => memberGroups[party.id] || [];
  const isCaptain = party => party.captain_user_id === session?.user?.id;
  const allApproved = party => partyMembers(party).length === 5 && partyMembers(party).every(m => registrationById[m.registration_id]?.verification_status === 'approved');

  return <section className="destruction-parties">
    <div className="panelhead">
      <div><h4><Users size={17}/> 백야 회원 파티 모집</h4><p className="tiny">회원들이 직접 파티를 만들고 5명을 모집할 수 있어. 한 사람은 대회당 한 파티에만 참여할 수 있어.</p></div>
      <button className="btn ghost" type="button" onClick={load} disabled={Boolean(busy)}><RefreshCw size={14}/> 새로고침</button>
    </div>
    {error && <div className="alert">{error}</div>}
    {notice && <div className="success">{notice}</div>}

    {!mineRegistration && <div className="empty">파티에 참여하려면 먼저 이 대회에 참가 신청을 해줘.</div>}
    {mineRegistration && !myParty && event.status === 'recruiting' && <form className="destruction-party-create" onSubmit={createParty}>
      <label className="field">새 파티 이름<input value={partyName} onChange={e => setPartyName(e.target.value)} maxLength={60} minLength={2} placeholder="예: 백야 달빛 원정대" required /></label>
      <button className="btn primary" disabled={Boolean(busy) || !partyName.trim()}><UserPlus size={15}/> 파티 만들기</button>
      <p className="tiny">참가 신청이 확인 대기 중이어도 파티 생성·가입은 가능해. 단, 파티원 5명 전원이 참가 승인되어야 운영진에게 최종 승인 요청을 할 수 있어.</p>
    </form>}

    {myParty && <article className="destruction-my-party">
      <div className="panelhead"><div><strong>내 파티 · {myParty.name}</strong><span className={'event-status ' + myParty.status}>{STATUS[myParty.status]}</span></div><span className="pill">{partyMembers(myParty).length}/5명</span></div>
      <div className="destruction-party-roster">
        {partyMembers(myParty).map(member => {
          const profile = profiles[member.user_id];
          const reg = registrationById[member.registration_id];
          return <div className="destruction-party-member" key={member.id}>
            <span className="destruction-party-avatar">{profile?.avatar_url ? <img src={profile.avatar_url} alt="" /> : <Users size={15}/>}</span>
            <div className="grow"><strong>{profile?.discord_username || '백야 회원'} {member.user_id === myParty.captain_user_id && <Crown size={13}/>}</strong><small>{reg?.riot_id || 'Riot 계정 정보'} · {reg?.tier || '티어 확인 중'} · {reg ? (reg.verification_status === 'approved' ? '참가 승인' : reg.verification_status === 'pending' ? '참가 확인 대기' : '참가 반려') : '신청 정보 없음'}</small></div>
            {isCaptain(myParty) && member.user_id !== session?.user?.id && ['recruiting','rejected'].includes(myParty.status) && <div className="destruction-party-member-actions">
              <button className="btn ghost" type="button" title="파티장 위임" disabled={Boolean(busy)} onClick={() => call('transfer','transfer_lol_destruction_party_leader',{p_party_id:myParty.id,p_new_captain_user_id:member.user_id},'파티장을 위임했어.')}><Crown size={13}/></button>
              <button className="btn danger" type="button" title="파티원 내보내기" disabled={Boolean(busy)} onClick={() => call('kick','kick_lol_destruction_party_member',{p_party_id:myParty.id,p_user_id:member.user_id},'파티원을 내보냈어.')}><UserX size={13}/></button>
            </div>}
          </div>;
        })}
      </div>
      {myParty.review_note && <p className="tiny">운영진 안내: {myParty.review_note}</p>}
      {myParty.status === 'recruiting' || myParty.status === 'rejected' ? <div className="destruction-party-actions">
        {isCaptain(myParty) && <button className="btn primary" type="button" disabled={Boolean(busy) || partyMembers(myParty).length !== 5 || !allApproved(myParty)} onClick={() => call('submit','submit_lol_destruction_party',{p_party_id:myParty.id},'파티를 운영진에게 승인 요청했어.')}>
          <ShieldCheck size={14}/> 운영진 승인 요청
        </button>}
        {isCaptain(myParty)
          ? <button className="btn danger" type="button" disabled={Boolean(busy)} onClick={() => window.confirm('파티를 해산할까?') && call('dissolve','dissolve_lol_destruction_party',{p_party_id:myParty.id},'파티를 해산했어.')}><Trash2 size={14}/> 파티 해산</button>
          : <button className="btn danger" type="button" disabled={Boolean(busy)} onClick={() => call('leave','leave_lol_destruction_party',{p_party_id:myParty.id},'파티에서 나왔어.')}><LogOut size={14}/> 파티 탈퇴</button>}
      </div> : <p className="tiny">{myParty.status === 'submitted' ? '운영진의 최종 승인을 기다리고 있어.' : '운영진 승인으로 팀이 확정됐어.'}</p>}
      {myParty.status !== 'submitted' && myParty.status !== 'approved' && <p className="tiny">파티 승인 요청 조건: 5명 구성 + 파티원 전원 참가 승인 완료</p>}
    </article>}

    <div className="destruction-party-list">
      <div className="panelhead"><h4>모집 중인 파티</h4><span className="pill">{parties.filter(p => p.status === 'recruiting').length}개</span></div>
      {parties.filter(p => p.status === 'recruiting' && p.id !== myParty?.id).length ? parties.filter(p => p.status === 'recruiting' && p.id !== myParty?.id).map(party => {
        const roster = partyMembers(party);
        return <article className="destruction-party-card" key={party.id}>
          <div className="panelhead"><div><strong>{party.name}</strong><small>파티장 · {profiles[party.captain_user_id]?.discord_username || '백야 회원'}</small></div><span className="pill">{roster.length}/5명</span></div>
          <div className="destruction-party-roster">
            {roster.map(member => <div className="destruction-party-member compact" key={member.id}><span className="destruction-party-avatar">{profiles[member.user_id]?.avatar_url ? <img src={profiles[member.user_id].avatar_url} alt="" /> : <Users size={14}/>}</span><div className="grow"><strong>{profiles[member.user_id]?.discord_username || '백야 회원'}</strong><small>{registrationById[member.registration_id]?.riot_id || '참가 정보'}</small></div></div>)}
          </div>
          {mineRegistration && !myParty && <button className="btn primary" type="button" disabled={Boolean(busy) || roster.length >= 5} onClick={() => call('join','join_lol_destruction_party',{p_party_id:party.id},'파티에 가입했어.')}>파티 가입하기</button>}
        </article>;
      }) : <div className="empty">현재 모집 중인 파티가 없어. 직접 파티를 만들어 시작할 수 있어.</div>}
    </div>

    {isAdmin && <div className="destruction-party-review">
      <div className="panelhead"><h4>파티 승인 관리</h4><span className="pill">{parties.filter(p => p.status === 'submitted').length}개 대기</span></div>
      {parties.filter(p => p.status === 'submitted').length ? parties.filter(p => p.status === 'submitted').map(party => <article className="destruction-party-card" key={party.id}>
        <div className="panelhead"><strong>{party.name}</strong><span className="pill">{partyMembers(party).length}/5명</span></div>
        <div className="destruction-party-roster">{partyMembers(party).map(member => <div className="destruction-party-member compact" key={member.id}><div className="grow"><strong>{profiles[member.user_id]?.discord_username || '백야 회원'}</strong><small>{registrationById[member.registration_id]?.riot_id} · {registrationById[member.registration_id]?.tier}</small></div></div>)}</div>
        <label className="field">검토 메모<input value={reviewNotes[party.id] || ''} onChange={e => setReviewNotes(prev => ({...prev,[party.id]:e.target.value}))} placeholder="반려 사유 또는 운영진 안내"/></label>
        <div className="destruction-party-actions">
          <button className="btn primary" type="button" disabled={Boolean(busy) || partyMembers(party).length !== 5} onClick={() => call('approve','review_lol_destruction_party',{p_party_id:party.id,p_approve:true,p_note:reviewNotes[party.id] || ''},'파티를 승인하고 공식 팀으로 등록했어.')}><CheckCircle2 size={14}/> 파티 승인</button>
          <button className="btn danger" type="button" disabled={Boolean(busy)} onClick={() => call('reject','review_lol_destruction_party',{p_party_id:party.id,p_approve:false,p_note:reviewNotes[party.id] || ''},'파티를 보완 요청 상태로 변경했어.')}><XCircle size={14}/> 보완 요청</button>
        </div>
      </article>) : <div className="empty">승인 대기 중인 파티가 없어.</div>}
    </div>}
  </section>;
}
