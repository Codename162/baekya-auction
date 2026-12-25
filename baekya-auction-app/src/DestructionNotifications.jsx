import React, { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCheck, ChevronDown, CircleDot } from 'lucide-react';
import './DestructionNotifications.css';

const formatTime = value => {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('ko-KR', {
    month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'
  });
};

export default function DestructionNotifications({ supabase, session }) {
  const [items, setItems] = useState([]);
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(false);
  const userId = session?.user?.id;

  const load = useCallback(async () => {
    if (!supabase || !userId) return;
    setLoading(true);
    const { data, error } = await supabase
      .from('lol_destruction_notifications')
      .select('id,event_id,type,title,message,data,read_at,created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(20);
    if (!error) setItems(data || []);
    setLoading(false);
  }, [supabase, userId]);

  useEffect(() => {
    load();
    if (!supabase || !userId) return undefined;
    const channel = supabase
      .channel('lol-destruction-notifications-' + userId)
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'lol_destruction_notifications',
        filter: 'user_id=eq.' + userId
      }, load)
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [supabase, userId, load]);

  const unreadCount = items.filter(item => !item.read_at).length;

  const markRead = async id => {
    const { error } = await supabase
      .from('lol_destruction_notifications')
      .update({ read_at: new Date().toISOString() })
      .eq('id', id)
      .is('read_at', null);
    if (!error) {
      setItems(current => current.map(item => item.id === id
        ? { ...item, read_at: new Date().toISOString() }
        : item));
    }
  };

  const markAllRead = async () => {
    if (!unreadCount) return;
    const now = new Date().toISOString();
    const { error } = await supabase
      .from('lol_destruction_notifications')
      .update({ read_at: now })
      .eq('user_id', userId)
      .is('read_at', null);
    if (!error) setItems(current => current.map(item => ({ ...item, read_at: item.read_at || now })));
  };

  if (!userId) return null;

  return <section className="destruction-notifications" aria-label="멸망전 알림">
    <div className="destruction-notifications-head">
      <button
        className="destruction-notifications-toggle"
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded(value => !value)}
      >
        <span className="destruction-notifications-icon"><Bell size={17}/></span>
        <span><strong>내 알림</strong><small>참가·파티·출석·경기 진행 안내</small></span>
        {unreadCount > 0 && <b className="destruction-notifications-count">{unreadCount > 99 ? '99+' : unreadCount}</b>}
        <ChevronDown size={16} className={expanded ? 'is-open' : ''}/>
      </button>
      {expanded && unreadCount > 0 && (
        <button className="destruction-notifications-read-all" type="button" onClick={markAllRead}>
          <CheckCheck size={14}/> 모두 읽음
        </button>
      )}
    </div>
    {expanded && <div className="destruction-notifications-list" aria-live="polite">
      {loading && items.length === 0 && <p className="destruction-notifications-empty">알림을 불러오는 중입니다.</p>}
      {!loading && items.length === 0 && <p className="destruction-notifications-empty">아직 도착한 알림이 없습니다.</p>}
      {items.map(item => <button
        type="button"
        className={'destruction-notification-item' + (item.read_at ? ' is-read' : ' is-unread')}
        key={item.id}
        onClick={() => !item.read_at && markRead(item.id)}
      >
        <span className="destruction-notification-dot">{!item.read_at && <CircleDot size={14}/>}</span>
        <span className="destruction-notification-copy">
          <strong>{item.title}</strong>
          <span>{item.message}</span>
          <time>{formatTime(item.created_at)}</time>
        </span>
      </button>)}
    </div>}
  </section>;
}
