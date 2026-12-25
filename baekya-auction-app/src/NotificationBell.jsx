import React, { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCheck, Clock3 } from 'lucide-react';
import './NotificationBell.css';

export default function NotificationBell({ supabase, session, onNavigate }) {
  const [items, setItems] = useState([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!supabase || !session?.user?.id) return;
    setLoading(true);
    try {
      const { data, error: queryError } = await supabase
        .from('user_notifications')
        .select('id,type,title,message,data,read_at,created_at')
        .eq('user_id', session.user.id)
        .order('created_at', { ascending: false })
        .limit(30);
      if (queryError) throw queryError;
      setItems(data || []);
      setError('');
    } catch (err) {
      setError(err.message || '알림을 불러오지 못했습니다.');
    } finally {
      setLoading(false);
    }
  }, [supabase, session?.user?.id]);

  useEffect(() => {
    load();
    if (!supabase || !session?.user?.id) return;
    const channel = supabase
      .channel('user-notifications-' + session.user.id)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'user_notifications',
        filter: 'user_id=eq.' + session.user.id
      }, load)
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [load, supabase, session?.user?.id]);

  const unreadCount = items.filter(item => !item.read_at).length;

  async function openNotification(item) {
    if (!item.read_at) {
      const readAt = new Date().toISOString();
      const { error: updateError } = await supabase
        .from('user_notifications')
        .update({ read_at: readAt })
        .eq('id', item.id)
        .eq('user_id', session.user.id);
      if (updateError) {
        setError(updateError.message || '알림 읽음 처리에 실패했습니다.');
        return;
      }
      setItems(current => current.map(row => row.id === item.id ? { ...row, read_at: readAt } : row));
    }
    setOpen(false);
    onNavigate?.('access');
  }

  async function markAllRead() {
    const unread = items.filter(item => !item.read_at);
    if (!unread.length) return;
    const readAt = new Date().toISOString();
    const { error: updateError } = await supabase
      .from('user_notifications')
      .update({ read_at: readAt })
      .eq('user_id', session.user.id)
      .is('read_at', null);
    if (updateError) {
      setError(updateError.message || '알림 읽음 처리에 실패했습니다.');
      return;
    }
    setItems(current => current.map(item => item.read_at ? item : { ...item, read_at: readAt }));
  }

  if (!session?.user?.id) return null;

  return <div className="baekya-notification-wrap">
    <button type="button" className={'baekya-notification-trigger' + (open ? ' open' : '')} onClick={() => { setOpen(value => !value); if (!open) load(); }} aria-label={'알림 ' + unreadCount + '개'} aria-expanded={open}>
      <Bell size={17}/>{unreadCount > 0 && <span className="baekya-notification-count">{unreadCount > 99 ? '99+' : unreadCount}</span>}
    </button>
    {open && <div className="baekya-notification-panel">
      <div className="baekya-notification-head"><div><strong>내 알림</strong><small>{unreadCount ? unreadCount + '개의 읽지 않은 알림' : '새로운 알림이 없습니다.'}</small></div><button type="button" onClick={markAllRead} disabled={!unreadCount}><CheckCheck size={14}/> 모두 읽음</button></div>
      {error && <p className="baekya-notification-error">{error}</p>}
      <div className="baekya-notification-list">
        {loading && !items.length ? <div className="baekya-notification-empty">알림을 불러오는 중입니다.</div> : items.length ? items.map(item => <button type="button" key={item.id} className={'baekya-notification-item' + (!item.read_at ? ' unread' : '')} onClick={() => openNotification(item)}>
          <span className="baekya-notification-dot"/><span className="baekya-notification-copy"><strong>{item.title}</strong><small>{item.message}</small><time><Clock3 size={11}/>{new Date(item.created_at).toLocaleString('ko-KR')}</time></span>
        </button>) : <div className="baekya-notification-empty">아직 도착한 알림이 없습니다.</div>}
      </div>
    </div>}
  </div>;
}
