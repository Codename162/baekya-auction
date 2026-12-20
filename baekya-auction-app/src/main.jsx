import React, { Suspense, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createClient } from '@supabase/supabase-js';
import { Orbit, Zap, ContactRound, Gem, Shield, LogOut, RefreshCw, Plus, Play, Pause, BadgeCheck, History, SlidersHorizontal, CircleAlert, Crown, Activity, LayoutDashboard, UsersRound, Trophy, Gavel, Scale, Telescope, UserRound, DoorOpen, ClipboardList, Settings2, Building2, MoonStar, Swords } from 'lucide-react';
import './style.css';
import './baekya-remodel.css';
const SpectatorEvents = React.lazy(() => import('./SpectatorEvents.jsx'));
const TeamBalance = React.lazy(() => import('./TeamBalance.jsx'));
const DiscordTeamResults = React.lazy(() => import('./DiscordTeamResults.jsx'));
const AdminRecords = React.lazy(() => import('./AdminRecords.jsx'));
const OperationsCenter = React.lazy(() => import('./OperationsCenter.jsx'));
const PlayerProfiles = React.lazy(() => import('./PlayerProfiles.jsx'));
const RoomTools = React.lazy(() => import('./RoomTools.jsx'));
const LiveOperationsHub = React.lazy(() => import('./LiveOperationsHub.jsx'));
const AccountSettings = React.lazy(() => import('./AccountSettings.jsx'));
const RoomAccess = React.lazy(() => import('./RoomAccess.jsx'));
const ParticipantPanel = React.lazy(() => import('./ParticipantPanel.jsx'));
const DestructionMode = React.lazy(() => import('./DestructionMode.jsx'));
const Matchmaking = React.lazy(() => import('./Matchmaking.jsx'));
const BaekyaHub = React.lazy(() => import('./BaekyaHub.jsx'));
import { classifyRoomPlayers, countApplicants, formatRoomSummary } from './participants.js';
import { getDiscordAvatarUrl } from './discordAvatar.js';
import { getAuctionDeadline, getAuctionSecondsLeft } from './auctionClock.js';
import { isNewAuctionHistoryInsert } from './auctionEvents.js';
import { DEFAULT_AUCTION_GRADE_PRICES as PRICE } from './auctionGrades.js';
import { isNewRealtimeInsert, mergeRealtimeRows, withRosterCounts } from './realtimeMerge.js';
import './layout-scale.css';

const url = import.meta.env.VITE_SUPABASE_URL;
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY;
const defaultRoomId = import.meta.env.VITE_ROOM_ID;
const supabase = url && anon ? createClient(url, anon) : null;
const GAME_OPTIONS = ['리그 오브 레전드', '발로란트', '오버워치 2', '에이펙스 레전드', '배틀그라운드', '이터널 리턴', '기타'];
const SECTION_PATHS = {
  dashboard: '/dashboard', hub: '/hub', profiles: '/players', account: '/account', tournament: '/results', destruction: '/destruction', matchmaking: '/matchmaking',
  auction: '/auction', balance: '/team-balance',
  events: '/events', members: '/admin/members',
  access: '/access', tools: '/admin/tools',
  rooms: '/admin/rooms', ops: '/admin/operations'
};
const PATH_SECTIONS = Object.fromEntries(Object.entries(SECTION_PATHS).map(([section, path]) => [path, section]));
const SECTION_TABLES = {
  dashboard: ['community_announcements', 'event_announcements'],
  hub: ['community_announcements', 'event_announcements'],
  auction: ['teams', 'players', 'bids', 'auction_history'],
  rooms: ['teams'],
  balance: ['teams', 'players', 'auction_history'],
  access: [],
  profiles: ['players', 'teams', 'auction_history'],
  members: ['players', 'teams'],
  tools: ['room_backups', 'room_audit_logs', 'auction_settings_history'],
  ops: ['teams', 'players', 'auction_history', 'room_backups', 'room_audit_logs', 'auction_settings_history'],
  events: ['spectator_events', 'spectator_predictions', 'spectator_point_awards'],
  tournament: ['tournament_results', 'tournament_matches', 'tournament_applications', 'tournaments'],
  destruction: ['lol_destruction_events', 'lol_destruction_registrations', 'lol_destruction_riot_accounts', 'lol_destruction_teams', 'lol_destruction_team_members', 'lol_destruction_matches', 'lol_destruction_notifications', 'lol_destruction_participant_history', 'lol_destruction_disciplinary_actions', 'lol_destruction_discord_outbox']
};
function sectionFromPath(pathname = window.location.pathname) {
  return PATH_SECTIONS[pathname.replace(/\/+$/, '') || '/'] || 'dashboard';
};

function App() {
  const [session, setSession] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [profile, setProfile] = useState(null);
  const [room, setRoom] = useState(null);
  const [rooms, setRooms] = useState([]);
  const [roomId, setRoomId] = useState('');
  const [roomAccess, setRoomAccess] = useState(null);
  const [teams, setTeams] = useState([]);
  const [players, setPlayers] = useState([]);
  const [allPlayers, setAllPlayers] = useState([]);
  const [allTeams, setAllTeams] = useState([]);
  const [allRoomRequests, setAllRoomRequests] = useState([]);
  const [bids, setBids] = useState([]);
  const [bidCount, setBidCount] = useState(0);
  const [history, setHistory] = useState([]);
  const [profiles, setProfiles] = useState([]);
  const [captainTeamId, setCaptainTeamId] = useState('');
  const [captainUserId, setCaptainUserId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [showAdmin, setShowAdmin] = useState(false);
  const [activeSection, setActiveSection] = useState(() => sectionFromPath());
  const [bidIncrement, setBidIncrement] = useState(1);
  const [gradePrices, setGradePrices] = useState({ ...PRICE });
  const [budgetInputs, setBudgetInputs] = useState({});
  const [nicknameInputs, setNicknameInputs] = useState({});
  const [dummyPlayerName, setDummyPlayerName] = useState('');
    const [newRoomName, setNewRoomName] = useState('');
  const [roomNameInputs, setRoomNameInputs] = useState({});
  const [roomTeamCountInputs, setRoomTeamCountInputs] = useState({});
  const [newRoomBudget, setNewRoomBudget] = useState('100');
  const [newRoomTeamSize, setNewRoomTeamSize] = useState('5');
  const [newRoomTeamCount, setNewRoomTeamCount] = useState('3');
  const [newRoomType, setNewRoomType] = useState('auction');
  const [newRoomGame, setNewRoomGame] = useState('리그 오브 레전드');
  const [timerNow, setTimerNow] = useState(Date.now());
  const [serverTimeOffsetMs, setServerTimeOffsetMs] = useState(0);
  const [auctionStats, setAuctionStats] = useState(null);
  const [celebration, setCelebration] = useState(false);
  const loadAllRequestRef = useRef(0);
  const loadAllInFlightRef = useRef(false);
  const loadAllQueuedRef = useRef(false);
  const loadAllPromiseRef = useRef(null);
  const lastStatsFetchRef = useRef(0);
  const lastStatsRoomIdRef = useRef('');
  const statsFetchInFlightRef = useRef(false);
  const roomDirectoryRefreshTimerRef = useRef(null);
  const handledAuctionHistoryIdsRef = useRef(new Set());
  const celebrationTimerRef = useRef(null);
  const playersRef = useRef(players);
  const bidsRef = useRef(bids);
  useEffect(() => { playersRef.current = players; }, [players]);
  useEffect(() => { bidsRef.current = bids; }, [bids]);

  const isAdmin = profile?.role === 'admin';
  const myTeam = teams.find(t => t.captain_user_id === session?.user?.id);
  const currentPlayer = players.find(p => p.id === room?.current_player_id) || null;
  const currentPlayerProfile = currentPlayer ? profiles.find(p => p.id === currentPlayer.discord_user_id) : null;
  const currentPlayerAvatarUrl = currentPlayer ? getDiscordAvatarUrl(currentPlayerProfile, currentPlayer.discord_user_id === session?.user?.id ? session?.user : null) : '';
  const getRoomGameProfile = player => (Array.isArray(player?.game_profiles) ? player.game_profiles : []).find(g => g?.game === (room?.game || '리그 오브 레전드')) || null;
  const getAuctionStartPrice = player => {
    const grade = getRoomGameProfile(player)?.grade || player?.grade;
    return Number(room?.grade_prices?.[grade] ?? PRICE[grade] ?? player?.start_price ?? PRICE.B);
  };
  const currentGameProfile = currentPlayer ? getRoomGameProfile(currentPlayer) : null;
  const currentGameFavorites = Array.isArray(currentGameProfile?.favorites)
    ? currentGameProfile.favorites.filter(Boolean).slice(0, 3)
    : (currentPlayer?.favorite_champions || []).filter(Boolean).slice(0, 3);
  const currentGamePosition = currentGameProfile?.position || currentPlayer?.main_position || '';
  const currentGameRiotId = currentGameProfile?.riotId || '';
  const currentGameTier = currentGameProfile?.tier || currentPlayer?.tier || '';
  const currentGameGrade = ['GOD','S','A','B','C','D'].includes(currentGameProfile?.grade) ? currentGameProfile.grade : '';
  const currentGameNotes = currentGameProfile?.notes?.trim() || '';
  const currentBidAmount = room?.current_bid == null ? null : Number(room.current_bid);
  const highestTeamId = room?.highest_team_id || null;
  const highestTeam = teams.find(team => team.id === highestTeamId) || null;
  const hasHighestBid = highestTeamId !== null && currentBidAmount !== null;
  const currentPrice = currentBidAmount ?? currentPlayer?.start_price ?? null;
  const nextBidAmount = currentBidAmount !== null ? currentBidAmount + bidIncrement : currentPlayer?.start_price ?? null;
  const auctionSecondsLeft = getAuctionSecondsLeft(room, timerNow);
  const roomCaptainUserIds = allTeams.filter(team => team.room_id === roomId).map(team => team.captain_user_id).filter(Boolean);
  const roomParticipantClassification = classifyRoomPlayers(players, { game: room?.game || null, captainUserIds: roomCaptainUserIds });
  const roomApplicantSummary = countApplicants(allRoomRequests, roomId);
  const eligibleAuctionPlayers = roomParticipantClassification.eligible;
  const activePlayers = eligibleAuctionPlayers.filter(p => p.status === 'available');
  const passedPlayers = eligibleAuctionPlayers.filter(p => p.status === 'passed');

  function navigateSection(section, targetRoomId = null) {
    const nextSection = SECTION_PATHS[section] ? section : 'dashboard';
    if (nextSection === 'auction' || nextSection === 'balance') {
      const roomType = nextSection === 'balance' ? 'balance' : 'auction';
      // A newly-created room may not exist in this render's stale rooms state yet.
      // Trust the explicit target ID from the successful create action immediately.
      if (targetRoomId) {
        setRoomId(targetRoomId);
      } else {
        const current = rooms.find(r => r.id === roomId && r.room_type === roomType);
        const target = current || rooms.find(r => r.room_type === roomType);
        if (target) setRoomId(target.id);
      }
    }
    const path = SECTION_PATHS[nextSection];
    if (window.location.pathname !== path) window.history.pushState({ section: nextSection }, '', path);
    setActiveSection(nextSection);
    setShowAdmin(false);
    setError('');
    setNotice('');
  }

  useEffect(() => {
    const syncRoute = () => {
      setActiveSection(sectionFromPath());
      setShowAdmin(false);
      setError('');
      setNotice('');
    };
    window.addEventListener('popstate', syncRoute);
    return () => window.removeEventListener('popstate', syncRoute);
  }, []);

  useEffect(() => {
    if (!session || !profile || !activeSection) return;
    const adminOnly = ['members', 'tools', 'rooms', 'ops'].includes(activeSection);
    if (adminOnly && profile.role !== 'admin') {
      window.history.replaceState({ section: 'dashboard' }, '', SECTION_PATHS.dashboard);
      setActiveSection('dashboard');
      setError('이 페이지는 관리자 전용입니다.');
    }
  }, [session, profile, activeSection]);

  useEffect(() => {
    // Keep the PLAYER SPACE navigation visible on initial login. Only scroll
    // to the workspace after the user chooses a specific feature.
    if (!session || !activeSection || activeSection === 'dashboard') return;
    const timer = window.setTimeout(() => {
      document.getElementById('section-workspace')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [activeSection, roomId, session]);

  async function performLoadAll() {
    if (!supabase || !roomId) return;
    const requestId = ++loadAllRequestRef.current;
    if (lastStatsRoomIdRef.current !== roomId) {
      lastStatsRoomIdRef.current = roomId;
      lastStatsFetchRef.current = 0;
    }
    let roomData = null;
    let teamRows = [];
    let playerRows = [];
    let bidRows = [];
    let bidTotal = 0;
    let historyRows = [];
    let profileRows = [];
    let snapshotStats = null;

    // Snapshot RPC reduces initial/recovery synchronization to one round trip.
    // Until the new migration is applied, use the compatible REST fallback.
    const snapshotStartedAt = Date.now();
    const { data: snapshot, error: snapshotError } = await supabase.rpc(
      'get_auction_room_snapshot', { p_room_id: roomId }
    );
    if (requestId !== loadAllRequestRef.current) return;
    if (!snapshotError && snapshot?.room) {
      roomData = snapshot.room;
      teamRows = snapshot.teams || [];
      playerRows = snapshot.players || [];
      bidRows = snapshot.bids || [];
      bidTotal = Number(snapshot.bid_count ?? bidRows.length);
      historyRows = snapshot.history || [];
      profileRows = snapshot.profiles || [];
      snapshotStats = snapshot.stats || null;
    } else {
      const [roomResult, teamResult, playerResult, bidResult, bidCountResult, historyResult] = await Promise.all([
        supabase.from('rooms').select('*').eq('id', roomId).single(),
        supabase.from('teams').select('*').eq('room_id', roomId).order('team_number'),
        supabase.from('players').select('*').eq('room_id', roomId).order('created_at'),
        supabase.from('bids').select('*').eq('room_id', roomId).order('created_at', { ascending: false }).limit(100),
        supabase.from('bids').select('id', { count: 'exact', head: true }).eq('room_id', roomId),
        supabase.from('auction_history').select('*').eq('room_id', roomId).order('created_at', { ascending: false }).limit(100)
      ]);
      if (requestId !== loadAllRequestRef.current) return;
      if (roomResult.error) {
        setError('경매 방을 불러오지 못했습니다: ' + roomResult.error.message);
        return;
      }
      const failedQuery = [teamResult, playerResult, bidResult, bidCountResult, historyResult].find(result => result.error);
      if (failedQuery) setError('일부 경매 데이터를 불러오지 못했습니다: ' + failedQuery.error.message);
      roomData = roomResult.data;
      teamRows = teamResult.data || [];
      playerRows = playerResult.data || [];
      bidRows = bidResult.data || [];
      bidTotal = bidCountResult.count ?? bidRows.length;
      historyRows = historyResult.data || [];
      const roomDiscordIds = [...new Set(playerRows.map(player => player.discord_user_id).filter(Boolean))];
      if (roomDiscordIds.length) {
        const { data, error: profilesError } = await supabase.from('profiles')
          .select('id,discord_username,avatar_url,role,created_at').in('id', roomDiscordIds);
        if (requestId !== loadAllRequestRef.current) return;
        if (profilesError) setError(current => current || '방 계정 목록을 불러오지 못했습니다: ' + profilesError.message);
        else profileRows = data || [];
      }
    }
    if (requestId !== loadAllRequestRef.current || !roomData) return;

    setRoom(roomData);
    setGradePrices({ ...PRICE, ...(roomData.grade_prices || {}) });
    playersRef.current = playerRows;
    bidsRef.current = bidRows;
    setPlayers(playerRows);
    setNicknameInputs(Object.fromEntries(playerRows.map(player => [player.id, player.name])));
    setTeams(withRosterCounts(teamRows, playerRows));
    setBudgetInputs(prev => Object.fromEntries(withRosterCounts(teamRows, playerRows).map(team => [
      team.id, prev[team.id] ?? String(Number(team.budget) + Number(team.spent || 0))
    ])));
    setBids(bidRows);
    setBidCount(bidTotal);
    setHistory(historyRows);
    setProfiles(profileRows);
    if (snapshotStats) {
      setAuctionStats(snapshotStats);
      lastStatsFetchRef.current = Date.now();
    } else if (activeSection === 'auction') {
      refreshAuctionStats();
    }
    if (snapshot?.server_time) {
      const serverMs = Date.parse(snapshot.server_time);
      if (Number.isFinite(serverMs)) {
        const receivedAt = Date.now();
        setServerTimeOffsetMs(serverMs - (snapshotStartedAt + (receivedAt - snapshotStartedAt) / 2));
      }
    }
  }

  async function loadAll() {
    if (!supabase || !roomId || document.visibilityState === 'hidden') return;
    if (loadAllInFlightRef.current) {
      loadAllQueuedRef.current = true;
      return loadAllPromiseRef.current;
    }
    loadAllInFlightRef.current = true;
    loadAllPromiseRef.current = (async () => {
      await new Promise(resolve => window.setTimeout(resolve, Math.random() * 300));
      if (document.visibilityState !== 'hidden') await performLoadAll();
    })();
    try {
      await loadAllPromiseRef.current;
    } catch (loadError) {
      setError(current => current || '경매 데이터를 동기화하지 못했습니다: ' + loadError.message);
    } finally {
      loadAllInFlightRef.current = false;
      loadAllPromiseRef.current = null;
      if (loadAllQueuedRef.current && document.visibilityState !== 'hidden') {
        loadAllQueuedRef.current = false;
        await loadAll();
      }
    }
  }

  async function refreshAuctionStats() {
    if (!supabase || !roomId || statsFetchInFlightRef.current || Date.now() - lastStatsFetchRef.current < 15000) return;
    const statsRoomId = roomId;
    statsFetchInFlightRef.current = true;
    lastStatsFetchRef.current = Date.now();
    try {
      const { data, error: statsError } = await supabase.rpc('get_auction_stats', { p_room_id: statsRoomId });
      if (!statsError && data && roomId === statsRoomId) setAuctionStats(Array.isArray(data) ? data[0] : data);
    } catch (statsError) {
      console.warn('Auction statistics refresh failed:', statsError);
    } finally {
      statsFetchInFlightRef.current = false;
    }
  }
  useEffect(() => {
    if (!supabase) {
      setAuthLoading(false);
      return;
    }

    let active = true;
    // Subscribe before reading the existing session so an OAuth callback/session
    // refresh cannot be missed while the initial session is being restored.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!active) return;
      setSession(nextSession);
      if (event === 'INITIAL_SESSION' || nextSession) setAuthLoading(false);
    });

    supabase.auth.getSession()
      .then(({ data, error: sessionError }) => {
        if (!active) return;
        if (sessionError) setError('로그인 세션을 확인하지 못했습니다. 다시 로그인해 주세요.');
        setSession(data?.session ?? null);
      })
      .catch(() => {
        if (active) {
          setSession(null);
          setError('로그인 세션을 복구하지 못했습니다. 다시 로그인해 주세요.');
        }
      })
      .finally(() => {
        if (active) setAuthLoading(false);
      });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);
  useEffect(() => {
    if (!session || !supabase) return;
    let cancelled = false;
    (async () => {
      const [{ data, error: roomsError }, { data: teamRows, error: teamCountError }] = await Promise.all([
        supabase.from('rooms').select('id,name,status,created_at,room_type,game').order('created_at', { ascending: false }),
        supabase.from('teams').select('room_id')
      ]);
      if (cancelled) return;
      if (roomsError) { setError('경매방 목록을 불러오지 못했습니다: ' + roomsError.message); return; }
      if (teamCountError) { setError('팀 수 정보를 불러오지 못했습니다: ' + teamCountError.message); return; }
      const teamCounts = (teamRows || []).reduce((counts, team) => {
        counts[team.room_id] = (counts[team.room_id] || 0) + 1;
        return counts;
      }, {});
      const roomRows = (data || []).map(r => ({ ...r, team_count: teamCounts[r.id] ?? 3 }));
      setRooms(roomRows);
      setRoomTeamCountInputs(prev => ({ ...prev, ...Object.fromEntries(roomRows.map(r => [r.id, String(r.team_count)])) }));
      if (!data?.length) { setRoomId(''); setRoom(null); setTeams([]); setPlayers([]); setBids([]); setBidCount(0); setHistory([]); setAuctionStats(null); }
      else if (!data.some(r => r.id === roomId)) setRoomId(data.find(r => r.id === defaultRoomId)?.id || data[0].id);
    })();
    return () => { cancelled = true; };
  }, [session]);
  // Load the signed-in user's profile independently of room selection.
  // Admin permissions must still resolve when there are currently no rooms.
  useEffect(() => {
    if (!session?.user?.id || !supabase) {
      setProfile(null);
      return;
    }
    let cancelled = false;
    (async () => {
      const { data, error: profileError } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', session.user.id)
        .maybeSingle();
      if (cancelled) return;
      if (profileError) {
        setError('계정 권한 정보를 불러오지 못했습니다: ' + profileError.message);
        return;
      }
      const avatarUrl = getDiscordAvatarUrl(data, session.user);
      let nextProfile = data || null;
      if (data && avatarUrl && data.avatar_url !== avatarUrl) {
        const { error: avatarUpdateError } = await supabase.from('profiles')
          .update({ avatar_url: avatarUrl }).eq('id', session.user.id);
        if (!avatarUpdateError) nextProfile = { ...data, avatar_url: avatarUrl };
      }
      setProfile(nextProfile);
    })();
    return () => { cancelled = true; };
  }, [session?.user?.id]);

  async function loadGlobalOverview() {
    if (!supabase || !session?.user?.id) return;
    const { data, error: overviewError } = await supabase.rpc('get_auction_global_overview');
    if (overviewError) {
      setError(current => current || '전체 운영 현황을 불러오지 못했습니다: ' + overviewError.message);
      return;
    }
    setAllPlayers(data?.players || []);
    setAllRoomRequests(data?.requests || []);
    setAllTeams(data?.teams || []);
  }

  useEffect(() => {
    if (!session || !supabase || !roomId) return;
    // Invalidate an older room's in-flight response before queuing the new room.
    loadAllRequestRef.current += 1;
    loadAll();
  }, [session?.user?.id, roomId]);
  useEffect(() => {
    if (!session?.user?.id || !supabase || !['dashboard', 'members'].includes(activeSection)) return;
    loadGlobalOverview();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') loadGlobalOverview();
    }, 300000);
    return () => window.clearInterval(timer);
  }, [session?.user?.id, activeSection]);

  useEffect(() => {
    let cancelled = false;
    if (!session?.user?.id || !supabase || !roomId) { setRoomAccess(null); return () => { cancelled = true; }; }
    if (isAdmin) { setRoomAccess(true); return () => { cancelled = true; }; }
    setRoomAccess(null);
    supabase.rpc('has_room_part_access', { p_room_id: roomId }).then(({ data, error: accessError }) => {
      if (cancelled) return;
      setRoomAccess(!accessError && data === true);
    });
    return () => { cancelled = true; };
  }, [session, roomId, isAdmin, activeSection]);

  // Register the signed-in member in each auction room as soon as access is granted.
  // The RPC is idempotent, so revisiting the room safely refreshes an existing player.
  useEffect(() => {
    if (!session?.user?.id || !supabase || !roomId || roomAccess !== true || room?.room_type !== 'auction') return;
    let cancelled = false;
    (async () => {
      const { error: registerError } = await supabase.rpc('register_discord_player', { p_room_id: roomId });
      if (cancelled) return;
      if (registerError) {
        setError(current => current || '경매 선수 등록에 실패했습니다: ' + registerError.message);
        return;
      }
      await loadAll();
    })();
    return () => { cancelled = true; };
  }, [session?.user?.id, roomId, roomAccess, room?.room_type]);

  // Re-check room access as soon as an admin approves the member.
  // The resulting roomAccess=true immediately triggers player registration.
  useEffect(() => {
    if (!session?.user?.id || !supabase || !roomId || isAdmin) return;
    let cancelled = false;
    const refreshApprovedAccess = async () => {
      const { data, error: accessError } = await supabase.rpc('has_room_part_access', { p_room_id: roomId });
      if (cancelled || accessError) return;
      setRoomAccess(data === true);
    };
    const handleRealtime = event => {
      if (event.detail?.table === 'room_access_requests') refreshApprovedAccess();
    };
    window.addEventListener('baekya:data-changed', handleRealtime);
    return () => {
      cancelled = true;
      window.removeEventListener('baekya:data-changed', handleRealtime);
    };
  }, [session?.user?.id, roomId, isAdmin]);

  // 서버 시각 보정: 왕복 지연(RTT)의 절반을 반영하고, 4번 재서 가장 빠른 응답을 쓴다.
  // (기존에는 무거운 조회가 모두 끝난 뒤 시각을 받아 참가자마다 몇 초씩 어긋났다.)
  useEffect(() => {
    if (!supabase || !session?.user?.id) return;
    let cancelled = false;
    const syncServerTime = async () => {
      let best = null;
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const sentAt = Date.now();
        const { data, error: timeError } = await supabase.rpc('get_auction_server_time');
        const receivedAt = Date.now();
        if (cancelled) return;
        if (timeError || !data) continue;
        const serverMs = Date.parse(data);
        if (!Number.isFinite(serverMs)) continue;
        const roundTrip = receivedAt - sentAt;
        if (!best || roundTrip < best.roundTrip) {
          best = { roundTrip, offset: serverMs - (sentAt + receivedAt) / 2 };
        }
      }
      if (best && !cancelled) {
        const nextOffset = Math.round(best.offset);
        setServerTimeOffsetMs(previous => (Math.abs(previous - nextOffset) < 40 ? previous : nextOffset));
      }
    };
    syncServerTime();
    const interval = window.setInterval(syncServerTime, 30000);
    const onVisible = () => { if (document.visibilityState === 'visible') syncServerTime(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [session?.user?.id]);

  // 카운트다운은 "마감 시각" 기준으로 갱신해서 모든 참가자 화면의 초가 같은 순간에 바뀌게 한다.
  useEffect(() => {
    let timeoutId;
    const tick = () => {
      const serverNow = Date.now() + serverTimeOffsetMs;
      setTimerNow(serverNow);
      const deadline = getAuctionDeadline(room);
      const wait = deadline == null || room?.status !== 'running'
        ? 1000
        : (((deadline - serverNow) % 1000) + 1000) % 1000 + 25;
      timeoutId = window.setTimeout(tick, Math.min(1000, Math.max(25, wait)));
    };
    tick();
    return () => window.clearTimeout(timeoutId);
  }, [
    serverTimeOffsetMs, room?.status, room?.current_player_id, room?.highest_team_id,
    room?.auction_started_at, room?.last_bid_at, room?.first_bid_seconds, room?.rebid_seconds
  ]);

  useEffect(() => {
    if (!session?.user?.id || !supabase || !roomId) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') loadAll();
    }, 300000);
    return () => window.clearInterval(timer);
  }, [session?.user?.id, roomId]);

  // 탭이 백그라운드였다가 돌아오거나 네트워크가 다시 연결되면 최신 상태를 다시 불러온다.
  useEffect(() => {
    if (!supabase || !session?.user?.id || !roomId) return;
    const refreshWhenBack = () => {
      if (document.visibilityState === 'visible') loadAll();
    };
    document.addEventListener('visibilitychange', refreshWhenBack);
    window.addEventListener('online', refreshWhenBack);
    return () => {
      document.removeEventListener('visibilitychange', refreshWhenBack);
      window.removeEventListener('online', refreshWhenBack);
    };
  }, [session?.user?.id, roomId]);

  // 실시간 이벤트를 놓쳐도 경매 중에는 방 상태(입찰가·마감 기준 시각)가 8초 안에 바로잡히도록 한다.
  useEffect(() => {
    if (!supabase || !roomId || room?.status !== 'running') return;
    const poll = window.setInterval(async () => {
      const { data } = await supabase.from('rooms').select('*').eq('id', roomId).maybeSingle();
      if (data) setRoom(previous => (previous && previous.id === data.id ? { ...previous, ...data } : previous));
    }, 8000);
    return () => window.clearInterval(poll);
  }, [roomId, room?.status]);

  // Cron is primary. Only an admin or a room captain runs the browser fallback.
  // If another worker is finalizing, exponential backoff prevents synchronized retries.
  useEffect(() => {
    if (!supabase || !session?.user?.id || !roomId || (!isAdmin && !myTeam)
      || room?.room_type !== 'auction' || room?.status !== 'running' || !room?.current_player_id) return;

    let active = true;
    let timer = null;
    let retryDelay = 1000;
    const schedule = delay => {
      if (active) timer = window.setTimeout(checkTimeout, delay);
    };
    const checkTimeout = async () => {
      if (!active) return;
      if (document.visibilityState === 'hidden') {
        schedule(5000 + Math.random() * 5000);
        return;
      }
      const hasBid = Boolean(room.highest_team_id && room.last_bid_at);
      const deadlineBase = hasBid ? room.last_bid_at : room.auction_started_at;
      const duration = hasBid ? Number(room.rebid_seconds ?? 35) : Number(room.first_bid_seconds ?? 50);
      const deadline = Date.parse(deadlineBase || '');
      if (!Number.isFinite(deadline) || Date.now() + serverTimeOffsetMs < deadline + duration * 1000) {
        schedule(1000 + Math.random() * 300);
        return;
      }
      try {
        const { data, error: timeoutError } = await supabase.rpc(
          'request_auction_timeout_check', { p_room_id: roomId }
        );
        if (timeoutError) throw timeoutError;
        if (String(data || '').includes('아직 경매 시간이 남아')) {
          retryDelay = Math.min(15000, retryDelay * 2);
        } else {
          retryDelay = 1000;
          if (active && data) await loadAll();
        }
      } catch (timeoutError) {
        retryDelay = Math.min(30000, retryDelay * 2);
        console.warn('Auction timeout fallback check failed:', timeoutError);
      } finally {
        schedule(retryDelay + Math.random() * Math.min(1000, retryDelay * 0.25));
      }
    };
    schedule(1000 + Math.random() * 1000);
    return () => { active = false; if (timer) window.clearTimeout(timer); };
  }, [
    session?.user?.id, isAdmin, myTeam?.id, roomId, room?.room_type, room?.status, room?.current_player_id,
    room?.highest_team_id, room?.last_bid_at, room?.auction_started_at,
    room?.first_bid_seconds, room?.rebid_seconds, serverTimeOffsetMs
  ]);

  // Subscribe only to tables needed by the current screen.
  useEffect(() => {
    if (!supabase || !session?.user?.id) return;
    const currentTables = new Set(SECTION_TABLES[activeSection] || []);
    if (['auction', 'balance'].includes(activeSection)) {
      currentTables.add('rooms');
    }
    currentTables.add('profiles');
    if (isAdmin || activeSection === 'access') currentTables.add('room_access_requests');

    const channel = supabase.channel('baekya-app-live-data-' + session.user.id + '-' + (roomId || 'overview'));
    // Auction-related screens subscribe only to the selected room. The global
    // room directory is observed only on the room-management screen; otherwise
    // every unrelated room update would fan out to every open auction browser.
    const needsCurrentRoom = ['auction', 'balance', 'profiles', 'members', 'ops'].includes(activeSection);
    const needsRoomDirectory = activeSection === 'rooms';
    if (needsCurrentRoom && roomId) {
      channel.on('postgres_changes', {
        event: '*', schema: 'public', table: 'rooms', filter: `id=eq.${roomId}`
      }, payload => {
        if (payload.eventType === 'DELETE') return;
        setRoom(previous => (previous && previous.id === roomId ? { ...previous, ...payload.new } : previous));
      });
    } else if (needsRoomDirectory) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table: 'rooms' }, () => {
        if (roomDirectoryRefreshTimerRef.current) return;
        roomDirectoryRefreshTimerRef.current = window.setTimeout(() => {
          roomDirectoryRefreshTimerRef.current = null;
          refreshRooms().catch(refreshError => setError(current => current || '방 목록을 실시간 갱신하지 못했습니다: ' + refreshError.message));
        }, 150);
      });
    }

    currentTables.forEach(table => {
      if (table === 'rooms') return;
      const config = { event: '*', schema: 'public', table };
      if (['teams', 'players', 'bids', 'auction_history', 'room_access_requests'].includes(table)) {
        if (!roomId) return;
        config.filter = 'room_id=eq.' + roomId;
      } else if (table === 'profiles') {
        config.filter = 'id=eq.' + session.user.id;
      }
      channel.on('postgres_changes', config, payload => {
        const tableName = payload.table;
        if (tableName === 'teams') {
          setTeams(current => withRosterCounts(mergeRealtimeRows(current, payload, { sortBy: 'team_number' }), playersRef.current));
        } else if (tableName === 'players') {
          const nextPlayers = mergeRealtimeRows(playersRef.current, payload, { sortBy: 'created_at' });
          playersRef.current = nextPlayers;
          setPlayers(nextPlayers);
          setTeams(currentTeams => withRosterCounts(currentTeams, nextPlayers));
        } else if (tableName === 'bids') {
          const currentBids = bidsRef.current;
          if (isNewRealtimeInsert(currentBids, payload)) setBidCount(count => count + 1);
          else if (payload.eventType === 'DELETE' && currentBids.some(row => row.id === payload.old?.id)) {
            setBidCount(count => Math.max(0, count - 1));
          }
          const nextBids = mergeRealtimeRows(currentBids, payload, { sortBy: 'created_at', descending: true, limit: 100 });
          bidsRef.current = nextBids;
          setBids(nextBids);
        } else if (tableName === 'auction_history') {
          if (isNewAuctionHistoryInsert(payload, roomId)) {
            const historyId = String(payload.new.id);
            if (!handledAuctionHistoryIdsRef.current.has(historyId)) {
              handledAuctionHistoryIdsRef.current.add(historyId);
              // Keep duplicate-event suppression bounded during long-running rooms.
              if (handledAuctionHistoryIdsRef.current.size > 500) {
                const oldestId = handledAuctionHistoryIdsRef.current.values().next().value;
                handledAuctionHistoryIdsRef.current.delete(oldestId);
              }
              setCelebration(true);
              if (celebrationTimerRef.current) window.clearTimeout(celebrationTimerRef.current);
              celebrationTimerRef.current = window.setTimeout(() => {
                setCelebration(false);
                celebrationTimerRef.current = null;
              }, 3200);
              setNotice(`${payload.new.player_name} → ${payload.new.team_name} 팀 ${payload.new.price}P 낙찰`);
            }
            refreshAuctionStats();
          }
          setHistory(current => mergeRealtimeRows(current, payload, { sortBy: 'created_at', descending: true, limit: 100 }));
        } else if (tableName === 'room_access_requests') {
          setAllRoomRequests(current => mergeRealtimeRows(current, payload, { sortBy: 'created_at', descending: true }));
        } else if (tableName === 'profiles') {
          setProfiles(current => mergeRealtimeRows(current, payload, { sortBy: 'created_at', descending: true }));
          if (payload.new?.id === session.user.id) setProfile(current => ({ ...current, ...payload.new }));
        }
        window.dispatchEvent(new CustomEvent('baekya:data-changed', { detail: { table: tableName } }));
      });
    });
    channel.subscribe();
    return () => {
      if (roomDirectoryRefreshTimerRef.current) window.clearTimeout(roomDirectoryRefreshTimerRef.current);
      if (celebrationTimerRef.current) window.clearTimeout(celebrationTimerRef.current);
      celebrationTimerRef.current = null;
      setCelebration(false);
      roomDirectoryRefreshTimerRef.current = null;
      supabase.removeChannel(channel);
    };
  }, [session?.user?.id, roomId, activeSection, isAdmin]);

  async function login() {
    setError('');
    const {error} = await supabase.auth.signInWithOAuth({provider:'discord', options:{redirectTo:window.location.origin, scopes:'identify email'}});
    if (error) setError(error.message);
  }
  async function logout() { await supabase.auth.signOut(); setProfile(null); setRoom(null); }
  async function action(fn, args={}) {
    setBusy(true); setError(''); setNotice('');
    try {
      const {data, error} = await supabase.rpc(fn, args);
      if (error) throw error;
      const message = typeof data === 'string' ? data : '처리가 완료되었습니다.';
      if (fn !== 'award_current_player') setNotice(message);
      await loadAll();
    } catch(e) { setError(e.message || '요청 처리에 실패했습니다.'); }
    finally { setBusy(false); }
  }
  async function refreshRooms(preferredId) {
    const [{ data, error: roomsError }, { data: teamRows, error: teamCountError }] = await Promise.all([
      supabase.from('rooms').select('id,name,status,created_at,room_type,game').order('created_at', { ascending: false }),
      supabase.from('teams').select('room_id')
    ]);
    if (roomsError) throw roomsError;
    if (teamCountError) throw teamCountError;
    const teamCounts = (teamRows || []).reduce((counts, team) => {
      counts[team.room_id] = (counts[team.room_id] || 0) + 1;
      return counts;
    }, {});
    const roomRows = (data || []).map(r => ({ ...r, team_count: teamCounts[r.id] ?? 3 }));
    setRooms(roomRows);
    setRoomTeamCountInputs(prev => ({ ...prev, ...Object.fromEntries(roomRows.map(r => [r.id, String(r.team_count)])) }));
    if (!data?.length) { setRoomId(''); setRoom(null); setTeams([]); setPlayers([]); setBids([]); setBidCount(0); setHistory([]); setAuctionStats(null); }
    else if (preferredId && data.some(r => r.id === preferredId)) setRoomId(preferredId);
    else if (!data.some(r => r.id === roomId)) setRoomId(data[0].id);
  }
  async function saveRoomTeamCount(targetRoom) {
    const count = Number(roomTeamCountInputs[targetRoom.id] ?? targetRoom.team_count ?? 3);
    if (!Number.isInteger(count) || count < 2 || count > 10) { setError('팀 수는 2~10개 사이로 설정해 주세요.'); return; }
    if (count === Number(targetRoom.team_count ?? 3)) { setNotice('변경된 팀 수가 없습니다.'); return; }
    
    if (!window.confirm('「' + targetRoom.name + '」의 팀 수를 ' + count + '개로 변경할까요? 팀 수를 줄이면 번호가 높은 팀이 제거됩니다. 선수 배정·팀장 지정·입찰·낙찰 기록이 있는 방은 변경할 수 없습니다.')) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const { data, error: updateError } = await supabase.rpc('set_auction_team_count', { p_room_id: targetRoom.id, p_team_count: count });
      if (updateError) throw updateError;
      const message = typeof data === 'string' ? data : '팀 수를 변경했습니다.';
      setNotice(message);
      await refreshRooms(targetRoom.id);
      if (targetRoom.id === roomId) await loadAll();
    } catch (e) { setError(e.message || '팀 수 변경에 실패했습니다.'); }
    finally { setBusy(false); }
  }
  async function createRoom(e) {
    e.preventDefault(); const name = newRoomName.trim();
    if (name.length < 2) { setError('방 이름은 2자 이상 입력해 주세요.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      const { data, error: createError } = await supabase.rpc('create_auction_room', { p_name: name, p_budget: Number(newRoomBudget), p_team_size: Number(newRoomTeamSize), p_team_count: Number(newRoomTeamCount), p_room_type: newRoomType, p_game: newRoomType === 'auction' ? newRoomGame : null });
      if (createError) throw createError;
      await refreshRooms(data); setNewRoomName(''); setShowAdmin(false); navigateSection(newRoomType === 'balance' ? 'balance' : 'auction', data); setNotice((newRoomType === 'balance' ? '점수 팀배정방' : '선수 경매방') + '을 만들었습니다.');
    } catch (e) { setError(e.message || (newRoomType === 'balance' ? '점수 팀배정방 생성에 실패했습니다.' : '선수 경매방 생성에 실패했습니다.')); } finally { setBusy(false); }
  }
  async function saveRoomName(targetRoom) {
    const name = (roomNameInputs[targetRoom.id] ?? targetRoom.name).trim();
    if (name.length < 2) { setError('방 이름은 2자 이상 입력해 주세요.'); return; }
    if (name.length > 60) { setError('방 이름은 60자 이하로 입력해 주세요.'); return; }
    if (name === targetRoom.name) { setNotice('변경된 방 이름이 없습니다.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      const { data: updatedRoom, error: updateError } = await supabase.from('rooms').update({ name }).eq('id', targetRoom.id).select('id,name').maybeSingle();
      if (updateError) throw updateError;
      if (!updatedRoom) throw new Error('방 이름이 저장되지 않았습니다. 해당 방의 관리자 권한을 확인해 주세요.');
      setRooms(prev => prev.map(r => r.id === targetRoom.id ? { ...r, name } : r));
      if (targetRoom.id === roomId) setRoom(prev => prev ? { ...prev, name } : prev);
      setRoomNameInputs(prev => ({ ...prev, [targetRoom.id]: name }));
      setNotice('방 이름을 「' + name + '」(으)로 변경했습니다.');
    } catch (e) { setError(e.message || '방 이름 변경에 실패했습니다.'); }
    finally { setBusy(false); }
  }

  async function deleteRoom(targetRoom) {
    if (!targetRoom?.id || targetRoom.status !== 'finished') return;
    const confirmed = window.confirm('정말 삭제할까요?\n\n「' + targetRoom.name + '」 방과 해당 방의 선수·팀·입찰·낙찰 기록이 모두 영구 삭제됩니다.\n이 작업은 되돌릴 수 없습니다.');
    if (!confirmed) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const { error: deleteError } = await supabase.rpc('delete_auction_room', { p_room_id: targetRoom.id });
      if (deleteError) throw deleteError;
      const nextRoom = rooms.find(r => r.id !== targetRoom.id)?.id || '';
      await refreshRooms(nextRoom);
      setNotice('종료된 경매방 「' + targetRoom.name + '」을 삭제했습니다.');
    } catch (e) { setError(e.message || '경매방 삭제에 실패했습니다.'); }
    finally { setBusy(false); }
  }

  async function saveRoomSettings(e) {
    e.preventDefault();
    if (!roomId || room?.status !== 'setup') return;
    const budgets = teams.map(t => ({ team_id: t.id, budget: Number(budgetInputs[t.id]) }));
    if (budgets.some(item => !Number.isFinite(item.budget) || item.budget < 0 || item.budget > 500)) { setError('팀 예산은 0~500P 사이로 입력해 주세요.'); return; }
        await action('update_auction_balance_settings', { p_room_id: roomId, p_team_budgets: budgets, p_grade_prices: Object.fromEntries(Object.entries(gradePrices).map(([k,v]) => [k, Number(v)])) });
  }
  async function unsetCaptain(team) {
    if (!team?.captain_user_id) return;
    if (!window.confirm(team.name + ' 팀장의 지정을 해제할까요?')) return;
    await action('unset_team_captain', { p_room_id: roomId, p_team_id: team.id });
  }

  async function setPlayerWithdrawal(player, withdrawn) {
    if (!player?.id || player.is_captain) return;
    const verb = withdrawn ? '참가 제외' : '참가 복귀';
    if (!window.confirm('「' + player.name + '」 선수를 이 방에서 ' + verb + ' 처리할까요? ' + (withdrawn ? '다른 방의 등록과 기록은 유지됩니다.' : '이 방의 경매 대기 선수로 다시 등록됩니다.'))) return;
    await action('set_room_player_withdrawal', { p_room_id: roomId, p_player_id: player.id, p_withdrawn: withdrawn });
  }

  async function addDummyPlayer(e) {
    e.preventDefault();
    const name = dummyPlayerName.trim();
    if (!name) { setError('임시 참가자 닉네임을 입력해 주세요.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      const { data, error: addError } = await supabase.rpc('add_room_dummy_player', { p_room_id: roomId, p_name: name, p_grade: 'B' });
      if (addError) throw addError;
      setNotice(`${data?.name || name} 임시 참가자를 추가했습니다.`);
      setDummyPlayerName('');
      await loadAll();
    } catch (e) { setError(e.message || '임시 참가자 추가에 실패했습니다.'); }
    finally { setBusy(false); }
  }

  async function saveNickname(player) {
    const name = (nicknameInputs[player.id] || '').trim();
    if (!name) { setError('닉네임을 입력해 주세요.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      if (player.discord_user_id) {
        const { data: updatedPlayers, error } = await supabase.from('players').update({ name }).eq('discord_user_id', player.discord_user_id).eq('is_captain', false).select('id');
        if (error) throw error;
        if (!updatedPlayers?.length) throw new Error('닉네임이 저장되지 않았습니다. 변경 권한을 확인해 주세요.');
        setNotice(player.name + ' 닉네임을 모든 방에서 동일하게 변경했습니다.');
      } else {
        const { data: updatedPlayers, error } = await supabase.from('players').update({ name }).eq('id', player.id).eq('room_id', roomId).select('id');
        if (error) throw error;
        if (!updatedPlayers?.length) throw new Error('닉네임이 저장되지 않았습니다. 변경 권한을 확인해 주세요.');
        setNotice(player.name + ' 닉네임을 변경했습니다. 이 선수는 Discord 계정과 연결되어 있지 않아 현재 방에만 적용됩니다.');
      }
      await loadAll();
    } catch (e) { setError(e.message || '닉네임 변경에 실패했습니다.'); }
    finally { setBusy(false); }
  }
  async function assignCaptain(e) {
    e.preventDefault();
    if (!captainTeamId || !captainUserId) return;
    await action('assign_team_captain', {p_room_id:roomId, p_team_id:captainTeamId, p_user_id:captainUserId, p_grade:'B'});
    setCaptainTeamId(''); setCaptainUserId('');
  }

  if (!supabase) return <Setup />;
  if (authLoading) return <main className="login"><div className="logo"><img src="/favicon.png?v=20261202-3" alt="백야 로고" /></div><p className="eyebrow">BAEKYA COMMUNITY</p><h1>BAEKYA <span>HUB</span></h1><p className="muted lead">로그인 상태를 확인하고 있습니다…</p></main>;
  if (!session) return <main className="login"><div className="logo"><img src="/favicon.png?v=20261202-3" alt="백야 로고" /></div><p className="eyebrow">BAEKYA COMMUNITY · LEAGUE OF LEGENDS</p><h1>BAEKYA <span>HUB</span></h1><p className="muted lead">팀장을 맡고, 포인트를 전략적으로 사용해<br/>우리 팀의 승리를 만들어 보세요.</p><button className="btn primary loginbtn" onClick={login}><Shield size={18}/> Discord로 로그인</button>{error && <p className="error">{error}</p>}<p className="tiny">디스코드 인증은 Supabase OAuth 설정이 완료된 뒤 작동합니다.</p></main>;

  return <div className="app"><header><div className="brand"><div className="moon brand-moon" aria-label="백야 달빛 문양"><MoonStar size={27} strokeWidth={1.65} /></div><div><h1>BAEKYA <span>HUB</span></h1><p>백야 통합 게임 운영 시스템</p></div></div><div className="head-actions"><span className="pill">{profile?.discord_username || session.user.user_metadata?.full_name || session.user.email}</span>{(activeSection === 'auction' || activeSection === 'balance') && <label className="room-picker"><span>{['balance','balanceProfiles'].includes(activeSection) ? '팀배정방' : '경매방'}</span><select aria-label={['balance','balanceProfiles'].includes(activeSection) ? '팀배정방 선택' : '경매방 선택'} value={rooms.some(r=>r.id===roomId && r.room_type===(['balance','balanceProfiles'].includes(activeSection)?'balance':'auction')) ? roomId : ''} onChange={e=>{setRoomId(e.target.value);setShowAdmin(false);setError('');setNotice('');}}><option value="" disabled>방 선택</option>{rooms.filter(r=>r.room_type===(activeSection==='balance'?'balance':'auction')).map(r=><option key={r.id} value={r.id}>{r.name} · {r.status==='setup'?'준비':r.status==='running'?'진행 중':r.status==='paused'?'일시정지':'종료'}</option>)}</select></label>}{isAdmin && <button className="btn ghost" onClick={()=>setShowAdmin(v=>!v)}><SlidersHorizontal size={16}/> 관리자</button>}<button className="btn ghost" onClick={loadAll}><RefreshCw size={16}/></button><button className="btn ghost" onClick={logout}><LogOut size={16}/></button></div></header>
    <main className={`main section-${activeSection} role-${isAdmin ? "admin" : myTeam ? "captain" : "member"}`}><section className={`navigation-area ${activeSection !== 'dashboard' ? 'navigation-area-collapsed' : ''}`}>
      <div className="navigation-heading"><div><span className="navigation-kicker">PLAYER SPACE</span><h3>기능 메뉴</h3></div><p>{isAdmin ? "관리자 권한 · 전체 기능 이용 가능" : myTeam ? "팀장 권한 · 경매 입찰 및 팀 관련 기능 이용 가능" : "일반 멤버 권한 · 조회 및 이벤트 참여 기능 이용 가능"}</p></div>
      <nav className="feature-tabs public-feature-tabs grouped-feature-tabs" aria-label="일반 이용 기능">
        <div className="nav-group nav-group-home">
          <div className="nav-group-heading"><span>HOME</span><strong>시작하기</strong></div>
          <div className="nav-group-items">
            <button type="button" className={activeSection === 'dashboard' ? 'feature-tab active' : 'feature-tab'} onClick={() => navigateSection('dashboard')}><LayoutDashboard size={19}/><span>통합 홈</span><small>백야 운영 현황</small></button>
            <button type="button" className={activeSection === 'hub' ? 'feature-tab active' : 'feature-tab'} onClick={() => navigateSection('hub')}><Activity size={19}/><span>백야 통합 허브</span><small>활동 · 리그 · 알림 · 안전</small></button>
          </div>
        </div>
        <div className="nav-group nav-group-play">
          <div className="nav-group-heading"><span>PLAY & MATCH</span><strong>게임 운영 <em>GAME</em></strong></div>
          <div className="nav-group-items">
            <button type="button" className={activeSection === 'auction' ? 'feature-tab active' : 'feature-tab'} onClick={() => navigateSection('auction')}><Gavel size={19}/><span>선수 경매</span><small>입찰 · 낙찰 · 팀 운영</small></button>
            <button type="button" className={activeSection === 'balance' ? 'feature-tab active' : 'feature-tab'} onClick={() => navigateSection('balance')}><Scale size={19}/><span>팀 구성</span><small>자동 밸런스 · 팀 배정</small></button>
            <button type="button" className={activeSection === 'destruction' ? 'feature-tab active' : 'feature-tab'} onClick={() => navigateSection('destruction')}><Swords size={19}/><span>롤 멸망전</span><small>참가 · 검증 · 대진</small></button>
            <button type="button" className={activeSection === 'matchmaking' ? 'feature-tab active' : 'feature-tab'} onClick={() => navigateSection('matchmaking')}><UsersRound size={19}/><span>내전 매칭</span><small>파티 · 모집 · 매칭</small></button>
          </div>
        </div>
        <div className="nav-group nav-group-players">
          <div className="nav-group-heading"><span>PLAYER DATA</span><strong>프로필 & 기록 <em>PROFILE</em></strong></div>
          <div className="nav-group-items">
            <button type="button" className={activeSection === 'profiles' ? 'feature-tab active' : 'feature-tab'} onClick={() => navigateSection('profiles')}><UsersRound size={19}/><span>선수 프로필</span><small>게임별 티어 · 전적 · 낙찰</small></button>
            <button type="button" className={activeSection === 'account' ? 'feature-tab active' : 'feature-tab'} onClick={() => navigateSection('account')}><UserRound size={19}/><span>내 프로필</span><small>내 계정 · 게임 정보</small></button>
            <button type="button" className={activeSection === 'tournament' ? 'feature-tab active' : 'feature-tab'} onClick={() => navigateSection('tournament')}><Trophy size={19}/><span>대회 기록</span><small>경기 결과 · MVP</small></button>
          </div>
        </div>
        <div className="nav-group nav-group-community">
          <div className="nav-group-heading"><span>COMMUNITY</span><strong>커뮤니티 <em>SPACE</em></strong></div>
          <div className="nav-group-items">
            <button type="button" className={activeSection === 'events' ? 'feature-tab active' : 'feature-tab'} onClick={() => navigateSection('events')}><Telescope size={19}/><span>관전 이벤트</span><small>승리 팀 · MVP 예측</small></button>
            <button type="button" className={activeSection === 'access' ? 'feature-tab active' : 'feature-tab'} onClick={() => navigateSection('access')}><DoorOpen size={19}/><span>방 참여 신청</span><small>참여 권한 · 승인 상태</small></button>
          </div>
        </div>
      </nav>
      {isAdmin && <div className="admin-navigation">
        <div className="navigation-heading admin-navigation-heading"><div><span className="navigation-kicker">ADMIN CONTROL</span><h3>운영 도구</h3></div><p>관리자 계정 전용 · 일반 멤버와 팀장에게는 표시되지 않습니다</p></div>
        <nav className="feature-tabs admin-feature-tabs" aria-label="관리자 전용 기능">
          <button type="button" className={activeSection === 'members' ? 'feature-tab active' : 'feature-tab'} onClick={() => navigateSection('members') }><UsersRound size={19}/><span>멤버 관리</span><small>닉네임 · 계정</small></button>
          <button type="button" className={activeSection === 'tools' ? 'feature-tab active' : 'feature-tab'} onClick={() => navigateSection('tools') }><ClipboardList size={19}/><span>기록 · 백업</span><small>변경 이력 · 복구</small></button>
          <button type="button" className={activeSection === 'rooms' ? 'feature-tab active' : 'feature-tab'} onClick={() => navigateSection('rooms') }><Building2 size={19}/><span>방 관리</span><small>경매방 · 팀배정방</small></button>
          <button type="button" className={activeSection === 'ops' ? 'feature-tab active' : 'feature-tab'} onClick={() => navigateSection('ops') }><Settings2 size={19}/><span>운영 센터</span><small>진행 현황 · 사전 점검</small></button>
        </nav>
      </div>}
    </section>
    <section className="hero"><div><p className="eyebrow">BAEKYA COMMUNITY · SEASON 01</p><h2>{activeSection === 'hub' ? '백야 통합 허브' : activeSection === 'ops' ? '대회 진행 통합 대시보드' : activeSection === 'dashboard' ? '일반 이용 기능' : activeSection === 'members' ? '멤버 관리' : activeSection === 'profiles' ? '선수 프로필' : activeSection === 'account' ? '내 프로필 설정' : activeSection === 'tournament' ? '대회 전적 관리' : activeSection === 'destruction' ? '롤 멸망전' : activeSection === 'matchmaking' ? '내전 매칭' : activeSection === 'tools' ? '변경 기록 · 데이터 백업' : activeSection === 'rooms' ? '방 관리' : activeSection === 'auction' ? '선수 영입 경매' : activeSection === 'balance' ? '점수 기반 팀 배정' : '관전 이벤트'}</h2><p className="muted">{activeSection === 'hub' ? '활동 기록, 알림, 멸망전 리그, AI 밸런스와 데이터 안전을 통합 관리합니다.' : activeSection === 'ops' ? '방별 진행 상황과 운영 전 점검 항목을 확인합니다.' : activeSection === 'dashboard' ? '경매·팀 배정·멸망전·내전 매칭을 한곳에서 이용하세요.' : activeSection === 'members' ? '현재 경매방의 선수 닉네임과 디스코드 가입 계정을 관리합니다.' : activeSection === 'profiles' ? '게임별 프로필, 소속 팀, 낙찰가와 대회 MVP 기록을 확인합니다.' : activeSection === 'account' ? '본인 계정의 표시 이름과 프로필 사진을 직접 수정합니다.' : activeSection === 'tournament' ? '대회별 경기 결과, 팀 순위, 승패와 MVP 기록을 관리합니다.' : activeSection === 'destruction' ? '이번 시즌 솔로 랭크 판수와 티어를 기준으로 참가자를 검증하고 관리합니다.' : activeSection === 'matchmaking' ? '백야 회원이 직접 내전 방을 만들고 참가자를 모집해 팀을 구성합니다.' : activeSection === 'tools' ? '팀장·선수·설정 변경 이력을 확인하고 방별 백업과 복구를 관리합니다.' : activeSection === 'rooms' ? '선수 경매방과 점수 팀배정방을 각각 생성하고 관리합니다.' : activeSection === 'auction' ? '팀장들이 포인트를 걸고 선수를 영입합니다.' : activeSection === 'balance' ? '선수별 점수를 입력하고 팀별 총점이 비슷하도록 자동 배정합니다.' : '승리 팀과 MVP를 예측하고 이벤트 포인트를 획득하세요.'}</p></div><div className={`status ${room?.status==='running'?'live':''}`}>● {room?.status==='running'?'경매 진행 중':room?.status==='paused'?'일시정지':room?.status==='finished'?'경매 종료':'준비 중'}</div></section>
    
    {celebration && <div className="auction-celebration" role="status" aria-live="polite"><div className="celebration-orb"><Crown size={34}/></div><p>BAEKYA AUCTION</p><h2>낙찰 완료</h2><span>우리 팀의 새로운 선수가 합류했습니다</span><div className="celebration-stars" aria-hidden="true">✦　✧　✦　✧　✦</div></div>}
    {activeSection === 'dashboard' && !isAdmin && <section className="room-selection-panel panel">
      <div className="panelhead"><div><p className="eyebrow">BAEKYA ROOM SELECT</p><h3>참여할 방 선택</h3><p className="tiny">방을 선택하면 해당 방의 경매 또는 팀배정 화면으로 이동합니다.</p></div><span className="pill">{rooms.length}개 방</span></div>
      <div className="room-selection-groups">
        <div className="room-selection-group"><div className="room-selection-title"><Zap size={16}/><strong>선수 경매방</strong><span>{rooms.filter(r=>r.room_type==='auction').length}개</span></div>
          {rooms.filter(r=>r.room_type==='auction').length ? <div className="room-selection-list">{rooms.filter(r=>r.room_type==='auction').map(r=><button type="button" key={r.id} className={'room-selection-card ' + (roomId===r.id?'selected':'')} onClick={()=>navigateSection('auction',r.id)}><span className="room-selection-card-icon"><Zap size={18}/></span><span className="room-selection-card-info"><strong>{r.name}</strong><small>{new Date(r.created_at).toLocaleDateString('ko-KR')} 생성</small></span><span className={'room-selection-status '+(r.status==='running'?'running':'')}>{r.status==='setup'?'준비':r.status==='running'?'진행 중':r.status==='paused'?'일시정지':'종료'}</span></button>)}</div> : <div className="room-selection-empty">아직 생성된 경매방이 없습니다.</div>}
        </div>
        <div className="room-selection-group"><div className="room-selection-title"><ContactRound size={16}/><strong>점수 팀배정방</strong><span>{rooms.filter(r=>r.room_type==='balance').length}개</span></div>
          {rooms.filter(r=>r.room_type==='balance').length ? <div className="room-selection-list">{rooms.filter(r=>r.room_type==='balance').map(r=><button type="button" key={r.id} className={'room-selection-card ' + (roomId===r.id?'selected':'')} onClick={()=>navigateSection('balance',r.id)}><span className="room-selection-card-icon"><ContactRound size={18}/></span><span className="room-selection-card-info"><strong>{r.name}</strong><small>{new Date(r.created_at).toLocaleDateString('ko-KR')} 생성</small></span><span className={'room-selection-status '+(r.status==='running'?'running':'')}>{r.status==='setup'?'준비':r.status==='running'?'진행 중':r.status==='paused'?'일시정지':'종료'}</span></button>)}</div> : <div className="room-selection-empty">아직 생성된 팀배정방이 없습니다.</div>}
        </div>
      </div>
    </section>}

    {activeSection === 'dashboard' && !isAdmin ? (<LiveOperationsHub supabase={supabase} roomId={roomId} isAdmin={isAdmin} onNavigate={navigateSection} />) : null}
    <div id="section-workspace" className="section-workspace" style={{scrollMarginTop:'20px'}}>{activeSection === 'hub' && <BaekyaHub supabase={supabase} session={session} profile={profile} rooms={rooms} isAdmin={isAdmin} onNavigate={navigateSection} />}{activeSection !== 'dashboard' && <div className="workspace-toolbar"><button type="button" className="btn ghost section-home-button" onClick={() => navigateSection('dashboard')}><span aria-hidden="true">←</span> 기능 메뉴로 돌아가기</button><span className="workspace-toolbar-label">BAEKYA <span>/</span> {({hub:'백야 통합 허브',auction:'선수 경매',balance:'점수 팀배정',matchmaking:'내전 매칭',profiles:'선수 프로필',account:'내 프로필',tournament:'대회 전적',access:'방 참여 신청',members:'멤버 관리',tools:'운영 도구',rooms:'방 관리',ops:'운영 현황'})[activeSection] || '기능'}</span></div>}{activeSection === 'rooms' && isAdmin && <section className="room-management"><div className="panel"><div className="panelhead"><div><h3>{newRoomType === 'balance' ? '새 점수 팀배정방 만들기' : '새 선수 경매방 만들기'}</h3><p className="tiny">경매와 점수 팀배정 방은 각각 독립적으로 생성됩니다.</p></div><span className="pill">{rooms.length}개 방</span></div><form onSubmit={createRoom} className="adminform"><label className="field">방 종류<select value={newRoomType} onChange={e=>setNewRoomType(e.target.value)}><option value="auction">선수 경매방</option><option value="balance">점수 팀배정방</option></select></label>{newRoomType === 'auction' && <label className="field">경매 게임<select value={newRoomGame} onChange={e=>setNewRoomGame(e.target.value)} required>{GAME_OPTIONS.map(game => <option key={game} value={game}>{game}</option>)}</select><small className="tiny">선택한 게임의 선수 프로필만 경매 대상에 포함됩니다.</small></label>}<label className="field">방 이름<input value={newRoomName} onChange={e=>setNewRoomName(e.target.value)} placeholder="예: 백야 롤 내전 2회차" maxLength={60} required /></label><label className="field">팀별 예산 (P)<input type="number" min="1" max="500" value={newRoomBudget} onChange={e=>setNewRoomBudget(e.target.value)} required /></label><label className="field">팀당 인원<input type="number" min="2" max="10" value={newRoomTeamSize} onChange={e=>setNewRoomTeamSize(e.target.value)} required /></label><label className="field">팀 수<input type="number" min="2" max="10" value={newRoomTeamCount} onChange={e=>setNewRoomTeamCount(e.target.value)} required /></label><button className="btn primary" disabled={busy}><Plus size={16}/> {newRoomType === 'balance' ? '점수 팀배정방 생성' : '선수 경매방 생성'}</button></form><p className="tiny">{newRoomType === 'balance' ? '점수 팀배정 전용 방이 생성됩니다. 선수 경매 기록과는 분리됩니다.' : '선수 경매 전용 방이 생성됩니다. 점수 팀배정 기록과는 분리됩니다.'} 설정한 팀 수만큼 팀이 자동 생성됩니다.</p></div><div className="panel"><div className="panelhead"><h3>방 목록</h3><span className="pill">{rooms.length}개</span></div>{rooms.length ? <div className="playerlist">{rooms.map(r=><div className="playerrow" key={r.id}><div className="grow"><strong><span className="pill">{r.room_type === 'balance' ? '점수 팀배정' : `선수 경매 · ${r.game || '게임 미지정'}`}</span></strong><label className="field room-name-edit"><span className="tiny">방 이름</span><input value={roomNameInputs[r.id] ?? r.name} onChange={e=>setRoomNameInputs(prev=>({...prev,[r.id]:e.target.value}))} maxLength={60} aria-label={r.name + ' 방 이름 수정'} /></label><small>{new Date(r.created_at).toLocaleDateString('ko-KR')} 생성 · {r.status==='setup'?'준비':r.status==='running'?'진행 중':r.status==='paused'?'일시정지':'종료'}</small></div><button type="button" className="btn ghost" disabled={busy} onClick={()=>saveRoomName(r)}>이름 저장</button><label className="field room-name-edit"><span className="tiny">팀 수</span><select value={roomTeamCountInputs[r.id] ?? String(r.team_count ?? 3)} disabled={busy} onChange={e=>setRoomTeamCountInputs(prev=>({...prev,[r.id]:e.target.value}))}>{Array.from({length:9},(_,i)=>i+2).map(n=><option key={n} value={n}>{n}개 팀</option>)}</select></label><button type="button" className="btn ghost" disabled={busy} onClick={()=>saveRoomTeamCount(r)}>팀 수 저장</button>{r.id===roomId ? <span className="pill">현재 선택</span> : <button type="button" className="btn ghost" disabled={busy} onClick={()=>navigateSection(r.room_type === 'balance' ? 'balance' : 'auction',r.id)}>방 열기</button>}{r.status==='finished' && <button type="button" className="btn danger" disabled={busy} onClick={()=>deleteRoom(r)}>삭제</button>}</div>)}</div> : <div className="empty">아직 생성된 경매방이 없습니다.</div>}</div></section>}{activeSection === 'ops' && isAdmin && <OperationsCenter room={room} rooms={rooms} teams={teams} players={players} history={history} profiles={profiles} onNavigate={(section, targetRoomId) => navigateSection(section, targetRoomId)} />}{activeSection === 'access' && <RoomAccess supabase={supabase} session={session} isAdmin={isAdmin} rooms={rooms} onRoomSelect={setRoomId} /> }{activeSection === 'dashboard' && (isAdmin ? <AdminDashboard supabase={supabase} room={room} rooms={rooms} teams={teams} players={players} allPlayers={allPlayers} allTeams={allTeams} allRoomRequests={allRoomRequests} profiles={profiles} history={history} activePlayers={activePlayers} onNavigate={navigateSection} /> : <PublicDashboard room={room} rooms={rooms} teams={teams} players={players} history={history} allPlayers={allPlayers} allTeams={allTeams} allRoomRequests={allRoomRequests} onNavigate={navigateSection} />)}{activeSection === 'members' && isAdmin && <MemberManagement players={players} allPlayers={allPlayers} profiles={profiles} teams={teams} rooms={rooms} roomId={roomId} setRoomId={setRoomId} addDummyPlayer={addDummyPlayer} dummyPlayerName={dummyPlayerName} setDummyPlayerName={setDummyPlayerName} captainTeamId={captainTeamId} setCaptainTeamId={setCaptainTeamId} captainUserId={captainUserId} setCaptainUserId={setCaptainUserId} assignCaptain={assignCaptain} nicknameInputs={nicknameInputs} setNicknameInputs={setNicknameInputs} saveNickname={saveNickname} unsetCaptain={unsetCaptain} setPlayerWithdrawal={setPlayerWithdrawal} busy={busy} room={room} />}{activeSection === 'account' && <AccountSettings supabase={supabase} session={session} profile={profile} onSaved={async () => { await loadAll(); }} />}{activeSection === 'profiles' && <><PlayerProfiles supabase={supabase} roomId={roomId} room={room} players={players} teams={teams} history={history} isAdmin={isAdmin} session={session} onRefresh={loadAll} /></>}{activeSection === 'tournament' && <AdminRecords supabase={supabase} roomId={roomId} room={room} rooms={rooms} session={session} mode="tournament" readOnly={!isAdmin} />}{activeSection === 'destruction' && <DestructionMode supabase={supabase} session={session} profile={profile} />}{activeSection === 'matchmaking' && <Matchmaking supabase={supabase} session={session} profile={profile} />}{activeSection === 'tools' && isAdmin && <RoomTools supabase={supabase} roomId={roomId} room={room} isAdmin={isAdmin} onRefresh={loadAll} />}{activeSection === 'events' && <SpectatorEvents supabase={supabase} roomId={roomId} teams={teams} players={players} session={session} profile={profile} isAdmin={isAdmin} onRefresh={loadAll} />}
    {activeSection === 'balance' && roomAccess !== true && <section className="panel access-required-panel"><h3>{roomAccess === null ? '방 접근 권한 확인 중' : '이 방은 승인이 필요합니다'}</h3><p className="muted">참여 신청 후 관리자의 승인을 받으면 점수 팀배정 정보를 확인할 수 있습니다.</p>{roomAccess === false && <button type="button" className="btn primary" onClick={() => navigateSection('access')}>방 참여 신청하기</button>}</section>}
    {activeSection === 'balance' && roomAccess === true && <TeamBalance supabase={supabase} roomId={roomId} room={room} teams={teams} players={players} history={history} isAdmin={isAdmin} onRefresh={loadAll} />}
    {error && <div className="alert"><CircleAlert size={17}/>{error}</div>}{notice && <div className="success">{notice}</div>}
    {activeSection === 'auction' && roomAccess !== true && <section className="panel access-required-panel"><h3>{roomAccess === null ? '방 접근 권한 확인 중' : '이 방은 승인이 필요합니다'}</h3><p className="muted">참여 신청 후 관리자의 승인을 받으면 경매와 선수 정보를 확인할 수 있습니다.</p>{roomAccess === false && <button type="button" className="btn primary" onClick={() => navigateSection('access')}>방 참여 신청하기</button>}</section>}
    {activeSection === 'auction' && roomAccess === true && <>
    <ParticipantPanel classification={roomParticipantClassification} applicantSummary={roomApplicantSummary} sessionUserId={session?.user?.id} onNavigate={navigateSection} />
    <section className="panel grade-price-reference"><div className="panelhead"><div><h3>등급별 경매 시작가</h3><p className="tiny">현재 경매방에 저장된 시작가 기준</p></div><span className="pill">TEAM BUDGET {room?.budget_per_team ?? 100}P</span></div><div className="settings-grid">{['GOD','S','A','B','C','D'].map(grade=><div className="stat" key={grade}><small>{grade === 'GOD' ? 'GOD' : `${grade}등급`}</small><strong>{Number(room?.grade_prices?.[grade] ?? gradePrices[grade] ?? PRICE[grade])}P</strong></div>)}</div></section>
     <section className="auction-progress-panel">
      <div className="panelhead"><div><h3>경매 진행 현황</h3><p className="tiny">선수별 진행 상태와 전체 처리율</p></div><span className="pill">{room?.status === 'running' ? 'LIVE' : room?.status === 'paused' ? 'PAUSED' : room?.status === 'finished' ? 'FINISHED' : 'READY'}</span></div>
      <div className="auction-progress-metrics">
        <div><small>전체 선수</small><strong>{eligibleAuctionPlayers.length}명</strong></div>
        <div><small>낙찰 완료</small><strong>{eligibleAuctionPlayers.filter(p => p.status === 'sold').length}명</strong></div>
        <div><small>경매 대기</small><strong>{activePlayers.length}명</strong></div>
        <div><small>유찰</small><strong>{eligibleAuctionPlayers.filter(p => p.status === 'passed').length}명</strong></div>
      </div>
      <div className="auction-progress-track"><span style={{width: (eligibleAuctionPlayers.filter(p => ['sold','passed'].includes(p.status)).length / Math.max(1, eligibleAuctionPlayers.length) * 100) + '%'}} /></div>
      <div className="auction-progress-foot"><span>{eligibleAuctionPlayers.filter(p => ['sold','passed'].includes(p.status)).length} / {eligibleAuctionPlayers.length}명 처리 완료</span><strong>{Math.round(eligibleAuctionPlayers.filter(p => ['sold','passed'].includes(p.status)).length / Math.max(1, eligibleAuctionPlayers.length) * 100)}%</strong></div>
    </section>
    <section className="auction-insights"><div className="stat"><small>총 입찰 횟수</small><strong>{bidCount}회</strong><span>현재 경매방 누적 입찰</span></div><div className="stat"><small>총 낙찰</small><strong>{auctionStats?.total_sold ?? history.length}명</strong><span>현재 경매방</span></div><div className="stat"><small>평균 낙찰가</small><strong>{auctionStats?.average_price ?? (history.length ? (history.reduce((s,h)=>s+Number(h.price||0),0)/history.length).toFixed(1) : '0')}P</strong><span>전체 선수 기준</span></div><div className="stat"><small>최고 낙찰가</small><strong>{auctionStats?.highest_price ?? (history.length ? Math.max(...history.map(h=>Number(h.price||0))) : 0)}P</strong><span>{auctionStats?.highest_player || (history.length ? [...history].sort((a,b)=>Number(b.price)-Number(a.price))[0]?.player_name : '기록 없음')}</span></div><div className="stat"><small>총 사용 포인트</small><strong>{auctionStats?.total_spent ?? history.reduce((s,h)=>s+Number(h.price||0),0)}P</strong><span>모든 팀 합계</span></div></section>
    <div className="columns"><section className="panel"><div className="panelhead"><h3>현재 경매</h3><span className="pill">최대 +5P 입찰</span></div>{currentPlayer ? <div className={`auction auction-live ${auctionSecondsLeft <= 5 ? 'auction-ending' : ''}`}><div className="auction-ambient" aria-hidden="true"/><div className="playerhead auction-playerhead">
  <div className="auction-profile-frame">
    {currentPlayerAvatarUrl ? <img className="auction-player-avatar" src={currentPlayerAvatarUrl} alt={`${currentPlayer.name} 프로필`} onError={e=>{e.currentTarget.style.display="none"; const fallback=e.currentTarget.nextElementSibling; if(fallback) fallback.style.display="flex";}}/> : null}
    <div className="avatar" style={{display:currentPlayerAvatarUrl?'none':'flex'}}>{currentPlayer.name.slice(0,1).toUpperCase()}</div>
  </div>
  <div className="auction-player-identity">
    <div className="auction-player-eyebrow">
      <span className="auction-profile-kicker">NOW AUCTIONING</span>
      <span className="auction-game-tag">{room?.game || "선수 프로필"}</span>
    </div>
    <h2>{currentPlayer.name}</h2>
    <p className="auction-player-subline">
      {currentPlayerProfile?.discord_username ? `@${currentPlayerProfile.discord_username} · ` : ""}
      {currentGameRiotId ? `라이엇 ID ${currentGameRiotId} · ` : ''}
      선수 · 시작가 {currentPlayer.start_price}P
    </p>
    {(currentGameGrade || currentGameTier || currentGamePosition || currentGameFavorites.length > 0) && <div className="auction-player-details">
      {currentGameGrade && <span className={`auction-detail-chip auction-grade-chip grade-${currentGameGrade}`}>{currentGameGrade !== 'GOD' && <b>등급</b>}{currentGameGrade}</span>}
      {currentGameTier && <span className="auction-detail-chip"><b>티어</b>{currentGameTier}</span>}
      {currentGamePosition && <span className="auction-detail-chip"><b>포지션</b>{currentGamePosition}</span>}
      {currentGameFavorites.length > 0 && <span className="auction-detail-chip auction-detail-favorites"><b>선호</b>{currentGameFavorites.join(" · ")}</span>}
    </div>}
    {currentGameNotes && <p className="auction-player-notes">{currentGameNotes}</p>}
  </div>
</div><div className="price"><div><small>현재 최고 입찰가</small><strong>{currentPrice}P</strong></div><div className="highest">{highestTeam ? `${highestTeam.name} 최고 입찰`:'아직 입찰 없음'}</div></div><div className="price"><div><small>{room?.highest_team_id ? '추가 입찰 대기' : '남은 경매 시간'}</small><strong className={auctionSecondsLeft <= 5 ? 'auction-countdown urgent' : 'auction-countdown'}>{auctionSecondsLeft}<small>초</small></strong></div><div className="highest">{room?.highest_team_id ? `${room?.rebid_seconds ?? 35}초 동안 추가 입찰이 없으면 자동 낙찰` : `${room?.first_bid_seconds ?? 50}초 안에 입찰이 없으면 유찰`}</div></div><div className="bid-controls"><label className="field">입찰 상승 폭<select value={bidIncrement} onChange={e=>setBidIncrement(Number(e.target.value))} disabled={busy||room?.status!=='running'||!currentPlayer||highestTeamId===myTeam?.id}>{[1,2,3,4,5].map(n=><option key={n} value={n}>+{n}P</option>)}</select></label><div className="bid-next"><small>이번 입찰 금액</small><strong>{nextBidAmount}P</strong></div></div><button className="btn primary full" disabled={busy||room?.status!=='running'||auctionSecondsLeft<=0||!myTeam||myTeam.roster_count>=Number(room?.team_size||5)||(highestTeamId===myTeam?.id)||myTeam?.budget<nextBidAmount||myTeam?.budget-nextBidAmount<Math.max(0, Number(room?.team_size||5)-Number(myTeam?.roster_count||0)-1)} onClick={()=>action('place_bid',{p_room_id:roomId,p_team_id:myTeam?.id,p_expected_amount:nextBidAmount,p_bid_increment:bidIncrement})}>{myTeam?`${myTeam.name} · ${highestTeamId===myTeam.id?'최고 입찰 중':` ${nextBidAmount}P 입찰하기`}`:'팀장 계정으로 지정되지 않았습니다'}</button><p className="tiny">첫 입찰은 선수 시작가로 진행되고, 이후에는 +1~+5P 중 선택한 금액만큼 올려 입찰합니다.</p>{isAdmin && <button className="btn ghost full" disabled={busy||!hasHighestBid} onClick={()=>action('award_current_player',{p_room_id:roomId})}><BadgeCheck size={17}/> 최고 입찰 팀에 낙찰 확정</button>}{isAdmin && <button className="btn danger full" disabled={busy || room?.status !== 'running' || !currentPlayer || hasHighestBid} onClick={() => { if (window.confirm('「' + currentPlayer.name + '」 선수를 건너뛰고 유찰 처리한 뒤 다음 대기 선수 경매를 바로 시작할까요?')) action('skip_current_auction_player', { p_room_id: roomId }); }}>⏭ 다음 선수로 스킵</button>}{isAdmin && currentPlayer && hasHighestBid && <p className="tiny">입찰이 들어온 선수는 스킵할 수 없습니다. 먼저 낙찰을 확정해 주세요.</p>}{isAdmin && <button className="btn danger full" disabled={busy||history.length===0} onClick={()=>{if(window.confirm('가장 최근 낙찰을 되돌리고 해당 선수를 재경매할까요? 팀 예산과 낙찰 기록이 복구됩니다.'))action('undo_last_auction',{p_room_id:roomId});}}>↶ 직전 낙찰 되돌리기</button>}</div> : <div className="empty"><Zap size={30}/><h3>현재 경매 선수가 없습니다.</h3><p>관리자가 경매를 시작하고 선수를 선택하면 여기에 표시됩니다.</p></div>}
    {isAdmin && <div className="admin-tools"><div className="panelhead"><h3>경매 관리</h3><span className="pill">관리자 전용</span></div><div className="buttonrow"><button className="btn primary" disabled={busy} onClick={()=>action('set_auction_status',{p_room_id:roomId,p_status:'running'})}><Play size={16}/> 시작</button><button className="btn ghost" disabled={busy} onClick={()=>action('set_auction_status',{p_room_id:roomId,p_status:'paused'})}><Pause size={16}/> 일시정지</button><button className="btn ghost" disabled={busy} onClick={()=>action('set_auction_status',{p_room_id:roomId,p_status:'finished'})}>종료</button></div><label className="field">다음 경매 선수<select id="nextPlayer" defaultValue=""><option value="" disabled>선수 선택</option>{activePlayers.map(p=><option key={p.id} value={p.id}>{p.name} · {getAuctionStartPrice(p)}P</option>)}</select></label><button className="btn primary full" disabled={busy} onClick={()=>{const id=document.getElementById('nextPlayer')?.value;if(id)action('select_auction_player',{p_room_id:roomId,p_player_id:id});}}>선수 경매 시작</button><button className="btn ghost full" disabled={busy || !isAdmin || activePlayers.length===0 || room?.status==='finished'} onClick={()=>{const pool=activePlayers;if(!pool.length){setError('무작위로 선택할 경매 대기 선수가 없습니다.');return;}const picked=pool[Math.floor(Math.random()*pool.length)];if(window.confirm('「'+picked.name+'」 선수를 다음 경매 선수로 무작위 선택할까요?')) action('select_auction_player',{p_room_id:roomId,p_player_id:picked.id});}}><RefreshCw size={16}/> 다음 선수 무작위 선택</button><p className="tiny">경매 대기 선수 중 한 명을 무작위로 선택합니다.</p>{isAdmin && room?.status === 'running' && !currentPlayer && activePlayers.length === 0 && eligibleAuctionPlayers.some(p => p.status === 'passed') && <button className="btn ghost full" disabled={busy} onClick={() => action('start_passed_reauction', { p_room_id: roomId })}><RefreshCw size={16}/> 유찰 선수 재경매 시작</button>}</div>}
    </section><aside className="panel"><div className="panelhead"><h3>팀별 예산 & 명단</h3><span className="pill">{room?.budget_per_team ?? 100}P / 팀</span></div><div className="teams">{teams.map((t,i)=><div className="team" key={t.id} style={{'--team': ['#a69aff','#70a9ff','#e5a1ff','#8fd3b8','#f2b36d','#e889a8','#7ec8d9','#c2a2f2','#b8c77a','#f08f78'][i%10]}}><div className="teamtop"><strong><i/> {t.name}</strong><span className="money">{t.budget}P</span></div><div className="subrow"><span>사용 {Math.max(0, Number(room?.budget_per_team ?? 100)-Number(t.budget))}P</span><span>{t.roster_count}/{room?.team_size || 5}명</span></div><div className="bar"><span style={{width:`${Math.min(100,(Number(room?.budget_per_team ?? 100)-Number(t.budget))/Math.max(1,Number(room?.budget_per_team ?? 100))*100)}%`}}/></div><p className="captain">팀장: {t.captain_name || '미지정'}</p><div className="roster-capacity"><span>팀 구성 현황</span><strong>{t.roster_count}/{room?.team_size || 5}명</strong><span>{Number(t.roster_count) >= Number(room?.team_size || 5) ? '정원 완료' : '추가 영입 가능'}</span></div><div className="team-roster-cards">{players.filter(p=>p.team_id===t.id||p.captain_team_id===t.id).map(p=><div className="roster-card" key={p.id}><div><strong>{p.name}</strong><small>{p.is_captain?"팀장":p.status==="sold"?"낙찰 선수":p.status==="auctioning"?"경매 중":"등록 선수"}</small>{!p.is_captain && <div className="roster-profile-meta"><span>{getRoomGameProfile(p)?.tier || '티어 미등록'}</span><b className={getRoomGameProfile(p)?.grade ? `grade-${getRoomGameProfile(p).grade}` : 'grade-unset'}>{getRoomGameProfile(p)?.grade ? (getRoomGameProfile(p).grade === 'GOD' ? 'GOD' : `${getRoomGameProfile(p).grade}등급`) : '등급 미지정'}</b></div>}</div><b>{p.is_captain?"CAPTAIN":p.sold_price!=null?p.sold_price+"P":"—"}</b></div>)}</div></div>)}</div></aside></div>
    <DiscordTeamResults supabase={supabase} room={room} teams={teams} players={players} isAdmin={isAdmin} />
    <div className="columns lower"><section className="panel"><div className="panelhead"><h3>경매 대기 선수</h3><span className="pill">{activePlayers.length}명</span></div>{activePlayers.length ? <div className="playerlist">{activePlayers.map(p=><div className="playerrow" key={p.id}><div className="grow"><strong>{p.name}</strong><small>시작가 {getAuctionStartPrice(p)}P</small><div className="roster-profile-meta"><span>{getRoomGameProfile(p)?.tier || '티어 미등록'}</span><b className={getRoomGameProfile(p)?.grade ? `grade-${getRoomGameProfile(p).grade}` : 'grade-unset'}>{getRoomGameProfile(p)?.grade ? `${getRoomGameProfile(p).grade}등급` : '등급 미지정'}</b></div></div>{isAdmin && <button className="btn ghost" onClick={()=>action('select_auction_player',{p_room_id:roomId,p_player_id:p.id})}>경매 선택</button>}</div>)}</div>:<div className="empty">대기 중인 선수가 없습니다.</div>}</section><section className="panel"><div className="panelhead"><h3>유찰 선수 재경매</h3><span className="pill">{passedPlayers.length}명</span></div>{passedPlayers.length ? <div className="playerlist">{passedPlayers.map(p=><div className="playerrow" key={p.id}><div className="grow"><strong>{p.name}</strong><small>재경매 시작가 {getAuctionStartPrice(p)}P · {getRoomGameProfile(p)?.tier || '티어 미등록'}</small></div>{isAdmin && <button type="button" className="btn ghost" disabled={busy || room?.status !== 'running' || !!currentPlayer} onClick={() => { if (window.confirm('「' + p.name + '」 선수를 다시 경매에 출전시킬까요?')) action('reauction_passed_player', { p_room_id: roomId, p_player_id: p.id }); }}>개별 재경매</button>}</div>)}</div> : <div className="empty">현재 유찰된 선수가 없습니다.</div>}{isAdmin && passedPlayers.length > 0 && <p className="tiny">현재 경매 선수가 없을 때 개별 재경매를 시작할 수 있습니다. 기존 낙찰 기록은 유지됩니다.</p>}</section><section className="panel"><div className="panelhead"><h3>낙찰 기록</h3><span className="pill">{history.length}건</span></div>{history.length?<div className="playerlist">{history.map(h=><div className="playerrow" key={h.id}><div className="grow"><strong>{h.player_name} → {h.team_name}</strong><small>{new Date(h.created_at).toLocaleString('ko-KR')}</small></div><strong className="winning">{h.price}P</strong></div>)}</div>:<div className="empty">아직 낙찰 기록이 없습니다.</div>}</section></div>
    {isAdmin && showAdmin && <div className="panel admin-panel admin-settings-panel">
      <div className="panelhead admin-settings-header"><div><p className="eyebrow">BAEKYA CONTROL CENTER</p><h3>관리자 설정</h3><p className="tiny">방 생성부터 팀 구성, 참가자 관리까지 한곳에서 설정합니다.</p></div><button className="btn ghost" onClick={()=>setShowAdmin(false)}>닫기</button></div>
      <div className="admin-settings-grid">
        <section className="settings-section room-management-section admin-setting-card admin-setting-wide">
          <div className="admin-setting-title"><div><span className="admin-setting-index">01 · ROOM</span><h3>방 생성 및 관리</h3><p className="tiny">새 경매 또는 점수 팀배정 방을 만들고 종료된 방을 정리합니다.</p></div><span className="pill">{rooms.length}개 방</span></div>
          <form onSubmit={createRoom} className="adminform room-create-form">
            <label className="field">방 종류<select value={newRoomType} onChange={e=>setNewRoomType(e.target.value)}><option value="auction">선수 경매방</option><option value="balance">점수 팀배정방</option></select></label>
            {newRoomType === 'auction' && <label className="field">경매 게임<select value={newRoomGame} onChange={e=>setNewRoomGame(e.target.value)} required>{GAME_OPTIONS.map(game => <option key={game} value={game}>{game}</option>)}</select><small className="tiny">선택한 게임의 선수 프로필만 경매 대상에 포함됩니다.</small></label>}
            <label className="field">새 방 이름<input value={newRoomName} onChange={e=>setNewRoomName(e.target.value)} placeholder="예: 백야 롤 내전 2회차" maxLength={60} required /></label>
            <label className="field">팀별 예산 (P)<input type="number" min="1" max="500" value={newRoomBudget} onChange={e=>setNewRoomBudget(e.target.value)} required /></label>
            <label className="field">팀당 인원<input type="number" min="2" max="10" value={newRoomTeamSize} onChange={e=>setNewRoomTeamSize(e.target.value)} required /></label>
            <label className="field">팀 수<input type="number" min="2" max="10" value={newRoomTeamCount} onChange={e=>setNewRoomTeamCount(e.target.value)} required /></label>
            <button className="btn primary" disabled={busy}><Plus size={16}/> {newRoomType === 'balance' ? '새 점수 팀배정방 만들기' : '새 선수 경매방 만들기'}</button>
          </form>
          <p className="tiny admin-setting-note">새 방은 준비 상태로 생성되며 입력한 팀 수만큼 팀이 자동으로 만들어집니다. 선수는 Discord 로그인으로 자동 등록됩니다.</p>
          <div className="room-cleanup-section">
            <div className="admin-setting-subtitle"><h4>종료된 방 정리</h4><span className="pill">{rooms.filter(r=>r.status==='finished').length}개</span></div>
            <p className="tiny">삭제하면 해당 방의 선수·팀·입찰·낙찰 기록도 영구 삭제됩니다.</p>
            {rooms.filter(r=>r.status==='finished').length ? <div className="playerlist">{rooms.filter(r=>r.status==='finished').map(r=><div className="playerrow" key={r.id}><div className="grow"><strong>{r.name}</strong><small>종료 · {new Date(r.created_at).toLocaleDateString('ko-KR')} 생성</small></div><button type="button" className="btn danger" disabled={busy} onClick={()=>deleteRoom(r)}>삭제</button></div>)}</div> : <div className="empty">삭제할 종료된 방이 없습니다.</div>}
          </div>
        </section>
        <section className="settings-section admin-setting-card">
          <div className="admin-setting-title"><div><span className="admin-setting-index">02 · CAPTAIN</span><h3>팀장 지정</h3><p className="tiny">현재 선택된 방의 팀에 Discord 사용자를 배정합니다.</p></div></div>
          <form onSubmit={assignCaptain} className="adminform admin-setting-form">
            <label className="field">팀 선택<select value={captainTeamId} onChange={e=>setCaptainTeamId(e.target.value)} required><option value="">팀 선택</option>{teams.map(t=><option key={t.id} value={t.id}>{t.name} · {t.captain_name||'팀장 미지정'}</option>)}</select></label>
            <label className="field">디스코드 사용자<select value={captainUserId} onChange={e=>setCaptainUserId(e.target.value)} required><option value="">로그인한 사용자 선택</option>{profiles.map(p=><option key={p.id} value={p.id}>{p.discord_username||p.id} · {p.role}</option>)}</select></label>
            <button className="btn primary" disabled={busy}>팀장 지정</button>
          </form>
        </section>
        <section className="settings-section admin-setting-card">
          <div className="admin-setting-title"><div><span className="admin-setting-index">03 · TEAM SETUP</span><h3>팀 구성 및 예산</h3><p className="tiny">선수 배정·팀장 지정·입찰·낙찰 기록이 없는 방은 진행 상태와 관계없이 변경할 수 있습니다.</p></div><span className="pill">{teams.length}개 팀</span></div>
          <div className="admin-setting-form">
            <label className="field">팀 수<select value={String(teams.length)} disabled={busy} onChange={e=>{const count=Number(e.target.value);if(count===teams.length)return;if(window.confirm('팀 수를 '+count+'개로 변경할까요? 선수 배정·팀장 지정·입찰·낙찰 기록이 있는 방은 변경할 수 없습니다.'))action('set_auction_team_count',{p_room_id:roomId,p_team_count:count});}}>{Array.from({length:9},(_,i)=>i+2).map(n=><option key={n} value={n}>{n}개 팀</option>)}</select></label>
            <div className="admin-setting-subtitle"><h4>팀별 초기 예산</h4><span className="pill">{room?.status === 'setup' ? '수정 가능' : '잠김'}</span></div>
            {room?.status !== 'setup' && <p className="tiny">선수 배정·팀장 지정·입찰·낙찰 기록이 없는 경우에만 팀 수를 변경할 수 있습니다.</p>}
            <form onSubmit={saveRoomSettings}><div className="settings-grid">{teams.map(t=><label className="field" key={t.id}>{t.name} 예산 (P)<input type="number" min="0" max="500" value={budgetInputs[t.id] ?? ''} disabled={busy || room?.status !== 'setup'} onChange={e=>setBudgetInputs(v=>({...v,[t.id]:e.target.value}))} required /></label>)}</div><div className="admin-setting-subtitle" style={{marginTop:18}}><h4>등급별 경매 시작가</h4><span className="pill">기본 GOD 10P · S 8P · A 6P · B 4P · C 3P · D 1P</span></div><div className="settings-grid">{['GOD','S','A','B','C','D'].map(grade=><label className="field" key={grade}>{grade}등급 시작가 (P)<input type="number" min="1" max="100" value={gradePrices[grade] ?? PRICE[grade]} disabled={busy || room?.status !== 'setup'} onChange={e=>setGradePrices(prev=>({...prev,[grade]:e.target.value}))} required /></label>)}</div><p className="tiny">저장한 등급별 시작가는 선수를 경매 목록에 올릴 때 자동 적용됩니다.</p><button className="btn primary" disabled={busy || room?.status !== 'setup'}>예산·등급별 시작가 저장</button></form>
          </div>
        </section>
        <section className="settings-section admin-setting-card admin-setting-wide">
          <div className="admin-setting-title"><div><span className="admin-setting-index">04 · PLAYERS</span><h3>선수 관리</h3><p className="tiny">현재 방에 등록된 선수의 닉네임을 수정하거나 기록이 없는 선수를 삭제합니다.</p></div><span className="pill">{players.length}명</span></div>
          <div className="nickname-list">{players.map(p=><div className="nickname-editor" key={p.id}><input aria-label={p.name + (p.status==='withdrawn'?' · 참가 제외':'') + ' 닉네임'} value={nicknameInputs[p.id] ?? p.name} onChange={e=>setNicknameInputs(v=>({...v,[p.id]:e.target.value}))} disabled={busy}/><button type="button" className="btn ghost" disabled={busy || !(nicknameInputs[p.id] || '').trim() || (nicknameInputs[p.id] || '').trim()===p.name} onClick={()=>saveNickname(p)}>저장</button><button type="button" className="btn danger" disabled={busy} onClick={()=>{if(window.confirm('「'+p.name+'」 선수를 삭제할까요? 입찰·낙찰 기록이 있는 선수는 삭제할 수 없습니다.')) action('delete_auction_player',{p_room_id:roomId,p_player_id:p.id});}}>삭제</button></div>)}</div>
          <p className="tiny admin-setting-note">수동 선수 등록은 비활성화되어 있으며, 참가자는 Discord 로그인으로 등록됩니다.</p>
        </section>
      </div>
      <p className="tiny admin-settings-footnote">관리자 권한은 profiles.role='admin'인 계정에만 부여됩니다. 최초 관리자는 Supabase SQL Editor에서 직접 지정해야 합니다.</p>
    </div>}
    </>}
    </div><footer>BAEKYA HUB · 경매 · 멸망전 · 내전 매칭 통합 운영 시스템</footer></main></div>;
}

function PublicDashboard({ room, rooms, teams, players, history, allPlayers = [], allTeams = [], allRoomRequests = [], onNavigate }) {
  const totalApplicants = countApplicants(allRoomRequests);
  const runningRooms = rooms.filter(item => item.status === 'running').length;
  const finishedRooms = rooms.filter(item => item.status === 'finished').length;
  const registeredPlayers = new Set(allPlayers.map(player => player.discord_user_id).filter(Boolean)).size;
  const statusLabel = status => ({ setup: '준비', running: '진행 중', paused: '일시정지', finished: '종료' }[status] || '미확인');
  const gameActions = [
    { key: 'auction', icon: <Gavel/>, title: '선수 경매', desc: '실시간 입찰과 팀별 선수 영입', tag: 'AUCTION', tone: 'violet' },
    { key: 'balance', icon: <Scale/>, title: '팀 구성', desc: '티어와 점수를 반영한 자동 밸런스', tag: 'TEAM BALANCE', tone: 'blue' },
    { key: 'destruction', icon: <Swords/>, title: '롤 멸망전', desc: '참가 검증부터 AI 팀 편성과 경기까지', tag: 'LOL EVENT', tone: 'rose' },
    { key: 'matchmaking', icon: <UsersRound/>, title: '내전 매칭', desc: '파티 모집과 자동 팀 매칭', tag: 'MATCHMAKING', tone: 'cyan' }
  ];
  const profileActions = [
    { key: 'profiles', icon: <UsersRound/>, title: '선수 프로필', desc: '멤버별 게임 정보와 전적 확인', tag: 'PLAYER DATABASE' },
    { key: 'account', icon: <UserRound/>, title: '내 프로필', desc: '내 계정과 게임 프로필 관리', tag: 'MY PROFILE' },
    { key: 'tournament', icon: <Trophy/>, title: '대회 기록', desc: '경기 결과와 MVP 기록 확인', tag: 'HISTORY' }
  ];
  return <section className="admin-dashboard public-dashboard redesigned-dashboard">
    <div className="dashboard-hero-v2">
      <div className="dashboard-hero-copy">
        <p className="eyebrow">THE NIGHT IS OURS · BAEKYA HUB</p>
        <h3>백야에 오신 것을 환영합니다.</h3>
        <p>오늘의 게임을 시작하고, 함께한 기록을 쌓아보세요.</p>
        <div className="dashboard-hero-actions">
          <button type="button" className="btn primary" onClick={() => onNavigate('matchmaking')}>내전 참여하기 <UsersRound size={16}/></button>
          <button type="button" className="btn ghost" onClick={() => onNavigate('profiles')}>멤버 둘러보기 <UsersRound size={16}/></button>
        </div>
      </div>
      <div className="dashboard-hero-orbit" aria-hidden="true"><div className="orbit-ring orbit-ring-one"/><div className="orbit-ring orbit-ring-two"/><MoonStar size={76}/><span>BAEKYA</span></div>
      <div className="dashboard-hero-foot"><span><i/> COMMUNITY ONLINE</span><span>PLAY TOGETHER · GROW TOGETHER</span></div>
    </div>

    <div className="dashboard-section-heading"><div><span>AT A GLANCE</span><h3>백야 현황</h3><p>커뮤니티의 게임 활동과 참가 현황을 확인하세요.</p></div><span className="dashboard-live-chip"><i/> LIVE STATUS</span></div>
    <div className="dashboard-metrics dashboard-metrics-v2">
      <div className="stat"><div className="stat-icon"><ContactRound/></div><small>전체 참가 신청</small><strong>{totalApplicants.totalCount}명</strong><span>대기·승인 포함 · 중복 계정 제외</span></div>
      <div className="stat"><div className="stat-icon"><UsersRound/></div><small>등록 선수</small><strong>{registeredPlayers}명</strong><span>방에 등록된 Discord 계정 기준</span></div>
      <div className="stat"><div className="stat-icon"><Activity/></div><small>진행 중인 방</small><strong>{runningRooms}개</strong><span>전체 {rooms.length}개 방</span></div>
      <div className="stat"><div className="stat-icon"><BadgeCheck/></div><small>종료된 방</small><strong>{finishedRooms}개</strong><span>완료된 대회·경매 기록</span></div>
    </div>

    <section className="dashboard-space-block game-space-block">
      <div className="dashboard-section-heading"><div><span>01 · PLAY & COMPETE</span><h3>게임 운영</h3><p>팀을 만들고, 경기를 시작하고, 함께 경쟁하는 공간입니다.</p></div><span className="dashboard-section-mark">GAME SPACE</span></div>
      <div className="dashboard-space-grid game-space-grid">
        {gameActions.map(item => <button type="button" key={item.key} className={'dashboard-space-card ' + item.tone} onClick={() => onNavigate(item.key)}>
          <span className="dashboard-card-top"><span className="dashboard-card-icon">{item.icon}</span><small>{item.tag}</small></span>
          <strong>{item.title}</strong><p>{item.desc}</p><span className="dashboard-card-link">기능 열기 <span>↗</span></span>
        </button>)}
      </div>
    </section>

    <section className="dashboard-space-block profile-space-block">
      <div className="dashboard-section-heading"><div><span>02 · PLAYER & RECORDS</span><h3>프로필 · 기록</h3><p>멤버의 게임 정보와 백야에서 쌓은 활동 기록을 관리합니다.</p></div><span className="dashboard-section-mark">PLAYER SPACE</span></div>
      <div className="dashboard-space-grid profile-space-grid">
        {profileActions.map(item => <button type="button" key={item.key} className="dashboard-space-card profile-card" onClick={() => onNavigate(item.key)}>
          <span className="dashboard-card-top"><span className="dashboard-card-icon">{item.icon}</span><small>{item.tag}</small></span>
          <strong>{item.title}</strong><p>{item.desc}</p><span className="dashboard-card-link">확인하기 <span>↗</span></span>
        </button>)}
      </div>
    </section>

    <section className="dashboard-room-section">
      <div className="dashboard-section-heading"><div><span>03 · CURRENT ACTIVITY</span><h3>진행 중인 게임</h3><p>현재 참여할 수 있는 방과 운영 상태입니다.</p></div><span className="dashboard-section-mark">{rooms.length} ROOMS</span></div>
      <div className="panel dashboard-recent admin-room-progress-panel">
        {rooms.length ? <div className="admin-room-overview-list">{rooms.map(item => {
          const roomPlayers = allPlayers.filter(player => player.room_id === item.id);
          const captainUserIds = allTeams.filter(team => team.room_id === item.id).map(team => team.captain_user_id).filter(Boolean);
          const classification = classifyRoomPlayers(roomPlayers, { game: item.game || null, captainUserIds });
          const applicants = countApplicants(allRoomRequests, item.id);
          return <article className="admin-room-overview-row" key={item.id}>
            <div className="admin-room-overview-icon">{item.room_type === 'balance' ? <Scale/> : <Gavel/>}</div>
            <div className="grow"><strong>{item.name}</strong><small>{item.room_type === 'balance' ? '팀 구성' : '선수 경매'} · {formatRoomSummary(classification, applicants, { targetLabel: item.room_type === 'balance' ? '배정 대상' : '경매 대상' })}</small></div>
            <span className={'room-selection-status ' + (item.status === 'running' ? 'running' : '')}>{statusLabel(item.status)}</span>
            <button type="button" className="btn ghost" onClick={() => onNavigate(item.room_type === 'balance' ? 'balance' : 'auction', item.id)}>입장</button>
          </article>;
        })}</div> : <div className="empty">아직 생성된 방이 없습니다.</div>}
      </div>
    </section>

    <div className="dashboard-bottom-actions">
      <button type="button" className="dashboard-utility-link" onClick={() => onNavigate('events')}><Gem/><span><strong>관전 이벤트</strong><small>승리 팀과 MVP 예측에 참여</small></span><b>↗</b></button>
      <button type="button" className="dashboard-utility-link" onClick={() => onNavigate('access')}><DoorOpen/><span><strong>방 참여 신청</strong><small>경매·팀 구성 방의 참여 권한 확인</small></span><b>↗</b></button>
    </div>
  </section>;
}

function AdminDashboard({ rooms, allPlayers = [], allTeams = [], allRoomRequests = [], history, onNavigate }) {
  const totalApplicants = countApplicants(allRoomRequests);
  const runningRooms = rooms.filter(item => item.status === 'running').length;
  const finishedRooms = rooms.filter(item => item.status === 'finished').length;
  const registeredPlayers = new Set(allPlayers.map(player => player.discord_user_id).filter(Boolean)).size;
  const statusLabel = status => ({ setup: '준비', running: '진행 중', paused: '일시정지', finished: '종료' }[status] || '미확인');
  const adminActions = [
    { key: 'rooms', icon: <Plus/>, title: '대회 방 관리', desc: '경매방과 팀 구성방 생성 및 관리', tag: 'ROOM CONTROL' },
    { key: 'members', icon: <ContactRound/>, title: '멤버 관리', desc: '참가자 승인과 팀장 지정', tag: 'MEMBER CONTROL' },
    { key: 'ops', icon: <Activity/>, title: '운영 점검', desc: '대회 시작 전 누락 항목과 진행 상태 확인', tag: 'OPERATIONS' },
    { key: 'tools', icon: <History/>, title: '기록 · 백업', desc: '변경 이력과 방별 데이터 복구', tag: 'DATA & BACKUP' }
  ];
  const playerActions = [
    { key: 'profiles', icon: <UsersRound/>, title: '선수 프로필', desc: '게임별 정보와 소속·경매 이력 확인', tag: 'PLAYER DATABASE' },
    { key: 'tournament', icon: <Trophy/>, title: '대회 결과', desc: '경기 결과, 순위와 MVP 기록', tag: 'MATCH RECORDS' },
    { key: 'access', icon: <DoorOpen/>, title: '방 참여 승인', desc: '멤버별 방 접근 권한 관리', tag: 'ACCESS CONTROL' }
  ];
  return <section className="admin-dashboard redesigned-dashboard admin-dashboard-v2">
    <div className="dashboard-hero-v2 admin-hero-v2">
      <div className="dashboard-hero-copy"><p className="eyebrow">BAEKYA ADMIN · CONTROL ROOM</p><h3>운영의 중심, 백야 컨트롤룸</h3><p>게임 진행 상황부터 멤버와 기록까지 한곳에서 관리합니다.</p><div className="dashboard-hero-actions"><button type="button" className="btn primary" onClick={() => onNavigate('rooms')}>새 게임 방 관리 <Plus size={16}/></button><button type="button" className="btn ghost" onClick={() => onNavigate('ops')}>운영 점검 열기 <Activity size={16}/></button></div></div>
      <div className="dashboard-hero-orbit" aria-hidden="true"><div className="orbit-ring orbit-ring-one"/><div className="orbit-ring orbit-ring-two"/><Shield size={72}/><span>CONTROL</span></div>
      <div className="dashboard-hero-foot"><span><i/> ADMIN ACCESS</span><span>MANAGE · MONITOR · IMPROVE</span></div>
    </div>
    <div className="dashboard-section-heading"><div><span>LIVE OVERVIEW</span><h3>운영 현황</h3><p>현재 백야에서 관리 중인 게임과 멤버 현황입니다.</p></div><span className="dashboard-live-chip"><i/> LIVE STATUS</span></div>
    <div className="dashboard-metrics dashboard-metrics-v2">
      <div className="stat"><div className="stat-icon"><ContactRound/></div><small>전체 참가 신청</small><strong>{totalApplicants.totalCount}명</strong><span>대기·승인 포함 · 중복 계정 제외</span></div>
      <div className="stat"><div className="stat-icon"><UsersRound/></div><small>등록 선수</small><strong>{registeredPlayers}명</strong><span>방에 등록된 Discord 계정 기준</span></div>
      <div className="stat"><div className="stat-icon"><Activity/></div><small>진행 중인 방</small><strong>{runningRooms}개</strong><span>전체 {rooms.length}개 방</span></div>
      <div className="stat"><div className="stat-icon"><BadgeCheck/></div><small>종료된 방</small><strong>{finishedRooms}개</strong><span>완료된 대회·경매 기록</span></div>
    </div>
    <section className="dashboard-space-block game-space-block">
      <div className="dashboard-section-heading"><div><span>01 · GAME OPERATIONS</span><h3>게임 운영</h3><p>대회와 게임 진행을 위한 관리자 기능입니다.</p></div><span className="dashboard-section-mark">OPERATIONS</span></div>
      <div className="dashboard-space-grid game-space-grid admin-action-grid">
        {adminActions.map(item => <button type="button" key={item.key} className="dashboard-space-card violet" onClick={() => onNavigate(item.key)}><span className="dashboard-card-top"><span className="dashboard-card-icon">{item.icon}</span><small>{item.tag}</small></span><strong>{item.title}</strong><p>{item.desc}</p><span className="dashboard-card-link">관리하기 <span>↗</span></span></button>)}
      </div>
    </section>
    <section className="dashboard-space-block profile-space-block">
      <div className="dashboard-section-heading"><div><span>02 · PLAYER & RECORDS</span><h3>프로필 · 기록 관리</h3><p>선수 데이터와 경기 기록, 참여 권한을 관리합니다.</p></div><span className="dashboard-section-mark">PLAYER SPACE</span></div>
      <div className="dashboard-space-grid profile-space-grid">
        {playerActions.map(item => <button type="button" key={item.key} className="dashboard-space-card profile-card" onClick={() => onNavigate(item.key)}><span className="dashboard-card-top"><span className="dashboard-card-icon">{item.icon}</span><small>{item.tag}</small></span><strong>{item.title}</strong><p>{item.desc}</p><span className="dashboard-card-link">관리하기 <span>↗</span></span></button>)}
      </div>
    </section>
    <section className="dashboard-room-section">
      <div className="dashboard-section-heading"><div><span>03 · ROOM MONITOR</span><h3>전체 방 모니터링</h3><p>방별 선수 수와 진행 상태를 확인하고 바로 입장합니다.</p></div><button type="button" className="btn ghost" onClick={() => onNavigate('rooms')}>모든 방 관리</button></div>
      <div className="panel dashboard-recent admin-room-progress-panel">
        {rooms.length ? <div className="admin-room-overview-list">{rooms.map(item => {
          const roomPlayers = allPlayers.filter(player => player.room_id === item.id);
          const captainUserIds = allTeams.filter(team => team.room_id === item.id).map(team => team.captain_user_id).filter(Boolean);
          const classification = classifyRoomPlayers(roomPlayers, { game: item.game || null, captainUserIds });
          const applicants = countApplicants(allRoomRequests, item.id);
          return <article className="admin-room-overview-row" key={item.id}><div className="admin-room-overview-icon">{item.room_type === 'balance' ? <Scale/> : <Gavel/>}</div><div className="grow"><strong>{item.name}</strong><small>{item.room_type === 'balance' ? '팀 구성' : '선수 경매'} · {formatRoomSummary(classification, applicants, { targetLabel: item.room_type === 'balance' ? '배정 대상' : '경매 대상' })}</small></div><span className={'room-selection-status ' + (item.status === 'running' ? 'running' : '')}>{statusLabel(item.status)}</span><button type="button" className="btn ghost" onClick={() => onNavigate(item.room_type === 'balance' ? 'balance' : 'auction', item.id)}>열기</button></article>;
        })}</div> : <div className="empty">생성된 방이 없습니다. 방 관리에서 첫 게임 방을 만들어 주세요.</div>}
      </div>
    </section>
    <section className="panel dashboard-recent admin-dashboard-history"><div className="panelhead"><div><h3>최근 낙찰 기록</h3><p className="tiny">최근 경매에서 성사된 선수 영입 내역입니다.</p></div><button type="button" className="btn ghost" onClick={() => onNavigate('auction')}>경매 현황 보기</button></div>{history.length ? <div className="playerlist">{history.slice(0,5).map(h=><div className="playerrow" key={h.id}><div className="grow"><strong>{h.player_name} → {h.team_name}</strong><small>{new Date(h.created_at).toLocaleString('ko-KR')}</small></div><strong className="winning">{h.price}P</strong></div>)}</div> : <div className="empty">아직 낙찰 기록이 없습니다.</div>}</section>
  </section>;
}

function MemberManagement({ players, allPlayers, profiles, teams, rooms, roomId, setRoomId, addDummyPlayer, dummyPlayerName, setDummyPlayerName, captainTeamId, setCaptainTeamId, captainUserId, setCaptainUserId, assignCaptain, nicknameInputs, setNicknameInputs, saveNickname, unsetCaptain, setPlayerWithdrawal, busy, room }) {
  return <section className="member-management">
    <div className="panel"><div className="panelhead member-nickname-panelhead"><div><h3>방별 선수 닉네임 · 참가 관리</h3><p className="tiny">닉네임 변경은 Discord 계정이 연결된 모든 방에 적용됩니다. 참가 제외·복귀는 아래에서 선택한 방에만 적용됩니다.</p><p className="tiny">{room?.name || '선택된 방 없음'} · 참가 선수 {players.filter(p=>!p.is_captain && p.status!=='withdrawn').length}명 · 참가 제외 {players.filter(p=>p.status==='withdrawn').length}명</p></div><label className="room-picker member-room-picker">관리할 방<select value={roomId || ''} disabled={busy} onChange={e=>setRoomId(e.target.value)}><option value="">방 선택</option>{rooms.map(r=><option key={r.id} value={r.id}>{r.name} · {r.room_type==='balance'?'점수 팀배정':'선수 경매'}</option>)}</select></label></div>
      <form className="adminform temp-participant-form" onSubmit={addDummyPlayer}><label className="field">임시 참가자 닉네임<input value={dummyPlayerName} onChange={e=>setDummyPlayerName(e.target.value)} maxLength={40} placeholder="예: VALO_PLAYER" disabled={busy} required /></label><button type="submit" className="btn primary" disabled={busy || !roomId || room?.status !== 'setup' || !dummyPlayerName.trim()}><Plus size={15}/> 임시 참가자 추가</button><p className="tiny">Discord 로그인 없이 현재 방에만 등록됩니다. 경매 시작 전 준비 상태에서 추가할 수 있으며, 같은 닉네임은 중복 등록되지 않습니다.</p></form>
      <div className="nickname-list">{players.length ? players.map(p=><div className="nickname-editor" key={p.id}>{!p.is_captain && !p.discord_user_id && <span className="pill">임시 · Discord 미연동</span>}<input aria-label={p.name + ' 닉네임'} value={nicknameInputs[p.id] ?? p.name} onChange={e=>setNicknameInputs(v=>({...v,[p.id]:e.target.value}))} disabled={busy}/><button type="button" className="btn primary" disabled={busy || !(nicknameInputs[p.id] || '').trim() || (nicknameInputs[p.id] || '').trim()===p.name} onClick={()=>saveNickname(p)}>닉네임 저장</button>{!p.is_captain && <button type="button" className={p.status === 'withdrawn' ? 'btn primary' : 'btn danger'} disabled={busy} onClick={()=>setPlayerWithdrawal(p,p.status !== 'withdrawn')}>{p.status === 'withdrawn' ? '참가 복귀' : '참가 제외'}</button>}</div>) : <div className="empty">현재 방에 등록된 선수가 없습니다.</div>}</div>
    </div>
    <div className="panel captain-assignment-panel">
      <div className="panelhead"><div><h3>팀장 지정</h3><p className="tiny">방을 선택한 뒤 팀과 Discord 계정을 고르면 바로 팀장으로 지정됩니다.</p></div><span className="pill">{teams.filter(t=>t.captain_user_id).length}/{teams.length}팀 지정</span></div>
      <div className="settings-grid">
        <label className="field">관리할 방<select value={roomId || ''} disabled={busy} onChange={e=>setRoomId(e.target.value)}><option value="">방 선택</option>{rooms.map(r=><option key={r.id} value={r.id}>{r.name} · {r.room_type==='balance'?'점수 팀배정':'선수 경매'}</option>)}</select></label>
      </div>
      <form onSubmit={assignCaptain} className="adminform">
        <label className="field">팀 선택<select value={captainTeamId} onChange={e=>setCaptainTeamId(e.target.value)} required disabled={busy || !teams.length}><option value="">팀을 선택하세요</option>{teams.map(t=><option key={t.id} value={t.id}>{t.name} · {t.captain_name || '팀장 미지정'}</option>)}</select></label>
        <label className="field">팀장으로 지정할 계정<select value={captainUserId} onChange={e=>setCaptainUserId(e.target.value)} required disabled={busy || !profiles.length}><option value="">Discord 계정을 선택하세요</option>{profiles.map(p=><option key={p.id} value={p.id}>{p.discord_username || '이름 미등록'} · {p.role==='admin'?'관리자':p.role==='captain'?'기존 팀장':'일반 멤버'}</option>)}</select></label>
        <button type="submit" className="btn primary" disabled={busy || !roomId || !captainTeamId || !captainUserId}>선택한 팀의 팀장 지정</button>
      </form>
      <div className="playerlist">{teams.map(t=><div className="playerrow" key={t.id}><div className="grow"><strong>{t.name}</strong><small>현재 팀장: {t.captain_name || '미지정'}</small></div>{t.captain_user_id ? <button type="button" className="btn danger" disabled={busy} onClick={()=>unsetCaptain(t)}>팀장 해제</button> : <span className="pill">팀장 미지정</span>}</div>)}</div>
      {!profiles.length && <p className="tiny">아직 Discord 로그인 계정이 없습니다. 지정할 사용자가 먼저 사이트에 로그인해야 목록에 표시됩니다.</p>}
    </div>
    <div className="panel member-accounts"><div className="panelhead"><div><h3>Discord 로그인 계정</h3><p className="tiny">사이트에 로그인한 계정 목록입니다. 계정 권한은 관리자 설정에서 별도 관리됩니다.</p></div><span className="pill">{profiles.length}개 계정</span></div>
      {profiles.length ? <div className="playerlist">{profiles.map(p=><div className="playerrow" key={p.id}><div className="avatar" style={{width:36,height:36,fontSize:12,borderRadius:10}}><ContactRound size={16}/></div><div className="grow"><strong>{p.discord_username || '이름 미등록'}</strong><small>{p.role === 'admin' ? '관리자' : p.role === 'captain' ? '팀장' : '일반 멤버'} · 가입 {p.created_at ? new Date(p.created_at).toLocaleDateString('ko-KR') : '날짜 미상'} · {players.some(player => player.discord_user_id === p.id) ? '선수 등록 완료' : '선수 미등록'}</small></div></div>)}</div> : <div className="empty">등록된 Discord 계정이 없습니다.</div>}
    </div>
  </section>;
}

function Stat({icon,label,value,sub}) { return <div className="stat"><div className="stat-icon">{icon}</div><small>{label}</small><strong>{value}</strong><span>{sub}</span></div>; }
function Setup() { return <main className="setup"><div className="logo"><Orbit size={28}/></div><p className="eyebrow">BAEKYA AUCTION · SETUP REQUIRED</p><h1>사이트 연결 설정이 필요해요.</h1><p>프로젝트 폴더의 <code>.env.example</code>을 복사해 <code>.env</code> 파일을 만들고, Supabase 프로젝트 URL·anon key·경매 방 UUID를 입력한 뒤 실행하세요.</p><ol><li>Supabase 프로젝트 생성</li><li><code>supabase/migrations/001_schema.sql</code>을 SQL Editor에서 실행</li><li>Authentication → Providers에서 Discord 활성화</li><li>환경변수 입력 후 <code>npm install</code>, <code>npm run dev</code></li></ol><p className="tiny">이 미리보기는 실제 계정이나 서버에 아직 연결되지 않았습니다.</p></main>; }


class AppErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error, info) { console.error('BAEKYA_RENDER_ERROR', error, info); }
  render() {
    if (this.state.error) return <main style={{minHeight:'100vh',padding:'28px 20px',background:'#0b1020',color:'#f4f5ff',fontFamily:'system-ui,sans-serif'}}><h1 style={{color:'#aaa0ff'}}>BAEKYA AUCTION</h1><h2>화면을 불러오지 못했습니다.</h2><p>오류 내용</p><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',padding:16,background:'#141b30',borderRadius:12}}>{String(this.state.error?.message || this.state.error)}</pre><button style={{padding:'12px 16px',borderRadius:10}} onClick={()=>window.location.reload()}>새로고침</button></main>;
    return this.props.children;
  }
}

createRoot(document.getElementById('root')).render(<AppErrorBoundary><Suspense fallback={<main className="setup"><p className="eyebrow">BAEKYA COMMUNITY</p><h2>기능을 불러오는 중입니다…</h2></main>}><App/></Suspense></AppErrorBoundary>);
