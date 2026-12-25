import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarClock, Check, Edit3, Megaphone, Plus, RefreshCw, Save, Trash2, X } from 'lucide-react';
import './AnnouncementManager.css';

const statusLabels = { draft: '임시 저장', published: '게시 중', closed: '마감' };
const toLocalInput = value => {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const emptyForm = () => ({ title: '', content: '', event_date: '', signup_deadline: '', status: 'draft' });

export default function AnnouncementManager({ supabase, session }) {
  const [items, setItems] = useState([]);
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState('');
  const [filter, setFilter] = useState('all');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    if (!supabase) return;
    setLoading(true);
    setError('');
    try {
      const { data, error: queryError } = await supabase
        .from('community_announcements')
        .select('id,title,content,event_date,signup_deadline,status,created_at,updated_at')
        .order('created_at', { ascending: false })
        .limit(100);
      if (queryError) throw queryError;
      setItems(data || []);
    } catch (err) {
      setError(err.message || '공지사항을 불러오지 못했습니다.');
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    load();
    const handleChange = event => {
      if (event.detail?.table === 'community_announcements') load();
    };
    window.addEventListener('baekya:data-changed', handleChange);
    return () => window.removeEventListener('baekya:data-changed', handleChange);
  }, [load]);

  const visibleItems = useMemo(
    () => filter === 'all' ? items : items.filter(item => item.status === filter),
    [items, filter]
  );

  const resetForm = () => {
    setForm(emptyForm());
    setEditingId('');
  };

  const editItem = item => {
    setEditingId(item.id);
    setForm({
      title: item.title || '',
      content: item.content || '',
      event_date: toLocalInput(item.event_date),
      signup_deadline: toLocalInput(item.signup_deadline),
      status: item.status || 'draft'
    });
    setError('');
    setMessage('');
    document.getElementById('announcement-editor')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  async function submit(event) {
    event.preventDefault();
    if (!session?.user?.id) {
      setError('로그인 정보를 확인할 수 없습니다. 다시 로그인해 주세요.');
      return;
    }
    const title = form.title.trim();
    const body = form.content.trim();
    if (!title || !body) {
      setError('제목과 내용을 모두 입력해 주세요.');
      return;
    }
    if (form.event_date && form.signup_deadline && new Date(form.signup_deadline) > new Date(form.event_date)) {
      setError('신청 마감은 행사 시작 시간보다 늦을 수 없습니다.');
      return;
    }
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const payload = {
        title,
        content: body,
        event_date: form.event_date ? new Date(form.event_date).toISOString() : null,
        signup_deadline: form.signup_deadline ? new Date(form.signup_deadline).toISOString() : null,
        status: form.status,
        updated_at: new Date().toISOString()
      };
      const result = editingId
        ? await supabase.from('community_announcements').update(payload).eq('id', editingId)
        : await supabase.from('community_announcements').insert({ ...payload, created_by: session.user.id });
      if (result.error) throw result.error;
      await load();
      setMessage(editingId ? '공지사항을 수정했습니다.' : (form.status === 'published' ? '공지사항을 게시했습니다.' : '공지사항을 저장했습니다.'));
      resetForm();
    } catch (err) {
      setError(err.message || '공지사항 저장에 실패했습니다.');
    } finally {
      setSaving(false);
    }
  }

  async function removeItem(item) {
    if (!window.confirm('「' + item.title + '」 공지사항을 삭제할까요? 삭제 후 복구할 수 없습니다.')) return;
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const { error: deleteError } = await supabase.from('community_announcements').delete().eq('id', item.id);
      if (deleteError) throw deleteError;
      if (editingId === item.id) resetForm();
      await load();
      setMessage('공지사항을 삭제했습니다.');
    } catch (err) {
      setError(err.message || '공지사항 삭제에 실패했습니다.');
    } finally {
      setSaving(false);
    }
  }

  return <section className="announcement-manager">
    <div className="panel announcement-manager-hero">
      <div className="announcement-manager-icon"><Megaphone size={22}/></div>
      <div className="grow"><p className="eyebrow">BAEKYA COMMUNITY · NOTICE</p><h3>공지사항 관리</h3><p className="tiny">공지와 이벤트 일정을 작성하고 게시 상태를 관리합니다. 게시된 공지는 커뮤니티 화면에 표시됩니다.</p></div>
      <button type="button" className="btn ghost" onClick={load} disabled={loading || saving}><RefreshCw size={15}/> 새로고침</button>
    </div>

    <form id="announcement-editor" className="panel announcement-editor" onSubmit={submit}>
      <div className="panelhead"><div><h3>{editingId ? '공지 수정' : '새 공지 작성'}</h3><p className="tiny">게시 전에는 임시 저장으로 보관할 수 있습니다.</p></div>{editingId && <span className="pill">수정 중</span>}</div>
      <label className="field">공지 제목<input value={form.title} onChange={event => setForm(current => ({ ...current, title: event.target.value }))} maxLength={120} placeholder="공지 제목을 입력해 주세요." required disabled={saving}/></label>
      <label className="field">공지 내용<textarea value={form.content} onChange={event => setForm(current => ({ ...current, content: event.target.value }))} rows={6} maxLength={10000} placeholder="일정, 안내 사항, 참가 방법 등을 입력해 주세요." required disabled={saving}/></label>
      <div className="announcement-date-grid">
        <label className="field">행사 시작 시간<input type="datetime-local" value={form.event_date} onChange={event => setForm(current => ({ ...current, event_date: event.target.value }))} disabled={saving}/></label>
        <label className="field">신청 마감 시간<input type="datetime-local" value={form.signup_deadline} onChange={event => setForm(current => ({ ...current, signup_deadline: event.target.value }))} disabled={saving}/></label>
      </div>
      <label className="field">게시 상태<select value={form.status} onChange={event => setForm(current => ({ ...current, status: event.target.value }))} disabled={saving}><option value="draft">임시 저장</option><option value="published">게시</option><option value="closed">마감</option></select></label>
      <div className="announcement-editor-actions"><button type="submit" className="btn primary" disabled={saving}>{saving ? '저장 중…' : <><Save size={15}/> {editingId ? '수정 저장' : '공지 저장'}</>}</button>{editingId && <button type="button" className="btn ghost" onClick={resetForm} disabled={saving}><X size={15}/> 수정 취소</button>}</div>
    </form>

    <div className="panel announcement-list-panel">
      <div className="panelhead"><div><h3>등록된 공지</h3><p className="tiny">최근 100개까지 표시합니다.</p></div><span className="pill">{items.length}개</span></div>
      <div className="announcement-filters" role="group" aria-label="공지 상태 필터">
        {['all','published','draft','closed'].map(value => <button key={value} type="button" className={filter === value ? 'active' : ''} onClick={() => setFilter(value)}>{value === 'all' ? '전체' : statusLabels[value]} <span>{value === 'all' ? items.length : items.filter(item => item.status === value).length}</span></button>)}
      </div>
      {loading && !items.length ? <div className="empty">공지사항을 불러오는 중입니다.</div> : visibleItems.length ? <div className="announcement-list">{visibleItems.map(item => <article className="announcement-row" key={item.id}>
        <div className="announcement-row-main"><div className="announcement-row-top"><strong>{item.title}</strong><span className={'announcement-status ' + item.status}>{statusLabels[item.status] || item.status}</span></div><p>{item.content}</p><small><CalendarClock size={12}/> {item.event_date ? new Date(item.event_date).toLocaleString('ko-KR') : '일정 미정'}{item.signup_deadline ? ' · 신청 마감 ' + new Date(item.signup_deadline).toLocaleString('ko-KR') : ''}</small></div>
        <div className="announcement-row-actions"><button type="button" className="btn ghost" onClick={() => editItem(item)} disabled={saving}><Edit3 size={14}/> 수정</button><button type="button" className="btn danger" onClick={() => removeItem(item)} disabled={saving}><Trash2 size={14}/> 삭제</button></div>
      </article>)}</div> : <div className="empty">표시할 공지사항이 없습니다.</div>}
    </div>
    {error && <div className="notice error">{error}</div>}
    {message && <div className="notice success">{message}</div>}
  </section>;
}
