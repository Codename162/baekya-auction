import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, ExternalLink, Film, Scissors, Sparkles, Trash2, Upload } from 'lucide-react';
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
const formatTime = seconds => {
  const value = Math.max(0, Math.floor(Number(seconds) || 0));
  return Math.floor(value / 60) + ':' + String(value % 60).padStart(2, '0');
};
const waitFor = (target, event) => new Promise((resolve, reject) => {
  const done = () => { cleanup(); resolve(); };
  const fail = () => { cleanup(); reject(new Error('영상 위치를 이동하지 못했습니다.')); };
  const cleanup = () => { target.removeEventListener(event, done); target.removeEventListener('error', fail); };
  target.addEventListener(event, done, { once: true });
  target.addEventListener('error', fail, { once: true });
});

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
  const [matchIds,setMatchIds] = useState({});
  const [videoOffsets,setVideoOffsets] = useState({});
  const [analysisBusy,setAnalysisBusy] = useState({});
  const [clipBusy,setClipBusy] = useState({});
  const videoRefs = useRef({});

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

  async function analyzeHighlights(item) {
    const matchId=String(matchIds[item.id] || item.riot_match_id || '').trim().toUpperCase();
    if(!matchId) {setError('Riot 경기 ID를 입력해 주세요. 예: KR_1234567890');return;}
    setAnalysisBusy(current=>({...current,[item.id]:true}));setError('');setNotice('');
    try {
      const {data,error:invokeError}=await supabase.functions.invoke('riot-profile-sync',{
        body:{action:'matchmaking_highlights',replayId:item.id,matchId}
      });
      if(invokeError) throw invokeError;
      if(!data?.ok) {
        const messages={
          riot_profile_required:'먼저 백야 내전 페이지에서 Riot 계정을 연동해 주세요.',
          riot_match_account_mismatch:'연동된 Riot 계정이 해당 경기 참가자로 확인되지 않습니다.',
          riot_recent_match_not_found:'연동된 계정의 최근 경기 기록을 찾지 못했습니다. Riot 경기 ID를 직접 입력해 주세요.',
          league_of_legends_room_required:'롤 내전 리플레이에서만 분석할 수 있습니다.',
          riot_forbidden:'Riot API 키의 경기 데이터 접근 권한을 확인해 주세요.',
          riot_rate_limited:'Riot API 요청이 많습니다. 잠시 후 다시 시도해 주세요.'
        };
        throw new Error(messages[data?.error] || data?.error || '명장면 분석에 실패했습니다.');
      }
      setItems(current=>current.map(row=>row.id===item.id?{...row,riot_match_id:data.matchId,highlight_events:data.highlights || []}:row));
      setNotice(data.highlights?.length ? `명장면 ${data.highlights.length}개를 찾았습니다.` : '경기 데이터에서 뚜렷한 명장면을 찾지 못했습니다.');
    } catch(e) {setError(e.message || '명장면 분석에 실패했습니다.');}
    finally {setAnalysisBusy(current=>({...current,[item.id]:false}));}
  }

  function jumpToHighlight(item,event) {
    const video=videoRefs.current[item.id];
    if(!video) return;
    video.currentTime=Math.max(0,Number(event.start_seconds ?? event.timestamp_seconds)-5+Number(videoOffsets[item.id] || 0));
    video.play().catch(()=>{});
  }

  async function createHighlightClip(item,event) {
    const video=videoRefs.current[item.id];
    if(!video) {setError('클립을 만들 영상이 없습니다.');return;}
    const capture=video.captureStream || video.mozCaptureStream;
    if(!capture || typeof MediaRecorder==='undefined') {
      setError('현재 브라우저는 영상 클립 녹화를 지원하지 않습니다. 최신 Chrome을 이용해 주세요.');
      return;
    }
    setClipBusy(current=>({...current,[item.id]:event.timestamp_ms}));
    setError('');setNotice('');
    let stream;
    try {
      const offset=Number(videoOffsets[item.id] || 0);
      const start=Math.max(0,Number(event.start_seconds ?? event.timestamp_seconds)-5+offset);
      const end=Math.min(Number(video.duration)||Number(event.end_seconds)+offset,Number(event.end_seconds)+5+offset);
      if(!Number.isFinite(end) || end<=start) throw new Error('클립 구간을 확인할 수 없습니다.');
      video.pause();
      if(Math.abs(video.currentTime-start)>0.25) {
        const seeked=waitFor(video,'seeked');
        video.currentTime=start;
        await seeked;
      }
      stream=capture.call(video);
      const mimeType=['video/webm;codecs=vp9,opus','video/webm;codecs=vp8,opus','video/webm'].find(type=>MediaRecorder.isTypeSupported(type));
      const recorder=new MediaRecorder(stream,mimeType?{mimeType}:undefined);
      const chunks=[];
      recorder.ondataavailable=eventData=>{if(eventData.data?.size)chunks.push(eventData.data);};
      const stopped=new Promise((resolve,reject)=>{
        recorder.onstop=resolve;
        recorder.onerror=()=>reject(new Error('클립 녹화 중 오류가 발생했습니다.'));
      });
      recorder.start(250);
      await video.play();
      const duration=Math.max(1,end-start);
      await new Promise(resolve=>window.setTimeout(resolve,duration*1000));
      video.pause();
      if(recorder.state!=='inactive') recorder.stop();
      await stopped;
      const blob=new Blob(chunks,{type:recorder.mimeType || 'video/webm'});
      if(!blob.size) throw new Error('클립 파일을 생성하지 못했습니다.');
      const url=URL.createObjectURL(blob);
      const anchor=document.createElement('a');
      anchor.href=url;
      anchor.download=`baekya-highlight-${formatTime(event.timestamp_seconds).replace(':','-')}.webm`;
      document.body.appendChild(anchor);anchor.click();anchor.remove();
      window.setTimeout(()=>URL.revokeObjectURL(url),60000);
      setNotice('명장면 클립을 저장했습니다. (WebM)');
    } catch(e) {setError(e.message || '클립을 생성하지 못했습니다.');}
    finally {
      stream?.getTracks().forEach(track=>track.stop());
      setClipBusy(current=>({...current,[item.id]:false}));
    }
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
      const highlights=Array.isArray(item.highlight_events)?item.highlight_events:[];
      return <article className="match-replay-item" key={item.id}>
        <div className="match-replay-info"><strong>{item.title}</strong><small>{item.replay_type==='rofl'?'.rofl 리플레이':video?'영상 파일':'YouTube 영상'}{item.file_size?' · '+formatSize(item.file_size):''} · {new Date(item.created_at).toLocaleString('ko-KR')}</small></div>
        <div className="match-replay-actions">
          {item.replay_type==='rofl' && mediaUrls[item.id] && <a className="btn ghost" href={mediaUrls[item.id]} target="_blank" rel="noreferrer" download={item.original_filename || 'replay.rofl'}><Download size={14}/> 다운로드</a>}
          {video && mediaUrls[item.id] && <a className="btn ghost" href={mediaUrls[item.id]} target="_blank" rel="noreferrer"><ExternalLink size={14}/> 새 창에서 보기</a>}
          {item.replay_type==='youtube' && <a className="btn ghost" href={item.external_url} target="_blank" rel="noreferrer"><ExternalLink size={14}/> YouTube 열기</a>}
          {canDelete && <button className="btn danger" type="button" disabled={busy} onClick={()=>removeReplay(item)}><Trash2 size={14}/> 삭제</button>}
        </div>
        {video && mediaUrls[item.id] && <video crossOrigin="anonymous" ref={node=>{videoRefs.current[item.id]=node;}} className="match-replay-video" src={mediaUrls[item.id]} controls preload="metadata">브라우저에서 이 영상을 재생할 수 없습니다.</video>}
        {item.replay_type==='youtube' && id && <div className="match-replay-youtube"><iframe src={'https://www.youtube-nocookie.com/embed/'+id} title={item.title} loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowFullScreen/></div>}
        {canUpload && <div className="match-highlight-tools">
          <div className="match-highlight-form">
            <label className="field">Riot 경기 ID<input value={matchIds[item.id] ?? item.riot_match_id ?? ''} onChange={e=>setMatchIds(current=>({...current,[item.id]:e.target.value}))} placeholder="비우면 최근 경기 자동 탐색" maxLength={40}/></label>
            <button className="btn primary" type="button" disabled={analysisBusy[item.id]} onClick={()=>analyzeHighlights(item)}><Sparkles size={14}/>{analysisBusy[item.id]?'분석 중…':'명장면 자동 분석'}</button>
          </div>
          <small className="match-highlight-hint">Riot 계정의 최근 경기를 자동 탐색합니다. 특정 경기를 분석하려면 Riot 경기 ID를 입력하세요.</small>
        </div>}
        {highlights.length>0 && <div className="match-highlight-list">
          <div className="match-highlight-heading"><strong><Sparkles size={15}/> 자동 선정 명장면 TOP {highlights.length}</strong><small>킬 집중도와 주요 오브젝트 기준</small></div>
          {highlights.map((highlight,index)=><div className="match-highlight-row" key={highlight.timestamp_ms+'-'+index}>
            <button type="button" className="match-highlight-jump" onClick={()=>jumpToHighlight(item,highlight)} disabled={!video}><span className="match-highlight-rank">{index+1}</span><span><strong>{highlight.title}</strong><small>{formatTime(highlight.timestamp_seconds)} · {highlight.description}</small></span></button>
            {video && <button type="button" className="btn ghost match-highlight-clip" disabled={Boolean(clipBusy[item.id])} onClick={()=>createHighlightClip(item,highlight)}><Scissors size={14}/>{clipBusy[item.id]===highlight.timestamp_ms?'클립 생성 중…':'클립 저장'}</button>}
          </div>)}
          {video && <small className="match-highlight-hint">클립 저장은 장면 길이만큼 브라우저에서 실시간 녹화하며 WebM 파일로 내려받습니다. 영상을 끝까지 재생할 수 있어야 합니다.</small>}
          {item.replay_type==='rofl' && <small className="match-highlight-hint">장면 시간은 확인할 수 있지만 .rofl 자체는 영상이 아니므로 클립 저장은 경기 영상 파일을 추가 등록한 뒤 이용할 수 있습니다.</small>}
        </div>}
      </article>;
    })}</div>}
  </section>;
}
