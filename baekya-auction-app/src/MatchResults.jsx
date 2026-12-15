import React, { useEffect, useMemo, useState } from 'react';
import { CalendarDays, Save, Trophy } from 'lucide-react';
import './MatchResults.css';

const todayLocal = () => {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
};

export default function MatchResults({ supabase, room, members, displayName, canManage, onSaved }) {
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [playedAt, setPlayedAt] = useState(todayLocal);
  const [teamA, setTeamA] = useState('1');
  const [teamB, setTeamB] = useState(String(Math.min(2, room.team_count)));
  const [winner, setWinner] = useState('1');

  async function loadResults() {
    setLoading(true);
    setError('');
    const { data, error: loadError } = await supabase
      .from('community_match_round_results')
      .select('id,round_number,round_label,played_at,team_a_number,team_b_number,winner_team_number,created_at')
      .eq('match_room_id', room.id)
      .order('round_number', { ascending: true });
    if (loadError) setError('경기 기록을 불러오지 못했습니다: ' + loadError.message);
    else {
      const rows = data || [];
      setResults(rows);
      const nextRound = rows.reduce((max, row) => Math.max(max, row.round_number), 0) + 1;
      setWinner(teamA);
      if (nextRound > 1) {
        // Keep the next round number derived from saved records.
      }
    }
    setLoading(false);
  }

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      const { data, error: loadError } = await supabase
        .from('community_match_round_results')
        .select('id,round_number,round_label,played_at,team_a_number,team_b_number,winner_team_number,created_at')
        .eq('match_room_id', room.id)
        .order('round_number', { ascending: true });
      if (!active) return;
      if (loadError) setError('경기 기록을 불러오지 못했습니다: ' + loadError.message);
      else setResults(data || []);
      setLoading(false);
    })();
    return () => { active = false; };
  }, [supabase, room.id]);

  const nextRound = useMemo(
    () => results.reduce((max, row) => Math.max(max, row.round_number), 0) + 1,
    [results]
  );
  const standings = useMemo(() => {
    const rows = Array.from({ length: room.team_count }, (_, index) => ({
      team: index + 1, games: 0, wins: 0, losses: 0
    }));
    results.forEach(result => {
      [result.team_a_number, result.team_b_number].forEach(teamNumber => {
        const row = rows[teamNumber - 1];
        if (!row) return;
        row.games += 1;
        if (teamNumber === result.winner_team_number) row.wins += 1;
        else row.losses += 1;
      });
    });
    return rows.sort((a, b) =>
      (b.wins - a.wins) ||
      ((b.games ? b.wins / b.games : 0) - (a.games ? a.wins / a.games : 0)) ||
      (a.team - b.team)
    );
  }, [results, room.team_count]);

  async function saveResult(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const { data, error: saveError } = await supabase.rpc('record_community_match_round_result', {
        p_room_id: room.id,
        p_round_number: nextRound,
        p_round_label: nextRound + '회차',
        p_played_at: new Date(playedAt).toISOString(),
        p_team_a_number: Number(teamA),
        p_team_b_number: Number(teamB),
        p_winner_team_number: Number(winner)
      });
      if (saveError) throw saveError;
      setNotice(typeof data === 'string' ? data : '경기 결과를 저장했습니다.');
      await loadResults();
      await onSaved?.();
    } catch (e) {
      setError(e.message || '경기 결과를 저장하지 못했습니다.');
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <section className="match-result-panel"><p className="tiny">팀 전적을 불러오는 중입니다…</p></section>;

  return (
    <section className="match-result-panel">
      <div className="match-result-heading">
        <h4><Trophy size={16} /> 내전 경기 기록</h4>
        <span className="tiny">총 {results.length}경기 등록</span>
      </div>

      <div className="match-result-standings">
        <h5>팀별 누적 전적</h5>
        <div className="match-result-standings-grid">
          {standings.map(row => (
            <div className="match-result-standing" key={row.team}>
              <strong>{row.team}팀</strong>
              <span>{row.wins}승 {row.losses}패</span>
              <small>{row.games ? Math.round(row.wins / row.games * 100) : 0}% 승률 · {row.games}경기</small>
            </div>
          ))}
        </div>
      </div>

      {results.length > 0 && (
        <div className="match-result-history">
          <h5>경기 기록</h5>
          {results.map(row => (
            <div className="match-result-history-row" key={row.id}>
              <strong>{row.round_label}</strong>
              <span>{row.team_a_number}팀 vs {row.team_b_number}팀</span>
              <span className="match-result-winner">{row.winner_team_number}팀 승리</span>
              <small><CalendarDays size={12} /> {new Date(row.played_at).toLocaleString('ko-KR')}</small>
            </div>
          ))}
        </div>
      )}

      {canManage && room.status === 'started' && (
        <form onSubmit={saveResult} className="match-result-form">
          <h5>새 경기 결과 등록 · {nextRound}회차</h5>
          <label className="field">경기 날짜 및 시간
            <input type="datetime-local" value={playedAt} onChange={event => setPlayedAt(event.target.value)} required />
          </label>
          <div className="match-result-entry-grid">
            <label className="field">대결 팀 A
              <select value={teamA} onChange={event => {
                const value = event.target.value;
                setTeamA(value);
                if (value === teamB) setTeamB(String(value === '1' ? 2 : 1));
                if (winner === teamB && value === teamB) setWinner(value);
              }}>
                {Array.from({ length: room.team_count }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}팀</option>)}
              </select>
            </label>
            <label className="field">대결 팀 B
              <select value={teamB} onChange={event => {
                const value = event.target.value;
                setTeamB(value);
                if (value === teamA) setTeamA(String(value === '1' ? 2 : 1));
                if (winner !== teamA && winner !== value) setWinner(teamA);
              }}>
                {Array.from({ length: room.team_count }, (_, index) => <option key={index + 1} value={index + 1} disabled={String(index + 1) === teamA}>{index + 1}팀</option>)}
              </select>
            </label>
            <label className="field">승리 팀
              <select value={winner} onChange={event => setWinner(event.target.value)}>
                <option value={teamA}>{teamA}팀</option>
                <option value={teamB}>{teamB}팀</option>
              </select>
            </label>
          </div>
          {error && <p className="match-result-error">{error}</p>}
          {notice && <p className="tiny" role="status">{notice}</p>}
          <button className="btn primary" type="submit" disabled={saving}>
            <Save size={15} /> {saving ? '저장 중…' : '경기 결과 저장'}
          </button>
        </form>
      )}
      {error && !canManage && <p className="match-result-error">{error}</p>}
    </section>
  );
}
