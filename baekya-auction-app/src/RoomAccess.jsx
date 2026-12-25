import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Clock, Gamepad2, LockKeyhole, RefreshCw, Search, Users, X, ChevronRight, Heart } from 'lucide-react';
import './RoomAccess.css';

const roomStatusLabel = status => ({
  setup: '모집 준비',
  running: '진행 중',
  paused: '일시 정지',
  finished: '종료'
}[status] || '상태 확인');

export default function RoomAccess({ supabase, session, isAdmin, rooms = [], onRoomSelect }) {
  const [selectedRoom, setSelectedRoom] = useState('');
  const [search, setSearch] = useState('');
  const [roomType, setRoomType] = useState('all');
  const [requests, setRequests] = useState([]);
  const [favoriteRoomIds, setFavoriteRoomIds] = useState([]);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [profiles, setProfiles] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const activeRooms = useMemo(() => rooms.filter(room => room.status !== 'finished'), [rooms]);
  const filteredRooms = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return activeRooms.filter(room => {
      const matchesType = roomType === 'all' || room.room_type === roomType;
      const matchesFavorite = !favoritesOnly || favoriteRoomIds.includes(room.id);
      const matchesSearch = !query || [room.name, room.game, room.room_type === 'balance' ? '팀 배정' : '경매']
        .filter(Boolean).some(value => value.toLocaleLowerCase().includes(query));
      return matchesType && matchesSearch && matchesFavorite;
    });
  }, [activeRooms, roomType, search, favoritesOnly, favoriteRoomIds]);
  const selected = rooms.find(room => room.id === selectedRoom) || null;
  const myRequests = useMemo(() => requests.filter(item => item.user_id === session?.user?.id), [requests, session?.user?.id]);
  const myRequest = myRequests.find(item => item.room_id === selectedRoom) || null;

  const loadFavorites = useCallback(async () => {
    if (!supabase || !session?.user?.id) { setFavoriteRoomIds([]); return; }
    const { data, error: favoriteError } = await supabase
      .from('user_favorite_rooms')
      .select('room_id')
      .eq('user_id', session.user.id);
    if (favoriteError) throw favoriteError;
    setFavoriteRoomIds((data || []).map(item => item.room_id));
  }, [supabase, session?.user?.id]);

  async function toggleFavorite(roomId, event) {
    event?.stopPropagation?.();
    if (!session?.user?.id || busy) return;
    const isFavorite = favoriteRoomIds.includes(roomId);
    setBusy(true); setError(''); setNotice('');
    try {
      if (isFavorite) {
        const { error: deleteError } = await supabase.from('user_favorite_rooms').delete().eq('user_id', session.user.id).eq('room_id', roomId);
        if (deleteError) throw deleteError;
        setFavoriteRoomIds(current => current.filter(id => id !== roomId));
        setNotice('즐겨찾기에서 제거했습니다.');
      } else {
        const { error: insertError } = await supabase.from('user_favorite_rooms').insert({ user_id: session.user.id, room_id: roomId });
        if (insertError) throw insertError;
        setFavoriteRoomIds(current => [...current, roomId]);
        setNotice('즐겨찾기에 추가했습니다.');
      }
    } catch (err) { setError(err.message || '즐겨찾기 변경에 실패했습니다.'); }
    finally { setBusy(false); }
  }

  const loadRequests = useCallback(async () => {
    if (!supabase || !session?.user?.id) return;
    const { data, error: requestError } = await supabase.from('room_access_requests').select('*').order('created_at', { ascending: false });
    if (requestError) throw requestError;
    const rows = data || [];
    setRequests(rows);
    const ids = [...new Set(rows.map(row => row.user_id))];
    if (ids.length) {
      const { data: profileRows, error: profileError } = await supabase.from('profiles').select('id,discord_username,avatar_url').in('id', ids);
      if (profileError) throw profileError;
      const profileMap = Object.fromEntries((profileRows || []).map(profile => [profile.id, profile]));
      const missingIds = ids.filter(id => !profileMap[id]?.discord_username);
      if (isAdmin && missingIds.length) {
        const { data: authProfiles, error: authProfileError } = await supabase.rpc('get_room_access_request_profiles', { p_user_ids: missingIds });
        if (authProfileError) throw authProfileError;
        (authProfiles || []).forEach(profile => {
          profileMap[profile.id] = { ...profileMap[profile.id], ...profile };
        });
      }
      setProfiles(profileMap);
    } else setProfiles({});
  }, [supabase, session?.user?.id, isAdmin]);

  useEffect(() => {
    if (!selectedRoom || !activeRooms.some(room => room.id === selectedRoom)) {
      setSelectedRoom(activeRooms[0]?.id || '');
    }
  }, [activeRooms, selectedRoom]);

  useEffect(() => {
    loadRequests().catch(err => setError(err.message || '신청 내역을 불러오지 못했습니다.'));
    loadFavorites().catch(err => setError(err.message || '즐겨찾기를 불러오지 못했습니다.'));
    const handleRealtime = event => {
      if (event.detail?.table === 'user_favorite_rooms') loadFavorites().catch(err => setError(err.message || '즐겨찾기를 갱신하지 못했습니다.'));
      if (['room_access_requests', 'profiles'].includes(event.detail?.table)) {
        loadRequests().catch(err => setError(err.message || '신청 내역을 갱신하지 못했습니다.'));
      }
    };
    window.addEventListener('baekya:data-changed', handleRealtime);
    return () => window.removeEventListener('baekya:data-changed', handleRealtime);
  }, [loadRequests, loadFavorites]);

  async function submitRequest() {
    if (!selectedRoom || !session?.user?.id) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const existing = requests.find(item => item.room_id === selectedRoom && item.user_id === session.user.id);
      if (existing?.status === 'approved') { setNotice('이미 승인된 방입니다.'); return; }
      if (existing?.status === 'pending') { setNotice('이미 승인 대기 중인 방입니다.'); return; }
      if (existing?.status === 'rejected') {
        const { error: updateError } = await supabase.from('room_access_requests').update({ status: 'pending', reviewed_at: null, reviewed_by: null }).eq('id', existing.id);
        if (updateError) throw updateError;
      } else {
        const { error: insertError } = await supabase.from('room_access_requests').insert({ room_id: selectedRoom, user_id: session.user.id, status: 'pending' });
        if (insertError) throw insertError;
      }
      await loadRequests();
      setNotice('참여 신청이 접수되었습니다. 관리자 승인 후 해당 방을 이용할 수 있습니다.');
    } catch (err) { setError(err.message || '신청에 실패했습니다.'); }
    finally { setBusy(false); }
  }

  async function reviewRequest(request, status) {
    setBusy(true); setError(''); setNotice('');
    try {
      const { error: reviewError } = await supabase.rpc('review_room_access_request', {
        p_request_id: request.id,
        p_status: status
      });
      if (reviewError) throw reviewError;

      if (status === 'approved') {
        const { data: memberProfile, error: profileError } = await supabase
          .from('profiles')
          .select('game_profiles')
          .eq('id', request.user_id)
          .maybeSingle();
        if (profileError) throw profileError;

        const { error: syncError } = await supabase.rpc('admin_save_member_game_profiles', {
          p_user_id: request.user_id,
          p_game_profiles: memberProfile?.game_profiles || []
        });
        if (syncError) throw syncError;
      }

      await loadRequests();
      setNotice(status === 'approved'
        ? '참여 승인과 선수 등록을 완료했습니다. 기존 게임 프로필도 경매 선수에게 연결했습니다.'
        : '방 참여 신청을 거절했습니다.');
    } catch (err) { setError(err.message || '승인 처리에 실패했습니다.'); }
    finally { setBusy(false); }
  }

  const statusText = status => ({ pending: '승인 대기', approved: '승인 완료', rejected: '거절됨' }[status] || '미신청');
  const statusClass = status => status || 'none';
  const pending = requests.filter(item => item.status === 'pending');

  return <section className="room-access-page">
    <div className="panel room-access-intro">
      <div className="panelhead"><div><p className="eyebrow">BAEKYA ROOM ACCESS</p><h3>{isAdmin ? '방 참여 승인 관리' : '모집 중인 방'}</h3><p className="muted">{isAdmin ? '각 방에 들어오려는 멤버의 신청을 확인하고 승인할 수 있습니다.' : '원하는 게임과 방을 찾아 참여 신청해 주세요. 승인되면 해당 방의 선수와 팀 정보를 이용할 수 있습니다.'}</p></div><span className="pill"><LockKeyhole size={14}/> 방별 승인</span></div>
      {!isAdmin && <>
        <div className="room-access-directory-tools">
          <label className="room-access-search"><Search size={16}/><input value={search} onChange={event => setSearch(event.target.value)} placeholder="방 이름 또는 게임 검색" aria-label="방 이름 또는 게임 검색"/></label>
          <div className="room-access-filters" role="group" aria-label="방 종류 필터">
            <button type="button" className={roomType === 'all' ? 'active' : ''} onClick={() => setRoomType('all')}>전체 <span>{activeRooms.length}</span></button>
            <button type="button" className={roomType === 'auction' ? 'active' : ''} onClick={() => setRoomType('auction')}>선수 경매</button>
            <button type="button" className={roomType === 'balance' ? 'active' : ''} onClick={() => setRoomType('balance')}>팀 배정</button>
            <button type="button" className={favoritesOnly ? 'active' : ''} onClick={() => setFavoritesOnly(value => !value)}><Heart size={13}/> 즐겨찾기 <span>{favoriteRoomIds.length}</span></button>
          </div>
        </div>
        <div className="room-access-directory">
          {filteredRooms.length ? filteredRooms.map(room => {
            const request = myRequests.find(item => item.room_id === room.id);
            const selectedCard = selectedRoom === room.id;
            const favorite = favoriteRoomIds.includes(room.id);
            return <article key={room.id} className={'room-access-room-card' + (selectedCard ? ' selected' : '')}>
              <button type="button" className="room-access-room-select" onClick={() => { setSelectedRoom(room.id); onRoomSelect?.(room.id); setError(''); setNotice(''); }} aria-pressed={selectedCard}>
                <span className="room-access-room-icon">{room.room_type === 'balance' ? <Users size={19}/> : <Gamepad2 size={19}/>}</span>
                <span className="room-access-room-copy"><strong>{room.name}</strong><small>{room.game || (room.room_type === 'balance' ? '점수 기반 팀 배정' : '게임 미지정')} · {room.room_type === 'balance' ? '팀 배정방' : '선수 경매방'}</small></span>
                <span className={'room-access-room-state state-' + (room.status || 'unknown')}>{roomStatusLabel(room.status)}</span>
                {request && <span className={'room-access-status ' + statusClass(request.status)}>{statusText(request.status)}</span>}
                <ChevronRight className="room-access-room-chevron" size={16}/>
              </button>
              <button type="button" className={'room-access-favorite' + (favorite ? ' active' : '')} onClick={event => toggleFavorite(room.id, event)} disabled={busy || !session?.user?.id} aria-label={favorite ? '즐겨찾기 해제' : '즐겨찾기 추가'} aria-pressed={favorite} title={favorite ? '즐겨찾기 해제' : '즐겨찾기 추가'}><Heart size={17} fill={favorite ? 'currentColor' : 'none'}/></button>
            </article>;
          }) : <div className="empty room-access-empty">{activeRooms.length ? '검색 조건에 맞는 방이 없습니다.' : '현재 참여 신청을 받는 방이 없습니다.'}</div>}
        </div>
        {selected && <div className="room-access-selected"><div><strong>{selected.name}</strong><small>{selected.room_type === 'balance' ? '점수 팀배정방' : '선수 경매방'} · {roomStatusLabel(selected.status)}</small></div><span className={'room-access-status ' + statusClass(myRequest?.status)}>{statusText(myRequest?.status)}</span></div>}
        <button type="button" className="btn primary room-access-submit" disabled={busy || !selectedRoom || myRequest?.status === 'approved' || myRequest?.status === 'pending'} onClick={submitRequest}>{busy ? '처리 중…' : myRequest?.status === 'rejected' ? '다시 신청하기' : myRequest?.status === 'approved' ? '승인 완료' : myRequest?.status === 'pending' ? '승인 대기 중' : '선택한 방 참여 신청'}</button>
        <div className="room-access-history"><h4>내 방 신청 현황</h4>{myRequests.length ? myRequests.map(item => { const room = rooms.find(row => row.id === item.room_id); return <div className="room-access-request-row" key={item.id}><div className="grow"><strong>{room?.name || '삭제된 방'}</strong><small>{new Date(item.created_at).toLocaleString('ko-KR')}</small></div><span className={'room-access-status ' + statusClass(item.status)}>{statusText(item.status)}</span></div>; }) : <div className="empty">아직 신청한 방이 없습니다.</div>}</div>
      </>}
      {isAdmin && <div className="room-access-admin-summary"><span><Clock size={15}/> 승인 대기 <strong>{pending.length}건</strong></span><button type="button" className="btn ghost" disabled={busy} onClick={() => loadRequests().catch(err => setError(err.message))}><RefreshCw size={15}/> 새로고침</button></div>}
    </div>
    {isAdmin && <div className="panel"><div className="panelhead"><div><h3>승인 대기 신청</h3><p className="tiny">신청한 방을 기준으로 승인 여부를 결정합니다.</p></div><span className="pill">{pending.length}건</span></div>
      {pending.length ? <div className="room-access-admin-list">{pending.map(request => { const room = rooms.find(item => item.id === request.room_id); const profile = profiles[request.user_id]; return <article className="room-access-admin-row" key={request.id}><div className="grow"><strong>{profile?.discord_username || '디스코드 사용자'}</strong><small>{room?.name || '삭제된 방'} · {room?.room_type === 'balance' ? '점수 팀배정' : '선수 경매'} · {new Date(request.created_at).toLocaleString('ko-KR')}</small></div><button type="button" className="btn primary" disabled={busy || !room} onClick={() => reviewRequest(request,'approved')}><Check size={15}/> 승인</button><button type="button" className="btn danger" disabled={busy} onClick={() => reviewRequest(request,'rejected')}><X size={15}/> 거절</button></article>; })}</div> : <div className="empty">현재 승인 대기 중인 신청이 없습니다.</div>}
      <div className="room-access-history"><h4>최근 처리된 신청</h4>{requests.filter(item => item.status !== 'pending').slice(0,12).map(item => { const room = rooms.find(row => row.id === item.room_id); const profile = profiles[item.user_id]; return <div className="room-access-request-row" key={item.id}><div className="grow"><strong>{profile?.discord_username || '디스코드 사용자'}</strong><small>{room?.name || '삭제된 방'}</small></div><span className={'room-access-status ' + statusClass(item.status)}>{statusText(item.status)}</span>{item.status === 'approved' && <button type="button" className="btn ghost" disabled={busy} onClick={() => reviewRequest(item, 'approved')}><RefreshCw size={14}/> 선수 등록 보정</button>}</div>; })}</div>
    </div>}
    {error && <div className="notice error">{error}</div>}
    {notice && <div className="notice success">{notice}</div>}
  </section>;
}
