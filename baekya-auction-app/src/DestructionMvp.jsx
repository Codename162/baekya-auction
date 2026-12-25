import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Award, Check, RefreshCw, Trophy } from 'lucide-react';
import './DestructionMvp.css';

export default function DestructionMvp({ supabase, session, event, teams = [], registrations = [] }) {
  const [results, setResults] = useState([]);
  const [myVote, setMyVote] = useState('');
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const candidates = useMemo(() => {
    const registrationMap = new Map(registrations.map(row => [row.user_id, row]));
    const members = new Map();
    teams.forEach(team => team.members.forEach(member => {
      const registration = registrationMap.get(member.member_user_id);
      if (!registration || registration.verification_status !== 'approved' || !['registered', 'checked_in'].includes(registration.attendance_status || 'registered')) return;
      if (!members.has(member.member_user_id)) {
        members.set(member.member_user_id, {
          userId: member.member_user_id,
          name: member.discord_username || member.riot_id || '백야 참가자',
          riotId: member.riot_id,
          tier: member.peak_tier || member.tier,
          teamName: team.name,
        });
      }
    }));
    return [...members.values()];
  }, [teams, registrations]);

  const load = useCallback(async () => {
    if (!event?.id || !session?.user?.id) return;
    const [resultRes, voteRes] = await Promise.all([
      supabase.rpc('get_lol_destruction_mvp_results', { p_event_id: event.id }),
      supabase.from('lol_destruction_mvp_votes')
        .select('nominee_user_id')
        .eq('event_id', event.id)
        .eq('voter_user_id', session.user.id)
        .maybeSingle(),
    ]);
    if (resultRes.error) setError('MVP 집계를 불러오지 못했습니다: ' + resultRes.error.message);
    else setResults(resultRes.data || []);
    if (voteRes.error) setError('내 투표 상태를 불러오지 못했습니다: ' + voteRes.error.message);
    else setMyVote(voteRes.data?.nominee_user_id || '');
  }, [supabase, event?.id, session?.user?.id]);

  useEffect(() => { load(); }, [load]);

  const vote = async nomineeUserId => {
    if (!candidates.some(candidate => candidate.userId === session?.user?.id)) {
      setError('참가 승인된 회원만 MVP 투표에 참여할 수 있습니다.');
      return;
    }
    if (nomineeUserId === session?.user?.id) {
      setError('본인에게는 투표할 수 없습니다.');
      return;
    }
    setBusyId(nomineeUserId); setError(''); setNotice('');
    const { error: voteError } = await supabase.rpc('vote_lol_destruction_mvp', {
      p_event_id: event.id,
      p_nominee_user_id: nomineeUserId,
    });
    if (voteError) {
      const message = String(voteError.message || '');
      setError(message.includes('mvp_vote_already_cast') ? '이미 MVP 투표를 완료했습니다.' :
        message.includes('mvp_voting_not_open') ? 'MVP 투표 기간이 아닙니다.' :
        message.includes('mvp_self_vote_not_allowed') ? '본인에게는 투표할 수 없습니다.' :
        'MVP 투표를 저장하지 못했습니다: ' + message);
    } else {
      setNotice('MVP 투표가 완료되었습니다. 투표는 한 번만 할 수 있습니다.');
      await load();
    }
    setBusyId('');
  };

  if (event?.status !== 'finished') return null;

  const voteCount = userId => Number(results.find(row => row.nominee_user_id === userId)?.vote_count || 0);
  const sorted = [...candidates].sort((a, b) => voteCount(b.userId) - voteCount(a.userId) || a.name.localeCompare(b.name, 'ko'));
  const canVote = candidates.some(candidate => candidate.userId === session?.user?.id);

  return <section className="destruction-create destruction-mvp">
    <div className="destruction-section-heading">
      <div><strong><Award size={17}/> 멸망전 MVP 투표</strong><p className="tiny">대회 종료 후 참가자 한 명에게 투표할 수 있습니다. 본인 투표는 불가능하며 투표는 1회만 가능합니다.</p></div>
      <button className="btn ghost" type="button" onClick={load}><RefreshCw size={14}/> 새로고침</button>
    </div>
    {error && <div className="alert">{error}</div>}
    {notice && <div className="success">{notice}</div>}
    {myVote && <p className="destruction-mvp-voted"><Check size={15}/> 투표 완료 · {candidates.find(candidate => candidate.userId === myVote)?.name || '선택한 참가자'}</p>}
    {!canVote && <p className="tiny">참가 승인된 회원만 MVP 투표에 참여할 수 있습니다.</p>}
    {sorted.length ? <div className="destruction-mvp-list">
      {sorted.map((candidate, index) => {
        const isMine = candidate.userId === session?.user?.id;
        const isSelected = myVote === candidate.userId;
        return <article className={'destruction-mvp-row' + (isSelected ? ' selected' : '')} key={candidate.userId}>
          <div className="destruction-mvp-rank">{index === 0 && voteCount(candidate.userId) > 0 ? <Trophy size={17}/> : index + 1}</div>
          <div className="grow"><strong>{candidate.name}</strong><small>{candidate.teamName} · {candidate.riotId || 'Riot ID 미등록'} · {candidate.tier || '티어 미확인'}</small></div>
          <span className="pill">{voteCount(candidate.userId)}표</span>
          {myVote
            ? isSelected ? <span className="destruction-mvp-selected">내 선택</span> : null
            : <button className="btn primary" type="button" disabled={!canVote || isMine || Boolean(busyId)} onClick={() => vote(candidate.userId)}>{isMine ? '본인' : busyId === candidate.userId ? '저장 중…' : 'MVP 투표'}</button>}
        </article>;
      })}
    </div> : <div className="empty">투표할 수 있는 참가자가 없습니다.</div>}
    <p className="tiny">투표 현황은 참가자 이름별 집계로 표시되며, 개별 투표자의 선택은 공개하지 않습니다.</p>
  </section>;
}
