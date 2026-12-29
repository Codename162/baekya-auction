import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Trophy, Gavel, Users, Medal, Save, Plus, Trash2, Gamepad2 } from 'lucide-react';
import './PlayerProfiles.css';
import { getDiscordAvatarUrl } from './discordAvatar.js';

const GAME_OPTIONS = ['리그 오브 레전드', '발로란트', '오버워치 2', '에이펙스 레전드', '배틀그라운드', '이터널 리턴', '기타'];
const GAME_RULES = {
  '리그 오브 레전드': {
    ranks: ['아이언','브론즈','실버','골드','플래티넘','에메랄드','다이아몬드','마스터','그랜드마스터','챌린저'],
    divisions: ['4','3','2','1'],
    divisionUntil: ['아이언','브론즈','실버','골드','플래티넘','에메랄드','다이아몬드'],
    positions: ['탑','정글','미드','원딜','서포터']
  },
  '발로란트': {
    ranks: ['아이언','브론즈','실버','골드','플래티넘','다이아몬드','초월자','불멸','레디언트'],
    divisions: ['1','2','3'],
    divisionUntil: ['아이언','브론즈','실버','골드','플래티넘','다이아몬드','초월자','불멸'],
    positions: ['타격대','척후대','감시자','전략가']
  },
  '오버워치 2': {
    ranks: ['브론즈','실버','골드','플래티넘','다이아몬드','마스터','그랜드마스터','챔피언'],
    divisions: ['5','4','3','2','1'],
    divisionUntil: ['브론즈','실버','골드','플래티넘','다이아몬드','마스터','그랜드마스터','챔피언'],
    positions: ['돌격','공격','지원']
  },
  '에이펙스 레전드': {
    ranks: ['브론즈','실버','골드','플래티넘','다이아몬드','마스터','프레데터'],
    divisions: ['4','3','2','1'],
    divisionUntil: ['브론즈','실버','골드','플래티넘','다이아몬드'],
    positions: ['돌격','정찰','지원','컨트롤']
  },
  '배틀그라운드': {
    ranks: ['브론즈','실버','골드','플래티넘','다이아몬드','엘리트','마스터','서바이버'],
    divisions: ['5','4','3','2','1'],
    divisionUntil: ['브론즈','실버','골드','플래티넘','다이아몬드','엘리트'],
    positions: ['오더','엔트리','저격','서포트']
  },
  '이터널 리턴': {
    ranks: ['아이언','브론즈','실버','골드','플래티넘','다이아몬드','미스릴','데미갓','이터니티'],
    divisions: ['4','3','2','1'],
    divisionUntil: ['아이언','브론즈','실버','골드','플래티넘','다이아몬드'],
    positions: ['딜러','탱커','서포터','브루저']
  },
  '기타': { ranks: [], divisions: [], divisionUntil: [], positions: [] }
};
const FAVORITE_LABEL = {
  '발로란트': '선호 요원',
  '배틀그라운드': '선호 무기',
  '이터널 리턴': '주 실험체',
  '기타': '선호 캐릭터·무기'
};
const blankGame = game => ({ game, rank: '', tier: '', position: '', secondaryPosition: '', riotId: '', favorites: '', notes: '' });
const normalizeGame = item => ({
  ...blankGame(item.game || '기타'),
  ...item,
  rank: item.rank || item.tier || '',
  division: item.division || '',
  tier: item.tier || '',
  favorites: Array.isArray(item.favorites) ? item.favorites.join(', ') : (item.favorites || '')
});
const gameTier = g => {
  return g.rank || g.tier || '';
};
const gameRankLabel = g => [gameTier(g), g?.division].filter(Boolean).join(' ');
const profileGames = profile => Array.isArray(profile?.game_profiles) ? profile.game_profiles.map(normalizeGame) : [];
const legacyGames = player => {
  const saved = Array.isArray(player?.game_profiles) ? player.game_profiles : [];
  if (saved.length) return saved.map(normalizeGame);
  if (player?.main_position || player?.tier || (player?.favorite_champions || []).length) {
    return [normalizeGame({ game: '리그 오브 레전드', position: player.main_position, tier: player.tier, favorites: player.favorite_champions || [] })];
  }
  return [];
};
const serializeGames = games => (games || []).map(g => ({
  game: String(g.game || '기타').trim(),
  rank: String(g.rank || g.tier || '').trim(),
  division: String(g.division || '').trim(),
  tier: gameTier(g),
  grade: ['GOD','S','A','B','C','D'].includes(g.grade) ? g.grade : '',
  position: String(g.position || '').trim(),
  secondaryPosition: String(g.secondaryPosition || '').trim(),
  riotId: String(g.riotId || '').trim().slice(0, 40),
  favorites: [...new Set(String(g.favorites || '').split(',').map(s => s.trim()).filter(Boolean))].slice(0, 20),
  notes: String(g.notes || '').trim().slice(0, 240)
})).filter(g => g.game);

function GameProfileEditor({ games, onChange, busy, onSave, saveLabel = '프로필 저장', saveNotice = '', allowGradeEdit = false, editorTitle = '게임 프로필', editorDescription = '게임별 정보를 등록하고 수정할 수 있습니다.' }) {
  const nextAvailableGame = () => GAME_OPTIONS.find(game => !games.some(item => item.game === game)) || '기타';
  const [draft, setDraft] = useState(() => blankGame(nextAvailableGame()));
  const [editingIndex, setEditingIndex] = useState(null);
  const [formOpen, setFormOpen] = useState(games.length === 0);
  const [draftChanged, setDraftChanged] = useState(false);

  useEffect(() => {
    if (!games.length && editingIndex === null) setFormOpen(true);
    if (editingIndex === null && !games.some(item => item.game === draft.game)) return;
    if (editingIndex === null && games.some(item => item.game === draft.game)) {
      setDraft(blankGame(GAME_OPTIONS.find(game => !games.some(item => item.game === game)) || '기타'));
    }
  }, [games, editingIndex, draft.game]);

  const updateDraft = patch => {
    setDraftChanged(true);
    setDraft(current => ({ ...current, ...patch }));
  };
  const beginAdd = () => {
    setEditingIndex(null);
    setDraft(blankGame(nextAvailableGame()));
    setDraftChanged(false);
    setFormOpen(true);
  };
  const beginEdit = index => {
    setEditingIndex(index);
    setDraft(normalizeGame(games[index]));
    setDraftChanged(false);
    setFormOpen(true);
  };
  const removeGame = index => {
    onChange(games.filter((_, i) => i !== index));
    if (editingIndex === index) {
      setEditingIndex(null);
      setDraft(blankGame(nextAvailableGame()));
      setFormOpen(false);
    }
  };
  const addToList = () => {
    const normalized = normalizeGame(draft);
    if (!normalized.game) return;
    if (games.some((item, i) => item.game === normalized.game && i !== editingIndex)) {
      window.alert('같은 게임은 한 번만 등록할 수 있습니다.');
      return;
    }
    if (editingIndex === null) onChange([...games, normalized]);
    else onChange(games.map((item, i) => i === editingIndex ? normalized : item));
    setEditingIndex(null);
    const remaining = GAME_OPTIONS.find(game => game !== normalized.game && !games.some(item => item.game === game));
    setDraft(blankGame(remaining || '기타'));
    setDraftChanged(false);
    setFormOpen(false);
  };

  const saveAll = () => {
    let nextGames = games;
    if (formOpen && draftChanged) {
      const normalized = normalizeGame(draft);
      const duplicate = games.some((item, index) => item.game === normalized.game && index !== editingIndex);
      if (duplicate) {
        window.alert('같은 게임은 한 번만 등록할 수 있습니다.');
        return;
      }
      nextGames = editingIndex === null
        ? [...games, normalized]
        : games.map((item, index) => index === editingIndex ? normalized : item);
      onChange(nextGames);
    }
    onSave(nextGames);
  };

  const g = draft;
  const rules = GAME_RULES[g.game] || GAME_RULES['기타'];
  const rankValue = g.rank || g.tier || '';

  return <div className="global-profile-editor">
    <div className="profile-game-editor-heading">
      <div><strong>{editorTitle}</strong><p className="tiny">{editorDescription}</p></div>
      <button className="btn ghost" type="button" onClick={beginAdd} disabled={games.length >= GAME_OPTIONS.length}><Plus size={14}/> 게임 추가</button>
    </div>
    {games.length > 0 && <div className="profile-added-games">
      {games.map((item, index) => <div className="profile-added-game" key={item.game + index}>
        <div><strong>{item.game}</strong><span>{item.grade ? (item.grade === 'GOD' ? 'GOD · ' : item.grade + ' 등급 · ') : ''}{gameRankLabel(item) || '티어 미설정'}{item.position ? ' · 주 ' + item.position : ''}{item.secondaryPosition ? ' · 부 ' + item.secondaryPosition : ''}{item.riotId ? ' · 라이엇 ID ' + item.riotId : ''}</span></div>
        <div className="profile-added-game-actions"><button className="btn ghost" type="button" onClick={() => beginEdit(index)}>수정</button><button className="btn danger" type="button" onClick={() => removeGame(index)}><Trash2 size={12}/> 삭제</button></div>
      </div>)}
    </div>}
    {formOpen && <div className="profile-game-editor">
      <div className="profile-game-editor-top"><strong>{editingIndex === null ? '게임 정보 입력' : '게임 정보 수정'}</strong><button className="btn ghost" type="button" onClick={() => { setFormOpen(false); setEditingIndex(null); }}>닫기</button></div>
      <label className="field">게임
        <select value={g.game} onChange={e => updateDraft({ game: e.target.value, rank: '', tier: '', position: '', secondaryPosition: '', riotId: ['리그 오브 레전드', '발로란트'].includes(e.target.value) ? g.riotId : '' })}>
          {GAME_OPTIONS.map(game => <option key={game} value={game} disabled={games.some((item, i) => i !== editingIndex && item.game === game)}>{game}</option>)}
        </select>
      </label>
      {['리그 오브 레전드', '발로란트'].includes(g.game) && <label className="field">라이엇 ID
        <input value={g.riotId || ''} maxLength={40} onChange={e => updateDraft({ riotId: e.target.value })} placeholder="예: Baekya#KR1" autoComplete="off" />
        <small className="tiny">게임 내 이름과 태그를 함께 입력해 주세요. 예: 이름#태그</small>
      </label>}
      {g.game === '기타' ? <>
        <label className="field">티어 / 랭크<input value={g.rank || g.tier || ''} maxLength={40} onChange={e => updateDraft({ rank: e.target.value, tier: e.target.value, division: '' })} placeholder="직접 입력"/></label>
        <label className="field">주 포지션 / 역할<input value={g.position || ''} maxLength={50} onChange={e => updateDraft({ position: e.target.value, secondaryPosition: e.target.value === g.secondaryPosition ? '' : g.secondaryPosition })} placeholder="직접 입력"/></label>
        <label className="field">부 포지션 / 역할<input value={g.secondaryPosition || ''} maxLength={50} onChange={e => updateDraft({ secondaryPosition: e.target.value })} placeholder="직접 입력 (선택)"/></label>
      </> : <>
        <label className="field">티어
          <select value={rankValue} onChange={e => updateDraft({ rank: e.target.value, tier: e.target.value })}>
            <option value="">티어 선택</option>
            {rules.ranks.map(rank => <option key={rank} value={rank}>{rank}</option>)}
            {rankValue && !rules.ranks.includes(rankValue) && <option value={rankValue}>{rankValue}</option>}
          </select>
        </label>
        <label className="field">주 포지션 / 역할
          <select value={g.position || ''} onChange={e => updateDraft({ position: e.target.value })}>
            <option value="">포지션 선택</option>
            {rules.positions.map(position => <option key={position} value={position}>{position}</option>)}
            {g.position && !rules.positions.includes(g.position) && <option value={g.position}>{g.position}</option>}
          </select>
        </label>
        <label className="field">부 포지션 / 역할
          <select value={g.secondaryPosition || ''} onChange={e => updateDraft({ secondaryPosition: e.target.value })}>
            <option value="">부 포지션 선택 (선택)</option>
            {rules.positions.filter(position => position !== g.position).map(position => <option key={position} value={position}>{position}</option>)}
            {g.secondaryPosition && !rules.positions.includes(g.secondaryPosition) && <option value={g.secondaryPosition}>{g.secondaryPosition}</option>}
          </select>
        </label>
      </>}
      {allowGradeEdit && <label className="field">관리자 지정 등급
        <select value={g.grade || ''} onChange={e => updateDraft({ grade: e.target.value })}>
          <option value="">등급 미설정</option>
          {['GOD','S','A','B','C','D'].map(grade => <option key={grade} value={grade}>{grade === 'GOD' ? 'GOD' : grade + ' 등급'}</option>)}
        </select>
        <small className="tiny">이 등급은 해당 게임 경매에 표시됩니다.</small>
      </label>}
      <label className="field">{FAVORITE_LABEL[g.game] || '선호 캐릭터'} (쉼표로 구분)
        <input maxLength="500" value={g.favorites || ''} onChange={e => updateDraft({ favorites: e.target.value })} placeholder={g.game === '발로란트' ? '예: 제트, 레이나, 소바' : g.game === '배틀그라운드' ? '예: M416, 베릴, AWM' : '예: 선호 캐릭터나 주력 선택지'}/>
      </label>
      <label className="field">추가 소개<textarea maxLength="240" rows="2" value={g.notes || ''} onChange={e => updateDraft({ notes: e.target.value })} placeholder="플레이 스타일이나 팀원에게 알리고 싶은 내용을 적어 주세요."/></label>
      <button className="btn primary full" type="button" onClick={addToList}>{editingIndex === null ? '이 게임 추가' : '수정 내용 적용'}</button>
    </div>}
    {!games.length && !formOpen && <div className="empty">아직 등록된 게임이 없습니다. 게임 추가를 눌러 시작하세요.</div>}
    <button className="btn primary full" type="button" disabled={busy} onClick={saveAll}><Save size={14}/>{busy ? '저장 중…' : saveLabel}</button>
    {saveNotice && <div className="profile-save-success" role="status"><span>✓</span><div><strong>저장 완료</strong><small>{saveNotice}</small></div></div>}
  </div>;
}

function DiscordAvatar({ profile, authUser = null, name = '', className = 'profile-discord-avatar' }) {
  const src = getDiscordAvatarUrl(profile, authUser);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  return src && !failed
    ? <img className={className} src={src} alt={name ? name + ' 디스코드 프로필 사진' : ''} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)}/>
    : <span className={className + ' profile-discord-avatar-fallback'} aria-label={name ? name + ' 프로필 기본 이미지' : '기본 프로필 이미지'}>{(name || '?').slice(0,1).toUpperCase()}</span>;
}

export default function PlayerProfiles({ supabase, roomId, players = [], teams = [], history = [], isAdmin = false, session = null, onRefresh }) {
  const [tournamentResults, setTournamentResults] = useState([]);
  const [careerResults, setCareerResults] = useState([]);
  const [careerParticipants, setCareerParticipants] = useState([]);
  const [careerPodiums, setCareerPodiums] = useState([]);
  const [search, setSearch] = useState('');
  const [gameFilter, setGameFilter] = useState('전체');
  const [selectedMember, setSelectedMember] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState('');
  const [globalProfiles, setGlobalProfiles] = useState({});
  const [publicProfiles, setPublicProfiles] = useState([]);
  const [roomGroups, setRoomGroups] = useState([]);
  const [adminProfiles, setAdminProfiles] = useState([]);
  const [adminSearch, setAdminSearch] = useState('');
  const [adminPage, setAdminPage] = useState(1);
  const ADMIN_PAGE_SIZE = 8;
  const [myGames, setMyGames] = useState([]);
  const [savedMyGames, setSavedMyGames] = useState([]);
  const [mySaveNotice, setMySaveNotice] = useState('');
  const [myProfileLoaded, setMyProfileLoaded] = useState(false);
  const myProfileDirtyRef = useRef(false);
  const myUserId = session?.user?.id || '';

  // Load the signed-in user's saved profile independently from room/player updates.
  // Keep the editor mounted while other members' profiles or auction participants refresh.
  useEffect(() => {
    let cancelled = false;
    async function loadMyProfile() {
      if (!supabase || !myUserId) {
        setMyGames([]);
        setSavedMyGames([]);
        setMyProfileLoaded(true);
        return;
      }
      const { data, error: profileError } = await supabase
        .from('profiles')
        .select('id,discord_username,avatar_url,game_profiles')
        .eq('id', myUserId)
        .maybeSingle();
      if (cancelled) return;
      if (profileError) {
        setError('저장된 선수 프로필을 불러오지 못했습니다: ' + profileError.message);
        setMyProfileLoaded(true);
        return;
      }
      const ownGames = data ? profileGames(data) : [];
      setGlobalProfiles(prev => ({ ...prev, ...(data ? { [myUserId]: data } : {}) }));
      if (!myProfileDirtyRef.current) setMyGames(ownGames);
      setSavedMyGames(ownGames);
      setMyProfileLoaded(true);
    }
    setMyProfileLoaded(false);
    loadMyProfile();
    const handleRealtime = event => {
      if (event.detail?.table === 'profiles') loadMyProfile();
    };
    window.addEventListener('baekya:data-changed', handleRealtime);
    return () => {
      cancelled = true;
      window.removeEventListener('baekya:data-changed', handleRealtime);
    };
  }, [supabase, myUserId]);

  // Load all registered game profiles for the member directory. RLS allows signed-in members to read these public profile fields.
  useEffect(() => {
    let cancelled = false;
    async function loadPublicProfiles() {
      if (!supabase || !myUserId) { setPublicProfiles([]); return; }
      const { data, error: queryError } = await supabase.from('profiles')
        .select('id,discord_username,avatar_url,game_profiles')
        .order('discord_username', { ascending: true });
      if (cancelled) return;
      if (queryError) { setError('공개 선수 프로필을 불러오지 못했습니다: ' + queryError.message); return; }
      const rows = data || [];
      setPublicProfiles(rows);
      setGlobalProfiles(prev => ({ ...prev, ...Object.fromEntries(rows.map(row => [row.id, row])) }));
    }
    loadPublicProfiles();
    const handleRealtime = event => { if (event.detail?.table === 'profiles') loadPublicProfiles(); };
    window.addEventListener('baekya:data-changed', handleRealtime);
    return () => { cancelled = true; window.removeEventListener('baekya:data-changed', handleRealtime); };
  }, [supabase, myUserId]);

  // Load every auction room and its entrants so profiles can be browsed room by room.
  useEffect(() => {
    let cancelled = false;
    async function loadRoomGroups() {
      if (!supabase) return;
      const [{ data: roomRows, error: roomsError }, { data: playerRows, error: playersError }] = await Promise.all([
        supabase.from('rooms').select('id,name,game,room_type,status,created_at').eq('room_type', 'auction').order('created_at', { ascending: false }),
        supabase.from('players').select('id,room_id,name,discord_user_id,status,is_captain,game_profiles').order('created_at', { ascending: true })
      ]);
      if (cancelled) return;
      if (roomsError || playersError) { setError('경매방별 참가 프로필을 불러오지 못했습니다: ' + (roomsError || playersError).message); return; }
      // Keep team captains in the room roster: they are part of the room and have their own game profiles.
      const activeRows = (playerRows || []).filter(player => player.status !== 'withdrawn');
      setRoomGroups((roomRows || []).map(roomItem => ({ ...roomItem, players: activeRows.filter(player => player.room_id === roomItem.id) })).filter(group => group.players.length));
      const ids = [...new Set(activeRows.map(player => player.discord_user_id).filter(Boolean))];
      if (ids.length) {
        const { data: profileRows, error: profilesError } = await supabase.from('profiles').select('id,discord_username,avatar_url,game_profiles').in('id', ids);
        if (!cancelled && !profilesError) setGlobalProfiles(prev => ({ ...prev, ...Object.fromEntries((profileRows || []).map(row => [row.id, row])) }));
      }
    }
    loadRoomGroups();
    const handleRealtime = event => { if (['players', 'rooms', 'profiles'].includes(event.detail?.table)) loadRoomGroups(); };
    window.addEventListener('baekya:data-changed', handleRealtime);
    return () => { cancelled = true; window.removeEventListener('baekya:data-changed', handleRealtime); };
  }, [supabase]);
  // Load profiles needed for player cards separately. This effect never controls
  // the personal editor's loading state, so room roster changes cannot clear drafts.
  const playerProfileIdsKey = [...new Set(players.map(player => player.discord_user_id).filter(Boolean))].sort().join(',');
  useEffect(() => {
    let cancelled = false;
    async function loadPlayerProfiles() {
      if (!supabase || !myUserId) return;
      const ids = [...new Set([myUserId, ...playerProfileIdsKey.split(',').filter(Boolean)])];
      const { data, error: profileError } = await supabase
        .from('profiles')
        .select('id,discord_username,avatar_url,game_profiles')
        .in('id', ids);
      if (cancelled) return;
      if (profileError) {
        setError('선수 프로필 정보를 불러오지 못했습니다: ' + profileError.message);
        return;
      }
      setGlobalProfiles(prev => ({ ...prev, ...Object.fromEntries((data || []).map(row => [row.id, row])) }));
    }
    loadPlayerProfiles();
    const handleRealtime = event => {
      if (event.detail?.table === 'profiles') loadPlayerProfiles();
    };
    window.addEventListener('baekya:data-changed', handleRealtime);
    return () => {
      cancelled = true;
      window.removeEventListener('baekya:data-changed', handleRealtime);
    };
  }, [supabase, myUserId, playerProfileIdsKey]);

  useEffect(() => {
    let cancelled = false;
    async function loadAllMemberProfiles() {
      if (!isAdmin || !supabase) { setAdminProfiles([]); return; }
      const { data, error: queryError } = await supabase.from('profiles')
        .select('id,discord_username,avatar_url,game_profiles')
        .order('discord_username', { ascending: true });
      if (cancelled) return;
      if (queryError) {
        setError('전체 멤버 프로필을 불러오지 못했습니다: ' + queryError.message);
        setAdminProfiles([]);
      } else {
        setAdminProfiles(data || []);
      }
    }
    loadAllMemberProfiles();
    const handleRealtime = event => {
      if (event.detail?.table === 'profiles') loadAllMemberProfiles();
    };
    window.addEventListener('baekya:data-changed', handleRealtime);
    return () => {
      cancelled = true;
      window.removeEventListener('baekya:data-changed', handleRealtime);
    };
  }, [supabase, isAdmin]);

  useEffect(() => {
    let cancelled = false;
    async function loadCareerRecords() {
      if (!supabase) return;
      const [{ data: resultRows, error: resultError }, { data: participantRows, error: participantError }, { data: podiumRows, error: podiumError }] = await Promise.all([
        supabase.from('tournament_results').select('id,room_id,title,event_date,team_a,team_b,winner,mvp,mvp_user_id,mvp_player_id').order('event_date', { ascending: false }),
        supabase.from('tournament_result_participants').select('result_id,room_id,player_id,user_id,member_name,team_name,outcome,created_at').order('created_at', { ascending: false }),
        supabase.from('tournament_podiums').select('id,room_id,tournament_name,event_date,first_team,second_team,third_team').order('event_date', { ascending: false })
      ]);
      if (cancelled) return;
      if (resultError || participantError || podiumError) {
        setError('개인 대회 기록을 불러오지 못했습니다: ' + (resultError || participantError || podiumError).message);
        return;
      }
      setCareerResults(resultRows || []);
      setCareerParticipants(participantRows || []);
      setCareerPodiums(podiumRows || []);
    }
    loadCareerRecords();
    const handleRealtime = event => {
      if (['tournament_results', 'tournament_result_participants', 'tournament_podiums'].includes(event.detail?.table)) loadCareerRecords();
    };
    window.addEventListener('baekya:data-changed', handleRealtime);
    return () => { cancelled = true; window.removeEventListener('baekya:data-changed', handleRealtime); };
  }, [supabase]);

  useEffect(() => {
    let cancelled = false;
    async function loadResults() {
      if (!supabase || !roomId) { setTournamentResults([]); return; }
      setLoading(true); setError('');
      const { data, error: queryError } = await supabase.from('tournament_results').select('id,title,event_date,team_a,team_b,winner,mvp,score_a,score_b').eq('room_id', roomId).order('event_date', { ascending: false });
      if (cancelled) return;
      if (queryError) setError('대회 기록을 불러오지 못했습니다: ' + queryError.message);
      else setTournamentResults(data || []);
      setLoading(false);
    }
    loadResults();
    const handleRealtime = event => {
      if (event.detail?.table === 'tournament_results') loadResults();
    };
    window.addEventListener('baekya:data-changed', handleRealtime);
    return () => {
      cancelled = true;
      window.removeEventListener('baekya:data-changed', handleRealtime);
    };
  }, [supabase, roomId]);

  const filteredAdminProfiles = useMemo(() => adminProfiles.filter(member => (member.discord_username || '').toLowerCase().includes(adminSearch.trim().toLowerCase())), [adminProfiles, adminSearch]);
  const directoryMembers = useMemo(() => {
    const grouped = new Map();
    publicProfiles.forEach(account => {
      const games = profileGames(account);
      if (!games.length) return;
      grouped.set(account.id, { id:account.id, discord_user_id:account.id, name:account.discord_username || '이름 없는 멤버', avatar:account, games, rooms:[], playerIds:[], isCaptain:false });
    });
    roomGroups.forEach(roomItem => roomItem.players.forEach(player => {
      const key = player.discord_user_id || 'player:' + player.id;
      const account = globalProfiles[player.discord_user_id] || null;
      const current = grouped.get(key) || { id:key, discord_user_id:player.discord_user_id || '', name:account?.discord_username || player.name || '이름 없는 멤버', avatar:account, games:profileGames(account?.game_profiles?.length ? account : {game_profiles:player.game_profiles}), rooms:[], playerIds:[], isCaptain:false };
      current.playerIds.push(player.id);
      current.rooms.push({id:roomItem.id,name:roomItem.name,game:roomItem.game || '게임 미지정',status:player.status || 'unknown',isCaptain:!!player.is_captain});
      current.isCaptain = current.isCaptain || !!player.is_captain;
      if (!current.avatar && account) current.avatar = account;
      if (!current.games.length) current.games = profileGames({game_profiles:player.game_profiles});
      grouped.set(key,current);
    }));
    return [...grouped.values()].filter(member => member.name.toLowerCase().includes(search.trim().toLowerCase()))
      .filter(member => gameFilter === '전체' || member.games.some(game => game.game === gameFilter))
      .sort((a,b) => a.name.localeCompare(b.name,'ko'));
  }, [publicProfiles,roomGroups,globalProfiles,search,gameFilter]);
  const directoryGameOptions = useMemo(() => ['전체',...new Set(roomGroups.flatMap(group => group.players.flatMap(player => {
    const account=globalProfiles[player.discord_user_id];
    return profileGames(account?.game_profiles?.length ? account : {game_profiles:player.game_profiles}).map(game=>game.game);
  })))], [roomGroups,globalProfiles]);

  const selectedMemberCareer = useMemo(() => {
    if (!selectedMember) return null;
    const playerIds = selectedMember.playerIds || [];
    const memberRows = careerParticipants.filter(row => selectedMember.discord_user_id
      ? row.user_id === selectedMember.discord_user_id
      : playerIds.includes(row.player_id));
    const resultById = new Map(careerResults.map(result => [result.id, result]));
    const matchHistory = memberRows.map(row => ({ ...row, result: resultById.get(row.result_id) })).filter(row => row.result);
    const mvpHistory = careerResults.filter(result => selectedMember.discord_user_id
      ? result.mvp_user_id === selectedMember.discord_user_id
      : playerIds.includes(result.mvp_player_id));
    const memberPodiums = careerPodiums.flatMap(podium => {
      const matchingRow = memberRows.find(row => {
        if (row.room_id !== podium.room_id) return false;
        const match = resultById.get(row.result_id);
        const sameEvent = match && (match.title === podium.tournament_name || match.title.includes(podium.tournament_name) || podium.tournament_name.includes(match.title));
        return sameEvent && [podium.first_team, podium.second_team, podium.third_team].filter(Boolean).includes(row.team_name);
      });
      if (!matchingRow) return [];
      const place = matchingRow.team_name === podium.first_team ? 1 : matchingRow.team_name === podium.second_team ? 2 : 3;
      return [{ ...podium, place }];
    });
    const wins = memberRows.filter(row => row.outcome === 'win').length;
    const losses = memberRows.filter(row => row.outcome === 'loss').length;
    const draws = memberRows.filter(row => row.outcome === 'draw').length;
    const total = wins + losses + draws;
    return { total, wins, losses, draws, winRate: total ? Math.round(wins / total * 100) : 0, mvps: mvpHistory.length, matchHistory: matchHistory.slice(0, 8), mvpHistory: mvpHistory.slice(0, 8), podiumHistory: memberPodiums.slice(0, 8) };
  }, [selectedMember, careerParticipants, careerResults, careerPodiums]);

  const adminPageCount = Math.max(1, Math.ceil(filteredAdminProfiles.length / ADMIN_PAGE_SIZE));
  const visibleAdminProfiles = filteredAdminProfiles.slice((adminPage - 1) * ADMIN_PAGE_SIZE, adminPage * ADMIN_PAGE_SIZE);

  const cards = useMemo(() => players.filter(p => p.status !== 'withdrawn').map(player => {
    const auctionRecords = history.filter(h => h.player_id === player.id);
    const soldRecord = auctionRecords.find(h => h.team_id === player.team_id) || auctionRecords[0];
    const mvpCount = tournamentResults.filter(r => (r.mvp || '').trim().toLowerCase() === player.name.trim().toLowerCase()).length;
    const team = teams.find(t => t.id === player.team_id);
    const wins = tournamentResults.filter(r => r.winner && r.winner !== '무승부' && r.winner === team?.name).length;
    const appearances = tournamentResults.filter(r => r.team_a === team?.name || r.team_b === team?.name).length;
    const global = globalProfiles[player.discord_user_id];
    return { ...player, game_profiles: global?.game_profiles?.length ? global.game_profiles : player.game_profiles, teamName: team?.name || (player.status === 'available' ? '미배정' : '팀 미확인'), auctionRecords, soldRecord, mvpCount, wins, appearances };
  }).filter(p => p.name.toLowerCase().includes(search.trim().toLowerCase())), [players, history, teams, tournamentResults, search, globalProfiles]);

  async function saveMyProfile(gamesToSave = myGames) {
    if (!myUserId) { setError('디스코드 로그인이 필요합니다.'); return; }
    const game_profiles = serializeGames(gamesToSave);
    if (new Set(game_profiles.map(g => g.game)).size !== game_profiles.length) { setError('같은 게임은 한 번만 등록할 수 있습니다.'); return; }
    setBusyId('me'); setError(''); setNotice(''); setMySaveNotice('');
    try {
      const { data: saveResult, error: saveError } = await supabase.rpc('save_my_game_profiles', { p_game_profiles: game_profiles });
      if (saveError) throw saveError;
      if (!saveResult?.success) throw new Error('프로필 저장 결과를 확인하지 못했습니다. 다시 시도해 주세요.');
      setGlobalProfiles(prev => ({ ...prev, [myUserId]: { ...(prev[myUserId] || {}), id: myUserId, game_profiles } }));
      setMyGames(game_profiles.map(normalizeGame));
      setSavedMyGames(game_profiles.map(normalizeGame));
      myProfileDirtyRef.current = false;
      setMySaveNotice('저장되었습니다. 앞으로 참여하는 방에도 자동으로 적용됩니다.');
      if (onRefresh) await onRefresh();
    } catch (e) { setError(e.message || '프로필 저장에 실패했습니다.'); }
    finally { setBusyId(''); }
  }

  async function saveOtherProfile(player, games) {
    if (!isAdmin || !player.discord_user_id) return;
    const game_profiles = serializeGames(games);
    if (new Set(game_profiles.map(g => g.game)).size !== game_profiles.length) {
      setError('같은 게임은 한 번만 등록할 수 있습니다.');
      return;
    }
    setBusyId(player.id); setError(''); setNotice('');
    try {
      const { data: saveResult, error: saveError } = await supabase.rpc('save_member_game_profiles', {
        p_user_id: player.discord_user_id,
        p_room_id: roomId,
        p_game_profiles: game_profiles
      });
      if (saveError) throw saveError;
      if (!saveResult?.success) throw new Error('프로필 저장 결과를 확인하지 못했습니다. 다시 시도해 주세요.');
      setGlobalProfiles(prev => ({ ...prev, [player.discord_user_id]: { ...(prev[player.discord_user_id] || {}), game_profiles } }));
      setNotice(player.name + ' 선수의 프로필을 저장했습니다.');
      if (onRefresh) await onRefresh();
    } catch (e) { setError(e.message || '프로필 저장에 실패했습니다.'); }
    finally { setBusyId(''); }
  }

  async function saveGlobalMemberProfile(member, games) {
    if (!isAdmin || !member?.id) return;
    const game_profiles = serializeGames(games);
    if (new Set(game_profiles.map(g => g.game)).size !== game_profiles.length) {
      setError('같은 게임은 한 번만 등록할 수 있습니다.');
      return;
    }
    setBusyId(member.id); setError(''); setNotice('');
    try {
      const { data: saveResult, error: saveError } = await supabase.rpc('admin_save_member_game_profiles', {
        p_user_id: member.id,
        p_game_profiles: game_profiles
      });
      if (saveError) throw saveError;
      if (!saveResult?.success) throw new Error('프로필 저장 결과를 확인하지 못했습니다. 다시 시도해 주세요.');
      setGlobalProfiles(prev => ({ ...prev, [member.id]: { ...(prev[member.id] || {}), ...member, game_profiles } }));
      setAdminProfiles(prev => prev.map(item => item.id === member.id ? { ...item, game_profiles } : item));
      setNotice((member.discord_username || '멤버') + '님의 게임별 프로필 등급을 저장했습니다.');
      if (onRefresh) await onRefresh();
    } catch (e) { setError(e.message || '프로필 저장에 실패했습니다.'); }
    finally { setBusyId(''); }
  }

  return <section className="player-profiles">
    <div className="panel player-profiles-intro">
      <div><p className="eyebrow">BAEKYA PLAYER HUB</p><h3>선수 프로필</h3><p className="muted">게임별 티어와 포지션을 저장하면 새로운 대회·경매 방에도 자동으로 이어집니다.</p></div>
      <span className="pill">{cards.length}명</span>
    </div>
    <div className="panel my-global-profile">
      <div className="panelhead"><div><p className="eyebrow">MY PLAYER DATA</p><h3><Gamepad2 size={18}/> 내 선수 프로필</h3><p className="tiny">계정에 저장되는 정보입니다. 방을 옮기거나 새 대회에 참가해도 유지됩니다.</p></div><span className="pill">계정 영구 저장</span></div>
      {myProfileLoaded ? <>
        <div className="saved-profile-section">
          <div className="saved-profile-heading"><div><strong>저장 완료된 프로필</strong><p className="tiny">현재 계정에 저장되어 있는 게임 정보입니다.</p></div><span className="saved-profile-count">{savedMyGames.length}개 게임</span></div>
          {savedMyGames.length ? <div className="saved-profile-grid">{savedMyGames.map((g,index) => <article className="saved-profile-card" key={(g.game||'game')+index}>
            <div className="saved-profile-card-top"><strong>{g.game}</strong><span>✓ 저장됨</span></div>
            {g.grade && <div className={`saved-profile-rank profile-admin-grade grade-${g.grade}`}>{g.grade === 'GOD' ? 'GOD' : g.grade + ' 등급'}</div>}{gameTier(g) && <div className="saved-profile-rank">{gameRankLabel(g)}</div>}
            {g.position && <p><span>주 포지션</span>{g.position}</p>}{g.secondaryPosition && <p><span>부 포지션</span>{g.secondaryPosition}</p>}
            {g.favorites && <p><span>{FAVORITE_LABEL[g.game]||'선호 항목'}</span>{Array.isArray(g.favorites) ? g.favorites.join(' · ') : g.favorites}</p>}
            {g.notes && <p><span>소개</span>{g.notes}</p>}
          </article>)}</div> : <div className="saved-profile-empty">아직 저장된 게임 프로필이 없습니다. 아래에서 게임 정보를 등록해 주세요.</div>}
        </div>
        <div className="profile-editor-divider"><strong>프로필 등록 및 수정</strong><span>수정한 내용은 저장 버튼을 눌러야 반영됩니다.</span></div>
        <GameProfileEditor games={myGames} onChange={next => { myProfileDirtyRef.current = true; setMyGames(next); setMySaveNotice(''); }} busy={busyId === 'me'} onSave={saveMyProfile} saveNotice={mySaveNotice} allowGradeEdit={isAdmin} editorTitle="내 게임 프로필 편집" editorDescription="게임을 선택해 티어와 포지션을 입력하세요. 수정 후 변경사항 저장을 누르면 완료됩니다." saveLabel="내 프로필 저장"/>
      </> : <p className="muted">저장된 프로필을 불러오는 중…</p>}
    </div>
    <section className="member-directory">
      <div className="member-directory-heading"><div><p className="eyebrow">BAEKYA MEMBER DIRECTORY</p><h3>멤버 프로필 둘러보기</h3><p className="tiny">멤버를 선택하면 게임별 정보와 백야 활동 내역을 자세히 볼 수 있습니다.</p></div><span className="pill">{directoryMembers.length}명</span></div>
      <div className="member-game-filters" role="group" aria-label="게임별 프로필 필터">{directoryGameOptions.map(game=><button type="button" key={game} className={'profile-filter '+(gameFilter===game?'active':'')} onClick={()=>setGameFilter(game)}>{game}</button>)}</div>
      {directoryMembers.length ? <div className="member-directory-grid">{directoryMembers.map(member=><button type="button" className="member-directory-card" key={member.id} onClick={()=>setSelectedMember(member)}>
        <span className="member-directory-card-top"><DiscordAvatar profile={member.avatar} name={member.name}/><span className="member-detail-arrow">↗</span></span>
        <strong>{member.name}</strong><span className="member-directory-meta">{member.isCaptain?'팀장 경험 있음':'백야 멤버'} · {member.rooms.length}개 방 참여</span>
        <span className="member-directory-game-tags">{member.games.length?member.games.slice(0,3).map(game=><i key={game.game}>{game.game} · {gameRankLabel(game)||'티어 미등록'}</i>):<i>프로필 준비 중</i>}</span>
        <span className="member-directory-card-foot">상세 프로필 보기 <b>→</b></span>
      </button>)}</div>:<div className="empty">조건에 맞는 멤버가 없습니다.</div>}
    </section>
    {selectedMember && <div className="member-detail-backdrop" role="presentation" onMouseDown={event=>{if(event.target===event.currentTarget)setSelectedMember(null);}}>
      <section className="member-detail-panel" role="dialog" aria-modal="true" aria-label={selectedMember.name+' 상세 프로필'}>
        <div className="member-detail-header"><div className="member-detail-identity"><DiscordAvatar profile={selectedMember.avatar} name={selectedMember.name} className="member-detail-avatar"/><div><p className="eyebrow">BAEKYA PLAYER PROFILE</p><h3>{selectedMember.name}</h3><span>{selectedMember.discord_user_id?'백야 계정 연동 멤버':'경매 참가 기록 기반 멤버'}</span></div></div><button type="button" className="btn ghost" onClick={()=>setSelectedMember(null)}>닫기 ✕</button></div>
        <div className="member-detail-summary"><div><small>참여한 방</small><strong>{selectedMember.rooms.length}</strong></div><div><small>등록 게임</small><strong>{selectedMember.games.length}</strong></div><div><small>팀장 참여</small><strong>{selectedMember.rooms.filter(room=>room.isCaptain).length}</strong></div></div>
        <div className="member-detail-section member-career-section">
          <div className="member-detail-section-title"><h4>백야 대회 전적</h4><span>개인 누적 기록</span></div>
          <div className="member-career-stats">
            <div><small>참가 경기</small><strong>{selectedMemberCareer?.total || 0}</strong></div>
            <div><small>승리</small><strong>{selectedMemberCareer?.wins || 0}</strong></div>
            <div><small>패배</small><strong>{selectedMemberCareer?.losses || 0}</strong></div>
            <div><small>승률</small><strong>{selectedMemberCareer?.winRate || 0}%</strong></div>
            <div className="member-career-mvp"><small>MVP 수상</small><strong>{selectedMemberCareer?.mvps || 0}회</strong></div>
          </div>
          {selectedMemberCareer?.podiumHistory.length > 0 && <div className="member-career-podiums"><strong>대회 입상 기록</strong>{selectedMemberCareer.podiumHistory.map(item=><span key={item.id}>{item.place===1?'🥇 우승':item.place===2?'🥈 준우승':'🥉 3위'} · {item.tournament_name} · {item.event_date}</span>)}</div>}
          <div className="member-career-history-grid">
            <div><strong>최근 참가 경기</strong>{selectedMemberCareer?.matchHistory.length ? selectedMemberCareer.matchHistory.map(row=><article key={row.result_id}><span>{row.result.title}</span><small>{row.result.event_date} · {row.team_name} · {row.outcome==='win'?'승리':row.outcome==='draw'?'무승부':'패배'}</small></article>) : <p className="tiny">연결된 참가 기록이 아직 없습니다.</p>}</div>
            <div><strong>MVP 수상 이력</strong>{selectedMemberCareer?.mvpHistory.length ? selectedMemberCareer.mvpHistory.map(row=><article key={row.id}><span>{row.title}</span><small>{row.event_date} · {row.mvp}</small></article>) : <p className="tiny">아직 MVP 수상 기록이 없습니다.</p>}</div>
          </div>
        </div>
        <div className="member-detail-section"><div className="member-detail-section-title"><h4>게임별 프로필</h4><span>{selectedMember.games.length}개</span></div>
          {selectedMember.games.length?<div className="member-detail-game-grid">{selectedMember.games.map(game=><article className="member-detail-game" key={game.game}><div className="member-detail-game-top"><strong>{game.game}</strong>{game.grade&&<span className={'profile-admin-grade grade-'+game.grade}>{game.grade==='GOD'?'GOD':game.grade+' 등급'}</span>}</div><div className="member-detail-rank">{gameRankLabel(game) || '티어 미등록'}</div><dl>
            {game.position&&<div><dt>주 포지션</dt><dd>{game.position}</dd></div>}{game.secondaryPosition&&<div><dt>부 포지션</dt><dd>{game.secondaryPosition}</dd></div>}{game.riotId&&<div><dt>Riot ID</dt><dd>{game.riotId}</dd></div>}{game.favorites&&<div><dt>{FAVORITE_LABEL[game.game]||'선호 항목'}</dt><dd>{Array.isArray(game.favorites)?game.favorites.join(' · '):game.favorites}</dd></div>}{game.notes&&<div><dt>소개</dt><dd>{game.notes}</dd></div>}
          </dl></article>)}</div>:<div className="empty">아직 공개할 게임 프로필이 등록되지 않았습니다.</div>}
        </div>
        <div className="member-detail-section"><div className="member-detail-section-title"><h4>백야 활동 기록</h4><span>{selectedMember.rooms.length}개 방</span></div><div className="member-detail-room-list">{selectedMember.rooms.map((room,index)=><div className="member-detail-room" key={room.id+'-'+index}><div><strong>{room.name}</strong><span>{room.game} · {room.isCaptain?'팀장':'선수'}</span></div><span className={'room-participant-status status-'+room.status}>{({available:'대기',pending:'승인 대기',auctioning:'경매 중',sold:'낙찰',passed:'유찰',withdrawn:'취소'})[room.status]||'참가'}</span></div>)}</div></div>
      </section>
    </div>}
    <div className="profile-tools panel">
      <label className="profile-search"><Search size={17}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="선수 닉네임 검색" aria-label="선수 닉네임 검색"/></label>
    </div>
    {isAdmin && <section className="panel admin-all-profiles">
      <div className="panelhead"><div><p className="eyebrow">ADMIN · MEMBER DATA</p><h3>전체 멤버 등록 프로필</h3><p className="tiny">멤버를 검색하고 페이지별로 확인할 수 있습니다.</p></div><span className="pill">{adminProfiles.length}명</span></div>
      <label className="profile-search admin-profile-search"><Search size={16}/><input value={adminSearch} onChange={e => { setAdminSearch(e.target.value); setAdminPage(1); }} placeholder="디스코드 닉네임 검색" aria-label="전체 멤버 프로필 검색"/></label>
      {filteredAdminProfiles.length ? <>
        <div className="admin-profile-list">{visibleAdminProfiles.map(member => <article className="admin-member-row" key={member.id}>
          <div className="admin-member-summary">
            <DiscordAvatar profile={member} authUser={member.id === myUserId ? session?.user : null} name={member.discord_username || '멤버'}/>
            <div className="admin-member-name"><strong>{member.discord_username || '이름 없는 멤버'}</strong><span>{profileGames(member).length ? profileGames(member).length + '개 게임 프로필 등록' : '아직 등록된 프로필이 없습니다'}</span></div>
          </div>
          <AdminProfileEditor initialGames={profileGames(member)} busy={busyId===member.id} onSave={nextGames=>saveGlobalMemberProfile(member,nextGames)}/>
        </article>)}</div>
        <div className="admin-profile-pagination">
          <button className="btn ghost" type="button" disabled={adminPage <= 1} onClick={() => setAdminPage(p => Math.max(1, p - 1))}>이전</button>
          <span>{adminPage} / {adminPageCount} 페이지 <small>· {filteredAdminProfiles.length}명</small></span>
          <button className="btn ghost" type="button" disabled={adminPage >= adminPageCount} onClick={() => setAdminPage(p => Math.min(adminPageCount, p + 1))}>다음</button>
        </div>
      </> : <div className="empty">{adminProfiles.length ? '검색 결과가 없습니다.' : '표시할 멤버가 없습니다.'}</div>}
    </section>}
    <section className="panel admin-all-profiles room-entered-profiles">
      <div className="panelhead room-directory-title">
        <div><p className="eyebrow">AUCTION ROOM · ENTRANTS</p><h3>경매방별 참가자 현황</h3><p className="tiny">참가자를 경매방 단위로 분류했습니다. 방을 펼치면 선수·팀장과 각 참가자의 경매 상태를 확인할 수 있습니다.</p></div>
        <span className="pill">{roomGroups.length}개 방</span>
      </div>
      {roomGroups.length ? <div className="room-profile-groups">{roomGroups.map(group => {
        const playerCount = group.players.filter(player => !player.is_captain).length;
        const captainCount = group.players.filter(player => player.is_captain).length;
        const statusCounts = group.players.reduce((counts, player) => {
          const status = player.status || 'unknown';
          counts[status] = (counts[status] || 0) + 1;
          return counts;
        }, {});
        const statusLabels = { available: '대기', pending: '승인 대기', auctioning: '경매 중', sold: '낙찰', passed: '유찰', withdrawn: '취소', unknown: '상태 미확인' };
        const roomStatusLabels = { setup: '준비', running: '진행 중', paused: '일시정지', finished: '종료' };
        return <details className="room-profile-group" key={group.id}>
          <summary className="room-profile-group-heading">
            <div className="room-profile-heading-main">
              <div className="room-profile-name-line"><strong>{group.name}</strong><span className="room-game-label">{group.game || '게임 미지정'}</span></div>
              <div className="room-profile-metrics">
                <span>전체 <b>{group.players.length}명</b></span><span>선수 <b>{playerCount}명</b></span><span>팀장 <b>{captainCount}명</b></span>
              </div>
            </div>
            <div className="room-profile-heading-side"><span className={"room-selection-status " + (group.status === 'running' ? 'running' : '')}>{roomStatusLabels[group.status] || '상태 미확인'}</span><span className="room-profile-toggle-label">참가자 보기</span></div>
          </summary>
          <div className="room-profile-content">
            <div className="room-participant-status-summary">
              {Object.entries(statusLabels).filter(([key]) => statusCounts[key]).map(([key, label]) => <span className={'room-status-count status-' + key} key={key}>{label} <b>{statusCounts[key]}</b></span>)}
            </div>
            <div className="room-participant-list">{group.players.map(player => {
              const account = globalProfiles[player.discord_user_id];
              const savedGames = profileGames(account?.game_profiles?.length ? account : {game_profiles:player.game_profiles});
              const roomGameProfile = savedGames.find(game => game.game === group.game);
              const playerStatus = player.status || 'unknown';
              return <article className="room-participant-row" key={player.id}>
                <div className="room-participant-identity">
                  <DiscordAvatar profile={account} name={player.name}/>
                  <div className="room-participant-info">
                    <strong>{player.name}<span className={'room-participant-role ' + (player.is_captain ? 'captain' : '')}>{player.is_captain ? '팀장' : '선수'}</span></strong>
                    <span>{roomGameProfile ? [roomGameProfile.grade ? roomGameProfile.grade + ' 등급' : '', gameTier(roomGameProfile), roomGameProfile.position ? '주 ' + roomGameProfile.position : '', roomGameProfile.secondaryPosition ? '부 ' + roomGameProfile.secondaryPosition : ''].filter(Boolean).join(' · ') : '해당 게임 프로필 미등록'}</span>
                    {roomGameProfile?.riotId && <small>{roomGameProfile.riotId}</small>}
                  </div>
                </div>
                <span className={'room-participant-status status-' + playerStatus}>{statusLabels[playerStatus] || '상태 미확인'}</span>
              </article>;
            })}</div>
          </div>
        </details>;
      })}</div> : <div className="empty">아직 경매방에 입장한 선수나 팀장이 없습니다.</div>}
    </section>
    {error && <div className="alert">{error}</div>}{notice && <div className="success">{notice}</div>}
    {loading && <p className="muted">대회 기록을 불러오는 중…</p>}
    {false && cards.length ? <div className="profile-grid">{cards.map(player => {
      const games = profileGames({ game_profiles: player.game_profiles }).length ? profileGames({ game_profiles: player.game_profiles }) : legacyGames(player);
      return <article className="profile-card" key={player.id}>
        <div className="profile-card-top"><span className="pill">{player.status==='sold'?'낙찰 완료':player.status==='auctioning'?'경매 중':player.status==='passed'?'유찰':'대기 중'}</span></div>
        <div className="profile-identity"><DiscordAvatar profile={globalProfiles[player.discord_user_id]} authUser={player.discord_user_id === myUserId ? session?.user : null} name={player.name}/><div className="profile-identity-text"><h3>{player.name}</h3><p className="profile-team"><Users size={14}/>{player.teamName}</p></div></div>
        <div className="profile-game-list">
          {games.map((g,index) => <div className="profile-game-item" key={(g.game||'game')+index}>
            <div className="profile-game-title"><strong>{g.game||'게임'}</strong><div className="profile-game-badges">{g.grade && <span className={`profile-admin-grade grade-${g.grade}`}>{g.grade === 'GOD' ? 'GOD' : g.grade + ' 등급'}</span>}{gameTier(g) && <span>{gameTier(g)}</span>}</div></div>
            {g.position && <p><span>주 포지션</span>{g.position}</p>}
            {g.secondaryPosition && <p><span>부 포지션</span>{g.secondaryPosition}</p>}
            {g.riotId && <p><span>라이엇 ID</span>{g.riotId}</p>}
            {Array.isArray(g.favorites) && g.favorites.length>0 && <p><span>{FAVORITE_LABEL[g.game]||'선호 캐릭터'}</span>{g.favorites.join(' · ')}</p>}
            {typeof g.favorites === 'string' && g.favorites && <p><span>{FAVORITE_LABEL[g.game]||'선호 캐릭터'}</span>{g.favorites}</p>}
            {g.notes && <p><span>소개</span>{g.notes}</p>}
          </div>)}
          {!games.length && <p className="profile-champions">아직 등록된 게임 프로필이 없습니다.</p>}
        </div>
        <div className="profile-card-stats">
          <div><small>MVP</small><strong>{player.mvpCount}회</strong></div>
        </div>
        <div className="profile-card-foot"><span><Trophy size={14}/>대회 MVP {player.mvpCount}회</span><span><Gavel size={14}/>낙찰 기록 {player.auctionRecords.length}건</span><span>팀 승리 {player.wins}/{player.appearances}</span></div>
        {isAdmin && player.discord_user_id && <AdminProfileEditor initialGames={games} busy={busyId===player.id} onSave={nextGames=>saveOtherProfile(player,nextGames)}/>}
      </article>;
    })}</div> : null}
    <div className="panel profile-history"><div className="panelhead"><div><h3><Medal size={18}/> 최근 대회 기록</h3><p className="tiny">현재 선택한 방의 대회 결과를 표시합니다.</p></div><span className="pill">{tournamentResults.length}경기</span></div>
      {tournamentResults.length ? <div className="playerlist">{tournamentResults.slice(0,8).map(r=><div className="playerrow" key={r.id}><div className="grow"><strong>{r.team_a} {r.score_a} : {r.score_b} {r.team_b}</strong><small>{r.event_date} · {r.title}{r.mvp ? ' · MVP '+r.mvp : ''}</small></div><span className="pill">{r.winner || '미정'}</span></div>)}</div> : <div className="empty">아직 저장된 대회 전적이 없습니다.</div>}
    </div>
    <p className="tiny">전적은 현재 방에 저장된 경매·대회 기록을 기준으로 계산됩니다. 선수 기본 프로필은 계정에, 경매·팀·대회 기록은 각 방에 별도로 저장됩니다.</p>
  </section>;
}

function AdminProfileEditor({ initialGames, busy, onSave }) {
  const [open, setOpen] = useState(false);
  const [games, setGames] = useState(initialGames);
  useEffect(() => { setGames(initialGames); }, [initialGames]);
  return <div className="profile-edit">
    {open ? <><GameProfileEditor games={games} onChange={setGames} busy={busy} onSave={nextGames => onSave(nextGames ?? games)} saveLabel="변경사항 저장" allowGradeEdit editorTitle="회원 게임 프로필" editorDescription="게임별 티어와 관리자 지정 등급을 한곳에서 수정할 수 있습니다."/><button className="btn ghost full" type="button" onClick={() => setOpen(false)}>닫기</button></> :
      <button className="btn ghost full" type="button" onClick={() => { setGames(initialGames); setOpen(true); }}>프로필 관리</button>}
  </div>;
}