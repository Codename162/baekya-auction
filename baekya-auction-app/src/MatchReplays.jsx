import React, { useCallback, useEffect, useState } from 'react';
import { Download, ExternalLink, Film, Trash2, Upload } from 'lucide-react';
import './MatchReplays.css';

const BUCKET = 'community-match-replays';
const MAX_FILE_SIZE = 200 * 1024 * 1024;
const safeName = name => name.normalize('NFKC').replace(/[^a-zA-Z0-9._-]/g, '_').slice(-100) || 'replay';
const youtubeId = value => {
  try {
    const url = new URL(value);
    if (['youtu.be'].includes(url.hostname)) return url.pathname.split('/').filter(Boolean)[0] || '';
    if (!['youtube.com','www.youtube.com','m.youtube.com','youtube-nocookie.com','www.youtube-nocookie.com'].includes(url.hostname)) return '';
    if (url.pathname === '/watch') return url.searchParams.get('v') || '';
    const match = url.pathname.match(/^\/(?:embed|shorts)\/([\w-]+)/);
    return match?.[1] || '';
  } catch { return ''; }
};
const formatSize = bytes => bytes < 1024 * 1024 ? Math.max(1,Math.round(bytes/1024))+' KB' : (bytes/1024/1024).toFixed(1)+' MB';

export default function MatchReplays({ supabase, session, room, canManage, canUpload }) {
  const [items,setItems] = useState([]);
  const [loading,setLoading] = useState(true);
  const [busy,setBusy] = useState(false);
  const [title,setTitle] = useState('');
  const [youtubeUrl,setYoutubeUrl] = useState('');
  const [file,setFile] = useState(null);
  const [mode,setMode] = useState('file');
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const [mediaUrls,setMediaUrls] = useState({});

  const load = useCallback(async () => {
    if (!supabase || !room?.id) return;
    setLoading(true);
    const {data,error:loadError}=await supabase.from('community_match_replays').select('*').eq('match_room_id',room.id).order('created_at',{ascending:false});
    if(loadError) setError('리플레이를 불러오지 못했습니다: '+loadError.message);
    else {
      setError('');
      setItems(data || []);
      const fileItems=(data || []).filter(item=>item.storage_path);
      const signed=await Promise.all(fileItems.map(async item=>{
        const {data:urlData}=await supabase.storage.from(BUCKET).createSignedUrl(item.storage_path,3600);
        return [item.id,urlData?.signedUrl || ''];
      }));
      setMediaUrls(Object.fromEntries(signed.filter(([,url])=>url)));
    }
    setLoading(false);
  },[supabase,room?.id]);

  useEffect(()=>{load();},[load]);
  useEffect(()=>{
    if(!supabase || !room?.id) return undefined;
    const channel=supabase.channel('match-replays-'+room.id).on('postgres_changes',{event:'*',schema:'public',table:'community_match_replays',filter:'match_room_id=eq.'+room.id},load).subscribe();
    return ()=>{supabase.removeChannel(channel);};
  },[supabase,room?.id,load]);

  async function addReplay(event) {
    event.preventDefault();
    setBusy(true);setError('');setNotice('');
    let storagePath='';
    try {
      const cleanTitle=title.trim() || (file?.name || '유튜브 리플레이');
      if(mode==='youtube') {
        if(!youtubeId(youtubeUrl)) throw new Error('올바른 유튜브 영상 주소를 입력해 주세요.');
        const {error:insertError}=await supabase.from('community_match_replays').insert({
          match_room_id:room.id,uploaded_by:session.user.id,replay_type:'youtube',title:cleanTitle,external_url:youtubeUrl.trim()
        });
        if(insertError) throw insertError;
      } else {
        if(!file) throw new Error('업로드할 리플레이 파일을 선택해 주세요.');
        const extension=file.name.split('.').pop()?.toLowerCase();
        const replayType=extension==='rofl'?'rofl':['mp4','webm','mov'].includes(extension)?'video':'';
        if(!replayType) throw new Error('.rofl, .mp4, .webm, .mov 파일만 등록할 수 있습니다.');
        if(file.size>MAX_FILE_SIZE) throw new Error('파일은 200MB 이하로 등록해 주세요.');
        storagePath=room.id+'/'+session.user.id+'/'+Date.now()+'-'+safeName(file.name);
        const {error:uploadError}=await supabase.storage.from(BUCKET).upload(storagePath,file,{upsert:false,contentType:file.type || 'application/octet-stream'});
        if(uploadError) throw uploadError;
        const {error:insertError}=await supabase.from('community_match_replays').insert({
          match_room_id:room.id,uploaded_by:session.user.id,replay_type:replayType,title:cleanTitle,
          storage_path:storagePath,original_filename:file.name,mime_type:file.type || 'application/octet-stream',file_size:file.size
        });
        if(insertError) throw insertError;
      }
      setTitle('');setYoutubeUrl('');setFile(null);
      const picker=document.getElementById('match-replay-file-'+room.id);if(picker)picker.value='';
      setNotice('리플레이를 등록했습니다.');
      await load();
    } catch(e) {
      if(storagePath) await supabase.storage.from(BUCKET).remove([storagePath]);
      setError(e.message || '리플레이 등록에 실패했습니다.');
    } finally {setBusy(false);}
  }

  async function removeReplay(item) {
    if(!window.confirm('이 리플레이를 삭제할까요?')) return;
    setBusy(true);setError('');setNotice('');
    try {
      if(item.storage_path) {
        const {error:storageError}=await supabase.storage.from(BUCKET).remove([item.storage_path]);
        if(storageError) throw storageError;
      }
      const {error:deleteError}=await supabase.from('community_match_replays').delete().eq('id',item.id);
      if(deleteError) throw deleteError;
      setNotice('리플레이를 삭제했습니다.');await load();
    } catch(e) {setError(e.message || '삭제하지 못했습니다.');}
    finally {setBusy(false);}
  }

  return <section className="match-replays">
    <div className="match-replays-head"><h4><Film size={16} style={{verticalAlign:'-3px',marginRight:6}}/>경기 리플레이</h4><span className="tiny">.rofl 파일 · 영상 파일 · YouTube</span></div>
    {canUpload && <form className="match-replay-form" onSubmit={addReplay}>
      <label className="field">등록 방식<select value={mode} onChange={e=>setMode(e.target.value)}><option value="file">파일 업로드 (.rofl / 영상)</option><option value="youtube">YouTube 링크</option></select></label>
      <label className="field">리플레이 제목<input value={title} onChange={e=>setTitle(e.target.value)} maxLength={100} placeholder="예: 1세트 경기 리플레이"/></label>
      {mode==='youtube' ? <label className="field">YouTube 주소<input type="url" value={youtubeUrl} onChange={e=>setYoutubeUrl(e.target.value)} placeholder="https://youtu.be/..." required/></label> : <label className="field">파일 선택<input id={'match-replay-file-'+room.id} className="match-replay-file" type="file" accept=".rofl,.mp4,.webm,.mov,video/mp4,video/webm,video/quicktime" onChange={e=>setFile(e.target.files?.[0] || null)} required/></label>}
      <button className="btn primary" type="submit" disabled={busy}><Upload size={14}/>{busy?'등록 중…':'리플레이 등록'}</button>
    </form>}
    {error && <p className="match-replay-error">{error}</p>}
    {notice && <p className="tiny" role="status">{notice}</p>}
    {loading ? <p className="match-replay-empty">리플레이를 불러오는 중입니다…</p> : !items.length ? <p className="match-replay-empty">아직 등록된 리플레이가 없습니다.</p> : <div className="match-replay-items">{items.map(item=>{
      const canDelete=canManage || item.uploaded_by===session?.user?.id;
      const video=item.replay_type==='video';
      const id=item.replay_type==='youtube'?youtubeId(item.external_url):'';
      return <article className="match-replay-item" key={item.id}>
        <div className="match-replay-info"><strong>{item.title}</strong><small>{item.replay_type==='rofl'?'.rofl 리플레이':video?'영상 파일':'YouTube 영상'}{item.file_size?' · '+formatSize(item.file_size):''} · {new Date(item.created_at).toLocaleString('ko-KR')}</small></div>
        <div className="match-replay-actions">
          {item.replay_type==='rofl' && mediaUrls[item.id] && <a className="btn ghost" href={mediaUrls[item.id]} target="_blank" rel="noreferrer" download={item.original_filename || 'replay.rofl'}><Download size={14}/> 다운로드</a>}
          {video && mediaUrls[item.id] && <a className="btn ghost" href={mediaUrls[item.id]} target="_blank" rel="noreferrer"><ExternalLink size={14}/> 새 창에서 보기</a>}
          {item.replay_type==='youtube' && <a className="btn ghost" href={item.external_url} target="_blank" rel="noreferrer"><ExternalLink size={14}/> YouTube 열기</a>}
          {canDelete && <button className="btn danger" type="button" disabled={busy} onClick={()=>removeReplay(item)}><Trash2 size={14}/> 삭제</button>}
        </div>
        {video && mediaUrls[item.id] && <video className="match-replay-video" src={mediaUrls[item.id]} controls preload="metadata">브라우저에서 이 영상을 재생할 수 없습니다.</video>}
        {item.replay_type==='youtube' && id && <div className="match-replay-youtube"><iframe src={'https://www.youtube-nocookie.com/embed/'+id} title={item.title} loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowFullScreen/></div>}
      </article>;
    })}</div>}
  </section>;
}
