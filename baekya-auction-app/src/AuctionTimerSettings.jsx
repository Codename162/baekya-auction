import React, { useEffect, useState } from 'react';

export default function AuctionTimerSettings({ supabase, room, onSaved }) {
  const [firstBidSeconds, setFirstBidSeconds] = useState(String(room?.first_bid_seconds ?? 50));
  const [rebidSeconds, setRebidSeconds] = useState(String(room?.rebid_seconds ?? 35));
  const [history, setHistory] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    setFirstBidSeconds(String(room?.first_bid_seconds ?? 50));
    setRebidSeconds(String(room?.rebid_seconds ?? 35));
    let active = true;
    if (!room?.id || !supabase) return () => { active = false; };
    supabase.rpc('get_auction_timer_settings_history', { p_room_id: room.id }).then(({ data, error: queryError }) => {
      if (!active) return;
      if (queryError) setError(queryError.message || '변경 이력을 불러오지 못했습니다.');
      else setHistory(data || []);
    });
    return () => { active = false; };
  }, [supabase, room?.id, room?.first_bid_seconds, room?.rebid_seconds]);

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const first = Number(firstBidSeconds);
      const rebid = Number(rebidSeconds);
      if (!Number.isInteger(first) || !Number.isInteger(rebid) || first < 5 || first > 300 || rebid < 5 || rebid > 300) {
        throw new Error('경매 시간은 각각 5~300초 사이의 정수로 입력해 주세요.');
      }
      const { data, error: saveError } = await supabase.rpc('admin_update_auction_timers', {
        p_room_id: room.id,
        p_first_bid_seconds: first,
        p_rebid_seconds: rebid
      });
      if (saveError) throw saveError;
      setNotice(typeof data === 'string' ? data : '경매 제한 시간을 저장했습니다.');
      if (onSaved) await onSaved();
      const { data: rows, error: historyError } = await supabase.rpc('get_auction_timer_settings_history', { p_room_id: room.id });
      if (historyError) throw historyError;
      setHistory(rows || []);
    } catch (saveError) {
      setError(saveError.message || '경매 시간 저장에 실패했습니다.');
    } finally {
      setBusy(false);
    }
  }

  return <section className="panel auction-timer-settings">
    <div className="panelhead">
      <div><h3>경매 제한 시간</h3><p className="tiny">현재 방에만 적용됩니다. 경매 시작 전 준비 상태에서 변경할 수 있습니다.</p></div>
      <span className="pill">{room?.status === 'setup' ? '수정 가능' : '잠김'}</span>
    </div>
    {error && <div className="alert">{error}</div>}
    {notice && <div className="success">{notice}</div>}
    <form className="adminform" onSubmit={save}>
      <label className="field">첫 입찰 제한 시간 (초)
        <input type="number" min="5" max="300" step="1" value={firstBidSeconds} disabled={busy || room?.status !== 'setup'} onChange={event => setFirstBidSeconds(event.target.value)} required />
      </label>
      <label className="field">재입찰 제한 시간 (초)
        <input type="number" min="5" max="300" step="1" value={rebidSeconds} disabled={busy || room?.status !== 'setup'} onChange={event => setRebidSeconds(event.target.value)} required />
      </label>
      <button className="btn primary" type="submit" disabled={busy || room?.status !== 'setup'}>{busy ? '저장 중…' : '시간 설정 저장'}</button>
    </form>
    <div className="tiny">
      <strong>최근 변경 이력</strong>
      {history.length ? history.slice(0, 5).map(item => <p key={item.id}>
        {new Date(item.changed_at).toLocaleString('ko-KR')} · {item.before_value?.first_bid_seconds ?? '—'}/{item.before_value?.rebid_seconds ?? '—'}초 → {item.after_value?.first_bid_seconds}/{item.after_value?.rebid_seconds}초
      </p>) : <p>변경 이력이 없습니다.</p>}
    </div>
  </section>;
}
