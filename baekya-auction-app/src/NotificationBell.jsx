import { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCheck, Clock3, CalendarClock, CircleCheck, Gavel, Megaphone, Swords, Trophy, UsersRound } from 'lucide-react';
import './NotificationBell.css';

const SECTION_BY_TYPE = {
  room_access_request: 'access',
  room_access_approved: 'access',
  room_access_rejected: 'access',
  announcement_published: 'hub',
  match_room_opened: 'matchmaking',
  destruction_recruiting: 'destruction',
  destruction_schedule_changed: 'destruction',
  auction_started: 'auction',
  auction_finished: 'auction',
  match_waitlist_promoted: 'matchmaking',
  match_waitlist_joined: 'matchmaking',
  match_no_show_recorded: 'matchmaking',
  match_mvp_awarded: 'matchmaking',
  match_application_approved: 'matchmaking',
  match_application_rejected: 'matchmaking',
  daily_checkin: 'hub'
};

function NotificationIcon({ type }) {
  const props = { size: 16, 'aria-hidden': true };
  if (type === 'announcement_published') return <Megaphone {...props}/>;
  if (type === 'match_room_opened' || type.startsWith('match_')) return <Swords {...props}/>;
  if (type === 'daily_checkin') return <CircleCheck {...props}/>;
  if (type === 'destruction_recruiting') return <Trophy {...props}/>;
  if (type === 'destruction_schedule_changed') return <CalendarClock {...props}/>;
  if (type === 'auction_started' || type === 'auction_finished') return <Gavel {...props}/>;
  if (type === 'room_access_approved') return <CircleCheck {...props}/>;
  if (type === 'room_access_request' || type === 'room_access_rejected') return <UsersRound {...props}/>;
  return <Bell {...props}/>;
}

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
    if (!supabase || !session?.user?.id) return undefined;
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

  const unreadCount = items.reduce((count, item) => count + (item.read_at ? 0 : 1), 0);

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
    const section = item.data?.section || SECTION_BY_TYPE[item.type] || 'access';
    onNavigate?.(section, item.data?.room_id || null);
  }

  async function markAllRead() {
    if (!unreadCount) return;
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
    <button
      type="button"
      className={'baekya-notification-trigger' + (open ? ' open' : '')}
      onClick={() => { setOpen(value => !value); if (!open) load(); }}
      aria-label={unreadCount ? '읽지 않은 알림 ' + unreadCount + '개' : '알림'}
      aria-expanded={open}
      aria-haspopup="dialog"
    >
      <Bell size={17}/>
      {unreadCount > 0 && <span className="baekya-notification-count">{unreadCount > 99 ? '99+' : unreadCount}</span>}
    </button>
    {open && <section className="baekya-notification-panel" role="dialog" aria-label="내 알림">
      <div className="baekya-notification-head">
        <div><strong>내 알림</strong><small>{unreadCount ? unreadCount + '개의 읽지 않은 알림' : '새로운 알림이 없습니다.'}</small></div>
        <button type="button" onClick={markAllRead} disabled={!unreadCount}><CheckCheck size={14}/> 모두 읽음</button>
      </div>
      {error && <p className="baekya-notification-error" role="alert">{error}</p>}
      <div className="baekya-notification-list" aria-live="polite">
        {loading && !items.length
          ? <div className="baekya-notification-empty">알림을 불러오는 중입니다.</div>
          : items.length
            ? items.map(item => <button
              type="button"
              key={item.id}
              className={'baekya-notification-item' + (!item.read_at ? ' unread' : '')}
              onClick={() => openNotification(item)}
            >
              <span className="baekya-notification-icon"><NotificationIcon type={item.type}/></span>
              <span className="baekya-notification-copy">
                <strong>{item.title}</strong>
                <small>{item.message}</small>
                <time><Clock3 size={11}/>{new Date(item.created_at).toLocaleString('ko-KR')}</time>
              </span>
              {!item.read_at && <span className="baekya-notification-dot" aria-label="읽지 않음"/>}
            </button>)
            : <div className="baekya-notification-empty">아직 도착한 알림이 없습니다.</div>}
      </div>
    </section>}
  </div>;
}
